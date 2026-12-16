// Fake office for the browser preview: every state, plus a session that walks
// in, works, finishes and asks to go home, and one that closes and leaves.

import { setLifePace } from "./ambient";
import { SEASONS, setHour, setSeason, type Season } from "./season";
import type { SessionView, Status, SubagentView, ToolKind } from "./types";

const base: Omit<SessionView, "key" | "sessionId" | "name" | "slot" | "status"> = {
  source: "claude-code",
  sourceName: "Claude Code",
  cwd: null,
  title: null,
  statusSinceMs: 0,
  activity: null,
  subagents: [],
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
};

function s(slot: number, name: string, status: Status, extra: Partial<SessionView> = {}): SessionView {
  return { ...base, key: `demo:${slot}`, sessionId: `demo-${slot}`, name, slot, status, ...extra };
}

function sub(id: string, tool: ToolKind | null): SubagentView {
  return { id, agentType: "Explore", activity: tool ? { tool, name: tool, detail: null, sinceMs: 0 } : null, startedMs: 0 };
}

/** One loop of the scripted session, in ms. */
const LOOP_MS = 40_000;

export class DemoOffice {
  private dismissed = new Set<string>();
  constructor(private readonly startMs: number) {
    // Office life comes quicker in the demo so it can be seen (?fast=1: all the time).
    const query = typeof location === "undefined" ? null : new URLSearchParams(location.search);
    setLifePace(query?.has("fast") ? "fast" : "demo");
    // Any season or hour, to show them off: ?season=summer&hour=23.
    const season = query?.get("season") as Season | null;
    if (season && SEASONS.includes(season)) setSeason(season);
    const hour = Number(query?.get("hour") ?? NaN);
    if (Number.isInteger(hour) && hour >= 0 && hour < 24) setHour(hour);
  }

  dismiss(key: string) {
    this.dismissed.add(key);
  }

  sessions(now: number): SessionView[] {
    const tools: ToolKind[] = ["edit", "shell", "search", "web", "read"];
    const tool = tools[Math.floor(now / 3000) % tools.length];
    const list: SessionView[] = [
      s(0, "web-app", "working", {
        activity: { tool, name: tool, detail: "main.ts", sinceMs: now },
        narration: tool === "shell" ? "Now I'll run the tests to check the fix works." : null,
        task: "Fix the login form",
        taskIndex: 2,
        taskTotal: 4,
      }),
      // Two free clankers side by side, for office life.
      s(1, "notes", "ready"),
      s(2, "scripts", "ready"),
      s(3, "api", "needsPermission", { attentionMessage: "Bash" }),
      s(4, "landing", "done", { idle: true, statusSinceMs: this.startMs - 60_000, narration: "Landing page is live." }),
      s(5, "refactor", "thinking", { subagents: [sub("a", "search"), sub("b", "read"), sub("c", null)] }),
      s(6, "docs", "needsAnswer"),
      s(7, "infra", "failed", { lastError: "API rate limit" }),
      s(8, "ml", "compacting"),
    ];

    // Scripted newcomer: arrives, works, finishes, asks to go home; closes at the end of the loop.
    const loopStart = this.startMs + Math.floor((now - this.startMs) / LOOP_MS) * LOOP_MS;
    const t = now - loopStart;
    const key = `demo:9:${loopStart}`;
    if (t >= 3000 && !this.dismissed.has(key)) {
      const newcomer = { ...s(9, "newcomer", "working"), key, sessionId: key };
      if (t < 14_000) {
        list.push({ ...newcomer, activity: { tool: "edit", name: "Edit", detail: "app.rs", sinceMs: now }, narration: "Adding the dismiss command to the store." });
      } else if (t < 34_000) {
        list.push({ ...newcomer, status: "done", statusSinceMs: loopStart + 14_000 });
      } else if (t < 37_000) {
        list.push({ ...newcomer, status: "ended", endedMs: loopStart + 34_000 });
      }
    }
    return list.map((x) => (this.dismissed.has(x.key) ? { ...x, dismissed: true } : x));
  }
}
