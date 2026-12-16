// Who is in the office and what they are doing on screen: walking in through
// the door, sitting at their desk, asking to go home, walking out. Pure logic
// (no drawing), unit tested; the renderer only draws what this decides.
//
// Desks outlive the people at them. Someone new sits at the free desk nearest
// the door, or pushes a new desk in through the door when none is free. When
// someone leaves, their desk stays empty, unless there are already
// MAX_EMPTY_DESKS empty ones: then they drag it out with them.

import { DOOR, doorX, GAP, GRIP, Layout, layoutDesks, OFFICE_LEFT, Placed, SEAT_OFFSET, seatX } from "./layout";
import type { HitBox, SessionView } from "./types";
import { Ambience } from "./ambient";

export type Phase = "entering" | "seated" | "leaving";

export interface Actor {
  key: string;
  /** Latest known state; kept after the backend forgets an ended session. */
  session: SessionView;
  phase: Phase;
  sinceMs: number;
  /** Id of the desk this actor sits at. */
  desk: number;
  /** Entering pushing a brand new desk in through the door. */
  bringsDesk: boolean;
  /** Leaving dragging their desk out with them. */
  takesDesk: boolean;
}

export interface Desk {
  id: number;
  /** Key of the actor at this desk, or null when it is free. */
  owner: string | null;
}

/** Things the person did in this office that the backend does not track. */
export interface UiState {
  /** Said "no" to going home: key → the `statusSinceMs` of that "done". */
  declined: Map<string, number>;
  /** Grumpy after being told to stay, until this time. */
  angryUntil: Map<string, number>;
}

export const STAND_UP_MS = 800;
export const WALK_SPEED_PX_S = 60;
export const MIN_WALK_MS = 900;
export const MAX_WALK_MS = 5000;
/** How long "I've finished my work!" stays before asking to go home. */
export const FINISHED_TALK_MS = 4000;
export const HELLO_MS = 1800;
/** Pushing or dragging a desk is slower than walking. */
export const PUSH_SPEED_PX_S = 45;
export const MAX_PUSH_MS = 7000;
/** Empty desks kept for whoever comes next. */
export const MAX_EMPTY_DESKS = 2;
/** How far in front of someone the desk they push is (CSS px, centre to desk edge). */
export const HOLD = 10;
/** Desks sliding to close a gap move this fast. */
export const SLIDE_SPEED_PX_S = 60;

/** At a desk, as opposed to gone home or ended. */
export function wantsDesk(s: SessionView): boolean {
  return !s.dismissed && s.status !== "ended";
}

export function walkMs(p: Placed): number {
  const ms = (Math.abs(seatX(p) - doorX()) / WALK_SPEED_PX_S) * 1000;
  return Math.min(MAX_WALK_MS, Math.max(MIN_WALK_MS, ms));
}

/** Where a desk starts when pushed in (and ends when dragged out): just hidden behind the door. */
function deskOutside(p: Placed): number {
  return DOOR.x + 4 - p.deskW;
}

function pushMs(p: Placed): number {
  return Math.min(MAX_PUSH_MS, ((p.x - deskOutside(p)) / PUSH_SPEED_PX_S) * 1000);
}

/** From the edge of the desk to the seat, on foot. */
const STEP_MS = ((HOLD + SEAT_OFFSET) / WALK_SPEED_PX_S) * 1000;

/** How long walking in takes (pushing a new desk takes longer). */
export function enterMs(p: Placed, a: Actor): number {
  return a.bringsDesk ? pushMs(p) + STEP_MS : walkMs(p);
}

/** How long leaving takes, from standing up to gone. */
export function leaveMs(p: Placed, a: Actor): number {
  return STAND_UP_MS + (a.takesDesk ? STEP_MS + pushMs(p) : walkMs(p));
}

export class Cast {
  readonly actors = new Map<string, Actor>();
  /** Desks, left to right. */
  readonly desks: Desk[] = [];
  /** Office life: what the free clankers get up to (pure decoration). */
  readonly life = new Ambience({ doorX: doorX() });
  private synced = false;
  private nextDesk = 1;
  /** Where each desk is drawn while it slides to close a gap. */
  private shownX = new Map<number, number>();
  private lastLayoutMs = 0;
  /** Folded questions the person clicked open again: key → until when. */
  private askOpenUntil = new Map<string, number>();

  /** The person clicked the little house: show "Can I go home?" again for a while. */
  openAsk(key: string, now: number) {
    this.askOpenUntil.set(key, now + ASK_REOPEN_MS);
  }

  /** Asks to go home, but nobody answered for a while: shown as a little house instead. */
  askFolded(a: Actor, ui: UiState, now: number): boolean {
    if (!asksToGoHome(a, ui, now) || (this.askOpenUntil.get(a.key) ?? 0) > now) return false;
    return now - a.session.statusSinceMs - FINISHED_TALK_MS >= ASK_FOLD_MS;
  }

  private newDesk(owner: string): number {
    const id = this.nextDesk++;
    this.desks.push({ id, owner });
    return id;
  }

  private emptyDesks(): number {
    let n = this.desks.filter((d) => !d.owner).length;
    for (const a of this.actors.values()) if (a.phase === "leaving" && !a.takesDesk) n++;
    return n;
  }

  private startLeaving(a: Actor, now: number) {
    a.takesDesk = this.emptyDesks() >= MAX_EMPTY_DESKS;
    a.phase = "leaving";
    a.sinceMs = now;
  }

  /** New snapshot from the backend. */
  update(sessions: SessionView[], now: number) {
    const seen = new Set<string>();
    // The first time, desks follow the slots, so the office looks as it did.
    const ordered = this.synced ? sessions : [...sessions].sort((a, b) => a.slot - b.slot || a.key.localeCompare(b.key));
    for (const s of ordered) {
      seen.add(s.key);
      const a = this.actors.get(s.key);
      if (wantsDesk(s)) {
        if (!a) {
          // Sessions already running when the office opens are simply there.
          const free = this.synced ? this.desks.find((d) => !d.owner) : undefined;
          const actor: Actor = { key: s.key, session: s, phase: this.synced ? "entering" : "seated", sinceMs: now, desk: 0, bringsDesk: false, takesDesk: false };
          if (free) {
            free.owner = s.key;
            actor.desk = free.id;
          } else {
            actor.desk = this.newDesk(s.key);
            actor.bringsDesk = this.synced;
          }
          this.actors.set(s.key, actor);
        } else {
          a.session = s;
          if (a.phase === "leaving") {
            // Changed their mind on the way out: back to the desk (pushing it back in if they were taking it).
            a.phase = "entering";
            a.sinceMs = now;
            a.bringsDesk = a.takesDesk;
            a.takesDesk = false;
          }
        }
      } else if (a) {
        a.session = s;
        if (a.phase !== "leaving") this.startLeaving(a, now);
      }
    }
    for (const a of this.actors.values()) {
      if (!seen.has(a.key) && a.phase !== "leaving") this.startLeaving(a, now);
    }
    this.synced = true;
  }

  sessions(): SessionView[] {
    return [...this.actors.values()].map((a) => a.session);
  }

  private gone(a: Actor) {
    this.actors.delete(a.key);
    this.askOpenUntil.delete(a.key);
    const i = this.desks.findIndex((d) => d.id === a.desk);
    if (i < 0) return;
    if (a.takesDesk) {
      this.desks.splice(i, 1);
      this.shownX.delete(a.desk);
    } else {
      this.desks[i].owner = null;
    }
  }

  private place(width: number): Layout {
    return layoutDesks(
      this.desks.map((d) => ({ desk: d.id, session: d.owner ? this.actors.get(d.owner)?.session ?? null : null })),
      width,
    );
  }

  /** Lay out the desks and move everyone along. */
  layout(width: number, now: number): Layout {
    let layout = this.place(width);
    let removed = false;
    for (const p of layout.placed) {
      const a = this.actors.get(p.session.key)!;
      const elapsed = now - a.sinceMs;
      if (a.phase === "entering" && elapsed >= enterMs(p, a)) {
        a.phase = "seated";
        a.sinceMs = now;
        a.bringsDesk = false;
      } else if (a.phase === "leaving" && elapsed >= leaveMs(p, a)) {
        this.gone(a);
        removed = true;
      }
    }
    // Leaving actors that did not fit on screen just go.
    const placedKeys = new Set(layout.placed.map((p) => p.session.key));
    for (const a of [...this.actors.values()]) {
      if (a.phase === "leaving" && !placedKeys.has(a.key)) {
        this.gone(a);
        removed = true;
      }
    }
    if (removed) layout = this.place(width);
    this.slide(layout, now);
    return layout;
  }

  /** When a desk goes, the ones to its right slide over instead of jumping. */
  private slide(layout: Layout, now: number) {
    const step = Math.max(0, Math.min(1000, now - this.lastLayoutMs)) * (SLIDE_SPEED_PX_S / 1000);
    this.lastLayoutMs = now;
    const ease = (id: number, target: number) => {
      const was = this.shownX.get(id);
      const x = was === undefined ? target : Math.abs(target - was) <= step ? target : was + Math.sign(target - was) * step;
      this.shownX.set(id, x);
      return Math.round(x / 2) * 2;
    };
    for (const p of layout.placed) p.x = ease(p.desk, p.x);
    for (const e of layout.empty) e.x = ease(e.desk, e.x);
  }
}

export interface Pose {
  /** Horizontal centre of the character. */
  x: number;
  seated: boolean;
  walking: boolean;
  /** 1 = facing right, -1 = facing left. */
  facing: 1 | -1;
  /** 0..1 how close to the door (the door opens when someone is near). */
  nearDoor: number;
  /** Left edge of their desk as drawn (it moves while pushed in or dragged out). */
  deskX: number;
  /** Holding the desk with both hands. */
  pushing: boolean;
  /** 0 = chair pulled out at the seat, 1 = pushed in under the desk; it glides, never jumps. */
  chair: number;
}

/** How long sliding the chair in or out takes. */
export const CHAIR_MS = 350;
const ease = (t: number) => Math.max(0, Math.min(1, t));

export function pose(p: Placed, a: Actor, now: number): Pose {
  const seat = seatX(p);
  const door = doorX();
  const elapsed = now - a.sinceMs;
  const near = (x: number) => Math.max(0, 1 - Math.abs(x - door) / 40);
  const still = { deskX: p.x, pushing: false, chair: 0 };
  const tucked = { ...still, chair: 1 };
  if (a.phase === "entering") {
    if (a.bringsDesk) {
      const push = pushMs(p);
      if (elapsed < push) {
        // Pushing the new desk out of the door and along to its place.
        const t = Math.max(0, elapsed / push);
        const deskX = deskOutside(p) + (p.x - deskOutside(p)) * t;
        return { x: deskX - HOLD, seated: false, walking: true, facing: 1, nearDoor: Math.max(near(deskX - HOLD), near(deskX + p.deskW / 2)), deskX, pushing: true, chair: 1 };
      }
      const t = Math.min(1, (elapsed - push) / STEP_MS);
      return { x: p.x - HOLD + (seat - p.x + HOLD) * t, seated: false, walking: true, facing: 1, nearDoor: 0, ...still, chair: ease((STEP_MS - (elapsed - push)) / CHAIR_MS) };
    }
    const walk = walkMs(p);
    const t = Math.min(1, elapsed / walk);
    const x = door + (seat - door) * t;
    // Pulls the chair out just before sitting.
    return { x, seated: false, walking: true, facing: seat >= door ? 1 : -1, nearDoor: near(x), ...still, chair: ease((walk - elapsed) / CHAIR_MS) };
  }
  if (a.phase === "leaving") {
    // Stands up, then pushes the chair in before walking off.
    if (elapsed < STAND_UP_MS) return { x: seat, seated: false, walking: false, facing: -1, nearDoor: 0, ...still, chair: ease((elapsed - (STAND_UP_MS - CHAIR_MS)) / CHAIR_MS) };
    const out = elapsed - STAND_UP_MS;
    if (a.takesDesk) {
      if (out < STEP_MS) {
        // Round to the edge of the desk...
        const t = out / STEP_MS;
        return { x: seat + (p.x - HOLD - seat) * t, seated: false, walking: true, facing: -1, nearDoor: 0, ...tucked };
      }
      // ...and drag it backwards out of the door.
      const t = Math.min(1, (out - STEP_MS) / pushMs(p));
      const deskX = p.x + (deskOutside(p) - p.x) * t;
      return { x: deskX - HOLD, seated: false, walking: true, facing: 1, nearDoor: Math.max(near(deskX - HOLD), near(deskX + p.deskW / 2)), deskX, pushing: true, chair: 1 };
    }
    const t = Math.min(1, out / walkMs(p));
    const x = seat + (door - seat) * t;
    return { x, seated: false, walking: true, facing: door >= seat ? 1 : -1, nearDoor: near(x), ...tucked };
  }
  return { x: seat, seated: true, walking: false, facing: 1, nearDoor: 0, ...still };
}

// --- The boss's visit ----------------------------------------------------------
// Now and then someone in a suit comes in, tells everyone to get back to work,
// and the free clankers answer "Yes!". Pure decoration: nothing waits on it and nobody's state changes.

export const BOSS_WALK_MS = 2000;
/** The boss talks; everyone free listens (their bubbles hide). */
export const BOSS_TALK_MS = 2200;
/** Then they answer "Yes!" one by one while the boss waits, and he leaves. */
export const REPLIES_MS = 2000;
export const REPLY_STAGGER_MS = 180;
export const REPLY_MS = 1400;
export const VISIT_MS = 2 * BOSS_WALK_MS + BOSS_TALK_MS + REPLIES_MS;

let bossEveryMs = 20 * 60_000;

/** How often the boss comes by (the demo makes it often). */
export function setBossEvery(ms: number) {
  bossEveryMs = ms;
}

export interface BossPose {
  x: number;
  walking: boolean;
  facing: 1 | -1;
  talking: boolean;
  /** Milliseconds since the answers started, or null outside them. */
  replies: number | null;
  nearDoor: number;
}

function visitOffset(index: number, room: number): number {
  let h = Math.imul(index ^ 0x5bd1e995, 2654435761) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return room > 0 ? h % room : 0;
}

/** Where the boss is at `now`, or null when not visiting. Same answer for the same time. */
export function bossVisit(now: number, everyMs = bossEveryMs): BossPose | null {
  const index = Math.floor(now / everyMs);
  const start = index * everyMs + visitOffset(index, everyMs - VISIT_MS);
  const t = now - start;
  if (t < 0 || t >= VISIT_MS) return null;
  const door = doorX();
  // In front of the first desk; his bubble opens over the door, where nobody else talks.
  const stop = OFFICE_LEFT + 24;
  const near = (x: number) => Math.max(0, 1 - Math.abs(x - door) / 40);
  if (t < BOSS_WALK_MS) {
    const x = door + (stop - door) * (t / BOSS_WALK_MS);
    return { x, walking: true, facing: 1, talking: false, replies: null, nearDoor: near(x) };
  }
  if (t < BOSS_WALK_MS + BOSS_TALK_MS) return { x: stop, walking: false, facing: 1, talking: true, replies: null, nearDoor: 0 };
  const answering = t - BOSS_WALK_MS - BOSS_TALK_MS;
  if (answering < REPLIES_MS) return { x: stop, walking: false, facing: 1, talking: false, replies: answering, nearDoor: 0 };
  const x = stop + (door - stop) * ((answering - REPLIES_MS) / BOSS_WALK_MS);
  return { x, walking: true, facing: -1, talking: false, replies: null, nearDoor: near(x) };
}

/** Whether the `i`-th one to answer is saying "Yes!" right now. */
export function replying(boss: BossPose | null, i: number): boolean {
  if (!boss || boss.replies === null) return false;
  const t = boss.replies - i * REPLY_STAGGER_MS;
  return t >= 0 && t < REPLY_MS;
}

export function isAngry(a: Actor, ui: UiState, now: number): boolean {
  return a.phase === "seated" && a.session.status === "done" && ui.declined.get(a.key) === a.session.statusSinceMs && (ui.angryUntil.get(a.key) ?? 0) > now;
}

/** Done, has said so, and now asks "Can I go home?". */
export function asksToGoHome(a: Actor, ui: UiState, now: number): boolean {
  const s = a.session;
  return (
    a.phase === "seated" &&
    s.status === "done" &&
    s.backgroundTasks === 0 &&
    now - s.statusSinceMs >= FINISHED_TALK_MS &&
    ui.declined.get(a.key) !== s.statusSinceMs
  );
}

// --- The "Can I go home?" bubble and its buttons -----------------------------

export const ASK_BUBBLE = { w: 100, h: 32, bottom: 34 };
/** After this long without an answer, the question folds into a little house over the desk. */
export const ASK_FOLD_MS = 45_000;
/** Clicking the little house shows the question again for this long. */
export const ASK_REOPEN_MS = 20_000;
/** The little house: top-left corner of the desk slot, where it never covers a bubble. */
export const ASK_ICON = { w: 32, h: 28, bottom: 34 };

export function askIconGeometry(p: Placed): { x: number; y: number; w: number; h: number } {
  return { x: p.x + 2, y: ASK_ICON.bottom - ASK_ICON.h, w: ASK_ICON.w, h: ASK_ICON.h };
}
export const BUTTON = { w: 36, h: 14 };

export interface AskGeometry {
  box: { x: number; y: number; w: number; h: number };
  yes: { x: number; y: number; w: number; h: number };
  no: { x: number; y: number; w: number; h: number };
}

export function askGeometry(p: Placed): AskGeometry {
  // Never wider than its own desk slot, so it does not cover the next bubble.
  const w = Math.max(84, Math.min(ASK_BUBBLE.w, p.w + GAP - 4));
  const box = { x: p.x + 2, y: ASK_BUBBLE.bottom - ASK_BUBBLE.h, w, h: ASK_BUBBLE.h };
  const by = box.y + box.h - BUTTON.h - 4;
  const gap = 8;
  const left = box.x + (box.w - 2 * BUTTON.w - gap) / 2;
  return {
    box,
    yes: { x: left, y: by, w: BUTTON.w, h: BUTTON.h },
    no: { x: left + BUTTON.w + gap, y: by, w: BUTTON.w, h: BUTTON.h },
  };
}

// --- What can be clicked -----------------------------------------------------

export type Target =
  | { kind: "session"; key: string }
  | { kind: "yes"; key: string }
  | { kind: "no"; key: string }
  /** The folded "Can I go home?" (a little house): opens it again. */
  | { kind: "ask"; key: string }
  | { kind: "grip" };

export function targetId(t: Target): string {
  return t.kind === "grip" ? "grip" : `${t.kind}|${t.key}`;
}

export function parseTarget(id: string | null): Target | null {
  if (!id) return null;
  if (id === "grip") return { kind: "grip" };
  const bar = id.indexOf("|");
  if (bar < 0) return null;
  const kind = id.slice(0, bar);
  const key = id.slice(bar + 1);
  return kind === "session" || kind === "yes" || kind === "no" || kind === "ask" ? { kind, key } : null;
}

/** Clickable areas, most specific first (the first match wins). */
export function hitBoxes(layout: Layout, cast: Cast, ui: UiState, now: number): HitBox[] {
  // The first box under the cursor wins, so the order follows what is drawn on
  // top: open questions (the right one covers its left neighbour), then houses.
  const asks: HitBox[] = [];
  const houses: HitBox[] = [];
  const sessions: HitBox[] = [];
  for (const p of layout.placed) {
    const a = cast.actors.get(p.session.key);
    if (!a) continue;
    if (cast.askFolded(a, ui, now)) {
      // While they chat, the house steps aside: nothing to click there then.
      if (!cast.life.beat(a.key, now)?.line) houses.push({ key: targetId({ kind: "ask", key: a.key }), ...askIconGeometry(p) });
    } else if (asksToGoHome(a, ui, now)) {
      const g = askGeometry(p);
      asks.unshift({ key: targetId({ kind: "yes", key: a.key }), ...g.yes }, { key: targetId({ kind: "no", key: a.key }), ...g.no });
    }
    if (a.phase !== "leaving") sessions.push({ key: targetId({ kind: "session", key: a.key }), x: p.x, y: p.y, w: p.w, h: p.h });
  }
  return [...asks, ...houses, { key: "grip", ...GRIP }, ...sessions];
}

export function hitTest(boxes: HitBox[], x: number, y: number): Target | null {
  const b = boxes.find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
  return b ? parseTarget(b.key) : null;
}
