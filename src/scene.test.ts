import { describe, expect, it } from "vitest";
import { DOOR, doorX, GRIP } from "./layout";
import { ASK_FOLD_MS, ASK_REOPEN_MS, asksToGoHome, BOSS_WALK_MS, bossVisit, Cast, enterMs, replying, VISIT_MS, FINISHED_TALK_MS, hitBoxes, hitTest, leaveMs, MAX_EMPTY_DESKS, parseTarget, pose, STAND_UP_MS, targetId, UiState, walkMs } from "./scene";
import { session } from "./testing";

const W = 1920;
const ui = (): UiState => ({ declined: new Map(), angryUntil: new Map() });
const KEY = "claude-code:s0";

describe("Cast", () => {
  it("sessions already running when the office opens are seated", () => {
    const c = new Cast();
    c.update([session(0)], 0);
    expect(c.actors.get(KEY)?.phase).toBe("seated");
  });

  it("a new session with no free desk pushes one in through the door", () => {
    const c = new Cast();
    c.update([], 0);
    c.update([session(0)], 1000);
    const l = c.layout(W, 1000);
    const a = c.actors.get(KEY)!;
    expect(a.phase).toBe("entering");
    expect(a.bringsDesk).toBe(true);
    const p = l.placed[0];
    const start = pose(p, a, 1000);
    expect(start.pushing).toBe(true);
    expect(start.deskX).toBeLessThan(DOOR.x + DOOR.w);
    const half = pose(p, a, 1000 + enterMs(p, a) / 3);
    expect(half.walking).toBe(true);
    expect(half.deskX).toBeGreaterThan(start.deskX);
    expect(half.deskX).toBeLessThan(p.x);
    expect(half.x).toBeLessThan(half.deskX);
    c.layout(W, 1000 + enterMs(p, a));
    expect(a.phase).toBe("seated");
    expect(pose(p, a, 1000 + enterMs(p, a)).deskX).toBe(p.x);
  });

  it("someone new sits at the free desk nearest the door, walking in", () => {
    const c = new Cast();
    c.update([session(0), session(1), session(2)], 0);
    const firstDesk = c.actors.get(KEY)!.desk;
    c.update([session(1), session(2)], 10);
    const l0 = c.layout(W, 10);
    c.layout(W, 10 + leaveMs(l0.placed[0], c.actors.get(KEY)!));
    expect(c.desks.find((d) => d.id === firstDesk)?.owner).toBeNull();
    c.update([session(1), session(2), session(5)], 20_000);
    const newcomer = c.actors.get("claude-code:s5")!;
    expect(newcomer.desk).toBe(firstDesk);
    expect(newcomer.bringsDesk).toBe(false);
    const l = c.layout(W, 20_000);
    expect(l.empty).toHaveLength(0);
    expect(pose(l.placed[0], newcomer, 20_000).x).toBe(doorX());
    expect(l.placed[0].session.key).toBe("claude-code:s5");
  });
  it("an ended session stands up, walks to the door and is gone", () => {
    const c = new Cast();
    c.update([session(0), session(1)], 0);
    c.update([session(0, { status: "ended" }), session(1)], 100);
    let l = c.layout(W, 100);
    const p = l.placed[0];
    const a = c.actors.get(KEY)!;
    expect(a.phase).toBe("leaving");
    expect(pose(p, a, 100 + STAND_UP_MS / 2).walking).toBe(false);
    expect(pose(p, a, 100 + STAND_UP_MS + walkMs(p) / 2).facing).toBe(-1);
    // Still there after the backend forgets it.
    c.update([session(1)], 200);
    expect(c.layout(W, 300).placed).toHaveLength(2);
    l = c.layout(W, 100 + STAND_UP_MS + walkMs(p));
    expect(l.placed.map((x) => x.session.key)).toEqual(["claude-code:s1"]);
    // The desk stays, empty, where it was.
    expect(l.empty).toEqual([{ desk: a.desk, x: p.x, deskW: p.deskW }]);
  });

  it("keeps a few empty desks; the next one to leave drags theirs out and the rest slide over", () => {
    const c = new Cast();
    const all = Array.from({ length: MAX_EMPTY_DESKS + 2 }, (_, i) => session(i));
    c.update(all, 0);
    let now = 0;
    const leave = (i: number) => {
      const key = `claude-code:s${i}`;
      c.update(all.filter((s) => c.actors.has(s.key) && s.key !== key), now);
      const a = c.actors.get(key)!;
      const p = c.layout(W, now).placed.find((x) => x.session.key === key)!;
      return { a, p };
    };
    for (let i = 0; i < MAX_EMPTY_DESKS; i++) {
      const { a, p } = leave(i);
      expect(a.takesDesk).toBe(false);
      now += leaveMs(p, a);
      c.layout(W, now);
    }
    expect(c.desks.filter((d) => !d.owner)).toHaveLength(MAX_EMPTY_DESKS);
    const { a, p } = leave(MAX_EMPTY_DESKS);
    expect(a.takesDesk).toBe(true);
    // Stands up, steps to the edge of the desk, then drags it towards the door.
    const dragging = pose(p, a, now + leaveMs(p, a) - 100);
    expect(dragging.pushing).toBe(true);
    expect(dragging.deskX).toBeLessThan(p.x);
    now += leaveMs(p, a);
    const before = c.layout(W, now).placed[0];
    expect(c.desks).toHaveLength(MAX_EMPTY_DESKS + 1);
    // The last one was right of the removed desk: it slides left, not jumps.
    const after = c.layout(W, now + 100).placed[0];
    expect(after.x).toBeLessThanOrEqual(before.x);
    expect(before.x - after.x).toBeLessThanOrEqual(8);
  });

  it("a dismissed session leaves and comes back on new work", () => {
    const c = new Cast();
    c.update([session(0, { status: "done" })], 0);
    c.update([session(0, { status: "done", dismissed: true })], 10);
    expect(c.actors.get(KEY)?.phase).toBe("leaving");
    c.update([session(0, { status: "thinking" })], 20);
    expect(c.actors.get(KEY)?.phase).toBe("entering");
  });

  it("never shows sessions that were already sent home when the office opens", () => {
    const c = new Cast();
    c.update([session(0, { dismissed: true })], 0);
    expect(c.layout(W, 0).placed).toHaveLength(0);
  });
});

describe("going home", () => {
  function seatedDone(sinceMs: number, extra = {}) {
    const c = new Cast();
    c.update([session(0, { status: "done", statusSinceMs: sinceMs, ...extra })], 0);
    return c;
  }

  it("asks only after saying it finished", () => {
    const c = seatedDone(1000);
    const a = c.actors.get(KEY)!;
    expect(asksToGoHome(a, ui(), 1000 + FINISHED_TALK_MS - 1)).toBe(false);
    expect(asksToGoHome(a, ui(), 1000 + FINISHED_TALK_MS)).toBe(true);
  });

  it("does not ask again after a no, until it finishes something new", () => {
    const c = seatedDone(0);
    const a = c.actors.get(KEY)!;
    const state = ui();
    state.declined.set(KEY, 0);
    expect(asksToGoHome(a, state, 99_999)).toBe(false);
    c.update([session(0, { status: "done", statusSinceMs: 50_000 })], 50_000);
    expect(asksToGoHome(a, state, 50_000 + FINISHED_TALK_MS)).toBe(true);
  });

  it("does not ask while background tasks still run", () => {
    const c = seatedDone(0, { backgroundTasks: 1 });
    expect(asksToGoHome(c.actors.get(KEY)!, ui(), 99_999)).toBe(false);
  });

  it("its Yes/No buttons are clickable and win over the character", () => {
    const c = seatedDone(0);
    const l = c.layout(W, FINISHED_TALK_MS);
    const boxes = hitBoxes(l, c, ui(), FINISHED_TALK_MS);
    const yes = boxes.find((b) => b.key === `yes|${KEY}`)!;
    const no = boxes.find((b) => b.key === `no|${KEY}`)!;
    expect(hitTest(boxes, yes.x + 1, yes.y + 1)).toEqual({ kind: "yes", key: KEY });
    expect(hitTest(boxes, no.x + 1, no.y + 1)).toEqual({ kind: "no", key: KEY });
    const p = l.placed[0];
    expect(hitTest(boxes, p.x + p.w - 2, p.y + p.h - 2)).toEqual({ kind: "session", key: KEY });
    expect(hitTest(boxes, GRIP.x + 1, GRIP.y + 1)).toEqual({ kind: "grip" });
    expect(hitTest(boxes, p.x + 1, 1)).toBeNull();
  });

  it("after a while without an answer it folds into a little house; clicking it asks again", () => {
    const c = seatedDone(0);
    const a = c.actors.get(KEY)!;
    const folds = FINISHED_TALK_MS + ASK_FOLD_MS;
    expect(c.askFolded(a, ui(), folds - 1)).toBe(false);
    expect(c.askFolded(a, ui(), folds)).toBe(true);
    // Still asking (the state is the same), only shown smaller.
    expect(asksToGoHome(a, ui(), folds)).toBe(true);
    const boxes = hitBoxes(c.layout(W, folds), c, ui(), folds);
    expect(boxes.some((b) => b.key.startsWith("yes|") || b.key.startsWith("no|"))).toBe(false);
    const house = boxes.find((b) => b.key === `ask|${KEY}`)!;
    expect(hitTest(boxes, house.x + 2, house.y + 2)).toEqual({ kind: "ask", key: KEY });

    c.openAsk(KEY, folds + 1000);
    expect(c.askFolded(a, ui(), folds + 1000)).toBe(false);
    const open = hitBoxes(c.layout(W, folds + 1000), c, ui(), folds + 1000);
    expect(open.some((b) => b.key === `yes|${KEY}`)).toBe(true);
    expect(c.askFolded(a, ui(), folds + 1000 + ASK_REOPEN_MS)).toBe(true);
  });

  it("on narrow desks the question drawn on top gets the click", () => {
    const c = new Cast();
    const done = Array.from({ length: 18 }, (_, i) => session(i, { status: "done", statusSinceMs: 0 }));
    c.update(done, 0);
    const l = c.layout(1366, FINISHED_TALK_MS);
    const boxes = hitBoxes(l, c, ui(), FINISHED_TALK_MS);
    const yes1 = boxes.find((b) => b.key === "yes|claude-code:s1")!;
    const no0 = boxes.find((b) => b.key === "no|claude-code:s0")!;
    // They overlap: the right-hand bubble is drawn over its left neighbour.
    expect(no0.x + no0.w).toBeGreaterThan(yes1.x);
    expect(hitTest(boxes, yes1.x + 1, yes1.y + 1)).toEqual({ kind: "yes", key: "claude-code:s1" });
  });

  it("the house is not clickable while it steps aside for a chat", () => {
    const c = seatedDone(0);
    const folds = FINISHED_TALK_MS + ASK_FOLD_MS;
    const talking = { key: KEY, from: folds, until: folds + 5000, act: "talk", line: { pool: "idle", index: 0 } };
    (c.life as unknown as { running: { beats: unknown[] }[] }).running.push({ beats: [talking] } as never);
    const boxes = hitBoxes(c.layout(W, folds + 10), c, ui(), folds + 10);
    expect(boxes.some((b) => b.key === `ask|${KEY}`)).toBe(false);
  });

  it("no buttons before asking", () => {
    const c = seatedDone(0);
    const boxes = hitBoxes(c.layout(W, 10), c, ui(), 10);
    expect(boxes.some((b) => b.key.startsWith("yes|"))).toBe(false);
  });
});

describe("target ids", () => {
  it("round trip, keys may contain colons", () => {
    for (const t of [{ kind: "session", key: "claude-code:a:b" }, { kind: "no", key: "x" }, { kind: "ask", key: "y" }, { kind: "grip" }] as const) {
      expect(parseTarget(targetId(t))).toEqual(t);
    }
    expect(parseTarget("bogus|x")).toBeNull();
    expect(parseTarget(null)).toBeNull();
  });
});

describe("the boss's visit", () => {
  const EVERY = 60_000;
  function visits(from: number, to: number) {
    const starts: number[] = [];
    let was = false;
    for (let now = from; now < to; now += 100) {
      const on = bossVisit(now, EVERY) !== null;
      if (on && !was) starts.push(now);
      was = on;
    }
    return starts;
  }

  it("comes once per period, in through the door and back out", () => {
    const starts = visits(0, 5 * EVERY);
    expect(starts).toHaveLength(5);
    const s = starts[1];
    expect(Math.abs(bossVisit(s, EVERY)!.x - doorX())).toBeLessThan(8);
    expect(bossVisit(s + BOSS_WALK_MS + 10, EVERY)!.talking).toBe(true);
    const out = bossVisit(s + VISIT_MS - 200, EVERY)!;
    expect(out.facing).toBe(-1);
    expect(out.walking).toBe(true);
    expect(bossVisit(s + VISIT_MS + 100, EVERY)).toBeNull();
  });

  it("the clankers answer one after another while the boss talks", () => {
    const s = visits(0, EVERY)[0];
    let first = -1;
    let second = -1;
    for (let now = s; now < s + VISIT_MS; now += 10) {
      const b = bossVisit(now, EVERY);
      if (first < 0 && replying(b, 0)) first = now;
      if (second < 0 && replying(b, 1)) second = now;
    }
    expect(first).toBeGreaterThan(s + BOSS_WALK_MS);
    expect(second).toBeGreaterThan(first);
    expect(replying(null, 0)).toBe(false);
  });
});
