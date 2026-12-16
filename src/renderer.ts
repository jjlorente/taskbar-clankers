// Draws the office in pixel art. What happens
// (who walks, who asks) is decided in scene.ts; this file only draws it.
//
// Everything is painted into a buffer at a whole number of pixels per CSS px,
// on a grid where one art pixel is 2 CSS px and text uses 1 CSS px "font
// pixels", then copied to the screen in one go.

import { paint, Arm, ARMS, Body, CELL, SEATED_HEIGHT, STAND_FEET, walkArm, WALK } from "./art/character";
import { CAP_TOP, LINE_HEIGHT, measure, textImage, wrap, fit } from "./art/font";
import {
  DESK_TOP,
  FLOOR,
  drawBubbleBox,
  drawButton,
  drawChair,
  drawDesk,
  drawDoor,
  drawGrip,
  drawIcon,
  drawLaptop,
  drawNamePlate,
  drawProp,
  drawZ,
  BubbleShape,
  iconSize,
  LAPTOP_W,
  namePlateWidth,
  Prop,
  propWidth,
  Screen,
  SKIES,
} from "./art/office";
import { C, INK, internLook, look, Look, PAPER } from "./art/palette";
import { clearRasters, Painter, Rows, toArt } from "./art/pixels";
import { drawCarried, drawCat, drawDoorDecor, drawDuck, drawGarland, drawHeld, drawNote, drawPlane, drawSheet, drawTreat, Held, snackOf } from "./art/life";
import { darkness, dayPart, season } from "./season";
import { Beat, catAt, Extra, lineText, Member, planeAt, Treat, visitorAt } from "./ambient";
import { t } from "./i18n";
import { DOOR, doorX, GAP, GRIP, Layout, Placed, SEAT_OFFSET, STRIP_HEIGHT, SUBAGENT_WIDTH } from "./layout";
import { Actor, askGeometry, askIconGeometry, asksToGoHome, BossPose, bossVisit, Cast, replying, FINISHED_TALK_MS, HELLO_MS, isAngry, pose, Pose, Target, UiState } from "./scene";
import type { SessionView, Status, SubagentView, ToolKind } from "./types";

const MISHAP_MS = 1500;
/** CSS y of the bottom of speech bubbles: their tail ends just above the antennas. */
const BUBBLE_BOTTOM = (FLOOR - SEATED_HEIGHT - 3) * 2;

export interface Toast {
  text: string;
  untilMs: number;
}

export interface SceneState {
  now: number;
  hovered: Target | null;
  toasts: Map<string, Toast>;
  ui: UiState;
}

// --- Timing ------------------------------------------------------------------------

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Frame index for an animation of `n` frames, `ms` each, offset per character. */
function frame(now: number, ms: number, n: number, phase = 0): number {
  return Math.floor((now + phase) / ms) % n;
}

function blinking(now: number, phase: number): boolean {
  return (now + phase) % 4200 < 140;
}

// --- Status → body -------------------------------------------------------------------

const LED: Record<Status, string> = {
  ready: "#3F8F6A",
  thinking: C.think,
  working: C.ok,
  needsPermission: C.alert,
  needsAnswer: C.question,
  done: "#4A4560",
  failed: C.fail,
  compacting: C.compact,
  ended: "#4A4560",
};

type Mood = "ready" | "typing" | "thinking" | "compacting" | "permission" | "question" | "failed" | "proud" | "tired" | "sleep" | "angry";

function moodOf(a: Actor, ui: UiState, now: number): Mood {
  const s = a.session;
  switch (s.status) {
    case "working":
      return "typing";
    case "thinking":
      return "thinking";
    case "compacting":
      return "compacting";
    case "needsPermission":
      return "permission";
    case "needsAnswer":
      return "question";
    case "failed":
      return "failed";
    case "done":
      if (isAngry(a, ui, now)) return "angry";
      if (ui.declined.get(a.key) === s.statusSinceMs) return "sleep";
      if (now - s.statusSinceMs < FINISHED_TALK_MS) return "proud";
      return asksToGoHome(a, ui, now) ? "tired" : "sleep";
    default:
      return "ready";
  }
}

function seatedBody(s: SessionView, mood: Mood, now: number, phase: number, talking: boolean): Body {
  const blink = blinking(now, phase);
  const eyes = blink ? "blink" : "open";
  const mouthTalk = talking && frame(now, 200, 2, phase) === 0 ? "open" : "smile";
  const base: Body = { seated: true, facing: 1, bob: 0, lean: 0, near: ARMS.rest, far: null, eyes, mouth: "smile", led: LED[s.status] };
  switch (mood) {
    case "typing": {
      const f = frame(now, 133, 2, phase);
      return { ...base, near: f ? ARMS.typeA : ARMS.typeB, far: f ? ARMS.farTypeB : ARMS.farTypeA, mouth: mouthTalk };
    }
    case "compacting": {
      const f = frame(now, 200, 2, phase);
      return { ...base, near: f ? ARMS.typeA : ARMS.typeB, far: f ? ARMS.farTypeB : ARMS.farTypeA, eyes: blink ? "blink" : "open", mouth: "flat" };
    }
    case "thinking":
      return { ...base, near: ARMS.think, eyes: blink ? "blink" : "up", mouth: "flat", led: frame(now, 400, 2, phase) ? C.think : "#4A4560" };
    case "permission": {
      const f = frame(now, 267, 2, phase);
      return { ...base, near: f ? ARMS.raiseA : ARMS.raiseB, mouth: mouthTalk, led: frame(now, 400, 2) ? C.alert : "#7A2A2A" };
    }
    case "question": {
      const f = frame(now, 267, 2, phase);
      return { ...base, far: f ? ARMS.scratchA : ARMS.scratchB, eyes: blink ? "blink" : "up", mouth: "flat" };
    }
    case "failed":
      return { ...base, near: ARMS.facepalm, eyes: "sad", mouth: "frown", sweat: true };
    case "proud":
      return { ...base, eyes: "happy", mouth: mouthTalk === "open" ? "open" : "smile", led: C.ok };
    case "tired": {
      const yawn = frame(now, 1600, 3, phase) === 0;
      return { ...base, eyes: yawn ? "closed" : "blink", mouth: yawn ? "yawn" : "flat", led: "#4A4560" };
    }
    case "angry":
      return { ...base, near: ARMS.crossed, eyes: "angry", mouth: "frown", flush: true, led: C.alert };
    case "sleep": {
      const breathe = frame(now, s.idle ? 1200 : 800, 2, phase);
      return { ...base, near: ARMS.pillow, eyes: "closed", mouth: "flat", headDown: true, bob: 3 + breathe, lean: 3, led: null };
    }
    default:
      return { ...base, mouth: "smile" };
  }
}

function standingBody(s: SessionView, pz: Pose, a: Actor, now: number, phase: number): Body {
  const blink = blinking(now, phase);
  const talking = (a.phase === "entering" && now - a.sinceMs < HELLO_MS) || a.phase === "leaving";
  const mouth = talking && frame(now, 200, 2) === 0 ? "open" : "smile";
  if (pz.walking) {
    // Pushing a desk: slower steps, both hands on it.
    const f = frame(now, pz.pushing ? 200 : 133, 4, phase);
    const w = WALK[f];
    if (pz.pushing) {
      return { seated: false, facing: pz.facing, bob: w.bob, lean: 1, near: ARMS.push, far: ARMS.farPush, feet: w.feet, eyes: blink ? "blink" : "open", mouth: "flat", led: LED[s.status] };
    }
    return { seated: false, facing: pz.facing, bob: w.bob, lean: 0, near: walkArm(f), far: null, feet: w.feet, eyes: blink ? "blink" : "open", mouth, led: LED[s.status] };
  }
  // Just stood up to leave: waves goodbye.
  const wave: Arm = frame(now, 200, 2) ? ARMS.waveA : ARMS.waveB;
  return { seated: false, facing: pz.facing, bob: 0, lean: 0, near: a.phase === "leaving" ? wave : ARMS.hangStanding, far: null, feet: STAND_FEET, eyes: blink ? "blink" : "happy", mouth, led: LED[s.status] };
}

// --- Office life ---------------------------------------------------------------------

interface LifePose {
  body: Body;
  held: Held | null;
  duck: boolean;
  sheet: boolean;
  /** Music notes floating up. */
  notes: boolean;
}

/** How a clanker looks while doing a bit of office life (see ambient.ts), turned to whoever it is about. */
function lifePose(base: Body, beat: Beat, now: number, phase: number): LifePose {
  const pose = actPose(base, beat, now, phase);
  if (beat.toward !== -1 || beat.act === "sleeptalk" || pose.held) return pose;
  // Turned the other way, a hand raised to the face would land behind the head: keep it down.
  const toFace = [ARMS.sip, ARMS.think, ARMS.phone].includes(pose.body.near!);
  pose.body = { ...pose.body, lookBack: true, near: toFace ? ARMS.rest : pose.body.near };
  return pose;
}

function actPose(base: Body, beat: Beat, now: number, phase: number): LifePose {
  const t = now - beat.from;
  const left = beat.until - now;
  const blink = blinking(now, phase);
  const talk = beat.line && frame(now, 200, 2, phase) === 0 ? "open" : "smile";
  const calm: Body = { ...base, near: ARMS.rest, far: null, lean: 0, bob: 0, eyes: blink ? "blink" : "open", mouth: talk, headDown: false, sweat: false, flush: false };
  const out = (body: Body, extra: Partial<LifePose> = {}): LifePose => ({ body, held: null, duck: false, sheet: false, notes: false, ...extra });
  switch (beat.act) {
    case "talk":
      return out({ ...calm, near: frame(now, 700, 3, phase) === 1 ? ARMS.think : ARMS.rest });
    case "stretch":
      return out(t > 250 && left > 400 ? { ...calm, near: ARMS.upA, far: ARMS.scratchB, eyes: "closed", mouth: "yawn" } : calm);
    case "yawn":
      return out(t > 200 && t < 1800 ? { ...calm, near: ARMS.sip, eyes: "closed", mouth: "yawn" } : calm);
    case "sip": {
      const up = frame(now, 900, 2, phase) === 0 && left > 500;
      return out({ ...calm, near: up ? ARMS.sip : ARMS.rest, eyes: up ? "closed" : calm.eyes, mouth: up ? "flat" : talk }, { held: "mug" });
    }
    case "snack": {
      const up = frame(now, 700, 2, phase) === 0;
      return out({ ...calm, near: up ? ARMS.sip : ARMS.rest, mouth: up ? "flat" : frame(now, 150, 2) ? "open" : "smile" }, { held: snackOf(season(now)) });
    }
    case "phone":
      return out({ ...calm, near: ARMS.phone, eyes: blink ? "blink" : "up" }, { held: "phone" });
    case "laugh":
      return out({ ...calm, eyes: "happy", mouth: "open", bob: frame(now, 160, 2, phase) });
    case "wave":
      return out({ ...calm, near: frame(now, 200, 2) ? ARMS.upA : ARMS.upB, eyes: "happy" });
    case "cheer": {
      const f = frame(now, 180, 2);
      return out({ ...calm, near: f ? ARMS.upA : ARMS.upB, far: f ? ARMS.scratchB : ARMS.scratchA, eyes: "happy", mouth: "open", bob: f });
    }
    case "clap":
      return out({ ...calm, near: frame(now, 140, 2) ? ARMS.clapA : ARMS.clapB, far: ARMS.farClap, eyes: "happy", mouth: "open" });
    case "think":
      return out({ ...calm, near: ARMS.think, eyes: blink ? "blink" : "up", mouth: "flat" });
    case "nod":
      return out({ ...calm, lean: frame(now, 300, 2, phase), eyes: "happy" });
    case "duck":
      return out({ ...calm, eyes: blink ? "blink" : "open" }, { duck: true });
    case "doodle":
      return out({ ...calm, near: frame(now, 300, 2, phase) ? ARMS.typeA : ARMS.typeB, mouth: "flat" }, { sheet: true });
    case "throw":
      return out({ ...calm, near: t < 450 ? ARMS.rest : ARMS.release, far: t < 450 ? ARMS.scratchA : null, eyes: t < 450 ? "open" : "happy", mouth: t < 450 ? "flat" : talk });
    case "startled":
      return out({ ...calm, eyes: t < 900 ? "open" : "angry", mouth: "open", flush: true, sweat: t < 900 });
    case "look":
      return out({ ...calm, eyes: "up", mouth: "flat" });
    case "sleeptalk":
      return out(base);
    case "listen":
      // Nods now and then while the other one talks.
      return out({ ...calm, mouth: "smile", lean: frame(now, 900, 3, phase) === 0 ? 1 : 0 });
    case "bop": {
      const f = frame(now, 250, 2, phase);
      return out({ ...calm, lean: f, bob: f, eyes: frame(now, 1000, 2, phase) ? "closed" : "happy", mouth: talk === "open" ? "open" : "smile" }, { notes: true });
    }
  }
}

/** 0..1 how close the office cat or a visitor is to the door (it opens for them too). */
function catNearDoor(cast: Cast, now: number): number {
  let near = 0;
  for (const e of cast.life.extras(now)) {
    const at = e.kind === "cat" ? catAt(e, now) : e.kind === "visitor" ? visitorAt(e, now) : null;
    if (at) near = Math.max(near, 1 - Math.abs(at.x - doorX()) / 40);
  }
  return near;
}

const visitorLooks = new Map<Treat, Look>();

/** The pizza courier (red shirt and cap) and the one bringing a cake (pink jumper). */
function visitorLook(item: Treat): Look {
  const hit = visitorLooks.get(item);
  if (hit) return hit;
  const base = look(item === "pizza" ? 3 : 6, `visitor ${item}`);
  const shirt = item === "pizza" ? { c: "#C8324A", C: "#8E2236", l: "#E0566B" } : { c: "#E58FB0", C: "#B8607F", l: "#F4B6CB" };
  const v: Look = { ...base, key: `visitor-${item}`, glasses: false, pal: { ...base.pal, ...shirt, p: "#3A3F55", P: "#2A2E40" } };
  visitorLooks.set(item, v);
  return v;
}

function drawVisitor(p: Painter, e: Extra, now: number) {
  const at = visitorAt(e, now);
  if (!at || !e.item) return;
  const x = toArt(at.x);
  const f = frame(now, 133, 4);
  const w = WALK[f];
  const bob = at.walking ? w.bob : 0;
  const body: Body = {
    seated: false,
    facing: at.facing,
    bob,
    lean: 0,
    near: at.carrying ? ARMS.push : at.walking ? walkArm(f) : ARMS.hangStanding,
    far: at.carrying ? ARMS.farPush : null,
    feet: at.walking ? w.feet : STAND_FEET,
    eyes: "happy",
    mouth: at.talking && frame(now, 200, 2) === 0 ? "open" : "smile",
    led: null,
    noAntenna: true,
  };
  const layers = paint(visitorLook(e.item), body, p.a);
  p.rect(x - 4, FLOOR, 9, 1, C.shadow);
  drawLayer(p, layers.back, x, false);
  drawLayer(p, layers.front, x, false);
  if (e.item === "pizza") {
    // A red cap with its peak to the front.
    const top = FLOOR - 21 + bob;
    p.rect(x - 6, top - 1, 12, 3, INK);
    p.rect(x - 5, top, 10, 1, "#C8324A");
    p.rect(at.facing === 1 ? x + 5 : x - 9, top + 1, 4, 1, INK);
  }
  if (at.carrying) drawCarried(p, e.item, x + 7 * at.facing, FLOOR - 12 + bob);
}

function lifeSpeech(beat: Beat): Speech | null {
  if (!beat.line) return null;
  const text = lineText(beat.line);
  if (beat.act === "sleeptalk") return { text, icon: null, accent: C.compact, shape: "cloud", bounce: false };
  const happy = beat.act === "cheer" || beat.act === "clap" || beat.act === "wave";
  return { text, icon: null, accent: happy ? C.ok : C.lavender, shape: "round", bounce: false };
}

// --- The boss -----------------------------------------------------------------------

let bossLook: Look | null = null;

/** Grey hair, a navy suit, polished shoes. */
function theBoss(): Look {
  if (bossLook) return bossLook;
  const base = look(0, "the boss");
  bossLook = {
    key: "boss",
    hairStyle: 1,
    glasses: false,
    pal: {
      ...base.pal,
      c: "#2F3550", C: "#22263B", l: "#454C6E",
      h: "#9A98A8", H: "#6F6D80", j: "#C9C7D4",
      s: "#F4CBA6", S: "#D9997F", b: "#F09A8A",
      p: "#2F3550", P: "#22263B",
      f: "#2A2233", F: "#4A4560",
    },
  };
  return bossLook;
}

function bossBody(boss: BossPose, now: number): Body {
  const base = { seated: false, facing: boss.facing, lean: 0, far: null, led: null, suit: true, noAntenna: true } as const;
  if (boss.walking) {
    const f = frame(now, 133, 4);
    const w = WALK[f];
    return { ...base, bob: w.bob, near: walkArm(f), feet: w.feet, eyes: "angry", mouth: "flat" };
  }
  if (!boss.talking) {
    // Hands on hips, satisfied, while they answer.
    return { ...base, bob: 0, near: ARMS.hangStanding, feet: STAND_FEET, eyes: "happy", mouth: "smile" };
  }
  const wag = frame(now, 200, 2);
  return { ...base, bob: 0, near: wag ? ARMS.pointA : ARMS.pointB, feet: STAND_FEET, eyes: "angry", mouth: frame(now, 160, 2) ? "open" : "flat", flush: true };
}

// --- Silhouettes for the hover outline ----------------------------------------------

const silhouettes = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

function silhouette(img: HTMLCanvasElement): HTMLCanvasElement {
  const hit = silhouettes.get(img);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = PAPER;
  g.fillRect(0, 0, c.width, c.height);
  silhouettes.set(img, c);
  return c;
}

function drawLayer(p: Painter, img: HTMLCanvasElement, cx: number, outlined: boolean) {
  const x = (cx - CELL.cx) * p.a;
  const y = (FLOOR - CELL.floor) * p.a;
  if (outlined) {
    const s = silhouette(img);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) p.ctx.drawImage(s, x + dx * p.a, y + dy * p.a);
  }
  p.ctx.drawImage(img, x, y);
}

// --- Interns -------------------------------------------------------------------------

const INTERN_STAND: Rows = [
  "..ooo..",
  ".ohhhjo",
  "ohhhhho",
  "ohhHsso",
  "ohSeseo",
  ".oSsbo.",
  "..ooo..",
  ".occco.",
  "olcwcCo",
  "osccCso",
  ".oCCCo.",
  ".opoPo.",
  "ofFoFfo",
  "ooooooo",
];
const INTERN_STEP: Rows = [
  ...INTERN_STAND.slice(0, 11),
  "opo.oPo",
  "ofFoFfo",
  "ooo.ooo",
];
const INTERN_BLINK: Rows = INTERN_STAND.map((r, i) => (i === 4 ? "ohSSsSo" : r));

const TOOL_ICON: Record<ToolKind, string> = {
  edit: "edit",
  read: "read",
  search: "search",
  shell: "shell",
  web: "web",
  agent: "agent",
  plan: "plan",
  todo: "todo",
  question: "question",
  mcp: "mcp",
  skill: "skill",
  other: "other",
};

function drawIntern(p: Painter, s: SessionView, sub: SubagentView, x: number, i: number, now: number) {
  const lk = internLook(s.slot, i, sub.agentType);
  const phase = hash(sub.id) % 1000;
  const walking = frame(now, 2600, 3, phase) !== 0;
  const step = walking ? frame(now, 200, 2, phase) : 0;
  const facing = frame(now, 3100, 2, phase) === 0;
  const rows = step ? INTERN_STEP : blinking(now, phase) ? INTERN_BLINK : INTERN_STAND;
  const top = FLOOR + 1 - rows.length;
  p.rect(x + 1, FLOOR, 6, 1, C.shadow);
  p.sprite(rows, lk.pal, lk.key, x, top, !facing);
  if (sub.activity) {
    const icon = TOOL_ICON[sub.activity.tool];
    const { w, h } = iconSize(icon);
    const bob = frame(now, 400, 2, phase);
    drawIcon(p, icon, x + Math.floor((7 - w) / 2), top - h - 2 - bob, C.compact);
  }
}

// --- Desks ----------------------------------------------------------------------------

const PROPS: Prop[] = ["mug", "plant", "books", "notes", "lamp"];

function screenFor(s: SessionView, mood: Mood, now: number, phase: number): Screen {
  switch (mood) {
    case "typing":
      return { kind: "code", color: C.glow, frame: frame(now, 267, 10, phase) };
    case "compacting":
      return { kind: "code", color: C.compact, frame: frame(now, 400, 10, phase) };
    case "thinking":
      return { kind: "code", color: C.think, frame: frame(now, 800, 10, phase) };
    case "permission":
      return { kind: "solid", color: frame(now, 400, 2) ? C.question : "#B8782A" };
    case "question":
      return { kind: "code", color: C.question, frame: 3 };
    case "failed":
      return { kind: "solid", color: C.fail };
    default:
      return s.status === "ready" ? { kind: "code", color: C.glowDim, frame: 1 } : { kind: "off" };
  }
}

/** A desk with its laptop, name plate and prop; `s` is null for an empty desk. */
function drawDeskSet(p: Painter, s: SessionView | null, cssX: number, deskW: number, desk: number, mood: Mood, seated: boolean, now: number, phase: number) {
  const x = toArt(cssX);
  const w = Math.floor(deskW / 2);
  drawDesk(p, x, w);
  drawGarland(p, season(now), x, w, DESK_TOP, frame(now, 700, 3, desk * 233));
  const lx = Math.min(x + 14, x + w - LAPTOP_W - 1);
  const open = !!s && seated && mood !== "sleep" && mood !== "tired" && mood !== "proud" && mood !== "angry";
  const glow = darkness(now);
  drawLaptop(p, lx, open, s ? screenFor(s, mood, now, phase) : { kind: "off" }, glow);
  // Name plate and a prop (the desk's own: it stays with the desk) on what is left.
  let free = lx + LAPTOP_W + 2;
  const end = x + w - 2;
  const prop = PROPS[hash(`desk${desk}`) % PROPS.length];
  const room = end - free;
  const pw = propWidth(prop);
  const plateRoom = room - pw - 2;
  // Only when the whole name fits: a cut name says nothing (it is in the tooltip).
  if (s && namePlateWidth(s.name) <= plateRoom) {
    drawNamePlate(p, free, s.name);
    free += namePlateWidth(s.name) + 2;
  }
  if (end - free >= pw) {
    // On while someone works there; off once they get up to leave.
    const lampOn = !!s && seated && !(mood === "sleep" && s.idle);
    drawProp(p, prop, end - pw, lampOn, s && (mood === "typing" || mood === "ready") ? frame(now, 400, 3, phase) : -1, glow);
  }
}

/** Chair at a desk: 0 = pulled out at the seat, 1 = pushed in under the desk. */
function chairAt(p: Painter, cssX: number, tucked: number) {
  drawChair(p, toArt(cssX + SEAT_OFFSET) + Math.round(6 * tucked));
}

/** Chair pushed in under an empty desk (or one on the move). */
function tuckedChair(p: Painter, cssX: number) {
  chairAt(p, cssX, 1);
}

/** Things coming out of (or going into) the door are hidden left of its opening. */
function clipToOffice(p: Painter, width: number, draw: () => void) {
  p.ctx.save();
  p.ctx.beginPath();
  const left = (DOOR.x + 4) * p.m;
  p.ctx.rect(left, 0, width * p.m - left, STRIP_HEIGHT * p.m);
  p.ctx.clip();
  draw();
  p.ctx.restore();
}

// --- Speech ----------------------------------------------------------------------------

interface Speech {
  text: string;
  icon: string | null;
  accent: string;
  shape: BubbleShape;
  bounce: boolean;
  /** Waiting for the person (a question, a permission): drawn so it can't be missed. */
  attention?: boolean;
}

function dots(now: number): string {
  return ".".repeat(1 + (Math.floor(now / 400) % 3));
}

/** The step of its task list it is on, with "2/4" when the list is longer. */
function taskText(s: SessionView): string | null {
  if (!s.task) return null;
  return s.taskTotal > 1 ? `${s.taskIndex}/${s.taskTotal} ${s.task}` : s.task;
}

function seatedSpeech(a: Actor, ui: UiState, now: number): Speech | null {
  const s = a.session;
  const say = t().say;
  switch (s.status) {
    case "needsPermission": {
      const tool = s.attentionMessage && /^[\w.-]{1,30}$/.test(s.attentionMessage) ? s.attentionMessage : null;
      return { text: tool ? say.permissionFor(tool) : say.permission, icon: "bang", accent: C.alert, shape: "spiky", bounce: true, attention: true };
    }
    case "needsAnswer":
      return { text: say.question, icon: "question", accent: C.question, shape: "round", bounce: true, attention: true };
    case "failed":
      return { text: say.failed, icon: "cross", accent: C.alert, shape: "ink", bounce: false };
    case "thinking":
      return { text: taskText(s) ?? s.narration ?? say.thinking + dots(now), icon: null, accent: C.think, shape: "cloud", bounce: false };
    case "working": {
      const act = s.activity;
      const fallback = act ? t().tool[act.tool] + (act.detail ? `: ${act.detail}` : "") : say.thinking + dots(now);
      return { text: taskText(s) ?? s.narration ?? fallback, icon: act ? TOOL_ICON[act.tool] : null, accent: "#3F8F7E", shape: "round", bounce: false };
    }
    case "compacting":
      return { text: say.compacting, icon: "compact", accent: C.compact, shape: "round", bounce: false };
    case "done":
      if (isAngry(a, ui, now)) return { text: say.grumpy, icon: null, accent: C.alert, shape: "spiky", bounce: true };
      if (now - s.statusSinceMs < FINISHED_TALK_MS) return { text: say.finished, icon: "todo", accent: "#3F8F7E", shape: "round", bounce: false };
      return null;
    default:
      return null;
  }
}

const BOUNCE = [0, 1, 1, 0];

/** Bubble with up to 2 lines; `left` and `maxW` in CSS px, `tailX` in art px. */
function speechBubble(p: Painter, left: number, maxW: number, tailX: number, sp: Speech, now: number, width: number) {
  const icon = sp.icon ? iconSize(sp.icon) : null;
  // Icon column: 3 art px of margin on the left, 2 before the text.
  const iconW = icon ? icon.w * 2 + 6 : 0;
  const lines = wrap(sp.text, maxW - 12 - iconW, 2);
  const textW = Math.max(...lines.map(measure));
  const w = Math.ceil((textW + iconW + 12) / 2);
  const h = Math.max(Math.ceil((lines.length * LINE_HEIGHT + 4) / 2), icon ? icon.h + 4 : 0);
  const bounce = sp.bounce ? (sp.attention ? ATTENTION_BOUNCE : BOUNCE)[frame(now, 133, 4)] : 0;
  const y = Math.max(2, toArt(BUBBLE_BOTTOM) - h - bounce);
  const x = Math.max(2, Math.min(toArt(left), Math.floor(width / 2) - w - 2));
  if (sp.attention) attentionGlow(p, x, y, w, h, sp.accent, now);
  drawBubbleBox(p, x, y, w, h, sp.shape, tailX, sp.accent);
  if (sp.attention) {
    // A ring of the accent colour just inside the outline.
    p.rect(x + 2, y + 1, w - 4, 1, sp.accent);
    p.rect(x + 1, y + 2, 1, h - 4, sp.accent);
    p.rect(x + w - 2, y + 2, 1, h - 4, sp.accent);
  }
  const textColor = sp.shape === "ink" ? PAPER : INK;
  if (icon && sp.icon) {
    const iconColor = sp.shape === "ink" ? C.alert : sp.accent;
    const name = sp.icon === "shell" && frame(now, 400, 2) ? "shellBlink" : sp.icon;
    drawIcon(p, name, x + 3, y + Math.floor((h - icon.h) / 2), iconColor);
  }
  const textTop = y * 2 + Math.floor((h * 2 - lines.length * LINE_HEIGHT) / 2);
  lines.forEach((l, i) => p.image(textImage(l, textColor, p.m), (x + 1) * 2 + 3 + iconW, textTop + i * LINE_HEIGHT - CAP_TOP + 2));
}

const ATTENTION_BOUNCE = [0, 1, 2, 1];

/** Pulsing halo around a bubble that waits for the person. */
function attentionGlow(p: Painter, x: number, y: number, w: number, h: number, accent: string, now: number) {
  const pulse = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(now / 160));
  p.alpha(pulse, () => {
    p.rect(x, y - 2, w, h + 4, accent);
    p.rect(x - 2, y, w + 4, h, accent);
    p.rect(x - 1, y - 1, w + 2, h + 2, accent);
  });
}

/** Warm spot of light behind someone waiting for the person, so the desk itself stands out. */
function attentionSpot(p: Painter, cx: number, accent: string, now: number) {
  const pulse = 0.12 + 0.1 * (0.5 + 0.5 * Math.sin(now / 160));
  const top = FLOOR - 30;
  p.alpha(pulse, () => {
    p.rect(cx - 8, top, 17, 30, accent);
    p.rect(cx - 10, top + 2, 21, 26, accent);
    p.rect(cx - 11, top + 5, 23, 20, accent);
  });
  // Light pooling on the floor.
  p.alpha(pulse + 0.1, () => p.rect(cx - 10, FLOOR, 21, 1, accent));
}

function askBubble(p: Painter, pl: Placed, tailX: number, hovered: Target | null) {
  const g = askGeometry(pl);
  const bx = toArt(g.box.x);
  const by = toArt(g.box.y);
  const bw = Math.round(g.box.w / 2);
  const bh = Math.round(g.box.h / 2);
  drawBubbleBox(p, bx, by, bw, bh, "round", tailX, C.compact);
  // The little house goes in front of the question when there is room for both.
  const icon = iconSize("home");
  const iconW = icon.w * 2 + 4;
  // The whole question with the house, or without it, or the short question: never a cut one.
  const room = g.box.w - 6;
  const say = t().say;
  const options: [string, boolean][] = [
    [say.canIGoHome, true],
    [say.canIGoHome, false],
    [say.canIGoHomeShort, true],
    [say.canIGoHomeShort, false],
  ];
  const [line, withIcon] = options.find(([text, icon]) => measure(text) + (icon ? iconW : 0) <= room) ?? [say.canIGoHomeShort, false];
  const text = fit(line, room);
  const total = (withIcon ? iconW : 0) + measure(text);
  const left = g.box.x + Math.floor((g.box.w - total) / 2);
  if (withIcon) drawIcon(p, "home", toArt(left), by + 2, C.compact);
  p.image(textImage(text, INK, p.m), left + (withIcon ? iconW : 0), by * 2 + 2);
  const key = pl.session.key;
  const btn = (r: { x: number; y: number; w: number; h: number }, label: string, color: string, on: boolean) =>
    drawButton(p, toArt(r.x), toArt(r.y), Math.round(r.w / 2), Math.round(r.h / 2), label, color, on);
  btn(g.yes, t().yes, "#3F8F6A", hovered?.kind === "yes" && hovered.key === key);
  btn(g.no, t().no, "#C25A40", hovered?.kind === "no" && hovered.key === key);
}

/** "Can I go home?" folded into a little house nobody answered for a while; click to open it again. */
/** A little house: lavender roof, peach walls, a lit window and a wooden door. */
const HOUSE = [
  "........kk.",
  ".....k..kRk",
  "....krk.kRk",
  "...krrrkkRk",
  "..krrrrrkk.",
  ".krrrrrrrk.",
  "kkkkkkkkkkk",
  ".kwwwwwwwk.",
  ".kwyykwddk.",
  ".kwyykwddk.",
  ".kkkkkkkkk.",
];
const HOUSE_COLORS: Record<string, string> = {
  k: INK,
  r: C.compact,
  R: "#5B4FAE",
  w: "#F2C9A6",
  y: "#F7D46A",
  d: C.wood,
  o: "#2E2A45",
};

/** "Can I go home?", folded: a small bubble with a cosy house in it. Click it to ask again. */
function askIcon(p: Painter, pl: Placed, now: number, hovered: Target | null) {
  const g = askIconGeometry(pl);
  const x = toArt(g.x);
  const w = Math.round(g.w / 2);
  const h = Math.round(g.h / 2);
  const y = toArt(g.y) - BOUNCE[frame(now, 250, 4)];
  const on = hovered?.kind === "ask" && hovered.key === pl.session.key;
  // A soft glow now and then (and while hovered), so it is noticed without shouting.
  if (on || frame(now, 600, 4) === 0) {
    p.alpha(on ? 0.9 : 0.55, () => {
      p.rect(x, y - 1, w, h + 2, C.compact);
      p.rect(x - 1, y, w + 2, h, C.compact);
    });
  }
  drawBubbleBox(p, x, y, w, h, "round", x + 4, C.compact);
  const hx = x + Math.floor((w - HOUSE[0].length) / 2);
  const hy = y + h - 2 - HOUSE.length;
  HOUSE.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      let ch = row[dx];
      if (ch === ".") continue;
      // Hovered, the door opens a crack and the window glows warmer.
      if (on && ch === "d" && dx === 7) ch = "o";
      p.rect(hx + dx, hy + dy, 1, 1, on && ch === "y" ? C.lamp : HOUSE_COLORS[ch]);
    }
  });
  // A puff of smoke rising from the chimney, now and then.
  const puff = frame(now, 450, 6);
  if (puff < 3) p.alpha(0.6 - puff * 0.15, () => p.rect(hx + 9 + (puff === 1 ? 1 : 0), hy - 1 - puff, 1, 1, "#C9C7D4"));
}

// --- Labels ------------------------------------------------------------------------------

function tooltipLines(s: SessionView): [string, string] {
  const tr = t();
  const head = `${s.title ?? s.name} · ${tr.status[s.status]}`;
  let detail = "";
  const task = taskText(s);
  if (task && (s.status === "working" || s.status === "thinking")) {
    detail = task + (s.activity ? ` · ${tr.tool[s.activity.tool]}` : "");
  } else if (s.status === "working" && s.activity) {
    detail = tr.tool[s.activity.tool] + (s.activity.detail ? `: ${s.activity.detail}` : "");
  } else if (s.lastError && (s.status === "failed" || s.mishapMs)) {
    detail = s.lastError;
  } else if (s.attentionMessage) {
    detail = s.attentionMessage;
  } else if (s.subagents.length) {
    detail = tr.helpers(s.subagents.length);
  } else if (s.status === "done" && s.narration) {
    detail = tr.finishedWith(s.narration);
  }
  return [head, detail ? `${detail} · ${tr.clickHint}` : `${s.sourceName} · ${tr.clickHint}`];
}

function labelBox(p: Painter, x: number, lines: string[], width: number, bg: string) {
  const maxW = Math.min(380, width - 12);
  const texts = lines.map((l) => fit(l, maxW - 12));
  const w = Math.ceil((Math.max(...texts.map(measure)) + 12) / 2);
  const h = Math.ceil((texts.length * LINE_HEIGHT + 6) / 2);
  const ax = Math.max(1, Math.min(toArt(x), Math.floor(width / 2) - w - 1));
  p.rect(ax + 1, 1, w - 2, h, INK);
  p.rect(ax, 2, w, h - 2, INK);
  p.rect(ax + 1, 2, w - 2, h - 2, bg);
  p.rect(ax + 1, 2, w - 2, 1, "rgba(255,255,255,0.12)");
  texts.forEach((l, i) => p.image(textImage(l, PAPER, p.m), (ax + 1) * 2 + 4, 2 * 2 + 1 + i * LINE_HEIGHT));
}

// --- Scene -------------------------------------------------------------------------------

let buffer: HTMLCanvasElement | null = null;
let bufferScale = 0;

function bufferFor(width: number, m: number): CanvasRenderingContext2D {
  if (!buffer) buffer = document.createElement("canvas");
  if (m !== bufferScale) {
    clearRasters();
    bufferScale = m;
  }
  const w = Math.max(1, Math.round(width * m));
  const h = STRIP_HEIGHT * m;
  if (buffer.width !== w || buffer.height !== h) {
    buffer.width = w;
    buffer.height = h;
  }
  const g = buffer.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, w, h);
  return g;
}

export function drawScene(ctx: CanvasRenderingContext2D, layout: Layout, cast: Cast, state: SceneState, width: number) {
  const { now, ui, hovered } = state;
  const dpr = window.devicePixelRatio || 1;
  const m = Math.max(1, Math.round(dpr));
  const p = new Painter(bufferFor(width, m), m);

  const entries = layout.placed.map((pl) => {
    const a = cast.actors.get(pl.session.key)!;
    return { pl, a, pz: pose(pl, a, now), phase: hash(a.key) % 5000 };
  });

  // Now and then the boss comes by; only when someone is at their desk to hear it.
  const boss = entries.some((e) => e.pz.seated) ? bossVisit(now) : null;
  // Who answers "Yes!", left to right: whoever is free (anyone waiting on the person keeps their bubble).
  const answers = new Map<string, number>();
  if (boss) {
    for (const { a, pz } of entries) {
      if (!pz.seated || asksToGoHome(a, ui, now) || seatedSpeech(a, ui, now)?.attention) continue;
      answers.set(a.key, answers.size);
    }
  }
  const speechOf = (a: Actor): Speech | null => {
    const i = answers.get(a.key);
    // Quiet while the boss talks...
    if (i !== undefined && boss?.talking) return null;
    // ...then "Yes!", one after another.
    if (i !== undefined && replying(boss, i)) {
      const options = t().say.yesBoss;
      return { text: options[hash(a.key) % options.length], icon: null, accent: C.ok, shape: "round", bounce: true };
    }
    return seatedSpeech(a, ui, now);
  };

  // Office life: who is free to join in (real statuses always win; see ambient.ts).
  const members: Member[] = entries.map(({ a, pz }) => {
    const mood = moodOf(a, ui, now);
    // A folded "Can I go home?" (the little house) leaves them free to join in.
    const folded = cast.askFolded(a, ui, now);
    const quiet = pz.seated && (folded || !asksToGoHome(a, ui, now)) && !seatedSpeech(a, ui, now);
    return {
      key: a.key,
      x: pz.x,
      free: quiet && (mood === "ready" || folded),
      gestures: pz.seated && !quiet && (mood === "typing" || mood === "thinking" || mood === "compacting"),
      asleep: quiet && mood === "sleep",
      status: a.session.status,
      phase: a.phase,
      taskTotal: a.session.taskTotal,
    };
  });
  cast.life.update(now, members, !!boss);
  const lifeOf = new Map<string, Beat>();
  if (!boss) {
    for (const mb of members) {
      const b = cast.life.beat(mb.key, now);
      // Sleepers only get sleep talk or a moment awake (ambient.ts gives them nothing else).
      if (b && (mb.free || mb.asleep || (mb.gestures && !b.line))) lifeOf.set(mb.key, b);
    }
  }

  drawDoor(p, toArt(DOOR.x), toArt(DOOR.y), Math.round(DOOR.w / 2), Math.round(DOOR.h / 2), Math.max(0, boss?.nearDoor ?? 0, catNearDoor(cast, now), ...entries.map((e) => e.pz.nearDoor)), (px, pw) => drawDoorDecor(p, season(now), px, pw, toArt(DOOR.y) + 12), SKIES[dayPart(now)]);
  drawGrip(p, toArt(GRIP.x), toArt(GRIP.y), Math.round(GRIP.w / 2), Math.round(GRIP.h / 2), hovered?.kind === "grip");

  // Empty desks, chairs pushed in.
  for (const e of layout.empty) {
    tuckedChair(p, e.x);
    drawDeskSet(p, null, e.x, e.deskW, e.desk, "ready", false, now, 0);
  }

  // Desks, whoever sits at them, and their interns.
  for (const { pl, a, pz, phase } of entries) {
    const s = a.session;
    const mood = moodOf(a, ui, now);
    const shake = s.mishapMs && now - s.mishapMs < MISHAP_MS && pz.seated ? (frame(now, 67, 2) ? 1 : -1) : 0;
    const isHovered = hovered?.kind === "session" && hovered.key === s.key;
    const cx = toArt(pz.x) + shake;
    const sp = pz.seated && !asksToGoHome(a, ui, now) ? speechOf(a) : null;
    const moving = pz.deskX !== pl.x;
    if (pz.seated) {
      const lk = look(s.slot, s.cwd ?? s.name);
      const body = seatedBody(s, mood, now, phase, !!sp && sp.bounce);
      if (s.mishapMs && now - s.mishapMs < MISHAP_MS) body.sweat = true;
      const beat = lifeOf.get(a.key);
      const life = beat ? lifePose(body, beat, now, phase) : null;
      const layers = paint(lk, life?.body ?? body, p.a);
      if (sp?.attention) attentionSpot(p, cx, sp.accent, now);
      chairAt(p, pl.x, 0);
      drawLayer(p, layers.back, cx, isHovered);
      drawDeskSet(p, s, pl.x, pl.deskW, pl.desk, mood, true, now, phase);
      if (life?.duck) drawDuck(p, toArt(pl.x) + 14 + LAPTOP_W + 1, DESK_TOP);
      if (life?.sheet) drawSheet(p, cx + 3, DESK_TOP);
      drawLayer(p, layers.front, cx, false);
      const hand = life?.body.near?.hand;
      if (life?.held && hand) drawHeld(p, life.held, cx + hand[0], FLOOR + hand[1], frame(now, 500, 3, phase) === 0);
      if (life?.notes) {
        for (let i = 0; i < 2; i++) {
          const k = ((now + phase) / 1400 + i / 2) % 1;
          // Beside the head, under any bubble.
          p.alpha(1 - k, () => drawNote(p, cx + 8 + i * 3 + Math.round(Math.sin(k * 6)), FLOOR - 24 - Math.round(k * 6)));
        }
      }
      if (mood === "sleep" || mood === "tired") {
        for (let i = 0; i < 3; i++) {
          const k = (((now + phase) / (s.idle ? 2400 : 1600) + i / 3) % 1 + 1) % 1;
          p.alpha(1 - k * 0.8, () => drawZ(p, cx + 4 + Math.round(k * 6), FLOOR - 22 - Math.round(k * 8), i === 0 && s.idle, C.compact));
        }
      }
    } else if (moving) {
      // Being pushed in or dragged out: drawn with the people walking, in front of the other desks.
    } else {
      // Standing up or walking to a free desk: the chair glides in or out, never jumps.
      chairAt(p, pl.x, pz.chair);
      drawDeskSet(p, s, pl.x, pl.deskW, pl.desk, mood, false, now, phase);
    }
    if (!moving) {
      for (let i = 0; i < pl.visibleSubagents; i++) {
        drawIntern(p, s, s.subagents[i], toArt(pl.x + pl.deskW + i * SUBAGENT_WIDTH), i, now);
      }
    }
  }

  // Treats left on desks (a pizza, a birthday cake).
  const extras = cast.life.extras(now);
  for (const e of extras) {
    if (e.kind === "gift" && e.item) drawTreat(p, e.item, toArt(e.fromX), DESK_TOP, frame(now, 150, 2) === 0);
  }

  // People walking, in front of the furniture, with any desk they are pushing (chair and all).
  clipToOffice(p, width, () => {
    for (const { pl, a, pz, phase } of entries) {
      if (pz.seated) continue;
      const s = a.session;
      if (pz.deskX !== pl.x) {
        p.rect(toArt(pz.deskX) + 1, FLOOR, Math.floor(pl.deskW / 2) - 2, 1, C.shadow);
        tuckedChair(p, pz.deskX);
        drawDeskSet(p, s, pz.deskX, pl.deskW, pl.desk, moodOf(a, ui, now), false, now, phase);
      }
      const lk = look(s.slot, s.cwd ?? s.name);
      const layers = paint(lk, standingBody(s, pz, a, now, phase), p.a);
      p.rect(toArt(pz.x) - 4, FLOOR, 9, 1, C.shadow);
      drawLayer(p, layers.back, toArt(pz.x), false);
      drawLayer(p, layers.front, toArt(pz.x), false);
    }
    // Paper planes, the office cat and visitors.
    for (const e of extras) {
      if (e.kind === "gift") continue;
      if (e.kind === "visitor") {
        drawVisitor(p, e, now);
      } else if (e.kind === "plane") {
        const at = planeAt(e, now);
        if (at) drawPlane(p, toArt(at.x), FLOOR - 20 - toArt(at.lift), e.toX >= e.fromX ? 1 : -1);
      } else {
        const cat = catAt(e, now);
        if (cat) drawCat(p, toArt(cat.x), FLOOR - 1, cat.facing, cat.walking, frame(now, 180, 2), blinking(now, 777));
      }
    }
    if (boss) {
      const layers = paint(theBoss(), bossBody(boss, now), p.a);
      p.rect(toArt(boss.x) - 4, FLOOR, 9, 1, C.shadow);
      drawLayer(p, layers.back, toArt(boss.x), false);
      drawLayer(p, layers.front, toArt(boss.x), false);
    }
  });

  // Speech bubbles: the boss first, so whoever waits on the person stays on top.
  if (boss?.talking) {
    // Navy like his suit, so it never reads as a clanker waiting for the person.
    const line: Speech = { text: t().say.backToWork, icon: null, accent: "#2F3550", shape: "spiky", bounce: true };
    const w = Math.min(130, measure(line.text) + 12);
    speechBubble(p, Math.max(4, boss.x + 14 - w), 130, toArt(boss.x) + 1, line, now, width);
  }

  // A courier talking to someone has the floor over that desk for a moment: the desk's own
  // bubble (never a question for the person: they are not brought things then) steps aside.
  const couriers = extras.flatMap((e) => {
    const at = e.kind === "visitor" ? visitorAt(e, now) : null;
    const slot = at?.talking && e.line ? entries.find(({ a }) => a.key === e.forKey) : undefined;
    // Never over a question or a permission the person must see.
    if (!at || !slot || !e.line || speechOf(slot.a)?.attention) return [];
    return [{ at, slot, line: e.line }];
  });
  const yields = (key: string) => couriers.some((c) => c.slot.a.key === key);

  // Office life chatter first, so anything real is drawn on top of it.
  for (const { pl, a, pz } of entries) {
    const beat = lifeOf.get(a.key);
    const folded = cast.askFolded(a, ui, now);
    if (!beat || !pz.seated || (asksToGoHome(a, ui, now) && !folded) || speechOf(a) || yields(a.key)) continue;
    const sp = lifeSpeech(beat);
    // Over the little house, if there is one: it steps aside while they talk (see below).
    if (sp) speechBubble(p, pl.x, Math.min(pl.w + GAP - 4, 128), toArt(pz.x) + 1, sp, now, width);
  }

  for (const { pl, a, pz } of entries) {
    const tail = toArt(pz.x) + 1;
    if (pz.seated) {
      if (cast.askFolded(a, ui, now)) {
        // Back as soon as they stop chatting.
        if (!lifeOf.get(a.key)?.line) askIcon(p, pl, now, hovered);
      } else if (asksToGoHome(a, ui, now)) {
        // Drawn last (below), so its buttons are never covered.
      } else {
        const sp = speechOf(a);
        // As wide as the desk slot (desks shrink when the screen is narrow), so bubbles never touch.
        if (sp && !(yields(a.key) && !sp.attention)) speechBubble(p, pl.x, Math.min(pl.w + GAP - 4, 128), tail, sp, now, width);
      }
    } else {
      const text = a.phase === "leaving" ? t().say.bye : now - a.sinceMs < HELLO_MS ? t().say.hello : null;
      if (text) speechBubble(p, pz.x - 16, 96, tail, { text, icon: null, accent: C.ok, shape: "round", bounce: false }, now, width);
    }
  }

  // The courier's line, where that desk's bubble would be.
  for (const { at, slot, line } of couriers) {
    speechBubble(p, slot.pl.x, Math.min(slot.pl.w + GAP - 4, 128), toArt(at.x) + 1, { text: lineText(line), icon: null, accent: C.ok, shape: "round", bounce: true }, now, width);
  }

  // "Can I go home?" on top of every other bubble: it can be wider than a narrow desk slot,
  // and its Yes/No buttons must stay visible (they are clickable first, too).
  for (const { pl, a, pz } of entries) {
    if (pz.seated && asksToGoHome(a, ui, now) && !cast.askFolded(a, ui, now)) askBubble(p, pl, toArt(pz.x) + 1, hovered);
  }

  if (layout.hidden > 0) {
    const right = Math.max(DOOR.x + DOOR.w + GAP, ...layout.placed.map((q) => q.x + q.w), ...layout.empty.map((e) => e.x + e.deskW));
    const x = toArt(right + GAP);
    const text = `+${layout.hidden}`;
    const w = Math.ceil(measure(text) / 2) + 4;
    p.rect(x, DESK_TOP - 2, w, 9, INK);
    p.rect(x + 1, DESK_TOP - 1, w - 2, 7, "#4A4560");
    p.image(textImage(text, PAPER, m), (x + 2) * 2, (DESK_TOP - 1) * 2 + 1);
  }

  // Toasts and tooltip on top of everything; a toast hides the tooltip so they never overlap.
  let toastShown = false;
  for (const pl of layout.placed) {
    const toast = state.toasts.get(pl.session.key);
    if (toast && toast.untilMs > now) {
      labelBox(p, pl.x, [toast.text], width, "#8A5A2B");
      toastShown = true;
    }
  }
  if (!toastShown) {
    if (hovered?.kind === "grip") {
      labelBox(p, GRIP.x, [t().moveHint], width, "#3A3550");
    } else if (hovered?.kind === "session") {
      const pl = layout.placed.find((x) => x.session.key === hovered.key);
      if (pl) labelBox(p, pl.x, tooltipLines(pl.session), width, "#3A3550");
    }
  }

  // Copy to the screen: crisp when the scale is a whole number, smooth otherwise.
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = Math.abs(dpr - m) > 0.01;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(buffer!, 0, 0, buffer!.width, buffer!.height, 0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

