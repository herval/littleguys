// Gateway protocol types come straight from OpenClaw's published package so
// the UI tracks the real wire format. littleguys-only shapes live below.
export type {
  AgentEvent,
  AgentSummary,
  ChatEvent,
  CronJob,
  CronRunLogEntry,
  ModelChoice,
  SessionRow,
} from "@openclaw/gateway-protocol";

import type { AgentSummary, SessionRow } from "@openclaw/gateway-protocol";

export type Phase =
  | "starting"
  | "connecting"
  | "connected"
  | "pairing"
  | "auth-failed"
  | "offline"
  | "no-config"
  | "error";

export type RuntimeKind = "openclaw" | "hermes" | "acp" | "claudecode" | "codex" | "rooms";

/** What a bot runtime can do; the UI hides the rest (see src-tauri/src/runtime/mod.rs). */
export interface Capabilities {
  manageGuys: boolean;
  routines: boolean;
  routinesLocal: boolean;
  approvals: boolean;
  threadActions: boolean;
  newThreads: boolean;
  attachments: boolean;
  models: boolean;
  files: boolean;
  /** Text files in the workspace can be saved (`agents.workspace.set`). */
  editFiles: boolean;
  skills: boolean;
  /** Slash commands can be listed for the composer (`commands.list`). */
  commands: boolean;
  tools: boolean;
  plugins: boolean;
  browser: boolean;
  /** Past sessions from every folder can be listed and resumed (`sessions.past` / `sessions.open`, ACP). */
  pastSessions: boolean;
  /** Threads work in folders on this computer, so coder mode can read their repo (`code.*`, see src/lib/code.ts). */
  code: boolean;
  /** A message can join the turn under way (`chat.send` with `delivery: "steer"`). */
  steer: boolean;
  /** A new thread can start on a model and effort you pick (`models.list`, `chat.send {model, effort}`). */
  threadModels?: boolean;
  /** …and a started one can switch, from its next turn (`sessions.patch {model, effort}`). */
  switchModels?: boolean;
}

/** A model and effort for a thread; `null` (or missing) is the engine's default. */
export interface ModelPick {
  model?: string | null;
  effort?: string | null;
}

/** One model a thread can run on (`models.list` from Claude Code and Codex). */
export interface ModelOption {
  id: string;
  name?: string;
  description?: string | null;
  /** The efforts it takes, when they depend on the model. */
  efforts?: string[];
  defaultEffort?: string | null;
}

/** `models.list` from a runtime with `threadModels`. */
export interface ThreadModels {
  models: ModelOption[];
  /** The efforts every model takes, when they don't depend on the model. */
  efforts?: string[];
  /** What a thread runs on when you don't pick (the engine's own settings). */
  default?: ModelPick;
}

/** What a thread runs on, from its session row: its last turn, and what you picked. */
export interface RowModel {
  model?: string | null;
  effort?: string | null;
  modelChoice?: string | null;
  effortChoice?: string | null;
}

/** A message littleguys holds until the guy's turn ends (`chat.queue`, src-tauri/src/outbox.rs). */
export interface QueuedMessage {
  id: string;
  text: string;
  attachments: Array<{ type?: string; fileName?: string; mimeType?: string }>;
  at: number;
}

/** A session the agent can resume, from any folder (`sessions.past`). */
export interface PastSession {
  sessionId: string;
  cwd: string;
  title?: string | null;
  updatedAt?: number | null;
  /** The thread it is (or will be once opened). */
  key: string;
  /** Already in the thread list (opened before, or in the guy's own folder). */
  inThreads: boolean;
}

/**
 * A message that matched a `sessions.search`: OpenClaw's full-text index of transcripts, or
 * littleguys' own (Claude Code, Codex, ACP).
 */
export interface MessageHit {
  sessionKey: string;
  sessionId: string;
  messageId: string;
  role: "user" | "assistant";
  timestamp: number;
  /** Plain text around the match, with " … " where it was cut. */
  snippet: string;
  /** Higher is better. */
  score: number;
  /** littleguys' index: the thread's title and folder, for sessions that aren't in the list. */
  title?: string | null;
  workspaceDir?: string | null;
  updatedAt?: number;
}

export interface ConnStatus {
  gatewayId: string;
  gatewayName: string;
  kind: RuntimeKind;
  capabilities: Capabilities;
  phase: Phase;
  mode: "local" | "remote" | null;
  url: string | null;
  message: string | null;
  detailCode: string | null;
  requestId: string | null;
  deviceId: string;
  serverVersion: string | null;
  configVersion: string | null;
  configPath: string;
  scopes: string[];
  retryAtMs: number | null;
  credentialIssue: string | null;
  hello: HelloSnapshot | null;
}

export interface HelloSnapshot {
  policy?: {
    maxPayload?: number;
    attachments?: { maxBytes?: number; maxImageBytes?: number };
  };
  snapshot?: { sessionDefaults?: { defaultAgentId?: string; mainSessionKey?: string } };
  features?: { methods?: string[] };
  /** Claude Code: littleguys answers sessions' permission prompts. */
  approvals?: boolean;
}

export interface ExecApproval {
  id?: string;
  approvalId?: string;
  agentId?: string;
  sessionKey?: string;
  command?: string;
  request?: { id?: string; command?: string; agentId?: string; sessionKey?: string; cwd?: string };
  presentation?: { commandText?: string; warningText?: string | null; allowedDecisions?: string[] };
  [key: string]: unknown;
}

/** A tool call as a thread row carries it: its name and the short fields of its input. */
export interface StepCall {
  name: string;
  arguments?: Record<string, unknown>;
}

/**
 * What a working thread is doing, on its row (`activity`, Claude Code): its own
 * tool call in flight, and the subagents working for it, each with theirs.
 */
export interface ThreadActivity {
  step?: StepCall | null;
  agents?: { description?: string | null; step?: StepCall | null }[];
}

/** One gateway's slice of the roster (see src-tauri/src/activity.rs). */
export interface GatewayRoster {
  id: string;
  name: string;
  enabled: boolean;
  status: ConnStatus;
  loaded: boolean;
  defaultAgentId: string | null;
  agents: AgentSummary[];
  sessions: SessionRow[];
  running: string[];
  approvals: ExecApproval[];
}

export type RoutineNotifications = "all" | "failing" | "off";

/** What notifies you about a guy. Approvals always do. */
export interface NotifyPrefs {
  replies: boolean;
  routines: RoutineNotifications;
}

export interface Notifications {
  everyone: NotifyPrefs;
  /** Guys set apart from everyone, by `gatewayId/agentId`. */
  guys: Record<string, NotifyPrefs>;
}

export interface Roster {
  gateways: GatewayRoster[];
  /** Guys hidden in Settings, as `gatewayId/agentId`. */
  hidden: string[];
  /** Guys whose threads show their steps ("Ran 3 commands…"), as `gatewayId/agentId` (Settings → Agents). Off by default. */
  steps: string[];
  /** What notifies you, for everyone and per guy (Settings → Notifications). */
  notifications: Notifications;
  /** Guys with a photo picked in littleguys (`gatewayId/agentId`); it's already their `identity.avatarUrl`. */
  faces: string[];
  /** Settings → Coder mode. */
  coder: CoderPrefs;
  updatedAt: number;
}

/** Settings → Coder mode (docs/CODER-MODE.md). */
export interface CoderPrefs {
  /** The switch: off, coder mode shows nothing and runs no git. */
  on: boolean;
  /** "Start chats in": folders always offered when a thread picks where it works. */
  folders: string[];
  /** The Changes panel opens on its own beside a thread with changes. */
  panel: boolean;
  /** New threads can start in their own worktree. */
  worktrees: boolean;
  /** Pull requests and checks, through gh. */
  prs: boolean;
  /** A coding thread's edits show as diffs between its messages, not only in its steps. */
  edits: boolean;
  /** The one-time "Turn on Coder mode" line was answered. */
  offered: boolean;
  /** Coding threads get a button that opens a terminal in their folder. */
  terminal: boolean;
  /** The terminal it opens (a `.app` on a Mac; `wt`, `pwsh`, `powershell` or `cmd` on a PC), or null for the system's. */
  terminalApp: string | null;
}

/** A terminal app on this computer (Settings → Coder mode → "Open it in"). */
export interface TerminalApp {
  /** What `terminalApp` saves. */
  app: string;
  name: string;
  /** The system's own, opened when none is picked. */
  system: boolean;
  /** It says it opens folders, so it starts in the thread's folder. */
  folders: boolean;
}

/** A little guy = an OpenClaw agent on a particular gateway. */
export type Guy = AgentSummary & {
  gatewayId: string;
  gatewayName: string;
  /** `${gatewayId}/${agentId}` — unique across gateways. */
  uid: string;
  /** Set when this "guy" is a room: a chat with several guys in it (src/lib/rooms.ts). */
  room?: RoomInfo;
};

/** When a guy in a room gets a turn: only when addressed, or also one look when the room goes quiet. */
export type Attention = "oncall" | "listening";

export interface RoomMember {
  /** The guy, as `gatewayId/agentId`. */
  uid: string;
  /** Its name when the room last saw it (its bot may be away). */
  name: string;
  /** What follows the `@` to address it. */
  handle: string;
  attention: Attention;
  /** Its own thread for this room, on its bot, once it has had a turn. */
  seat?: string | null;
  /** The folder that thread works in, when you picked one (Claude Code, Codex, ACP). */
  folder?: string | null;
}

/** A room, on its row in the roster (`agents.list` of the rooms runtime). */
export interface RoomInfo {
  /** Takes what you write to nobody in particular, until someone has spoken. */
  lead: string;
  members: RoomMember[];
  /** The guys addressed each other too many times in a row: they wait for you. */
  paused?: boolean;
}

/** Who is working in a room right now (`room.state`). */
export interface RoomState {
  id: string;
  sessionKey: string;
  working: Array<{ uid: string; why: "addressed" | "lead" | "look" }>;
  paused: boolean;
}

export interface AcpConfig {
  transport: "stdio" | "websocket";
  command?: string | null;
  args: string[];
  env: Record<string, string>;
  url?: string | null;
  cwd?: string | null;
  agentName: string;
  emoji?: string | null;
  registryId?: string | null;
}

export interface HermesConfig {
  mode: "local" | "api";
  url?: string | null;
  profile?: string | null;
  /** local: the username for a Hermes that asks you to sign in (the password is kept as its credential). */
  username?: string | null;
}

/** Claude Code on this Mac (every session is a thread). */
export interface ClaudeCodeConfig {
  /** littleguys answers sessions' permission prompts. */
  approvals: boolean;
}

/** Codex on this computer (every session is a thread). */
export interface CodexConfig {
  /** littleguys shows and answers sessions' permission prompts. */
  approvals: boolean;
}

/** What `claude_code_detect` found. */
export interface ClaudeCodeProbe {
  installed: boolean;
  version?: string | null;
  plugin?: { enabled: boolean; folder?: string | null } | null;
  /** It has an account to work with; null when it can't tell. */
  signedIn?: boolean | null;
}

/** What "Add a bot" can install and sign in to (src-tauri/src/agent_setup.rs). */
export type SetupAgent = "claude" | "codex";

/** A line of an install or sign-in's output (`lg:agent-setup`). */
export interface AgentSetupLine {
  agent: SetupAgent;
  step: "install" | "signin";
  line: string;
}

/** Whose rate limit a guy runs on (see src/lib/limits.ts). */
export type LimitProvider = "claude" | "codex";

/** One rate-limit window, as last reported. */
export interface Limit {
  usedPercent: number;
  resetsAtMs: number;
  /** When this was reported. */
  readAtMs: number;
}

/** What `codex_detect` found. */
export interface CodexProbe {
  installed: boolean;
  version?: string | null;
  /** It has run here: there are sessions to show. */
  sessions?: boolean;
  /** It has an account to work with; null when it can't tell. */
  signedIn?: boolean | null;
}

export interface GatewayEntry {
  id: string;
  name: string;
  url: string | null;
  enabled: boolean;
  addedAtMs: number;
  kind: RuntimeKind;
  acp?: AcpConfig;
  hermes?: HermesConfig;
  claude?: ClaudeCodeConfig;
  codex?: CodexConfig;
}

export interface RegistryAgent {
  id: string;
  name: string;
  description: string;
  version: string;
  website?: string | null;
  icon?: string | null;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface HermesProbe {
  url: string;
  version?: string | null;
  mode: "local" | "api";
  authRequired: boolean;
}

export interface DiscoveredGateway {
  name: string;
  url: string;
  via: "tailscale" | "bonjour";
  host: string;
  addedAs: string | null;
}

export interface Navigate {
  gatewayId?: string | null;
  agentId?: string | null;
  sessionKey?: string | null;
  view?: string | null;
}

/** Self-update from GitHub releases (src-tauri/src/updater.rs); pushed as `lg:update`. */
export interface UpdateState {
  current: string;
  phase: "idle" | "checking" | "downloading" | "ready" | "error" | "disabled";
  version: string | null;
  error: string | null;
  checkedAt: number | null;
}

/** A transcript message as returned by chat.history / chat events. */
export interface ChatMessage {
  role: "user" | "assistant" | "toolResult" | "system" | string;
  content: string | ContentBlock[];
  timestamp?: number;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  stopReason?: string;
  model?: string;
  /** Who sent a user message that came in from a channel (Slack, Teams…). */
  senderLabel?: string;
  /** On a tool result: the files that tool changed. */
  diffs?: ToolDiff[];
  /** On a question tool's result: each question → the answer given. */
  answers?: Record<string, string>;
  /** In a room: the guy that said it (none on yours), and the members it addresses. */
  room?: { from?: string | null; to?: string[] };
  /** `idempotencyKey`: OpenClaw's for the row; `<chat.send idempotencyKey>:user` for a message it took from chat.send. */
  __openclaw?: { clientSendId?: string; id?: string; seq?: number; runId?: string; kind?: string; idempotencyKey?: string };
}

/**
 * A file a tool changed: unified-diff hunks (Claude Code's own patch) or the
 * text before and after (ACP `diff` content; `oldText: null` for a new file).
 */
export interface ToolDiff {
  path: string;
  hunks?: Array<{ oldStart: number; newStart: number; lines: string[] }>;
  oldText?: string | null;
  newText?: string;
}

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "toolCall"; id: string; name: string; arguments?: unknown }
  | {
      type: "image";
      url?: string;
      openUrl?: string;
      artifactId?: string;
      alt?: string;
      mimeType?: string;
      data?: string;
      source?: { type: string; media_type?: string; data?: string };
    }
  | { type: "attachment"; attachment: { artifactId?: string; url?: string; label?: string; mimeType?: string } }
  | { type: string; [key: string]: unknown };

export interface Attachment {
  type: "image" | "file";
  mimeType: string;
  fileName: string;
  content: string; // base64
  sizeBytes: number;
  previewUrl?: string;
}

export interface DoctorIssue {
  id: string;
  title: string;
  detail: string;
  fix: "install" | "update" | "start" | "onboard" | "pairing" | "credential" | null;
}

export interface DoctorReport {
  mode: "local" | "remote" | null;
  configPath: string;
  configExists: boolean;
  configVersion: string | null;
  cliPath: string | null;
  cliVersion: string | null;
  cliProblem: string | null;
  gatewayUrl: string | null;
  gatewayHealthy: boolean | null;
  serviceInstalled: boolean;
  service: { loaded: boolean; running: boolean; pid: number | null; lastExitCode: number | null };
  connected: boolean;
  issues: DoctorIssue[];
  logTail: string | null;
}

// ---- per-guy workspace, skills & tools, browser (see src-tauri/src/runtime/mod.rs) ----

export interface WorkspaceEntry {
  /** Workspace-relative, `/`-separated. */
  path: string;
  name: string;
  kind: "file" | "directory";
  size?: number;
  updatedAtMs?: number;
}

export interface WorkspaceListing {
  agentId: string;
  /** "" is the workspace root. */
  path: string;
  parentPath?: string;
  entries: WorkspaceEntry[];
  totalEntries: number;
  offset: number;
  /** The folder listed, when threads each work in their own (ACP, Claude Code). */
  workspaceDir?: string;
}

export interface WorkspaceFile {
  path: string;
  name: string;
  size: number;
  updatedAtMs?: number;
  mimeType: string;
  encoding: "utf8" | "base64";
  content: string;
  truncated?: boolean;
  /** Of a text file's bytes; a save names it (`agents.workspace.set`), so it never lands on a newer version. */
  hash?: string;
}

export interface SkillEntry {
  name: string;
  skillKey?: string;
  description?: string;
  /** Where it comes from (bundled, workspace, personal…); `command` marks a slash command. */
  source?: string;
  category?: string;
  emoji?: string;
  eligible?: boolean;
  disabled?: boolean;
  blockedByAllowlist?: boolean;
  blockedByAgentFilter?: boolean;
  always?: boolean;
  filePath?: string;
  homepage?: string;
  hint?: string;
  /** Hermes: how many times it was used. */
  usage?: number | string;
  primaryEnv?: string;
  missing?: Record<string, string[] | undefined>;
  install?: Array<{ id: string; kind: string; label: string; bins?: string[] }>;
}

/** A slash command (OpenClaw's `CommandEntry`; every runtime answers `commands.list` in this shape). */
export interface CommandEntry {
  /** Without the leading `/`. */
  name: string;
  description?: string;
  source?: "native" | "skill" | "plugin";
  category?: string;
  /** Other ways to type it, with the `/` (OpenClaw). */
  textAliases?: string[];
  /** Unknown when absent. */
  acceptsArgs?: boolean;
  args?: Array<{
    name: string;
    description?: string;
    type?: string;
    required?: boolean;
    choices?: Array<{ value: string; label: string }>;
    dynamic?: boolean;
  }>;
}

export interface ToolEntry {
  id: string;
  label?: string;
  description?: string;
  source?: string;
  pluginId?: string;
  mcpServer?: string;
  risk?: string;
  deniedBySession?: boolean;
}

export interface ToolGroup {
  id: string;
  label?: string;
  description?: string;
  source?: string;
  pluginId?: string;
  enabled?: boolean;
  tools: ToolEntry[];
}

export interface PluginEntry {
  id: string;
  name: string;
  description?: string;
  version?: string;
  enabled?: boolean;
  installed?: boolean;
  state?: string;
  error?: string;
  kind?: string[];
}

export interface McpServer {
  name: string;
  transport?: string;
  command?: string;
  url?: string;
  enabled?: boolean;
  status?: string;
  tools?: number | string[];
  source?: string;
}

export interface BrowserTab {
  targetId: string;
  title?: string;
  url?: string;
  type?: string;
}
