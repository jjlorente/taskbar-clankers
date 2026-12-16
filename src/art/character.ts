// The clankers, chibi sized: a big hand-drawn head on a small body. The body,
// arms and legs are drawn as outlined pixel limbs so every pose shares one
// skeleton. A character is painted into two cached layers: "back" (chair,
// legs, body, head) goes under the desk top, "front" (arms on the desk, a head
// resting on them) goes over it.
//
// Coordinates are art pixels relative to the character: dx from its centre,
// dy up from the floor row (0 is the floor, -1 the row above, ...).

import { HAIR_STYLES, Look, Pal } from "./palette";
import { raster, Rows } from "./pixels";

// --- Heads (13 wide, 12 rows; long hair hangs lower) ---------------------------
// The face looks right. Features are added in code (see FACE).

const BOB: Rows = [
  "....ooooo....",
  "..oohhhhhoo..",
  ".ohhhhhhhjjo.",
  "ohhhhhhhhhjjo",
  "ohhhhhhhHhHho",
  "ohhhhhHssssso",
  "ohhhhosssssso",
  "ohhhhoSssssso",
  "ohhhhoSssssso",
  ".ohhhoSsssso.",
  "..ohhoSssso..",
  "...oooooooo..",
];

const SHORT: Rows = [
  "......o.o....",
  "....oohohoo..",
  "...ohhhhhjjo.",
  "..ohhhhhhhjjo",
  ".ohhhhhhHhHho",
  ".ohhhhHssssso",
  ".ohhhosssssso",
  "..ohhoSssssso",
  "...ohoSssssso",
  ".....oSsssso.",
  ".....oSssso..",
  "......ooooo..",
];

const BUN: Rows = [
  ".ooo.ooooo...",
  "ohjhoohhhhoo.",
  "ohhhchhhhjjo.",
  "ohhhchhhhhjjo",
  "ohhhhhhhHhHho",
  "ohhhhhHssssso",
  "ohhhhosssssso",
  "ohhhhoSssssso",
  "ohhhhoSssssso",
  ".ohhhoSsssso.",
  "..ohhoSssso..",
  "...oooooooo..",
];

const LONG: Rows = [
  "....ooooo....",
  "..oohhhhhoo..",
  ".ohhhhhhhjjo.",
  "ohhhhhhhhhjjo",
  "ohhhhhhhHhHho",
  "ohhhhhHssssso",
  "ohhhhosssssso",
  "ohhhhoSssssso",
  "ohhhhoSssssso",
  "ohhhhoSsssso.",
  "ohhhhoSssso..",
  "ohHhhoooooo..",
  "ohHhho.......",
  ".ohHo........",
  "..oo.........",
];

const HEADS: Rows[] = [BOB, SHORT, BUN, LONG];
const HEAD_W = 13;
if (HEADS.length !== HAIR_STYLES) throw new Error("one head per hair style");

/** Where the face features sit inside the head sprite. */
const FACE = { eyeNear: 8, eyeFar: 10, eyeRow: 6, mouth: [9, 9], blushNear: [7, 8], blushFar: [11, 8] } as const;

// --- Pose description ----------------------------------------------------------

export type Eyes = "open" | "blink" | "closed" | "up" | "angry" | "sad" | "happy";
export type Mouth = "smile" | "open" | "flat" | "yawn" | "frown";

/** A point relative to the character: dx from its centre, dy up from the floor (negative). */
export type Pt = [number, number];

export interface Arm {
  shoulder: Pt;
  elbow: Pt;
  hand: Pt;
}

export interface Body {
  seated: boolean;
  /** 1 = facing right. */
  facing: 1 | -1;
  /** Head and torso moved down by this many pixels (breathing, walking bob, slump). */
  bob: number;
  /** Head moved this far forward (nodding off, leaning). */
  lean: number;
  near: Arm | null;
  far: Arm | null;
  /** Standing legs: foot positions [back, front] as dx; dy lift. */
  feet?: [Pt, Pt];
  eyes: Eyes;
  mouth: Mouth;
  led: string | null;
  /** Head rests on the arms over the desk (sleeping). */
  headDown?: boolean;
  /** Sweat drop next to the head. */
  sweat?: boolean;
  /** Blushing (angry, embarrassed). */
  flush?: boolean;
  /** Suit with a white shirt and a red tie (the boss). */
  suit?: boolean;
  /** No antenna clip: not a clanker. */
  noAntenna?: boolean;
  /** Head turned to look the other way (at a neighbour, the door, the boss). */
  lookBack?: boolean;
}

// Layout of the cell every character is painted in (art px).
const CELL_W = 26;
const CELL_H = 31;
/** Where the character's centre and the floor sit inside the cell. */
const CELL_CX = 11;
const CELL_FLOOR = 30;

/** Standing: hips, shoulders and the top of the head. Seated is SEATED_DROP lower. */
const HIP = -6;
const SHOULDER = -14;
const HEAD_TOP = -25;
const SEATED_DROP = 1;

const INK = "#2A2233";

// --- Drawing helpers --------------------------------------------------------------

class Cell {
  readonly c: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D;
  constructor(readonly a: number, readonly flip: boolean) {
    this.c = document.createElement("canvas");
    this.c.width = CELL_W * a;
    this.c.height = CELL_H * a;
    this.g = this.c.getContext("2d")!;
  }
  /** Relative point to cell pixel, mirrored when facing left. */
  x(dx: number) {
    return this.flip ? CELL_CX - dx : CELL_CX + dx;
  }
  y(dy: number) {
    return CELL_FLOOR + dy;
  }
  px(dx: number, dy: number, color: string, w = 1, h = 1) {
    this.g.fillStyle = color;
    const x0 = this.flip ? this.x(dx) - (w - 1) : this.x(dx);
    this.g.fillRect(x0 * this.a, this.y(dy) * this.a, w * this.a, h * this.a);
  }
  /** Sprite whose top-left (unmirrored) is at (dx, dy). */
  sprite(rows: Rows, pal: Pal, palKey: string, dx: number, dy: number) {
    const w = Math.max(...rows.map((r) => r.length));
    const img = raster(rows, pal, palKey, this.a, this.flip);
    const left = this.flip ? this.x(dx) - (w - 1) : this.x(dx);
    this.g.drawImage(img, left * this.a, this.y(dy) * this.a);
  }
}

/** Points on the line from a to b (Bresenham). */
function line(a: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  let [x0, y0] = a;
  const [x1, y1] = b;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
  return out;
}

/** Thick segment: `t` pixels wide, drawn as squares along the line. */
function stroke(cell: Cell, a: Pt, b: Pt, t: number, color: string, grow = 0) {
  const lo = -Math.floor((t - 1) / 2) - grow;
  const size = t + grow * 2;
  for (const [x, y] of line(a, b)) cell.px(x + lo, y + lo, color, size, size);
}

/** Outlined limb through `pts`; colors per segment. */
function limb(cell: Cell, pts: Pt[], t: number, colors: string[]) {
  for (let i = 0; i < pts.length - 1; i++) stroke(cell, pts[i], pts[i + 1], t, INK, 1);
  for (let i = 0; i < pts.length - 1; i++) stroke(cell, pts[i], pts[i + 1], t, colors[i] ?? colors[colors.length - 1]);
}

function drawArm(cell: Cell, arm: Arm, pal: Pal, shade: boolean) {
  const sleeve = shade ? pal.C : pal.c;
  const skin = shade ? pal.S : pal.s;
  limb(cell, [arm.shoulder, arm.elbow, arm.hand], 1, [sleeve, skin]);
  // Mitten hand: a 2x2 skin blob at the end.
  const [hx, hy] = arm.hand;
  cell.px(hx - 1, hy - 1, INK, 4, 4);
  cell.px(hx, hy, skin, 2, 2);
}

/** Torso: 7 wide, 9 rows from the shoulders' outline row `top`. */
function drawTorso(cell: Cell, top: number, pal: Pal, lean: number) {
  const h = 9;
  for (let r = 0; r < h; r++) {
    const shift = lean && r < 3 ? lean : 0;
    const inset = r === 0 ? 1 : 0;
    const left = -3 + inset + shift;
    const right = 3 - inset + shift;
    cell.px(left, top + r, INK, right - left + 1, 1);
    if (r === 0 || r === h - 1) continue;
    cell.px(left + 1, top + r, pal.c, right - left - 1, 1);
    // Light from the upper left, shadow on the right and at the waist.
    if (r < h - 3) cell.px(left + 1, top + r, pal.l, 1, 1);
    cell.px(right - 1, top + r, pal.C, 1, 1);
    if (r >= h - 3) cell.px(left + 1, top + r, pal.C, right - left - 1, 1);
  }
  // Collar: a little light V under the chin.
  cell.px(0 + lean, top + 1, pal.l, 1, 1);
  cell.px(2 + lean, top + 1, pal.l, 1, 1);
  cell.px(1 + lean, top + 1, pal.S, 1, 1);
}

/** White shirt and red tie showing between the lapels. */
function drawSuitFront(cell: Cell, top: number) {
  cell.px(0, top + 1, "#F4F1EA", 3, 1);
  cell.px(0, top + 2, "#F4F1EA", 1, 2);
  cell.px(2, top + 2, "#F4F1EA", 1, 1);
  cell.px(1, top + 1, "#C8324A", 1, 4);
  cell.px(1, top + 5, "#8E2236", 1, 1);
}

/** Shoe, about 4 wide and 2 tall, toe at `toeX`, sole on row `-lift`. */
function drawShoe(cell: Cell, toeX: number, pal: Pal, lift = 0, dark = false) {
  const y = -1 - lift;
  cell.px(toeX - 3, y, INK, 4, 2);
  cell.px(toeX + 1, y + 1, INK, 1, 1);
  cell.px(toeX - 2, y, dark ? pal.f : pal.F, 2, 1);
  cell.px(toeX, y + 1, pal.f, 1, 1);
}

function drawSeatedLegs(cell: Cell, pal: Pal) {
  const hip = HIP + SEATED_DROP;
  // Far leg first, a bit behind and darker; thighs on the seat, shins hanging.
  limb(cell, [[-2, hip], [3, hip], [4, -2]], 2, [pal.P, pal.P]);
  drawShoe(cell, 6, pal, 0, true);
  limb(cell, [[-1, hip], [5, hip], [6, -2]], 2, [pal.p, pal.p]);
  cell.px(0, hip, pal.P, 5, 1);
  drawShoe(cell, 8, pal);
}

function drawStandingLegs(cell: Cell, pal: Pal, feet: [Pt, Pt], bob: number) {
  const hipY = HIP + bob;
  const [back, front] = feet;
  limb(cell, [[-1, hipY], [back[0], -2 - back[1]]], 2, [pal.P]);
  drawShoe(cell, back[0] + 2, pal, back[1], true);
  limb(cell, [[1, hipY], [front[0], -2 - front[1]]], 2, [pal.p]);
  drawShoe(cell, front[0] + 3, pal, front[1]);
}

function drawFace(cell: Cell, b: Body, pal: Pal, hx: number, hy: number) {
  // (hx, hy): relative position of the head's top-left; features in head coords.
  const at = (x: number, y: number, color: string, w = 1, h = 1) => cell.px(hx + x, hy + y, color, w, h);
  const { eyeNear: n, eyeFar: f, eyeRow: r } = FACE;
  switch (b.eyes) {
    case "open":
      at(n, r, INK, 1, 2);
      at(f, r, INK, 1, 2);
      break;
    case "blink":
    case "closed":
      at(n - 1, r + 1, INK, 2, 1);
      at(f, r + 1, INK, 2, 1);
      break;
    case "up":
      at(n, r - 1, INK, 1, 2);
      at(f, r - 1, INK, 1, 2);
      break;
    case "angry":
      at(n, r, INK, 1, 2);
      at(f, r, INK, 1, 2);
      at(n - 1, r - 1, INK);
      at(f + 1, r - 1, INK);
      break;
    case "sad":
      at(n, r + 1, INK);
      at(f, r + 1, INK);
      at(n, r - 1, INK);
      at(f, r - 1, INK);
      break;
    case "happy":
      at(n - 1, r + 1, INK);
      at(n, r, INK);
      at(f, r, INK);
      at(f + 1, r + 1, INK);
      break;
  }
  const blush = b.flush ? "#E8524A" : pal.b;
  at(FACE.blushNear[0], FACE.blushNear[1], blush);
  at(FACE.blushFar[0], FACE.blushFar[1], blush);
  const [mx, my] = FACE.mouth;
  switch (b.mouth) {
    case "smile":
      at(mx, my, pal.m);
      break;
    case "open":
      at(mx, my, pal.m, 1, 2);
      break;
    case "flat":
      at(mx, my, pal.m, 2, 1);
      break;
    case "yawn":
      at(mx, my, INK, 2, 2);
      break;
    case "frown":
      at(mx, my + 1, pal.m, 2, 1);
      break;
  }
}

function drawHead(cell: Cell, look: Look, b: Body, dx: number, dy: number) {
  const rows = HEADS[look.hairStyle];
  cell.sprite(rows, look.pal, look.key, dx, dy);
  drawFace(cell, b, look.pal, dx, dy);
  const at = (x: number, y: number, color: string, w = 1, h = 1) => cell.px(dx + x, dy + y, color, w, h);
  if (look.glasses) {
    // Light lenses beside each eye with a thin rim underneath.
    const frame = "#4A4560";
    at(7, 6, "#BFD6EA", 1, 2);
    at(9, 6, "#BFD6EA", 1, 2);
    at(11, 6, "#BFD6EA", 1, 2);
    at(7, 8, frame, 2, 1);
    at(10, 8, frame, 2, 1);
  }
  if (b.noAntenna) return drawSweat(cell, b, at);
  // Antenna clip with its status light.
  const ax = dx + 5;
  const ay = dy + (look.hairStyle === 1 ? 1 : 0);
  cell.px(ax, ay - 1, "#4A4560", 1, 1);
  cell.px(ax - 1, ay - 2, INK, 3, 1);
  cell.px(ax, ay - 3, INK, 1, 1);
  cell.px(ax, ay - 2, b.led ?? "#6E6585", 1, 1);
  drawSweat(cell, b, at);
}

function drawSweat(_cell: Cell, b: Body, at: (x: number, y: number, color: string, w?: number, h?: number) => void) {
  if (!b.sweat) return;
  at(13, 2, INK);
  at(12, 3, INK, 3, 2);
  at(13, 3, "#A9D8F5", 1, 2);
}

export interface Layers {
  back: HTMLCanvasElement;
  front: HTMLCanvasElement;
}

const cache = new Map<string, Layers>();

/** The character painted at `a` canvas px per art px, cached per look + pose. */
export function paint(look: Look, b: Body, a: number): Layers {
  const key = `${look.key}|${a}|${JSON.stringify(b)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const flip = b.facing === -1;
  const back = new Cell(a, flip);
  const front = new Cell(a, flip);
  const pal = look.pal;
  const drop = b.seated ? SEATED_DROP : 0;
  const headTop = HEAD_TOP + drop + b.bob;
  // Asleep, the head drops onto the arms but the body only slumps a little.
  const shoulders = b.headDown ? SHOULDER + drop + 1 : SHOULDER + drop + b.bob;
  const headX = -6 + b.lean;

  // The chair belongs to the desk (it stays when they leave): see office.ts.
  if (b.seated) {
    drawSeatedLegs(back, pal);
  } else if (b.feet) {
    drawStandingLegs(back, pal, b.feet, b.bob);
  }
  if (b.far) drawArm(back, b.far, pal, true);
  drawTorso(back, shoulders, pal, b.headDown ? 1 : 0);
  if (b.suit) drawSuitFront(back, shoulders);
  if (b.headDown) {
    if (b.near) drawArm(front, b.near, pal, false);
    drawHead(front, look, b, headX, headTop);
  } else if (b.lookBack) {
    // Only the head turns: painted mirrored on its own and laid over the body.
    const head = new Cell(a, !flip);
    drawHead(head, look, b, headX, headTop);
    back.g.drawImage(head.c, 0, 0);
    if (b.near) drawArm(b.seated ? front : back, b.near, pal, false);
  } else {
    drawHead(back, look, b, headX, headTop);
    if (b.near) drawArm(b.seated ? front : back, b.near, pal, false);
  }
  const layers = { back: back.c, front: front.c };
  if (cache.size > 600) cache.clear();
  cache.set(key, layers);
  return layers;
}

export const CELL = { w: CELL_W, h: CELL_H, cx: CELL_CX, floor: CELL_FLOOR };

/** Rows from the floor to the top of the antenna, seated (for placing bubbles). */
export const SEATED_HEIGHT = -(HEAD_TOP + SEATED_DROP) + 3;

export function clearCharacters() {
  cache.clear();
}

// --- Poses ---------------------------------------------------------------------
// Seated, the desk top is at dy -9 (objects stand on -10).

const SH_SEATED: Pt = [0, SHOULDER + SEATED_DROP + 2];
const SH_STANDING: Pt = [0, SHOULDER + 2];

export const ARMS = {
  rest: { shoulder: SH_SEATED, elbow: [2, -10], hand: [6, -11] } as Arm,
  typeA: { shoulder: SH_SEATED, elbow: [2, -10], hand: [8, -12] } as Arm,
  typeB: { shoulder: SH_SEATED, elbow: [2, -10], hand: [7, -11] } as Arm,
  farTypeA: { shoulder: [2, -11], elbow: [4, -10], hand: [9, -11] } as Arm,
  farTypeB: { shoulder: [2, -11], elbow: [4, -10], hand: [10, -12] } as Arm,
  think: { shoulder: SH_SEATED, elbow: [4, -10], hand: [4, -14] } as Arm,
  raiseA: { shoulder: SH_SEATED, elbow: [6, -13], hand: [8, -20] } as Arm,
  raiseB: { shoulder: SH_SEATED, elbow: [6, -13], hand: [9, -21] } as Arm,
  /** Far arm, behind the head: only the hand shows on top of it. */
  scratchA: { shoulder: [1, -11], elbow: [-5, -19], hand: [-1, -27] } as Arm,
  scratchB: { shoulder: [1, -11], elbow: [-5, -19], hand: [0, -26] } as Arm,
  crossed: { shoulder: SH_SEATED, elbow: [3, -10], hand: [-1, -11] } as Arm,
  facepalm: { shoulder: SH_SEATED, elbow: [5, -10], hand: [3, -17] } as Arm,
  pillow: { shoulder: SH_SEATED, elbow: [6, -10], hand: [-1, -11] } as Arm,
  hangStanding: { shoulder: SH_STANDING, elbow: [0, -10], hand: [1, -8] } as Arm,
  /** Both hands on the edge of a desk being pushed or dragged. */
  push: { shoulder: SH_STANDING, elbow: [3, -11], hand: [6, -11] } as Arm,
  farPush: { shoulder: [2, -12], elbow: [4, -11], hand: [7, -12] } as Arm,
  // Office life (see ambient.ts), seated.
  /** A mug, a cookie or a yawn at the mouth. */
  sip: { shoulder: SH_SEATED, elbow: [4, -11], hand: [4, -15] } as Arm,
  /** A phone at the ear. */
  phone: { shoulder: SH_SEATED, elbow: [4, -12], hand: [1, -18] } as Arm,
  /** Up in the air, out in front so it doesn't cross the face. */
  upA: { shoulder: SH_SEATED, elbow: [7, -11], hand: [8, -20] } as Arm,
  upB: { shoulder: SH_SEATED, elbow: [7, -11], hand: [9, -19] } as Arm,
  clapA: { shoulder: SH_SEATED, elbow: [4, -10], hand: [8, -13] } as Arm,
  clapB: { shoulder: SH_SEATED, elbow: [4, -10], hand: [7, -13] } as Arm,
  farClap: { shoulder: [2, -11], elbow: [5, -10], hand: [9, -13] } as Arm,
  /** Letting a paper plane go (wound up with the far arm behind the head). */
  release: { shoulder: SH_SEATED, elbow: [5, -13], hand: [9, -15] } as Arm,
  /** Wagging a finger at everyone (the boss). */
  pointA: { shoulder: SH_STANDING, elbow: [4, -13], hand: [8, -15] } as Arm,
  pointB: { shoulder: SH_STANDING, elbow: [4, -13], hand: [8, -17] } as Arm,
  waveA: { shoulder: SH_STANDING, elbow: [4, -16], hand: [5, -21] } as Arm,
  waveB: { shoulder: SH_STANDING, elbow: [4, -16], hand: [7, -20] } as Arm,
};

/** Walk cycle: feet [back, front] and the near hand's swing, per frame. */
export const WALK: { feet: [Pt, Pt]; hand: Pt; bob: number }[] = [
  { feet: [[-2, 0], [3, 0]], hand: [-2, -8], bob: 0 },
  { feet: [[0, 1], [1, 0]], hand: [0, -8], bob: -1 },
  { feet: [[3, 0], [-2, 0]], hand: [3, -8], bob: 0 },
  { feet: [[1, 0], [0, 1]], hand: [0, -8], bob: -1 },
];

export const STAND_FEET: [Pt, Pt] = [[-1, 0], [1, 0]];

export function walkArm(frame: number): Arm {
  const w = WALK[frame];
  return {
    shoulder: [SH_STANDING[0], SH_STANDING[1] + w.bob],
    elbow: [Math.round(w.hand[0] / 2), -10 + w.bob],
    hand: [w.hand[0], w.hand[1] + w.bob],
  };
}

export { HEAD_W };
