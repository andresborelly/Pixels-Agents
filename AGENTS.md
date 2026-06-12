# AGENTS.md — Pixel Agents Development Guide

Fast ramp-up for agents working on this **Copilot-native** fork of Pixel Agents (RH multi-agent system). Claude Code provider removed; replaced with GitHub Copilot Chat Participants + MCP tools. Refer to `CLAUDE.md` for original architecture reference (some sections may be stale).

## Quick Commands

**Install & build:**
```bash
npm install
cd webview-ui && npm install && cd ..
npm run build
```

**Dev loop (watch mode):**
```bash
npm run watch          # watches extension + webview
npm run watch:esbuild # just extension code
npm run watch:tsc     # just typecheck
```

**Testing:**
```bash
npm test              # both webview + server
npm run test:server   # server tests only
npm run test:webview  # webview tests only
npm run e2e           # Playwright E2E on real VS Code
npm run e2e:debug     # with debugger
```

**Code quality:**
```bash
npm run lint          # eslint + webview lint
npm run lint:fix      # auto-fix issues
npm run format        # prettier all files
npm run format:check  # check without writing
npm run check-types   # tsc --noEmit
```

**Launch extension:**
- Press **F5** in VS Code to start Extension Development Host

## Repo Structure

```
adapters/vscode/                — VS Code-specific extension code (terminal, view provider, CopilotBridge, RhFolderWatcher)
core/src/                       — Framework-agnostic core (messaging, state, provider interfaces)
server/src/                     — Standalone HTTP server (WebSocket, health, CopilotProvider with RH agent definitions)
webview-ui/src/                 — React webview (game engine, UI, editor)
scripts/                        — Asset pipelines (import, detect, vision, export)
dist/                           — Build output (esbuild: extension, hooks; vite: webview)
```

## Multi-Package Architecture

**Three distinct TypeScript projects:**

1. **Extension** (`adapters/vscode + core/src`, root `tsconfig.json`)
   - Entry: `adapters/vscode/extension.ts` → `dist/extension.js`
   - Includes: VS Code API, `CopilotBridge` (Chat Participants), `RhFolderWatcher`
   - Shared core: `core/src/` (messaging schema, types, provider interfaces)

2. **Server** (`server/src/`, `server/tsconfig.json`)
   - Fastify HTTP server (WebSocket transport, health monitoring)
   - **CopilotProvider** (`server/src/providers/copilot/`) — RH multi-agent definitions, intent detection
   - Tests: `server/__tests__/` (Vitest)

3. **Webview** (`webview-ui/`, isolated `package.json`)
   - React + Vite (separate `node_modules`)
   - Game engine: sprites, characters, layout editor
   - Build: `npm run build:webview` → `dist/webview/`

## Build Pipeline

1. **AsyncAPI codegen** (`npm run asyncapi:generate`)
   - Reads `core/asyncapi.yaml` (message schema)
   - Generates TypeScript types → `core/src/messages.ts`

2. **Type check** (`npm run check-types`)
   - Root TypeScript: `adapters/vscode + core/src + server/src`
   - **Important**: `server/tsconfig.test.json` includes test files separately

3. **Lint** (`npm run lint`)
   - ESLint: `adapters/vscode`, `server`, `core`, `webview-ui`
   - **Constraints**: `noUnusedLocals`, `noUnusedParameters`, no enum, `import type` required

4. **esbuild** (Node script `esbuild.js`)
   - Extension → `dist/extension.js`
   - Hook script → `dist/hooks/claude-hook.js` (standalone CJS, shebang — legacy, kept for compat)
   - Copy assets → `dist/assets/`
   - **Not** a `npm run` target directly; called by `compile` / `package`

5. **Vite** (webview-ui)
   - Runs after esbuild
   - Output: `dist/webview/` (referenced by extension)

## Critical Architecture Facts

**One agent = one character = one Chat Participant.** Each GitHub Copilot Chat Participant (@LIA, @LIA-HV, @LIA-DISC, @SOPORTE-TI, @LOGIX) maps to exactly one webview character. No terminal spawning, no JSONL transcripts.

**Tracking model** (replaces Claude hooks/JSONL):
- **Chat Participants** deliver activity state (request start/end)
- **MCP tools** (Phase 4) provide real-time step tracking per tool call
- **RH folder watcher** monitors `~/.pixel-agents/rh/inbox/` for new documents

**Provider abstraction** in `core/src/provider.ts`:
- `HookProvider` — legacy (Claude Code hooks, kept for compat)
- `ChatProvider` — new: Copilot Chat Participants
- `CopilotProvider` in `server/src/providers/copilot/` implements `ChatProvider`

**Extension ↔ Webview protocol**: `postMessage` with typed schema (AsyncAPI). Key messages: `agentCreated`, `agentToolStart/Done/Clear`, `agentStatus`, `layoutLoaded`, `settingsLoaded`, etc.

**Three constants sources** (never inline):
- `adapters/vscode/constants.ts` — VS Code-specific (commands, keys, timing)
- `core/src/constants.ts` — Shared (timing, scanning intervals)
- `webview-ui/src/constants.ts` — Webview magic numbers (grid, animation, camera, zoom)

## Common Tasks

**Add a new extension command:**
1. Add to `package.json` `contributes.commands`
2. Register in `adapters/vscode/extension.ts` via `context.subscriptions.push(commands.registerCommand(...))`
3. Dispatch message to webview if needed (append message type to `core/asyncapi.yaml`)

**Add a new webview message type:**
1. Update `core/asyncapi.yaml` (AsyncAPI spec)
2. Run `npm run asyncapi:generate` → updates `core/src/messages.ts`
3. Implement handler in extension (send) + webview (receive)

**Modify asset pipeline:**
- Scripts: `scripts/0-*.ts` through `scripts/5-*.ts`
- Output: `webview-ui/public/assets/` (copied to `dist/assets/` by esbuild)
- Catalog: `scripts/5-export-assets.ts` generates `furniture-catalog.json`

**Test a single webview feature:**
- Run `npm run test:webview` (Node test runner in `webview-ui/test/`)
- Watch: `cd webview-ui && npm run test` (if available; check `webview-ui/package.json`)

**Test server Copilot integration:**
- `npm run test:server` in root
- Tests spawn real Claude Code processes and HTTP server (legacy); CopilotProvider tests use Vitest mocking

## TypeScript Constraints

- **No enum**: Use `as const` objects (checked via `erasableSyntaxOnly`)
- **`import type`**: Required for type-only imports (`verbatimModuleSyntax`)
- **Unused detection**: `noUnusedLocals` and `noUnusedParameters` enforced — dead code will fail typecheck

## Node Version

- `.nvmrc`: Node 22
- `npm` v10+ recommended (lockfile: `package-lock.json`)

## Key Gotchas

1. **WebviewViewProvider vs WebviewPanel**: This uses `WebviewViewProvider` (panel area, persistent) not `WebviewPanel` (floating). State must survive panel hide/show.

2. **Asset loading order**: Characters → Floor → Walls → Furniture → Layout. Loading must complete before webview renders. See `PixelAgentsViewProvider.ts` asset load sequence.

3. **fs.watch unreliable on Windows**: Extension always pairs `fs.watch` with polling backup (500ms). Critical for detecting RH inbox writes.

4. **Partial line buffering**: JSONL file reads carry unterminated lines to prevent corruption. `readNewLines` in `fileWatcher.ts`.

5. **300ms delay on tool done**: `agentToolDone` message is delayed to prevent React batching from hiding brief active states.

6. **Hooks vs heuristic toggle**: If hooks fail at startup, the extension silently falls back to polling. `hookDelivered` flag per agent. Heuristic scanners (1s main, 3s external, 30s stale) are skipped entirely when hooks are active.

7. **Character render order (Z-sort)**: Uses `y + TILE_SIZE/2 + 0.5` so same-row characters render in front of furniture at the same Y. Chair Z-sorting special-cased: non-back chairs vs back-facing chairs (see `characters.ts`).

8. **Colorize vs Adjust mode**: Floor tiles use Colorize (grayscale → HSL); furniture uses Adjust (original colors → HSL shift). Toggle is in editor UI but both modes use same `colorize.ts` module.

9. **External asset directories**: Loaded from config at startup + when added via Settings. Furniture IDs from external packs override bundled on collision. See `configPersistence.ts` and `addExternalAssetDirectory` message.

10. **Layout persistence**: `~/.pixel-agents/layout.json` is user-level (shared across VS Code windows + workspaces). Migration from old workspace state happens on first load. Default layout falls back to bundled `default-layout.json` or generated stub.

## Debugging

**Extension:**
- Launch via F5; breakpoints work in `adapters/vscode/` and `core/src/`
- Console: Output pane in Development Host

**Webview:**
- In VS Code: Right-click Pixel Agents panel → Inspect
- Browser DevTools opens; inspect React components or breakpoint in Sources

**Server:**
- Runs on localhost (default port discovery via `~/.pixel-agents/server.json`)
- Test via: `npm run test:server`

**JSONL inspection (legacy):**
- Agent transcripts at `~/.claude/projects/<hash>/<uuid>.jsonl`
- Tool output visible in webview's "Active Tools" (ToolOverlay)

## Integration with Copilot

- Extension registers `vscode.chat.createChatParticipant()` for each agent
- Chat Participants handle requests directly via `requestHandler` callback
- No terminal spawning or JSONL reading for Copilot agents
- **Phase 4** will add MCP tools for step-by-step tool tracking
- Legacy Claude Code integration still present in `HookProvider` for backward compat

## Character Sprite Mapping

The 5 bundled character sprites (`assets/characters/char_0.png` through `char_4.png`) are hard-mapped to the 5 RH agents via `characterPalette` in each `AgentDefinition`:

| Agent | Palette | Sprite |
|-------|---------|--------|
| LIA | 0 | `char_0.png` (blue) |
| LIA-HV | 1 | `char_1.png` (green) |
| LIA-DISC | 2 | `char_2.png` (red) |
| SOPORTE-TI | 3 | `char_3.png` (purple) |
| LOGIX | 4 | `char_4.png` (yellow) |

All 5 agents are auto-created on startup (in `PixelAgentsViewProvider.ensureRHAgents()`), so characters appear immediately in the webview panel without requiring any user action.

---

## Key Files (New / Changed)

| File | Purpose |
|------|---------|
| `core/src/provider.ts` | `ChatProvider` interface + `AgentDefinition` type (with `characterPalette`) |
| `server/src/providers/copilot/copilotProvider.ts` | 5 RH agent definitions, intent detection, tool formatting, palette mapping |
| `server/src/providers/copilot/constants.ts` | `COPILOT_AGENTS` map, RH directory constants |
| `server/src/providers/index.ts` | Exports `copilotProvider` (replaces `claudeProvider`) |
| `adapters/vscode/copilotBridge.ts` | Chat Participant registration, request handlers, webview wiring |
| `adapters/vscode/rhFolderWatcher.ts` | Inbox monitoring, new document detection |
| `adapters/vscode/agentManager.ts` | `launchCopilotAgent`, simplified `restoreAgents` |
| `adapters/vscode/PixelAgentsViewProvider.ts` | Bridge + watcher initialization, webview sender, auto-create agents |
| `webview-ui/src/hooks/useExtensionMessages.ts` | Uses `palette` from `agentCreated` message for fixed sprite assignment |

---

**For architectural deep-dives**, see `CLAUDE.md`. For contribution guidelines, see `CONTRIBUTING.md`. Refer to `package.json` scripts for exact command details.
