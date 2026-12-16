// Helpers shared by the unit tests.

import type { SessionView, Status, SubagentView } from "./types";

export function session(slot: number, extra: Partial<SessionView> = {}, subagents = 0): SessionView {
  const subs: SubagentView[] = Array.from({ length: subagents }, (_, i) => ({ id: `a${i}`, agentType: null, activity: null, startedMs: i }));
  return {
    key: `claude-code:s${slot}`,
    source: "claude-code",
    sourceName: "Claude Code",
    sessionId: `s${slot}`,
    name: `proj${slot}`,
    cwd: null,
    title: null,
    slot,
    status: "working" as Status,
    statusSinceMs: 0,
    activity: null,
    subagents: subs,
    attentionMessage: null,
    lastError: null,
    mishapMs: null,
    interruptedMs: null,
    idle: false,
    narration: null,
    task: null,
    taskIndex: 0,
    taskTotal: 0,
    dismissed: false,
    backgroundTasks: 0,
    openTasks: 0,
    host: "terminal",
    lastEventMs: 0,
    endedMs: null,
    ...extra,
  };
}
