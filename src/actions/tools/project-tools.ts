/**
 * Project Tools — "Antigravity Mode"
 *
 * High-level, composite tools that let JARVIS execute end-to-end engineering tasks:
 *   - clone a GitHub repo
 *   - scan / summarise a repo (tree, README, package manifest, entry points)
 *   - detect project type (Node, Bun, Python, Rust, Go, Docker, ...)
 *   - install dependencies (auto-picks the right package manager)
 *   - run the project (start / dev / test)
 *
 * These wrap run_command + file-ops and return short, LLM-friendly summaries
 * so the agent can reason over multi-step plans without burning context on raw output.
 */

import { readFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { homedir } from 'node:os';
import { execSync, spawn } from 'node:child_process';
import type { ToolDefinition } from './registry.ts';
import { isNoLocalTools, LOCAL_DISABLED_MSG, getDefaultCwd } from './local-tools-guard.ts';
import type { ToolRegistry } from './registry.ts';

// --- Shared helpers ---

const SAFE_PROJECTS_ROOT_ENV = 'JARVIS_PROJECTS_DIR';

/**
 * Resolve the projects root directory. Defaults to <cwd>/.jarvis/projects
 * but honours env override + CWD.
 */
function projectsRoot(): string {
  const envDir = process.env[SAFE_PROJECTS_ROOT_ENV];
  if (envDir && envDir.trim().length > 0) return resolve(envDir);
  const base = getDefaultCwd() || process.cwd() || homedir();
  const dir = resolve(base, '.jarvis', 'projects');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** Run a shell command synchronously with a timeout. */
function sh(cmd: string, cwd: string, timeoutMs = 300_000): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = execSync(cmd, {
      cwd,
      encoding: 'utf-8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: String(stdout), stderr: '', exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: err?.stdout ? String(err.stdout) : '',
      stderr: err?.stderr ? String(err.stderr) : (err?.message || String(err)),
      exitCode: typeof err?.status === 'number' ? err.status : 1,
    };
  }
}

/** Walk a directory up to maxDepth, skipping junk folders. Returns relative paths. */
function walk(root: string, maxDepth = 3, skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', '__pycache__', '.turbo', '.cache', 'target'])): string[] {
  const results: string[] = [];
  function rec(dir: string, depth: number, rel: string) {
    if (depth > maxDepth) return;
    let entries: string[] = [];
    try { entries = readdirSync(dir); } catch { return; }
    for (const entry of entries) {
      if (skip.has(entry)) continue;
      const abs = join(dir, entry);
      let st;
      try { st = statSync(abs); } catch { continue; }
      const relPath = rel ? `${rel}/${entry}` : entry;
      if (st.isDirectory()) {
        results.push(relPath + '/');
        rec(abs, depth + 1, relPath);
      } else {
        results.push(relPath);
      }
    }
  }
  rec(root, 0, '');
  return results.sort();
}

/** Detect the project's ecosystem based on key marker files. Exported for tests. */
export function detectStack(root: string): {
  types: string[];
  packageManager: string | null;
  runtime: string | null;
  entry: string | null;
  scripts: Record<string, string>;
} {
  const types: string[] = [];
  let packageManager: string | null = null;
  let runtime: string | null = null;
  let entry: string | null = null;
  let scripts: Record<string, string> = {};

  const has = (f: string) => existsSync(join(root, f));

  if (has('package.json')) {
    types.push('node');
    try {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
      scripts = pkg.scripts || {};
      if (pkg.main) entry = pkg.main;
      if (pkg.module) entry = entry || pkg.module;
    } catch { /* ignore */ }

    // Prefer bun > pnpm > yarn > npm based on lockfile presence
    if (has('bun.lock') || has('bun.lockb')) { packageManager = 'bun'; runtime = 'bun'; types.push('bun'); }
    else if (has('pnpm-lock.yaml')) { packageManager = 'pnpm'; runtime = 'node'; }
    else if (has('yarn.lock')) { packageManager = 'yarn'; runtime = 'node'; }
    else { packageManager = 'npm'; runtime = 'node'; }
  }

  if (has('pyproject.toml') || has('requirements.txt') || has('setup.py') || has('Pipfile')) {
    types.push('python');
    runtime = runtime || 'python';
    if (has('poetry.lock')) packageManager = packageManager || 'poetry';
    else if (has('Pipfile')) packageManager = packageManager || 'pipenv';
    else if (has('uv.lock')) packageManager = packageManager || 'uv';
    else packageManager = packageManager || 'pip';
  }

  if (has('Cargo.toml')) { types.push('rust'); runtime = runtime || 'cargo'; packageManager = packageManager || 'cargo'; }
  if (has('go.mod')) { types.push('go'); runtime = runtime || 'go'; packageManager = packageManager || 'go'; }
  if (has('Gemfile')) { types.push('ruby'); runtime = runtime || 'ruby'; packageManager = packageManager || 'bundler'; }
  if (has('composer.json')) { types.push('php'); packageManager = packageManager || 'composer'; }
  if (has('Dockerfile') || has('docker-compose.yml') || has('compose.yml')) types.push('docker');
  if (has('next.config.js') || has('next.config.ts') || has('next.config.mjs')) types.push('nextjs');
  if (has('vite.config.ts') || has('vite.config.js')) types.push('vite');
  if (has('index.html') && !has('package.json')) types.push('static-web');

  return { types, packageManager, runtime, entry, scripts };
}

/** Exported for tests. */
export function sanitizeRepoName(url: string): string {
  const m = url.match(/([^/:]+?)(?:\.git)?\/?$/);
  return (m?.[1] || 'repo').replace(/[^a-zA-Z0-9._-]/g, '_');
}

// --- Tools ---

export const gitCloneTool: ToolDefinition = {
  name: 'git_clone',
  description:
    'Clone a GitHub (or any git) repository into the local projects folder. Returns the absolute path to the cloned repo plus a quick summary of its contents. Use this as the first step when the user asks you to "set up", "install", "run", or "work with" a GitHub repo.',
  category: 'project',
  parameters: {
    url: {
      type: 'string',
      description: 'The git repository URL (e.g. https://github.com/user/repo or git@github.com:user/repo.git)',
      required: true,
    },
    dir_name: {
      type: 'string',
      description: 'Optional folder name to clone into (default: repo name). Relative to the projects root.',
      required: false,
    },
    branch: {
      type: 'string',
      description: 'Optional branch to check out after clone.',
      required: false,
    },
    shallow: {
      type: 'boolean',
      description: 'Use --depth=1 for a shallow clone (faster, default: true).',
      required: false,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;
    const url = String(params.url || '').trim();
    if (!url) return 'Error: url is required.';
    const safeName = String(params.dir_name || sanitizeRepoName(url));
    const branch = params.branch ? String(params.branch) : undefined;
    const shallow = params.shallow === undefined ? true : Boolean(params.shallow);

    const root = projectsRoot();
    const target = join(root, safeName);

    // If already exists and has a .git, short-circuit to a refresh
    if (existsSync(join(target, '.git'))) {
      const pull = sh('git pull --ff-only', target, 120_000);
      return [
        `Repo already cloned at ${target}. Pulled latest.`,
        pull.stdout.trim() ? `git pull: ${pull.stdout.trim()}` : '',
        pull.stderr.trim() ? `(stderr) ${pull.stderr.trim()}` : '',
      ].filter(Boolean).join('\n');
    }

    const flags: string[] = [];
    if (shallow) flags.push('--depth=1');
    if (branch) flags.push(`--branch ${JSON.stringify(branch)}`);
    const cmd = `git clone ${flags.join(' ')} ${JSON.stringify(url)} ${JSON.stringify(target)}`;

    const res = sh(cmd, root, 300_000);
    if (res.exitCode !== 0) {
      return `git clone failed (exit ${res.exitCode})\n${res.stderr || res.stdout}`.trim();
    }

    // Quick overview
    const tree = walk(target, 2).slice(0, 40);
    const stack = detectStack(target);

    return [
      `Cloned ${url} -> ${target}`,
      `Detected: ${stack.types.join(', ') || 'unknown'}`,
      stack.packageManager ? `Package manager: ${stack.packageManager}` : '',
      stack.runtime ? `Runtime: ${stack.runtime}` : '',
      '',
      'Top-level tree (first 40 entries):',
      tree.join('\n'),
    ].filter(Boolean).join('\n');
  },
};

export const readRepoTool: ToolDefinition = {
  name: 'read_repo',
  description:
    'Scan a local repo and return a compact summary: stack/runtime detection, README excerpt, package manifest, important config files, and a top-level tree. Use BEFORE installing deps or running the project so you know what commands apply.',
  category: 'project',
  parameters: {
    path: {
      type: 'string',
      description: 'Absolute or relative path to the repo directory. Relative paths resolve against the projects root.',
      required: true,
    },
    max_tree: {
      type: 'number',
      description: 'Max number of entries to include in the tree (default 80).',
      required: false,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;
    const raw = String(params.path || '').trim();
    if (!raw) return 'Error: path is required.';
    const base = raw.startsWith('/') || /^[a-zA-Z]:\\/.test(raw) ? raw : join(projectsRoot(), raw);
    const root = resolve(base);
    if (!existsSync(root)) return `Error: path not found: ${root}`;
    const st = statSync(root);
    if (!st.isDirectory()) return `Error: not a directory: ${root}`;

    const maxTree = Number(params.max_tree) || 80;
    const tree = walk(root, 3).slice(0, maxTree);
    const stack = detectStack(root);

    const out: string[] = [];
    out.push(`# Repo @ ${root}`);
    out.push(`Detected: ${stack.types.join(', ') || 'unknown'}`);
    if (stack.packageManager) out.push(`Package manager: ${stack.packageManager}`);
    if (stack.runtime) out.push(`Runtime: ${stack.runtime}`);
    if (stack.entry) out.push(`Entry: ${stack.entry}`);
    if (Object.keys(stack.scripts).length > 0) {
      out.push('Scripts:');
      for (const [k, v] of Object.entries(stack.scripts)) {
        out.push(`  - ${k}: ${v}`);
      }
    }

    // README excerpt
    const readmeCandidates = ['README.md', 'README.MD', 'Readme.md', 'readme.md', 'README.rst', 'README.txt', 'README'];
    for (const r of readmeCandidates) {
      const p = join(root, r);
      if (existsSync(p)) {
        try {
          const txt = readFileSync(p, 'utf-8').slice(0, 2500);
          out.push('');
          out.push(`--- ${r} (first 2500 chars) ---`);
          out.push(txt);
        } catch { /* ignore */ }
        break;
      }
    }

    // Config files of interest — include short excerpts
    const configs = ['package.json', 'bun.lock', 'tsconfig.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'Dockerfile', 'docker-compose.yml', '.env.example'];
    for (const c of configs) {
      const p = join(root, c);
      if (existsSync(p)) {
        try {
          const txt = readFileSync(p, 'utf-8').slice(0, 800);
          out.push('');
          out.push(`--- ${c} (first 800 chars) ---`);
          out.push(txt);
        } catch { /* ignore */ }
      }
    }

    out.push('');
    out.push(`--- Tree (first ${tree.length} entries) ---`);
    out.push(tree.join('\n'));

    return out.join('\n');
  },
};

export const detectProjectTypeTool: ToolDefinition = {
  name: 'detect_project_type',
  description:
    'Quickly detect what kind of project lives at a path (node, bun, python, rust, go, docker, ...). Returns a JSON summary including the package manager, runtime, entry point, and npm scripts if any.',
  category: 'project',
  parameters: {
    path: {
      type: 'string',
      description: 'Absolute or relative (to projects root) path to the project.',
      required: true,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;
    const raw = String(params.path || '').trim();
    const base = raw.startsWith('/') || /^[a-zA-Z]:\\/.test(raw) ? raw : join(projectsRoot(), raw);
    const root = resolve(base);
    if (!existsSync(root)) return `Error: path not found: ${root}`;
    const stack = detectStack(root);
    return JSON.stringify({ path: root, ...stack }, null, 2);
  },
};

export const installDependenciesTool: ToolDefinition = {
  name: 'install_dependencies',
  description:
    'Install project dependencies automatically using the right package manager for the detected stack (bun / npm / pnpm / yarn / pip / poetry / cargo / go). Use this after git_clone or read_repo.',
  category: 'project',
  parameters: {
    path: {
      type: 'string',
      description: 'Absolute or relative (to projects root) path to the project root.',
      required: true,
    },
    manager: {
      type: 'string',
      description: 'Force a specific package manager (optional). One of: bun, npm, pnpm, yarn, pip, poetry, uv, cargo, go, bundler, composer.',
      required: false,
    },
    timeout_ms: {
      type: 'number',
      description: 'Max time to wait in ms (default 900000 = 15 minutes).',
      required: false,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;
    const raw = String(params.path || '').trim();
    const base = raw.startsWith('/') || /^[a-zA-Z]:\\/.test(raw) ? raw : join(projectsRoot(), raw);
    const root = resolve(base);
    if (!existsSync(root)) return `Error: path not found: ${root}`;

    const stack = detectStack(root);
    const manager = (String(params.manager || '').trim() || stack.packageManager || '').toLowerCase();
    const timeout = Number(params.timeout_ms) || 900_000;

    if (!manager) {
      return `Could not detect a package manager at ${root}. Detected types: ${stack.types.join(', ') || 'none'}.`;
    }

    const cmd = (() => {
      switch (manager) {
        case 'bun': return 'bun install';
        case 'pnpm': return 'pnpm install';
        case 'yarn': return 'yarn install';
        case 'npm': return 'npm install';
        case 'pip': return 'python -m pip install -r requirements.txt';
        case 'poetry': return 'poetry install';
        case 'pipenv': return 'pipenv install';
        case 'uv': return 'uv sync';
        case 'cargo': return 'cargo fetch';
        case 'go': return 'go mod download';
        case 'bundler': return 'bundle install';
        case 'composer': return 'composer install';
        default: return null;
      }
    })();

    if (!cmd) return `Unknown package manager '${manager}'.`;

    const res = sh(cmd, root, timeout);
    const tail = (s: string) => (s.length > 4000 ? '...' + s.slice(-4000) : s);
    if (res.exitCode !== 0) {
      return [
        `install_dependencies FAILED using ${manager} (exit ${res.exitCode}) in ${root}`,
        res.stdout ? `--- stdout (tail) ---\n${tail(res.stdout)}` : '',
        res.stderr ? `--- stderr (tail) ---\n${tail(res.stderr)}` : '',
      ].filter(Boolean).join('\n');
    }
    return [
      `install_dependencies OK using ${manager} in ${root}`,
      res.stdout ? `--- stdout (tail) ---\n${tail(res.stdout)}` : '(no output)',
    ].join('\n');
  },
};

/**
 * In-memory registry of background project processes the agent started,
 * so run_project / stop_project can manage them.
 */
type RunningProc = {
  id: string;
  command: string;
  cwd: string;
  pid: number;
  startedAt: number;
  logBuf: string[];
};
const runningProcs: Map<string, RunningProc> = new Map();

function registerProc(id: string, command: string, cwd: string, child: ReturnType<typeof spawn>): RunningProc {
  const proc: RunningProc = { id, command, cwd, pid: child.pid || -1, startedAt: Date.now(), logBuf: [] };
  runningProcs.set(id, proc);
  const pushLine = (s: string) => {
    proc.logBuf.push(s);
    if (proc.logBuf.length > 400) proc.logBuf.splice(0, proc.logBuf.length - 400);
  };
  child.stdout?.on('data', (b: Buffer) => pushLine(b.toString()));
  child.stderr?.on('data', (b: Buffer) => pushLine(`[stderr] ${b.toString()}`));
  child.on('exit', (code) => pushLine(`[process exited with code ${code}]`));
  return proc;
}

export const runProjectTool: ToolDefinition = {
  name: 'run_project',
  description:
    'Start a project (dev / start / test / custom command) as a background process and return its handle. Use run_project_logs to tail output, stop_project to kill it. Prefer this over raw run_command for long-running servers so the agent loop is not blocked.',
  category: 'project',
  parameters: {
    path: {
      type: 'string',
      description: 'Absolute or relative (to projects root) path to the project.',
      required: true,
    },
    script: {
      type: 'string',
      description: 'Which npm-style script to run (e.g. "start", "dev", "test"). If omitted, attempts to auto-pick (start > dev > serve).',
      required: false,
    },
    command: {
      type: 'string',
      description: 'Explicit shell command to run instead of an npm script (optional).',
      required: false,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;
    const raw = String(params.path || '').trim();
    const base = raw.startsWith('/') || /^[a-zA-Z]:\\/.test(raw) ? raw : join(projectsRoot(), raw);
    const root = resolve(base);
    if (!existsSync(root)) return `Error: path not found: ${root}`;

    const stack = detectStack(root);
    let cmd = String(params.command || '').trim();

    if (!cmd) {
      const script = String(params.script || '').trim();
      if (script && stack.scripts[script]) {
        cmd = `${stack.packageManager === 'bun' ? 'bun run' : (stack.packageManager || 'npm') + ' run'} ${script}`;
      } else {
        // Auto-pick
        const pick = ['start', 'dev', 'serve'].find(s => stack.scripts[s]);
        if (pick) {
          const pm = stack.packageManager === 'bun' ? 'bun run' : (stack.packageManager || 'npm') + ' run';
          cmd = `${pm} ${pick}`;
        } else if (stack.entry) {
          cmd = stack.runtime === 'bun' ? `bun ${stack.entry}` : `node ${stack.entry}`;
        } else if (stack.types.includes('python')) {
          cmd = existsSync(join(root, 'main.py')) ? 'python main.py' : 'python -m app';
        } else if (stack.types.includes('rust')) {
          cmd = 'cargo run';
        } else if (stack.types.includes('go')) {
          cmd = 'go run .';
        } else {
          return `Could not determine how to run the project. Available scripts: ${Object.keys(stack.scripts).join(', ') || '(none)'}`;
        }
      }
    }

    const id = `${basename(root)}_${Date.now().toString(36)}`;
    const child = spawn(cmd, { cwd: root, shell: true, detached: false });
    const proc = registerProc(id, cmd, root, child);

    return JSON.stringify({
      id,
      pid: proc.pid,
      command: cmd,
      cwd: root,
      note: 'Started in background. Use run_project_logs to tail output or stop_project to terminate.',
    }, null, 2);
  },
};

export const runProjectLogsTool: ToolDefinition = {
  name: 'run_project_logs',
  description: 'Return the latest buffered output lines from a background project started via run_project.',
  category: 'project',
  parameters: {
    id: { type: 'string', description: 'Process id returned by run_project.', required: true },
    tail: { type: 'number', description: 'Number of trailing lines to return (default 80).', required: false },
  },
  execute: async (params) => {
    const id = String(params.id || '');
    const tail = Number(params.tail) || 80;
    const proc = runningProcs.get(id);
    if (!proc) return `Error: no running process with id '${id}'.`;
    const lines = proc.logBuf.join('').split(/\r?\n/);
    return lines.slice(-tail).join('\n') || '(no output yet)';
  },
};

export const stopProjectTool: ToolDefinition = {
  name: 'stop_project',
  description: 'Terminate a background project started via run_project.',
  category: 'project',
  parameters: {
    id: { type: 'string', description: 'Process id returned by run_project.', required: true },
  },
  execute: async (params) => {
    const id = String(params.id || '');
    const proc = runningProcs.get(id);
    if (!proc) return `Error: no running process with id '${id}'.`;
    try {
      process.kill(proc.pid);
      runningProcs.delete(id);
      return `Stopped ${id} (pid ${proc.pid}).`;
    } catch (err) {
      return `Error stopping ${id}: ${err instanceof Error ? err.message : String(err)}`;
    }
  },
};

/**
 * A structured plan that the orchestrator can broadcast to the UI
 * and/or execute autonomously.
 */
export type ExecutionStep = {
  id: number;
  title: string;
  tool: string;
  arguments: Record<string, unknown>;
  why?: string;
};

export type ExecutionPlan = {
  goal: string;
  reasoning?: string;
  steps: ExecutionStep[];
  auto_execute?: boolean;
};

// In-memory store of the latest plan per-agent (keyed by a simple handle).
const plans: Map<string, ExecutionPlan> = new Map();

export function getPlan(handle: string): ExecutionPlan | undefined {
  return plans.get(handle);
}

export function setPlan(handle: string, plan: ExecutionPlan): void {
  plans.set(handle, plan);
}

export const createPlanTool: ToolDefinition = {
  name: 'create_plan',
  description:
    'Record a structured multi-step plan that can be executed autonomously. Use this when the user gives you a big-picture task (e.g. "clone this repo and get it running"). Emit an ordered list of concrete tool calls. If auto_execute=true and the autonomous mode is on, JARVIS will run the steps one after another and narrate progress. Otherwise the plan is presented for approval.',
  category: 'project',
  parameters: {
    goal: { type: 'string', description: 'One-sentence goal the plan is trying to achieve.', required: true },
    reasoning: { type: 'string', description: 'Brief rationale (1-3 sentences) for this approach.', required: false },
    steps: {
      type: 'array',
      description: 'Ordered list of { title, tool, arguments, why? } steps. "tool" must be the name of another registered tool and "arguments" its params.',
      required: true,
    },
    auto_execute: {
      type: 'boolean',
      description: 'If true, request that the orchestrator auto-executes the steps (subject to authority rules).',
      required: false,
    },
    handle: {
      type: 'string',
      description: 'Optional handle to store the plan under (default: "latest").',
      required: false,
    },
  },
  execute: async (params) => {
    const goal = String(params.goal || '').trim();
    if (!goal) return 'Error: goal is required.';
    const stepsRaw = Array.isArray(params.steps) ? (params.steps as any[]) : [];
    const steps: ExecutionStep[] = stepsRaw.map((s: any, i: number) => ({
      id: i + 1,
      title: String(s.title || s.name || `Step ${i + 1}`),
      tool: String(s.tool || ''),
      arguments: (s.arguments && typeof s.arguments === 'object') ? s.arguments : {},
      why: s.why ? String(s.why) : undefined,
    })).filter(s => s.tool.length > 0);

    if (steps.length === 0) return 'Error: at least one step with a valid "tool" is required.';

    const plan: ExecutionPlan = {
      goal,
      reasoning: params.reasoning ? String(params.reasoning) : undefined,
      steps,
      auto_execute: Boolean(params.auto_execute),
    };

    const handle = String(params.handle || 'latest');
    setPlan(handle, plan);

    // Render plan for the LLM / UI as a neat markdown block.
    // The HTML comment marker mirrors the `jarvis:document` pattern so the
    // orchestrator stream injector picks it up and the UI can render a plan card.
    const planJson = JSON.stringify({ handle, ...plan });
    const b64 = Buffer.from(planJson, 'utf-8').toString('base64');
    const marker = `<!-- jarvis:plan handle="${handle}" steps="${steps.length}" auto="${plan.auto_execute ? 1 : 0}" data="${b64}" -->`;

    const lines: string[] = [];
    lines.push(marker);
    lines.push('```jarvis-plan');
    lines.push(JSON.stringify({ handle, ...plan }, null, 2));
    lines.push('```');
    lines.push('');
    lines.push(`Plan "${goal}" recorded with ${steps.length} step${steps.length === 1 ? '' : 's'}` +
      (plan.auto_execute ? ' (auto_execute=true — will run now). Proceed to execute each step by invoking its tool with the provided arguments, in order.' : ' (awaiting go-ahead).'));
    return lines.join('\n');
  },
};

/**
 * search_code — grep inside a project repo with context, file-type filters,
 * and a clean LLM-friendly summary. Uses ripgrep if available, falls back to
 * the built-in `grep` so it works everywhere.
 */
export const searchCodeTool: ToolDefinition = {
  name: 'search_code',
  description:
    'Search for a text pattern (regex or literal) inside a local project repo. Returns matching file paths, line numbers, and surrounding context. Use this to understand how a codebase works before modifying it — e.g. "find all usages of fetchUser", "show me where the server is started", "list every TODO comment".',
  category: 'project',
  parameters: {
    path: {
      type: 'string',
      description: 'Absolute or relative (to projects root) path to the repo or directory to search.',
      required: true,
    },
    pattern: {
      type: 'string',
      description: 'Regular expression (or literal string) to search for.',
      required: true,
    },
    file_glob: {
      type: 'string',
      description: 'Glob pattern to restrict search to specific file types (e.g. "*.ts", "*.py", "*.{js,ts}"). Default: all text files.',
      required: false,
    },
    context_lines: {
      type: 'number',
      description: 'Lines of context to show around each match (default 2, max 10).',
      required: false,
    },
    case_sensitive: {
      type: 'boolean',
      description: 'If false (default), search is case-insensitive.',
      required: false,
    },
    max_matches: {
      type: 'number',
      description: 'Maximum number of match blocks to return (default 40, max 200).',
      required: false,
    },
    literal: {
      type: 'boolean',
      description: 'If true, treat pattern as a fixed literal string rather than a regex.',
      required: false,
    },
  },
  execute: async (params) => {
    if (isNoLocalTools()) return LOCAL_DISABLED_MSG;

    const raw = String(params.path || '').trim();
    if (!raw) return 'Error: path is required.';
    const base = raw.startsWith('/') || /^[a-zA-Z]:\\/.test(raw) ? raw : join(projectsRoot(), raw);
    const root = resolve(base);
    if (!existsSync(root)) return `Error: path not found: ${root}`;

    const pattern = String(params.pattern || '').trim();
    if (!pattern) return 'Error: pattern is required.';

    const ctxLines = Math.min(Number(params.context_lines) || 2, 10);
    const maxMatches = Math.min(Number(params.max_matches) || 40, 200);
    const caseSensitive = params.case_sensitive === true;
    const literalMode = params.literal === true;
    const fileGlob = String(params.file_glob || '').trim();

    // Build command — prefer ripgrep, fall back to grep
    const hasRg = (() => {
      try { execSync('rg --version', { stdio: 'ignore', timeout: 3000 }); return true; } catch { return false; }
    })();

    let cmd: string;
    if (hasRg) {
      const flags = [
        '--no-heading', '--line-number', `--context=${ctxLines}`,
        caseSensitive ? '' : '--ignore-case',
        literalMode ? '--fixed-strings' : '',
        fileGlob ? `--glob ${JSON.stringify(fileGlob)}` : '',
        '--max-count=1000',
        // skip binary + common junk dirs
        '--type-not=binary',
        '--glob=!node_modules',
        '--glob=!.git',
        '--glob=!dist',
        '--glob=!build',
        '--glob=!.next',
        '--glob=!target',
        '--glob=!__pycache__',
      ].filter(Boolean).join(' ');
      cmd = `rg ${flags} ${JSON.stringify(pattern)} ${JSON.stringify(root)}`;
    } else {
      const flags = [
        '-rn',
        '--include=' + (fileGlob || '*'),
        caseSensitive ? '' : '-i',
        literalMode ? '-F' : '',
        `--context=${ctxLines}`,
        '--exclude-dir=node_modules',
        '--exclude-dir=.git',
        '--exclude-dir=dist',
        '--exclude-dir=build',
      ].filter(Boolean).join(' ');
      cmd = `grep ${flags} ${JSON.stringify(pattern)} ${JSON.stringify(root)}`;
    }

    const res = sh(cmd, root, 30_000);

    // grep / rg return exit 1 when no matches — that's fine
    const raw_out = (res.stdout || '').trim();
    if (!raw_out) {
      return `No matches found for ${JSON.stringify(pattern)} in ${root}` +
        (fileGlob ? ` (filter: ${fileGlob})` : '') + '.';
    }

    // Chunk by separator line ("--") and cap at maxMatches blocks
    const blocks = raw_out.split(/^--$/m).map(b => b.trim()).filter(Boolean);
    const capped = blocks.slice(0, maxMatches);
    const truncated = blocks.length > maxMatches;

    const lines: string[] = [
      `Search: ${JSON.stringify(pattern)} in ${root}` + (fileGlob ? ` [${fileGlob}]` : ''),
      `Found ${blocks.length} match block${blocks.length === 1 ? '' : 's'}${truncated ? ` (showing first ${maxMatches})` : ''}:`,
      '',
    ];

    for (let i = 0; i < capped.length; i++) {
      lines.push(`--- Match ${i + 1} ---`);
      lines.push(capped[i]!);
      lines.push('');
    }

    if (truncated) {
      lines.push(`... (${blocks.length - maxMatches} more blocks omitted — narrow the pattern or use file_glob to focus)`);
    }

    // Cap total output size so we don't blow LLM context
    const out = lines.join('\n');
    if (out.length > 8000) {
      return out.slice(0, 8000) + `\n... (output truncated at 8 000 chars — ${blocks.length} total blocks)`;
    }
    return out;
  },
};

/**
 * Deterministic plan executor. Walks the stored ExecutionPlan step-by-step,
 * dispatches each step through the live ToolRegistry, and returns a narrated
 * transcript with per-step success/failure + timings.
 *
 * The orchestrator does NOT need to call the tools itself — one call to
 * execute_plan runs the whole recipe. This is the "autopilot" lever that
 * turns create_plan from a sketch into a finished task.
 */

export type PlanExecutorDeps = {
  toolRegistry: ToolRegistry;
  maxStepsPerPlan?: number;
};

let planExecutorDeps: PlanExecutorDeps | null = null;

export function setPlanExecutorDeps(deps: PlanExecutorDeps): void {
  planExecutorDeps = deps;
}

function trimOutput(text: string, max = 1500): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + `\n... (truncated ${text.length - max} chars)`;
}

function stringifyStepResult(res: unknown): string {
  if (res == null) return '(no output)';
  if (typeof res === 'string') return res;
  try { return JSON.stringify(res, null, 2); } catch { return String(res); }
}

export const executePlanTool: ToolDefinition = {
  name: 'execute_plan',
  description:
    'Autonomously execute a previously recorded plan (via create_plan) step by step, dispatching each step through the real tool registry. Returns a narrated transcript. Use this once a plan is approved or when create_plan was called with auto_execute=true — it\'s the "press go" button on the plan.',
  category: 'project',
  parameters: {
    handle: {
      type: 'string',
      description: 'Plan handle to execute. Defaults to "latest" (the most recently recorded plan).',
      required: false,
    },
    stop_on_error: {
      type: 'boolean',
      description: 'If true (default), abort as soon as any step fails. If false, continue through subsequent steps.',
      required: false,
    },
  },
  execute: async (params) => {
    if (!planExecutorDeps) {
      return 'Error: execute_plan is not wired up — no ToolRegistry available. (Daemon boot issue — check agent-service.)';
    }
    const handle = String(params.handle || 'latest');
    const plan = getPlan(handle);
    if (!plan) return `Error: no plan found for handle '${handle}'. Record one with create_plan first.`;

    const stopOnError = params.stop_on_error === undefined ? true : Boolean(params.stop_on_error);
    const maxSteps = planExecutorDeps.maxStepsPerPlan ?? 25;

    const steps = plan.steps.slice(0, maxSteps);
    const truncated = plan.steps.length > steps.length;

    const out: string[] = [];
    out.push(`# Executing plan "${plan.goal}" (handle=${handle}, ${steps.length} step${steps.length === 1 ? '' : 's'})`);
    if (plan.reasoning) out.push(`Reasoning: ${plan.reasoning}`);
    if (truncated) out.push(`(Only first ${maxSteps} of ${plan.steps.length} steps will run — raise max_steps_per_plan in config to go further.)`);
    out.push('');

    let okCount = 0;
    let failCount = 0;
    const started = Date.now();

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const label = `Step ${i + 1}/${steps.length}: ${step.title}  (${step.tool})`;
      out.push(`▶ ${label}`);
      if (step.why) out.push(`  · why: ${step.why}`);

      const t0 = Date.now();
      try {
        const res = await planExecutorDeps.toolRegistry.execute(step.tool, step.arguments || {});
        const elapsed = Date.now() - t0;
        const resText = stringifyStepResult(res);
        const looksLikeError = /^error\b/i.test(resText.trim()) || /\bfailed\b/i.test(resText.slice(0, 200));
        if (looksLikeError) {
          failCount++;
          out.push(`  ✗ (${elapsed}ms) ${trimOutput(resText, 1200)}`);
          if (stopOnError) {
            out.push('');
            out.push(`Aborted after step ${i + 1} (stop_on_error=true).`);
            break;
          }
        } else {
          okCount++;
          out.push(`  ✓ (${elapsed}ms) ${trimOutput(resText, 1000)}`);
        }
      } catch (err) {
        failCount++;
        const elapsed = Date.now() - t0;
        const msg = err instanceof Error ? err.message : String(err);
        out.push(`  ✗ (${elapsed}ms) Exception: ${msg}`);
        if (stopOnError) {
          out.push('');
          out.push(`Aborted after step ${i + 1} (stop_on_error=true).`);
          break;
        }
      }
      out.push('');
    }

    const totalMs = Date.now() - started;
    out.push('');
    out.push(`--- Plan finished: ${okCount} ok, ${failCount} failed in ${totalMs}ms ---`);
    return out.join('\n');
  },
};

export const PROJECT_TOOLS: ToolDefinition[] = [
  gitCloneTool,
  readRepoTool,
  detectProjectTypeTool,
  installDependenciesTool,
  runProjectTool,
  runProjectLogsTool,
  stopProjectTool,
  createPlanTool,
  executePlanTool,
  searchCodeTool,
];
