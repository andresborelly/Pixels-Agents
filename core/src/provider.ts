/**
 * Provider abstraction for AI agent tools.
 *
 * Three provider types:
 * - HookProvider: CLIs with hooks APIs (Claude Code, etc.) — transcript polling + hook events
 * - ChatProvider: IDE-embedded chat participants (GitHub Copilot, etc.) — Chat Participants + MCP
 * - (future) FileProvider / StreamProvider: polling-only CLIs, push-based external services
 */

import type { TeamProvider } from './teamProvider.js';

// ── Normalized Events (all provider types produce these) ──────

export type AgentEvent =
  | {
      kind: 'toolStart';
      toolId: string;
      toolName: string;
      input?: unknown;
      /** True when the tool was spawned to run in the background (e.g. Claude's
       *  `run_in_background` on Agent/Task). Handlers use this to suppress ghost
       *  sub-agent characters for teammate spawns. */
      runInBackground?: boolean;
    }
  | { kind: 'toolEnd'; toolId: string }
  | { kind: 'turnEnd' }
  | {
      kind: 'subagentStart';
      parentToolId: string;
      toolId: string;
      toolName: string;
      input?: unknown;
      runInBackground?: boolean;
    }
  | { kind: 'subagentEnd'; parentToolId: string; toolId: string }
  | {
      kind: 'subagentTurnEnd';
      parentToolId: string;
      /** 'idle' = subagent is idle and ready for more work; 'completed' = subagent
       *  reported its task done. Some providers emit only one; both route to the
       *  same handler but with different downstream cleanup. */
      reason: 'idle' | 'completed';
    }
  | { kind: 'progress'; toolId: string; data: unknown }
  | { kind: 'permissionRequest' }
  | {
      kind: 'sessionStart';
      source?: string;
      /** For external-session adoption: path to the session's transcript file
       *  (if the provider uses one). Undefined for providers without transcripts. */
      transcriptPath?: string;
      /** Working directory the session was started in. Used to match pending
       *  external sessions against known workspace folders. */
      cwd?: string;
    }
  | { kind: 'sessionEnd'; reason?: string };

// ── Hook-based Provider (CLIs with hooks APIs) ────────────────

export interface HookProvider {
  readonly kind: 'hook';
  readonly id: string;
  readonly displayName: string;
  /** Protocol version. Server refuses to dispatch events from a provider whose
   *  version it doesn't understand. Bump on every breaking change to AgentEvent
   *  / TeamProvider / HookProvider. Start at 1. */
  readonly protocolVersion: number;

  /** Normalize a raw hook event payload into an AgentEvent.
   *  Each CLI sends different JSON (Claude: snake_case, Copilot: camelCase, etc.)
   *  The provider translates to the common AgentEvent format.
   *  Return null for events we should ignore. */
  normalizeHookEvent(raw: Record<string, unknown>): {
    sessionId: string;
    event: AgentEvent;
  } | null;

  /** Install hook scripts that POST to our server. */
  installHooks(serverUrl: string, authToken: string): Promise<void>;
  /** Remove installed hook scripts. */
  uninstallHooks(): Promise<void>;
  /** Check if hooks are currently installed. */
  areHooksInstalled(): Promise<boolean>;

  /** Format tool status for display (e.g., "Read" -> "Reading foo.ts") */
  formatToolStatus(toolName: string, input?: unknown): string;
  /** Tools that don't trigger permission timers */
  readonly permissionExemptTools: ReadonlySet<string>;
  /** Tools that spawn sub-agent characters */
  readonly subagentToolNames: ReadonlySet<string>;
  /** Tools that should show the "reading" character animation instead of "typing".
   *  The provider classifies tools as read-like or write-like; the webview renders
   *  the animation. Allows new providers to override without webview edits. */
  readonly readingTools: ReadonlySet<string>;
  /** Terminal name prefix used when launching this CLI. Used by the extension to
   *  match VS Code terminals to agents for heuristic adoption. */
  readonly terminalNamePrefix?: string;

  // ── Optional file fallback (heuristic mode) ──

  /** Session directories to scan. Undefined = no file fallback. */
  getSessionDirs?(workspacePath: string): string[];
  /** Root directories containing every session this provider may have started
   *  (across all workspaces). Used by global session discovery / "Watch All
   *  Sessions". Each returned dir contains subdirs whose entries are session
   *  transcript files. Undefined = this provider doesn't support global scan. */
  getAllSessionRoots?(): string[];
  /** Glob pattern for session files (e.g., '*.jsonl'). */
  readonly sessionFilePattern?: string;
  /** Parse one line of a transcript file into an AgentEvent. */
  parseTranscriptLine?(line: string): AgentEvent | null;
  /** Build CLI launch command for +Agent button. */
  buildLaunchCommand?(
    sessionId: string,
    cwd: string,
    opts?: { bypassPermissions?: boolean },
  ): {
    command: string;
    args: string[];
    env?: Record<string, string>;
  };

  // ── Optional team/subagent extension (Agent Teams on Claude; empty for single-agent CLIs) ──

  /** Optional reference to a TeamProvider. When set, the hook handler registers team-aware
   *  branches (subagent routing, teammate discovery, permission forwarding, etc.). */
  readonly team?: TeamProvider;
}

// ── Agent Definition (multi-agent systems) ─────────────────────

/** Definition of a single agent in a multi-agent system.
 *  Used by ChatProvider to declare available agents and their capabilities. */
export interface AgentDefinition {
  /** Unique identifier (e.g. 'LIA', 'LIA-HV') */
  readonly id: string;
  /** Human-readable display name */
  readonly name: string;
  /** Purpose description */
  readonly description: string;
  /** System prompt for the agent */
  readonly systemPrompt: string;
  /** MCP server config IDs this agent can use */
  readonly mcpServers: string[];
  /** For sub-agents: ID of the orchestrator/parent agent */
  readonly parentId?: string;
  /** Index into the character sprite palette pool (char_0.png, char_1.png, etc.) */
  readonly characterPalette: number;
}

// ── Chat-based Provider (IDE Chat Participants) ───────────────

export interface ChatProvider {
  readonly kind: 'chat';
  readonly id: string;
  readonly displayName: string;
  readonly protocolVersion: number;

  /** Get all available agent definitions in this multi-agent system */
  getAgentDefinitions(): AgentDefinition[];

  /** Detect intent from a user message and route to the appropriate sub-agent.
   *  Returns null if intent cannot be determined. */
  detectIntent(
    message: string,
    context?: { filePath?: string; workspaceFolder?: string },
  ): { agentId: string; confidence: number; params: Record<string, unknown> } | null;

  /** Format tool status for display (e.g., "ocr-extract" -> "Extracting text from PDF") */
  formatToolStatus(toolName: string, input?: unknown): string;

  /** Tools that don't trigger permission timers */
  readonly permissionExemptTools: ReadonlySet<string>;
  /** Tools that should show the "reading" character animation */
  readonly readingTools: ReadonlySet<string>;
  /** Tool names that spawn sub-agent characters */
  readonly subagentToolNames: ReadonlySet<string>;
}

// ── Registry type: discriminated union of all provider types ──

export type AgentProvider = HookProvider | ChatProvider;
