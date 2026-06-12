#!/usr/bin/env node

/**
 * Standalone CLI entry point: `npx pixel-agents`
 *
 * Starts the Fastify server in standalone mode with SPA serving and WebSocket.
 * Loads all assets (PNGs -> SpriteData) on startup and caches in memory.
 * Each connecting WebSocket client receives the full state on webviewReady.
 */

import * as crypto from 'crypto';
import * as os from 'os';
import * as path from 'path';

import { AgentRuntime } from './agentRuntime.js';
import { AgentStateStore } from './agentStateStore.js';
import {
  loadCharacterSprites,
  loadDefaultLayout,
  loadFloorTiles,
  loadFurnitureAssets,
  loadWallTiles,
} from './assetLoader.js';
import type { AssetCache } from './clientMessageHandler.js';
import { FileStateAdapter } from './fileStateAdapter.js';
import { copilotProvider } from './providers/index.js';
import { PixelAgentsServer } from './server.js';
import type { AgentState } from './types.js';

// ── Helpers ───────────────────────────────────────────────────

function getLanIps(): string[] {
  const ips: string[] = [];
  const nets = os.networkInterfaces();
  for (const key of Object.keys(nets)) {
    for (const net of nets[key] ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

// ── Argument parsing ──────────────────────────────────────────

interface CliArgs {
  port: number;
  host: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { port: 3100, host: '0.0.0.0' };
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--port' || argv[i] === '-p') && argv[i + 1]) {
      args.port = parseInt(argv[i + 1], 10);
      i++;
    } else if (argv[i] === '--host' && argv[i + 1]) {
      args.host = argv[i + 1];
      i++;
    } else if (argv[i] === '--help') {
      console.log(`Usage: pixel-agents [options]

Options:
  --port, -p <number>   Port to listen on (default: 3100)
  --host <string>       Host to bind to (default: 0.0.0.0)
  --help                Show this help message`);
      process.exit(0);
    }
  }
  return args;
}

// ── Agent creation ─────────────────────────────────────────────

function createRHAgents(store: AgentStateStore, runtime: AgentRuntime): void {
  const definitions = copilotProvider.getAgentDefinitions();
  const existingNames = new Set<string>();
  for (const [, agent] of store) {
    if (agent.agentName) existingNames.add(agent.agentName);
  }
  for (const def of definitions) {
    if (existingNames.has(def.name)) continue;
    const sessionId = crypto.randomUUID();
    const id = store.nextAgentId.current++;
    const agent: AgentState = {
      id,
      sessionId,
      isExternal: false,
      projectDir: '',
      jsonlFile: '',
      fileOffset: 0,
      lineBuffer: '',
      activeToolIds: new Set(),
      activeToolStatuses: new Map(),
      activeToolNames: new Map(),
      activeSubagentToolIds: new Map(),
      activeSubagentToolNames: new Map(),
      backgroundAgentToolIds: new Set(),
      isWaiting: false,
      permissionSent: false,
      hadToolsInTurn: false,
      lastDataAt: 0,
      linesProcessed: 0,
      seenUnknownRecordTypes: new Set(),
      hookDelivered: true,
      hooksOnly: true,
      inputTokens: 0,
      outputTokens: 0,
      providerId: copilotProvider.id,
      agentName: def.name,
    };
    store.set(id, agent);
    runtime.registerAgent(sessionId, id);
  }
  store.persist();
}

// ── Main ──────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // dist/ contains both the CLI bundle and the assets/ + webview/ directories
  const distRoot = __dirname;
  const staticDir = path.join(distRoot, 'webview');

  // ── Load assets on startup (same pipeline as VS Code extension) ──
  console.log('[Pixel Agents] Loading assets...');
  const assetCache: AssetCache = {
    characters: await loadCharacterSprites(distRoot),
    floorTiles: await loadFloorTiles(distRoot).then((t) => t?.sprites ?? null),
    wallTiles: await loadWallTiles(distRoot).then((t) => t?.sets ?? null),
    furniture: await loadFurnitureAssets(distRoot),
    defaultLayout: loadDefaultLayout(distRoot),
  };
  const charCount = assetCache.characters?.characters.length ?? 0;
  const furnitureCount = assetCache.furniture?.catalog.length ?? 0;
  console.log(
    `[Pixel Agents] Assets loaded: ${charCount} characters, ${furnitureCount} furniture items`,
  );

  // ── Store + adapter (shared settings + standalone-scoped agents/seats) ──
  const store = new AgentStateStore();
  const adapter = new FileStateAdapter({ namespace: 'standalone' });
  store.setAdapter(adapter);

  // ── Create server ──
  const server = new PixelAgentsServer();

  try {
    // Create a noop hook provider for the runtime (Copilot uses Chat Participants, not hooks)
    const noopProvider: import('../../core/src/provider.js').HookProvider = {
      kind: 'hook',
      id: 'noop',
      displayName: 'Noop Provider',
      protocolVersion: 1,
      normalizeHookEvent: () => null,
      installHooks: async () => {},
      uninstallHooks: async () => {},
      areHooksInstalled: async () => false,
      formatToolStatus: (_toolName: string) => '',
      permissionExemptTools: new Set(),
      subagentToolNames: new Set(),
      readingTools: new Set(),
      terminalNamePrefix: undefined,
      getSessionDirs: () => [],
      getAllSessionRoots: () => [],
      sessionFilePattern: undefined,
    };

    const runtime = new AgentRuntime(store, noopProvider);

    // Wire hook events: HTTP POST -> runtime -> hookEventHandler -> agents
    server.onHookEvent((providerId, event) => {
      runtime.handleHookEvent(providerId, event);
    });

    // onSetHooksEnabled side effect: noop in Copilot mode
    const onSetHooksEnabled = async (_enabled: boolean): Promise<void> => {
      console.log('[Pixel Agents] Hooks not supported in Copilot mode');
    };

    const config = await server.start({
      store,
      runtime,
      embedded: false,
      host: args.host,
      port: args.port,
      staticDir,
      assetCache,
      onSetHooksEnabled,
    });

    runtime.hooksEnabled.current = false;
    runtime.watchAllSessions.current = adapter.getSetting('pixel-agents.watchAllSessions', false);

    // Auto-create all 5 RH agents so they appear in the webview
    console.log('[Pixel Agents] Creating RH agents...');
    createRHAgents(store, runtime);

    console.log(`[Pixel Agents] Server running in Copilot mode (no hooks, no JSONL scanning)`);

    const urls: string[] = [`http://localhost:${config.port}`];
    if (args.host === '0.0.0.0') {
      for (const ip of getLanIps()) {
        urls.push(`http://${ip}:${config.port}`);
      }
    } else if (args.host !== '127.0.0.1' && args.host !== 'localhost') {
      urls.push(`http://${args.host}:${config.port}`);
    }
    console.log(`\n  Pixel Agents server running at:\n    ${urls.join('\n    ')}\n`);

    // ── Graceful shutdown ──
    function shutdown(): void {
      console.log('\nShutting down...');
      runtime.dispose();
      server.stop();
      process.exit(0);
    }

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
