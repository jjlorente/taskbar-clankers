// Mirrors src-tauri/src/model.rs (serde camelCase).

export type ToolKind =
  | "edit"
  | "read"
  | "search"
  | "shell"
  | "web"
  | "agent"
  | "plan"
  | "todo"
  | "question"
  | "mcp"
  | "skill"
  | "other";

export type Status =
  | "ready"
  | "thinking"
  | "working"
  | "needsPermission"
  | "needsAnswer"
  | "done"
  | "failed"
  | "compacting"
  | "ended";

export type Host = "terminal" | "ide" | "desktopApp" | "unknown";

export interface Activity {
  tool: ToolKind;
  name: string;
  detail: string | null;
  sinceMs: number;
}

export interface SubagentView {
  id: string;
  agentType: string | null;
  activity: Activity | null;
  startedMs: number;
}

export interface SessionView {
  key: string;
  source: string;
  sourceName: string;
  sessionId: string;
  name: string;
  cwd: string | null;
  title: string | null;
  slot: number;
  status: Status;
  statusSinceMs: number;
  activity: Activity | null;
  subagents: SubagentView[];
  attentionMessage: string | null;
  lastError: string | null;
  mishapMs: number | null;
  interruptedMs: number | null;
  idle: boolean;
  /** Latest thing the agent said it is doing, in its own words. */
  narration: string | null;
  /** The step of its task list it is on right now. */
  task: string | null;
  /** Position of that step (1-based) and length of the list; 0 when there is none. */
  taskIndex: number;
  taskTotal: number;
  /** Sent home by the person; back on new activity. */
  dismissed: boolean;
  backgroundTasks: number;
  openTasks: number;
  host: Host;
  lastEventMs: number;
  endedMs: number | null;
}

export type JumpOutcome = "focused" | "openedInIde" | "openedInApp" | "appInFront" | "resumed" | "notFound";

export interface HitBox {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Bounds {
  /** Widest the office can be on its monitor, in CSS pixels. */
  maxWidth: number;
}

export interface Settings {
  language: string;
}
