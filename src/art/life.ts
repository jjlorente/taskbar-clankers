// Small things for office life (see ambient.ts): what the clankers hold, the
// rubber duck, paper planes and the office cat. Tiny sprites, drawn pixel by
// pixel in art px; `.` is transparent.

import { C, INK, PAPER } from "./palette";
import type { Painter } from "./pixels";
import type { Season } from "../season";

const COLORS: Record<string, string> = {
  k: INK,
  w: PAPER,
  m: "#E7DED0", // mug
  r: "#C8324A", // red stripe
  c: "#6B4226", // coffee, chocolate chips
  b: "#C98A4B", // cookie
  B: "#A8692F",
  p: "#2A2233", // phone
  s: C.glow, // phone screen
  y: "#F5D04A", // duck
  Y: "#D9AE2C",
  o: "#F08A3A", // beak
  g: "#C9C7D4", // paper shade
  t: "#E39A4E", // cat
  T: "#B5652A",
  e: "#F4CBA6", // cat's inner ear and muzzle
  z: "#D9A774", // pizza box
  Z: "#A8692F",
  P: "#F2C14E", // cheese
  R: "#C8324A", // tomato, cherries
  i: "#F7E9EF", // icing
  I: "#E58FB0", // pink sponge
  f: "#F2A33A", // flame
  F: "#FFE7A3",
  n: C.lavender, // music note
  G: "#3F7A4A", // wreath
  H: "#5F9E5C",
  W: "#F4F8FF", // snow
  q: "#A9D8F5",
  h: "#E8526A", // hearts
  j: "#F7A1B5",
  u: "#F29CC4", // petals
  O: "#E8853A", // pumpkin, leaves
  L: "#B8452F",
  M: "#D9A43A",
  v: "#7A5AA8", // halloween purple
  x: "#FFE27A", // pumpkin glow
  a: "#F7C6D9", // ice cream
  A: "#9FD9C4",
  d: "#E9C79A", // cone, stick
};

/** Draws `rows` with its top-left at art (x, y), mirrored when `flip`. */
function sprite(p: Painter, rows: readonly string[], x: number, y: number, flip = false) {
  rows.forEach((row, dy) => {
    const w = row.length;
    for (let dx = 0; dx < w; dx++) {
      const ch = row[dx];
      if (ch === ".") continue;
      p.rect(x + (flip ? w - 1 - dx : dx), y + dy, 1, 1, COLORS[ch] ?? INK);
    }
  });
}

const MUG = ["kkkk", "kcck", "kmmkk", "kmrk.k", "kmmkk", "kkkk"];
const COOKIE = [".kkk.", "kbcbk", "kbbck", "kcbbk", ".kkk."];
const PHONE = ["kkk", "kps", "kps", "kps", "kkk"];
const DUCK = [".kkk..", "kyyyk.", "kyykok", ".kyyk.", "kyyyyk", "kYYYYk", ".kkkk."];
const PLANE = ["kk....", "kwwk..", ".kwwwk", "kwggk.", "kk...."];
const SHEET = ["kkkkk", "kwgwk", "kkkkk"];
const ICE_CREAM = [".kkk.", "kaaak", "kAAAk", ".kdk.", "..k.."];
const CANDY = ["k.k.k", ".kOk.", "kOxOk", ".kOk.", "k.k.k"];

export type Held = "mug" | "cookie" | "phone" | "icecream" | "candy";

/** What a snack is, by season: ice cream in summer, sweets at Halloween. */
export function snackOf(s: Season): Held {
  return s === "summer" ? "icecream" : s === "halloween" ? "candy" : "cookie";
}

/** Something held in the hand at art (hx, hy) (the hand's top-left pixel). */
export function drawHeld(p: Painter, what: Held, hx: number, hy: number, steam: boolean) {
  if (what === "mug") {
    sprite(p, MUG, hx, hy - 3);
    if (steam) {
      p.rect(hx + 1, hy - 5, 1, 1, PAPER);
      p.rect(hx + 2, hy - 6, 1, 1, PAPER);
    }
  } else if (what === "cookie") {
    sprite(p, COOKIE, hx, hy - 2);
  } else if (what === "icecream") {
    sprite(p, ICE_CREAM, hx, hy - 3);
  } else if (what === "candy") {
    sprite(p, CANDY, hx, hy - 2);
  } else {
    sprite(p, PHONE, hx - 1, hy - 2);
  }
}

/** The rubber duck on the desk, sitting on art row `top` (the desk top). */
export function drawDuck(p: Painter, x: number, top: number) {
  sprite(p, DUCK, x, top - DUCK.length);
}

/** A sheet of paper on the desk, for doodling. */
export function drawSheet(p: Painter, x: number, top: number) {
  sprite(p, SHEET, x, top - 2);
}

/** A paper plane centred on art (x, y), flying right or left. */
export function drawPlane(p: Painter, x: number, y: number, facing: 1 | -1) {
  sprite(p, PLANE, x - 3, y - 2, facing === -1);
}

const CAT_WALK = [
  [
    "k.k.......",
    "kekk....k.",
    "ktttk..ktk",
    "kktttkkkTk",
    ".ktTtTtTk.",
    ".kttttttk.",
    ".tk.k.tk..",
    ".k..k..k..",
  ],
  [
    "k.k.......",
    "kekk.....k",
    "ktttk...kT",
    "kktttkkkt.",
    ".ktTtTtTk.",
    ".kttttttk.",
    "..tkk.tk..",
    "..k.k.k...",
  ],
];

const CAT_SIT = [
  ".k.k....",
  "kekek...",
  "kttkk...",
  "ktktk...",
  ".kttk...",
  ".ktTtk..",
  ".kTttk..",
  ".kttTk.k",
  ".kttttkT",
  "..kkkkk.",
];

/**
 * The office cat with its feet on art row `floor`, centred on art `x`. Faces
 * right when `facing` is 1 (the sprites are drawn facing left).
 */
export function drawCat(p: Painter, x: number, floor: number, facing: 1 | -1, walking: boolean, frame: number, blink: boolean) {
  const rows = walking ? CAT_WALK[frame % 2] : CAT_SIT;
  const w = rows[0].length;
  sprite(p, rows, x - Math.floor(w / 2), floor - rows.length + 1, facing === 1);
  if (!walking && blink) {
    // Eyes shut: paint over the open eye with fur.
    p.rect(x - Math.floor(w / 2) + (facing === 1 ? w - 1 - 2 : 2), floor - rows.length + 1 + 3, 1, 1, COLORS.t);
  }
  p.rect(x - 4, floor + 1, 9, 1, C.shadow);
}

const PIZZA_BOX = ["kkkkkkkk", "kzzzzzzk", "kZRzzZzk", "kkkkkkkk"];
const PIZZA_OPEN = ["kkkkkkkk.", "kzzzzzzk.", "kkkkkkkkk", "kPRPPRPPk", "kkkkkkkkk"];
const CAKE = ["...f...", "...F...", "..kkk..", ".kiRik.", "kiiiiik", "kIIIIIk", "kkkkkkk"];
const NOTE = [".kk", ".kn", ".k.", "kk.", "kk."];
const WREATH = ["..kkk..", ".kGHGk.", "kHRk.Gk", "kGk.kHk", "kHk.kGk", ".kGRGk.", "..kkk.."];

/** What a visitor carries in both hands, centred on art x with its bottom on row `bottom`. */
export function drawCarried(p: Painter, what: "pizza" | "cake", x: number, bottom: number) {
  const rows = what === "pizza" ? PIZZA_BOX : CAKE;
  sprite(p, rows, x - Math.floor(rows[0].length / 2), bottom - rows.length + 1);
}

/** A treat left on a desk (sitting on art row `top`, the desk top). The pizza box is open by now. */
export function drawTreat(p: Painter, what: "pizza" | "cake", x: number, top: number, flicker: boolean) {
  const rows = what === "pizza" ? PIZZA_OPEN : CAKE;
  sprite(p, rows, x - Math.floor(rows[0].length / 2), top - rows.length);
  if (what === "cake" && flicker) p.rect(x - Math.floor(rows[0].length / 2) + 3, top - rows.length, 1, 1, COLORS.F);
}

/** A music note floating up from someone humming. */
export function drawNote(p: Painter, x: number, y: number) {
  sprite(p, NOTE, x, y);
}

/** What hangs on the door, by season (7 x 7, centred). */
const DOOR_DECOR: Record<Season, readonly string[]> = {
  christmas: WREATH,
  winter: ["...W...", ".W.q.W.", "..WqW..", "WqqWqqW", "..WqW..", ".W.q.W.", "...W..."],
  valentine: [".kk.kk.", "kjhkhhk", "khhhhhk", "khhhhhk", ".khhhk.", "..khk..", "...k..."],
  spring: ["..kkk..", ".kGuGk.", "kHMk.Gk", "kGk.kuk", "kuk.kGk", ".kGMGk.", "..kkk.."],
  // A lifebuoy: off to the beach!
  summer: ["..kkk..", ".krwrk.", "kwk.kwk", "krk.krk", "kwk.kwk", ".krwrk.", "..kkk.."],
  autumn: ["..kkk..", ".kOMLk.", "kLOk.Mk", "kMk.kOk", "kOk.kLk", ".kLMOk.", "..kkk.."],
  halloween: ["...H...", ".kkHkk.", "kOOOOOk", "kxkOkxk", "kOOOOOk", "kOxxxOk", ".kkkkk."],
};

/**
 * The season's decoration hung on the door panel (left edge `panelX`, width
 * `panelW`), centred at art row `y`. It turns with the panel as the door opens:
 * whole while shut, its middle seen side-on, then just an edge.
 */
export function drawDoorDecor(p: Painter, season: Season, panelX: number, panelW: number, y: number) {
  const rows = DOOR_DECOR[season];
  const cx = panelX + Math.floor(panelW / 2);
  if (panelW >= 8) sprite(p, rows, cx - 3, y - 3);
  else if (panelW >= 4) {
    sprite(
      p,
      rows.map((r) => r.slice(2, 5)),
      cx - 1,
      y - 3,
    );
  } else {
    const edge = rows[3].split("").find((ch) => ch !== "." && ch !== "k") ?? "k";
    p.rect(cx, y - 2, 1, 5, COLORS[edge]);
  }
}

const BULBS = ["#E8524A", "#F5D04A", "#5FBF8F", "#7FB2F0"];

/** Little things strung along the front of the desks, by season: [string colour, ornaments, flags?]. */
const GARLANDS: Record<Exclude<Season, "christmas">, [string, string[], boolean]> = {
  winter: ["#C9C7D4", ["#F4F8FF", "#A9D8F5"], false],
  valentine: ["#B85A6A", ["#E8526A", "#F7A1B5"], false],
  spring: ["#5F9E5C", ["#F29CC4", "#F5D04A", "#F4F8FF"], false],
  summer: ["#4A4560", ["#E8524A", "#F5D04A", "#6C9EE8", "#5FBF8F"], true],
  autumn: ["#7A5A3A", ["#E8853A", "#B8452F", "#D9A43A"], false],
  halloween: ["#2A2233", ["#E8853A", "#7A5AA8", "#2A2233"], true],
};

/**
 * The season's garland along the front of a desk (art x, width w, desk top row):
 * fairy lights that twinkle in December, bunting in summer and at Halloween,
 * snowflakes, hearts, flowers or leaves the rest of the year.
 */
export function drawGarland(p: Painter, season: Season, x: number, w: number, top: number, step: number) {
  if (season === "christmas") return drawFairyLights(p, x, w, top, step);
  const [string, colors, flags] = GARLANDS[season];
  if (flags) {
    // Bunting: a string with little triangular flags hanging from it.
    p.rect(x + 2, top + 2, w - 4, 1, string);
    for (let i = 0, fx = x + 3; fx + 3 <= x + w - 2; i++, fx += 4) {
      const c = colors[i % colors.length];
      p.rect(fx, top + 3, 3, 1, c);
      p.rect(fx + 1, top + 4, 1, 1, c);
    }
    return;
  }
  for (let i = 0, lx = x + 3; lx < x + w - 3; i++, lx += 4) {
    p.rect(lx - 2, top + 2, 3, 1, string);
    const c = colors[i % colors.length];
    if (season === "valentine") {
      // A tiny heart.
      p.rect(lx - 1, top + 3, 1, 1, c);
      p.rect(lx + 1, top + 3, 1, 1, c);
      p.rect(lx, top + 4, 1, 1, c);
    } else if (season === "spring") {
      p.rect(lx, top + 3, 1, 1, "#F5D04A");
      p.rect(lx - 1, top + 3, 1, 1, c);
      p.rect(lx + 1, top + 3, 1, 1, c);
      p.rect(lx, top + 4, 1, 1, c);
    } else if (season === "autumn") {
      p.rect(lx, top + 3, 2, 1, c);
      p.rect(lx, top + 4, 1, 1, c);
    } else {
      // Snowflakes that glint now and then.
      p.rect(lx, top + 3, 1, 1, (i + step) % 3 === 0 ? "#FFFFFF" : c);
    }
  }
}

/** December: fairy lights along the front of a desk (art x, width w, desk top row). */
function drawFairyLights(p: Painter, x: number, w: number, top: number, step: number) {
  for (let i = 0, lx = x + 3; lx < x + w - 3; i++, lx += 4) {
    p.rect(lx - 2, top + 2, 3, 1, "#2F5A3A");
    const on = (i + step) % 3 !== 0;
    p.rect(lx, top + 3, 1, 1, on ? BULBS[i % BULBS.length] : "#4A4560");
  }
}
