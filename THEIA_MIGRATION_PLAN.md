# JARVIS → Eclipse Theia Migration Plan

**Owner:** Gowtham
**Target:** Personal-use JARVIS IDE built on Eclipse Theia, consuming the existing Bun daemon over WS + REST.
**Status:** Planning
**Last updated:** 2026-04-21

---

## 1. Executive Summary

Replace the custom React dashboard UI (served by `Bun.serve` at `http://localhost:PORT`) with an Eclipse Theia–based IDE. The existing JARVIS daemon stays exactly where it is — Theia becomes a sophisticated WebSocket/REST client that exposes the agent through native IDE surfaces (editor, explorer, terminal, command palette).

**What we keep:** the Bun daemon, `ws-service.ts`, `agent-service.ts`, terminal service, workspace REST endpoints, vault DB, all tool / role / authority code.

**What we drop (eventually):** `ui/src/components/workspace/*`, `ui/src/pages/WorkspacePage.tsx`, custom file tree / file editor / terminal panel components.

**What we build:** a Theia workspace with three custom extensions (`jarvis-core`, `jarvis-chat`, `jarvis-activity`) plus a `browser-app` for fast dev and an `electron-app` for packaging.

---

## 2. Current vs. Target Architecture

### Current

```
 ┌──────────────────────────────┐
 │   Browser @ localhost:PORT   │
 │  (React dashboard bundle)    │
 └──────────────┬───────────────┘
                │  HTTP + WS
 ┌──────────────▼───────────────┐
 │        Bun Daemon            │
 │  ├─ WSService (chat, term)   │
 │  ├─ AgentService             │
 │  ├─ API routes               │
 │  └─ SQLite Vault             │
 └──────────────────────────────┘
```

### Target

```
 ┌──────────────────────────────────────────┐
 │          Theia Electron App              │
 │  ┌──────────────┐  ┌──────────────────┐ │
 │  │ Native:      │  │ JARVIS extensions│ │
 │  │  Explorer    │  │  - jarvis-chat   │ │
 │  │  Editor      │  │  - jarvis-activity│ │
 │  │  Terminal    │  │  - jarvis-core   │ │
 │  │  Git         │  │    (WS client)   │ │
 │  │  Palette     │  └──────────┬───────┘ │
 │  └──────────────┘             │         │
 └───────────────────────────────┼─────────┘
                                 │  WS + REST
 ┌───────────────────────────────▼──────────┐
 │          Bun Daemon (unchanged)          │
 └──────────────────────────────────────────┘
```

---

## 3. Prerequisites (Windows)

- [ ] Node.js 18.x LTS (Theia currently supports 18 and 20; pick 18 for stability)
- [ ] Python 3.11 (required by node-gyp for native deps)
- [ ] Visual Studio Build Tools 2022 with **Desktop development with C++** workload
- [ ] Yarn 1.x (classic, **not** Yarn 2+ — Theia requires classic)
- [ ] Git, Git LFS
- [ ] Windows Terminal or modern PowerShell (for nicer dev loop)
- [ ] Keep Bun installed — daemon still uses it

Environment verification:

```powershell
node --version      # v18.x
python --version    # 3.11.x
yarn --version      # 1.22.x  (NOT 3.x or 4.x)
bun --version       # unchanged
```

---

## 4. Project Layout

Create a **new sibling repo** (not inside `Antigravity_Jarvis`) to keep Bun and Theia toolchains from fighting over `node_modules`:

```
F:\AI_Projects\
├── Antigravity_Jarvis\        # existing — daemon + legacy UI
│   └── src\daemon\            # Bun daemon, untouched
└── Jarvis_IDE\                # NEW — Theia workspace
    ├── package.json           # yarn workspaces root
    ├── lerna.json             # optional; manages extension versions
    ├── tsconfig.json
    ├── theia-extensions\
    │   ├── jarvis-core\       # WS client, DI services, shared types
    │   ├── jarvis-chat\       # chat pane widget
    │   └── jarvis-activity\   # activity log TreeView
    ├── browser-app\           # fast dev bundle
    └── electron-app\          # production packaging
```

---

## 5. Phased Implementation

Progress convention: `[ ]` open, `[~]` in progress, `[x]` done.

### Phase 0 — Environment bootstrap *(est. 0.5 day)*

- [ ] Install Node 18.x via `nvm-windows` or installer
- [ ] Install Python 3.11 and put it on PATH
- [ ] Install Visual Studio Build Tools 2022 with C++ workload
- [ ] `npm install -g yarn@1.22.22`
- [ ] Verify `yarn --version` prints `1.x`
- [ ] Clone / scaffold `F:\AI_Projects\Jarvis_IDE`

**Success criteria:** every command in §3 prints the expected version.

---

### Phase 1 — Vanilla Theia running *(est. 1 day)*

Goal: prove a stock Theia browser app builds and launches on this machine before touching anything JARVIS-specific.

- [ ] `mkdir Jarvis_IDE && cd Jarvis_IDE`
- [ ] Create root `package.json` with yarn workspaces (see §7.1)
- [ ] Create `browser-app/package.json` pulling `@theia/core`, `@theia/editor`, `@theia/filesystem`, `@theia/workspace`, `@theia/terminal`, `@theia/monaco`, `@theia/navigator`, `@theia/messages`, `@theia/markers`, `@theia/preferences`, `@theia/process`, `@theia/file-search`, `@theia/git`, `@theia/output`
- [ ] Run `yarn` at root (expect 5–10 min first install)
- [ ] `yarn browser build`
- [ ] `yarn browser start` → open `http://localhost:3000`
- [ ] Verify: open a folder, edit a file, open a terminal, run `git status`

**Success criteria:** Theia launches, native terminal works, file open/save works. No JARVIS features yet.

**Common failures & fixes:**
- `node-gyp` fails on native deps → verify Python + VS Build Tools, delete `node_modules`, retry
- Yarn hangs on `@theia/cli` postinstall → switch Yarn to `--network-timeout 600000`
- Port 3000 already in use → set `yarn browser start --port 3001`

---

### Phase 2 — `jarvis-core` extension: WS client + services *(est. 1–2 days)*

Goal: a DI-injectable `JarvisWsService` that any other extension can consume, connected to the existing Bun daemon.

- [ ] Scaffold `theia-extensions/jarvis-core/` (package.json, tsconfig, src/browser, src/common)
- [ ] Port from `ui/src/hooks/useWebSocket.ts`:
  - [ ] `ChatMessage`, `ToolCall`, `SubAgentEvent`, `AgentActivityEvent`, `TerminalEvent`, `TaskEvent`, `SystemNotice` types → `src/common/types.ts`
  - [ ] WS connect + reconnect logic → `src/browser/jarvis-ws-service.ts` as an `@injectable()` class
  - [ ] Message parser (`handleMessage`) identical semantics
- [ ] Create Theia `FrontendModule` (`jarvis-core-frontend-module.ts`) binding `JarvisWsService` as singleton
- [ ] Expose RxJS observables (or Theia's built-in `Emitter<T>`) for:
  - `onMessage`, `onToolCall`, `onTerminalEvent`, `onTaskEvent`, `onNotice`
- [ ] Configuration: read daemon URL from Theia preferences (`jarvis.daemon.url`, default `ws://localhost:PORT`)
- [ ] Add extension to `browser-app/package.json` dependencies + frontend modules list
- [ ] `yarn && yarn browser start` → verify WS connects on page load (check DevTools Network → WS frames)

**Success criteria:** DevTools shows WS handshake to daemon; sending a message via the old dashboard in a separate tab causes the extension to log the stream (temporary `console.log` in the service).

---

### Phase 3 — `jarvis-chat` extension: chat pane widget *(est. 3–4 days)*

Goal: JARVIS chat lives in the Theia left sidebar, renders streaming responses, and posts user messages to the daemon.

- [ ] Scaffold `theia-extensions/jarvis-chat/`
- [ ] Define `JarvisChatWidget extends ReactWidget` with:
  - `id = 'jarvis.chat'`
  - title, icon, options (area: 'left', rank: 100)
- [ ] Register a `WidgetFactory` and a `FrontendApplicationContribution` to add the widget to the shell on startup
- [ ] Port React components from `Antigravity_Jarvis/ui/src/components/chat/`:
  - [ ] `MessageList.tsx` (check React version compat — Theia uses 18)
  - [ ] `ChatInput.tsx` (drop voice props for now; phase 9)
  - [ ] Message streaming, tool call pill rendering
- [ ] Wire `JarvisWsService` into the widget via `@inject`
- [ ] Command: `jarvis.chat.toggle` with default keybinding (e.g. `Ctrl+Shift+J`)
- [ ] View contribution so the chat icon shows in the Activity Bar
- [ ] Persist the last-open conversation ID in Theia preferences

**Success criteria:** open Theia → click JARVIS icon in left bar → chat pane renders → send a message → streamed response appears with tool-call pills. Matches current dashboard chat fidelity.

---

### Phase 4 — Workspace binding *(est. 1–2 days)*

Goal: the Theia-open folder becomes the conversation's `project_dir` automatically — no UI to paste paths.

- [ ] Listen to `WorkspaceService.onWorkspaceChanged`
- [ ] When workspace opens:
  - Resolve current active conversation (or create one named after the folder)
  - PATCH `/api/vault/conversations/{id}` with `metadata.project_dir = <workspace root>`
  - Post a system message in the chat: "Bound chat to {folder}"
- [ ] Command: `jarvis.workspace.bindCurrent` (re-bind if conversation changed)
- [ ] Command: `jarvis.conversation.new` (create + auto-bind)
- [ ] Command: `jarvis.conversation.switch` (quickpick over `/api/vault/conversations`)
- [ ] Status bar item: shows active conversation name + bound folder, click to switch

**Success criteria:** open a folder in Theia → send "create hello.txt" to JARVIS → file lands in the open folder → Theia Explorer shows it within ~1s (native file watcher).

---

### Phase 5 — `jarvis-activity` extension: live tool-call feed *(est. 2 days)*

Goal: a TreeView in the sidebar (or an OutputChannel — pick one) shows every tool call, sub-agent event, and terminal lifecycle event live, identical to the `ActivityLog.tsx` we built on the dashboard.

- [ ] Scaffold `theia-extensions/jarvis-activity/`
- [ ] Decide: **TreeView** (Theia-native feel) or **Webview** (reuse `ActivityLog.tsx` 1:1). Default: TreeView.
- [ ] For TreeView:
  - [ ] `JarvisActivityTree` extends `TreeImpl`, subscribe to `JarvisWsService.onToolCall` / `onAgentActivity` / `onTerminalEvent`
  - [ ] Render items with icons (matching current ActivityLog mapping)
  - [ ] Rolling buffer of 200 items
  - [ ] "Clear" and "Scroll to newest" toolbar actions
- [ ] Mirror same events into an `OutputChannel` ("JARVIS Activity") for grep-friendly log

**Success criteria:** while JARVIS runs a multi-step task, every tool call shows up in the tree within ~100ms, with timestamps and status (running / done / error).

---

### Phase 6 — Terminal integration *(est. 2 days)*

Goal: when the agent calls `run_command`, the output appears in a **native Theia terminal** (real PTY, colors, resizable), not in a custom pane.

Two modes, pick one:

**Mode A — proxy daemon's existing streaming exec:**
- [ ] Extension creates a `PseudoTerminal` adapter that forwards daemon's `terminal_out` events to a Theia terminal's `onDidWriteData` emitter
- [ ] User input in the Theia terminal → `terminal_input` WS message back to daemon
- [ ] Exit event → close the terminal tab

**Mode B — use native Theia terminal directly:**
- [ ] Agent's `run_command` remains daemon-side for agent-initiated commands
- [ ] Add a `jarvis.terminal.runHere` command that opens a Theia terminal scoped to `project_dir` — for user-driven work
- [ ] Drop the custom terminal WS protocol over time

**Recommended:** Mode A initially (no daemon changes), migrate to Mode B for user-typed commands later.

- [ ] Pick mode, implement
- [ ] `jarvis.terminal.openForConversation` command
- [ ] Auto-open terminal tab first time agent runs a command in a conversation

**Success criteria:** agent runs `npm install` → real Theia terminal tab opens → colored output streams, Ctrl+C works, resizing reflows.

---

### Phase 7 — Retire custom Workspace UI *(est. 0.5 day)*

Once Phases 2–6 reach parity:

- [ ] Stop linking `WorkspacePage.tsx` from the dashboard sidebar
- [ ] Keep the dashboard build for the non-editor pages (Dashboard, Goals, Workflows, Sites, etc.)
- [ ] Dashboard remains reachable at `http://localhost:PORT` in a regular browser
- [ ] Document: "Use Jarvis_IDE for coding work; use the dashboard tab for goals/workflows/sites."
- [ ] Do NOT delete the workspace files yet — keep them around for one release in case of regression

---

### Phase 8 — Secondary panels (optional, incremental) *(est. 1 day each)*

Ported one at a time, only if/when you miss them inside Theia:

- [ ] **Tasks panel** — TreeView bound to `/api/vault/tasks` + `task_event` WS messages
- [ ] **Goals panel** — TreeView or webview
- [ ] **Workflows panel** — webview (keep current React page)
- [ ] **Authority / Agents panels** — webview (heavy UI, not worth porting natively)
- [ ] **Settings panel** — webview pointing at dashboard settings; or Theia native preferences

Rule of thumb: TreeView for lists of items that stream, Webview for dense React pages that already work.

---

### Phase 9 — Voice (optional) *(est. 2–3 days)*

Reimplement "Hey JARVIS" + TTS inside the chat widget.

- [ ] Move web audio wake-word logic from `ui/src/hooks/useVoice.ts` into a Theia frontend service
- [ ] Theia webviews can access `navigator.mediaDevices` directly (same-origin) — no extra permissions dance unless in Electron sandbox
- [ ] For Electron build: enable `media` permission in `browserWindow` config
- [ ] Status bar item: mic on/off; pulse while listening
- [ ] TTS binary WS frames → `<audio>` element in the chat widget

**Known gotcha:** Electron sandbox mode disables microphone by default; set `nodeIntegration: false, contextIsolation: true, sandbox: false` on the main window, or grant via `session.setPermissionRequestHandler`.

---

### Phase 10 — Electron packaging *(est. 1–2 days)*

Ship a standalone `Jarvis_IDE.exe` for personal use.

- [ ] Add `electron-app/` with `@theia/electron` dependencies
- [ ] Configure `electron-builder` for Windows x64 installer (nsis) + portable zip
- [ ] Decide daemon launch strategy:
  - **(a) Separate:** user starts `bun run start` in a terminal, then launches Jarvis_IDE
  - **(b) Child process:** Electron main spawns the Bun daemon on startup, kills it on exit
  - Recommended for personal use: **(b)**, with a "Daemon disconnected" toast + auto-retry
- [ ] Pin the daemon port in config so the extension knows where to connect
- [ ] Health check before showing chat pane; grey it out while daemon warms up
- [ ] `yarn electron package` → confirm installer runs end-to-end on a clean VM (or second machine if you have one)

---

### Phase 11 — Branding *(est. 0.5 day, any time after Phase 1)*

- [ ] Custom app name / icon / splash in `electron-app/package.json` + `electron-builder` config
- [ ] Custom color theme (`.theme.json`) — iron-man palette if feeling fancy
- [ ] Default layout: chat pane pinned open on first launch
- [ ] About dialog: "JARVIS IDE — personal build"

---

## 6. Risks & Mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Native module compile fails on Windows | High | Phase 0 is dedicated to this; expect one afternoon of pain |
| Theia extension API drift between versions | Medium | Pin Theia version in root package.json; don't auto-upgrade |
| React version mismatch breaks ported components | Medium | Phase 3 check: Theia ships React 18; current UI should match |
| WS reconnect loop on daemon restart | Low | Existing useWebSocket already handles it; port the logic |
| Electron + Bun coexistence (Phase 10 mode b) | Medium | Child-process supervisor with exponential backoff; log daemon stderr to file |
| Voice permission prompts in Electron | Low | Documented in Phase 9; one-line config fix |
| Upstream Theia makes breaking changes | Low | Personal fork; upgrade on your schedule |

---

## 7. Reference snippets

### 7.1 Root `package.json` skeleton

```json
{
  "private": true,
  "workspaces": [
    "theia-extensions/*",
    "browser-app",
    "electron-app"
  ],
  "scripts": {
    "browser": "yarn --cwd browser-app",
    "electron": "yarn --cwd electron-app",
    "build": "yarn build:extensions && yarn browser build",
    "build:extensions": "lerna run build"
  },
  "devDependencies": {
    "lerna": "^7.0.0",
    "typescript": "~5.3.0"
  }
}
```

### 7.2 Minimal extension `package.json`

```json
{
  "name": "jarvis-core",
  "version": "0.1.0",
  "theiaExtensions": [
    { "frontend": "lib/browser/jarvis-core-frontend-module" }
  ],
  "dependencies": {
    "@theia/core": "1.47.0"
  }
}
```

### 7.3 Daemon config change required

None for Phase 1–6. The existing WS + REST endpoints are consumed as-is.

Optional Phase 10: add a `--port` flag + JSON health endpoint if not already present, so Electron main can wait for readiness.

---

## 8. Timeline (sequential, one person)

| Week | Phases | Outcome |
|---|---|---|
| 1 | 0 → 1 → 2 | Theia runs; WS connects to daemon |
| 2 | 3 → 4 | Chat pane + workspace binding working |
| 3 | 5 → 6 → 7 | Activity feed, native terminal, custom UI retired |
| 4 | 8 (partial) → 10 | Pick 1–2 panels to port, package as Electron |
| 5+ | 9, 11, rest of 8 | Voice, branding, remaining panels |

**MVP (phases 0–4):** ~2 weeks.
**Feature parity with current dashboard Workspace:** ~3 weeks.
**Shippable-feeling personal IDE:** ~5 weeks.

---

## 9. Definition of Done

- [ ] `Jarvis_IDE.exe` launches on Windows without manually starting the daemon
- [ ] Opening a folder auto-binds the active conversation to it
- [ ] Chat pane shows streaming responses with tool-call pills
- [ ] Every tool call is visible live in the Activity sidebar
- [ ] Agent-run commands appear in a real Theia terminal
- [ ] File writes by the agent appear in the native Explorer + editor within 1s
- [ ] Reconnects automatically when the daemon restarts
- [ ] At least the Tasks panel survived the port (optional panels can wait)
- [ ] Dashboard at `http://localhost:PORT` still works for the pages that weren't ported

---

## 10. Out of scope (for now)

- Distributing the build to anyone else
- Open VSX marketplace integration (personal use doesn't need third-party extensions)
- Remote dev / SSH host mode (Theia supports it; revisit later)
- Mobile / tablet access via Theia browser mode (possible but not needed day 1)
- Replacing the daemon's Bun runtime with Node
- Porting the `OfficePage` agent grid (keep in dashboard webview)

---

## 11. Open questions to decide before Phase 3

1. **Chat pane position:** left sidebar (like Explorer) or bottom panel (like Terminal)? Recommendation: left, top-most in activity bar.
2. **TreeView or Webview for Activity?** Default: TreeView. Reconsider only if custom styling becomes critical.
3. **Electron daemon launch:** separate process or child process? Default: child process with supervisor.
4. **Voice in v1?** Default: no — skip Phase 9 until the core IDE feels good.
5. **Keep the dashboard forever, or migrate everything to Theia?** Default: dashboard remains the "admin" surface indefinitely; don't force everything into Theia.
