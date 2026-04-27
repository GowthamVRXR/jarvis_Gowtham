/**
 * Workspace filesystem helpers.
 *
 * All operations are *sandboxed to a project_dir*. The caller (typically the
 * API handler) passes a `root` that came from a conversation's metadata, and
 * every path is resolved + checked to stay inside that root. This is the
 * primary defense against path traversal (../../etc/passwd style) attacks.
 *
 * Philosophy:
 *   - One root per call. The module never reads "the active project" itself;
 *     the caller is responsible for looking it up and passing it in.
 *   - Anything outside the root → throws a PathEscapeError (HTTP 403).
 *   - Symlinks are resolved via realpath before the containment check, so a
 *     symlink pointing outside the sandbox is rejected.
 */

import {
  readdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  mkdirSync,
  rmdirSync,
  statSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { join, resolve, sep, basename, dirname, extname } from 'node:path';
import os from 'node:os';

export class PathEscapeError extends Error {
  constructor(public requested: string, public root: string) {
    super(`Path '${requested}' escapes project root '${root}'`);
    this.name = 'PathEscapeError';
  }
}

/** Expand leading ~ to the user's home directory. */
export function expandTilde(p: string): string {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return join(os.homedir(), p.slice(2));
  }
  return p;
}

/**
 * Normalise the project root to an absolute, symlink-resolved path.
 * Called once per request to ground the sandbox.
 */
export function normalizeRoot(root: string): string {
  const expanded = expandTilde(root);
  const abs = resolve(expanded);
  try {
    return realpathSync(abs);
  } catch {
    // Root doesn't exist yet; use the absolute path as-is so later ops can
    // create files inside it. Containment checks still work against this.
    return abs;
  }
}

/**
 * Resolve `relPath` inside `root` and verify it stays inside.
 * Returns the absolute, validated path.
 */
export function resolveInside(root: string, relPath: string): string {
  const normRoot = normalizeRoot(root);
  // Treat absolute-looking relPaths as relative to the root.
  const cleaned = relPath.replace(/^[/\\]+/, '');
  const candidate = resolve(normRoot, cleaned);

  // Realpath where possible so symlinks can't point out.
  let checked = candidate;
  try { checked = realpathSync(candidate); } catch { /* doesn't exist yet */ }

  const rootWithSep = normRoot.endsWith(sep) ? normRoot : normRoot + sep;
  if (checked !== normRoot && !checked.startsWith(rootWithSep)) {
    throw new PathEscapeError(relPath, normRoot);
  }
  return candidate;
}

export type TreeNode = {
  name: string;
  /** Path relative to the root. Uses forward slashes on all platforms. */
  path: string;
  type: 'file' | 'dir';
  size?: number;
  children?: TreeNode[];
};

/** Directories we never recurse into. Keeps the tree usable on real projects. */
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  'dist',
  'build',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '.venv',
  '__pycache__',
  '.DS_Store',
]);

function toPosix(p: string): string { return p.split(sep).join('/'); }

/**
 * Build a tree of the root directory up to `maxDepth` levels. Skips the
 * usual suspects (node_modules, .git, etc.) to stay fast on real projects.
 */
export function buildTree(root: string, opts: { maxDepth?: number } = {}): TreeNode {
  const normRoot = normalizeRoot(root);
  const maxDepth = opts.maxDepth ?? 6;

  function walk(abs: string, rel: string, depth: number): TreeNode {
    const name = rel === '' ? basename(normRoot) : basename(abs);
    const node: TreeNode = {
      name,
      path: toPosix(rel),
      type: 'dir',
      children: [],
    };

    if (depth >= maxDepth) return node;

    let entries: string[];
    try { entries = readdirSync(abs); } catch { return node; }
    entries.sort((a, b) => a.localeCompare(b));

    for (const entry of entries) {
      if (entry.startsWith('.') && entry !== '.env' && entry !== '.env.example' && entry !== '.gitignore') {
        // Skip hidden files except a few commonly useful ones.
        if (IGNORED_DIRS.has(entry)) continue;
      }
      if (IGNORED_DIRS.has(entry)) continue;

      const absChild = join(abs, entry);
      const relChild = rel === '' ? entry : `${rel}/${entry}`;
      let st;
      try { st = statSync(absChild); } catch { continue; }

      if (st.isDirectory()) {
        node.children!.push(walk(absChild, relChild, depth + 1));
      } else if (st.isFile()) {
        node.children!.push({
          name: entry,
          path: toPosix(relChild),
          type: 'file',
          size: st.size,
        });
      }
    }
    return node;
  }

  return walk(normRoot, '', 0);
}

/** Read a file's text. Refuses to read binary-looking files > 2MB. */
export function readTextFile(root: string, relPath: string, opts: { maxBytes?: number } = {}): { content: string; bytes: number; path: string } {
  const abs = resolveInside(root, relPath);
  const st = statSync(abs);
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  if (st.size > maxBytes) {
    throw new Error(`File is ${st.size} bytes — larger than the ${maxBytes}-byte read limit.`);
  }
  const buf = readFileSync(abs);
  // Reject obvious binary content by sampling the first 8KB.
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) {
      throw new Error('Binary file — refusing to read as text.');
    }
  }
  return { content: buf.toString('utf-8'), bytes: st.size, path: toPosix(relPath) };
}

/** Write a file (creating parent dirs if needed). */
export function writeTextFile(root: string, relPath: string, content: string): { path: string; bytes: number } {
  const abs = resolveInside(root, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf-8');
  const bytes = Buffer.byteLength(content, 'utf-8');
  return { path: toPosix(relPath), bytes };
}

/** Delete a file or empty directory. */
export function deletePath(root: string, relPath: string): { path: string } {
  const abs = resolveInside(root, relPath);
  const st = statSync(abs);
  if (st.isDirectory()) {
    rmdirSync(abs); // non-recursive on purpose — callers must be explicit
  } else {
    unlinkSync(abs);
  }
  return { path: toPosix(relPath) };
}

/** Create a directory (recursive). */
export function makeDir(root: string, relPath: string): { path: string } {
  const abs = resolveInside(root, relPath);
  mkdirSync(abs, { recursive: true });
  return { path: toPosix(relPath) };
}

/** Whether a path exists inside the sandbox. Useful for UI pre-checks. */
export function pathExists(root: string, relPath: string): boolean {
  try {
    const abs = resolveInside(root, relPath);
    return existsSync(abs);
  } catch {
    return false;
  }
}

/** Guess a Monaco-compatible language hint from the file extension. */
export function languageFromExt(path: string): string {
  const ext = extname(path).toLowerCase().replace(/^\./, '');
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
    mjs: 'javascript', cjs: 'javascript',
    json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml',
    md: 'markdown', markdown: 'markdown',
    html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
    c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cs: 'csharp',
    java: 'java', kt: 'kotlin', swift: 'swift',
    sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell',
    sql: 'sql', xml: 'xml', dockerfile: 'dockerfile',
  };
  return map[ext] ?? 'plaintext';
}
