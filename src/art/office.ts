// Furniture, props, icons and speech bubbles, all on the art grid.

import type { DayPart } from "../season";
import { C, INK, PAPER } from "./palette";
import { Painter, Rows } from "./pixels";
import { CELL_HEIGHT, measure, textImage } from "./font";
import { STRIP_HEIGHT } from "../layout";

/** Art row the feet stand on: the last row of the strip. */
export const FLOOR = STRIP_HEIGHT / 2 - 1;
/** Art row of the desk's top surface (objects stand on DESK_TOP - 1). */
export const DESK_TOP = FLOOR - 8;


// --- Desk ------------------------------------------------------------------------

/** A desk `w` art px wide at art x `x`. Open underneath, so legs show. */
export function drawDesk(p: Painter, x: number, w: number) {
  const t = DESK_TOP;
  const legTop = t + 2;
  // Contact shadow on the floor.
  p.rect(x + 1, FLOOR, w - 2, 1, C.shadow);
  const leg = (lx: number) => {
    p.rect(lx, legTop, 3, FLOOR - legTop + 1, INK);
    p.rect(lx + 1, legTop, 1, FLOOR - legTop, C.woodDark);
  };
  leg(x + 1);
  if (w >= 44) {
    // A small drawer cabinet on the right.
    const dw = 10;
    const dx = x + w - dw - 1;
    p.rect(dx, legTop, dw, FLOOR - legTop + 1, INK);
    p.rect(dx + 1, legTop, dw - 2, FLOOR - legTop, C.wood);
    p.rect(dx + 1, legTop, 1, FLOOR - legTop, C.woodLight);
    p.rect(dx + dw - 2, legTop, 1, FLOOR - legTop, C.woodDark);
    p.rect(dx + 2, legTop + 3, dw - 4, 1, C.woodDark);
    p.rect(dx + 4, legTop + 1, 2, 1, INK);
    p.rect(dx + 4, legTop + 5, 2, 1, INK);
  } else {
    leg(x + w - 4);
  }
  // Top: outline, lit edge, body, bottom outline.
  p.rect(x + 1, t - 1, w - 2, 1, INK);
  p.rect(x, t, w, 3, INK);
  p.rect(x + 1, t, w - 2, 1, C.woodLight);
  p.rect(x + 1, t + 1, w - 2, 1, C.wood);
  // Wood grain.
  for (let gx = x + 5; gx < x + w - 5; gx += 11) p.rect(gx, t + 1, 2, 1, C.woodDark);
}

// --- Office chair ---------------------------------------------------------------

/** Office chair for someone whose centre is at art x `cx` (it belongs to the desk). */
export function drawChair(p: Painter, cx: number) {
  const at = (dx: number, dy: number, w: number, h: number, color: string) => p.rect(cx + dx, FLOOR + dy, w, h, color);
  // Back rest, rounded at the top.
  at(-7, -16, 4, 12, INK);
  at(-8, -15, 6, 10, INK);
  at(-7, -15, 4, 10, C.chair);
  at(-7, -15, 1, 10, C.chairLight);
  at(-6, -16, 2, 1, C.chair);
  // Seat, gas lift and the star base on wheels.
  at(-7, -4, 11, 2, INK);
  at(-6, -4, 9, 1, C.chairLight);
  at(-3, -2, 3, 2, INK);
  at(-2, -2, 1, 1, C.metal);
  at(-6, -1, 9, 1, INK);
  at(-5, -1, 7, 1, C.metalDark);
  at(-6, 0, 1, 1, INK);
  at(-2, 0, 1, 1, INK);
  at(2, 0, 1, 1, INK);
}

// --- Laptop ----------------------------------------------------------------------

const LAPTOP_OPEN: Rows = [
  "...oooooooo",
  "...oqqqqqqo",
  "...oqqqqqqo",
  "...oqqqqqqo",
  "...oqqqqqqo",
  "...oGGGGGGo",
  "ooooooooooo",
  "oGEEEEEEEEo",
  "ooooooooooo",
];
const LAPTOP_SHUT: Rows = [".oooooooooo", "oGGGGGGGGGo", "ooooooooooo"];
const LAPTOP_PAL = { o: INK, G: C.laptopEdge, E: C.laptop, q: C.screen };
export const LAPTOP_W = 11;

export type Screen = { kind: "off" } | { kind: "code"; color: string; frame: number } | { kind: "solid"; color: string };

/** `glow` (0 by day, 1 at night): the screen lights up the face in front of it and the desk. */
export function drawLaptop(p: Painter, x: number, open: boolean, screen: Screen, glow = 0) {
  if (!open) {
    p.sprite(LAPTOP_SHUT, LAPTOP_PAL, "laptop", x, DESK_TOP - 3);
    return;
  }
  const top = DESK_TOP - LAPTOP_OPEN.length;
  if (glow > 0 && screen.kind !== "off") {
    const light = screen.color;
    // A soft, round-ish pool of light, brightest at the screen and leaning towards the face.
    const cx = x + 5;
    const cy = top + 3;
    const pool = (r: number) => {
      p.rect(cx - r - 2, cy - r + 1, 2 * r + 2, 2 * r - 2, light);
      p.rect(cx - r - 1, cy - r, 2 * r, 2 * r, light);
    };
    p.alpha(0.06 * glow, () => pool(6));
    p.alpha(0.07 * glow, () => pool(4));
    p.alpha(0.25 * glow, () => p.rect(x - 2, DESK_TOP, 11, 1, light));
  }
  p.sprite(LAPTOP_OPEN, LAPTOP_PAL, "laptop", x, top);
  // Screen: 6 x 4 pixels.
  const sx = x + 4;
  const sy = top + 1;
  if (screen.kind === "code") {
    // Lines of "code" that scroll a little.
    for (let i = 0; i < 2; i++) {
      const n = (screen.frame + i) % 5;
      const indent = [0, 1, 1, 2, 0][n];
      const len = [4, 3, 4, 2, 5][n];
      p.rect(sx + indent, sy + i * 2, Math.min(len, 6 - indent), 1, screen.color);
    }
    if (screen.frame % 2 === 0) p.rect(sx, sy + 3, 1, 1, PAPER);
  } else if (screen.kind === "solid") {
    p.rect(sx, sy, 6, 4, screen.color);
    p.rect(sx + 2, sy, 2, 2, PAPER);
    p.rect(sx + 2, sy + 3, 2, 1, PAPER);
  } else {
    p.rect(sx + 5, sy, 1, 1, C.laptopEdge);
    p.rect(sx + 4, sy + 1, 1, 1, C.laptopEdge);
  }
}

// --- Props on the desk ------------------------------------------------------------

const MUG: Rows = ["ooooo..", "oyyyooo", "oxxyo.o", "oyyyooo", "ooooo.."];
const PLANT: Rows = ["..o..", ".ono.", "onNno", ".oNo.", "ouuuo", ".oUo."];
const BOOKS: Rows = ["oooooo", "oBBBBo", "oooooo", ".obbbo", "oooooo", "occcco", "oooooo"];
const NOTES: Rows = ["oooo", "oyyo", "oxxo", "oooo"];
const LAMP_ON: Rows = ["..ooo.", ".oaaAo", "oaaaAo", "olllo.", "..o...", "..o...", ".ooo..", "oAAAo."];
const LAMP_OFF: Rows = ["..ooo.", ".oaaAo", "oaaaAo", "oGGGo.", "..o...", "..o...", ".ooo..", "oAAAo."];

const PROP_PAL = {
  o: INK, y: C.cream, x: C.alert, n: C.plant, N: C.plantDark, u: C.pot, U: C.potDark,
  a: "#6CC4A1", A: "#3F8F7E", b: "#E2B54A", c: "#E77FA6", B: "#6C9EE8", l: C.lamp, G: C.lilac,
};

export type Prop = "mug" | "plant" | "books" | "notes" | "lamp";
const PROPS: Record<Prop, Rows> = { mug: MUG, plant: PLANT, books: BOOKS, notes: NOTES, lamp: LAMP_ON };

export function propWidth(prop: Prop): number {
  return Math.max(...PROPS[prop].map((r) => r.length));
}

export function drawProp(p: Painter, prop: Prop, x: number, lampOn = true, steam = -1, glow = 0) {
  const rows = prop === "lamp" && !lampOn ? LAMP_OFF : PROPS[prop];
  p.sprite(rows, PROP_PAL, "prop", x, DESK_TOP - rows.length);
  if (prop === "mug" && steam >= 0) {
    const s = steam % 3;
    p.rect(x + 1 + (s === 1 ? 1 : 0), DESK_TOP - 7, 1, 1, "rgba(255,255,255,0.7)");
    p.rect(x + 2 - (s === 2 ? 1 : 0), DESK_TOP - 8 - (s === 0 ? 1 : 0), 1, 1, "rgba(255,255,255,0.5)");
  }
  if (prop === "lamp" && lampOn) {
    p.alpha(0.22 + 0.13 * glow, () => {
      p.rect(x - 2, DESK_TOP - 1, 8, 1, C.lamp);
      p.rect(x - 1, DESK_TOP - 4, 5, 3, C.lamp);
    });
    // At night the lamp lights a warm pool around it.
    if (glow > 0) {
      const warm = "#FFC86B";
      p.alpha(0.07 * glow, () => {
        p.rect(x - 3, DESK_TOP - 5, 10, 5, warm);
        p.rect(x - 5, DESK_TOP - 3, 14, 3, warm);
      });
      p.alpha(0.28 * glow, () => p.rect(x - 4, DESK_TOP, 12, 1, warm));
    }
  }
}

/** Little name plate standing on the desk. Returns its width in art px. */
export function namePlateWidth(text: string): number {
  return Math.ceil(measure(text) / 2) + 4;
}

export function drawNamePlate(p: Painter, x: number, text: string) {
  const w = namePlateWidth(text);
  const top = DESK_TOP - 7;
  p.rect(x, top, w, 7, INK);
  p.rect(x + 1, top + 1, w - 2, 5, "#4A4560");
  p.rect(x + 1, top + 1, w - 2, 1, "#6E6585");
  // Text in font pixels, centred on the plate.
  const img = textImage(text, PAPER, p.m);
  const cssX = (x + 1) * 2 + Math.floor(((w - 2) * 2 - measure(text)) / 2);
  const cssY = (top + 1) * 2 - 1;
  p.image(img, cssX, cssY);
}

// --- Door, plant by the door, grip -------------------------------------------------

/** Door frame at art (x, y), w x h, open 0..1. */
/**
 * The door; `decorate` hangs something on its panel (it gets the panel's left
 * edge and width, which narrows as the door swings open).
 */
/** The sky through the door's little window: three rows, top to bottom, and a sun glint, star or moon. */
export type Sky = { rows: readonly [string, string, string]; dot?: string };

export const SKIES: Record<DayPart, Sky> = {
  morning: { rows: ["#BFE0F7", "#D6ECF8", "#F7E3B8"], dot: "#FFF6D6" },
  midday: { rows: ["#8FB8EE", "#A9C8F5", "#BFD8F7"], dot: "#E4F0FB" },
  afternoon: { rows: ["#9DBFEE", "#B5CFF2", "#E9D9B8"], dot: "#E4F0FB" },
  evening: { rows: ["#8E6FB5", "#E77FA6", "#F5A86A"], dot: "#FFD59A" },
  night: { rows: ["#232B52", "#2B3563", "#34407A"], dot: "#F5E9A8" },
  lateNight: { rows: ["#181C38", "#1F2547", "#2A2F5A"], dot: "#FFF3C4" },
};

export function drawDoor(p: Painter, x: number, y: number, w: number, h: number, open: number, decorate?: (panelX: number, panelW: number) => void, sky: Sky = SKIES.midday) {
  const bottom = y + h;
  // Frame.
  p.rect(x - 1, y - 1, w + 2, h + 1, INK);
  p.rect(x, y, w, h - 1, C.woodDark);
  p.rect(x, y, 1, h - 1, C.wood);
  // Opening: dark inside, warm light spilling out when open.
  const ix = x + 2;
  const iw = w - 4;
  const iy = y + 2;
  const ih = h - 3;
  p.rect(ix - 1, iy - 1, iw + 2, ih + 1, INK);
  p.rect(ix, iy, iw, ih, "#2E2A45");
  // Through the open door: a strip of the sky outside at the top.
  if (open > 0) sky.rows.forEach((color, row) => p.rect(ix, iy + row, iw, 1, color));
  if (open > 0) {
    p.alpha(0.35 * open, () => {
      p.rect(ix, iy, iw, ih, C.lamp);
      p.rect(x + w + 1, bottom - 1, Math.round(8 * open), 1, C.lamp);
    });
  }
  // Panel, narrower as it swings open (hinge on the left).
  const pw = Math.max(2, Math.round(iw * (1 - 0.8 * open)));
  p.rect(ix, iy, pw, ih, C.wood);
  p.rect(ix, iy, 1, ih, C.woodLight);
  p.rect(ix + pw - 1, iy, 1, ih, C.woodShadow);
  if (pw >= 6) {
    // Round window at the top, one recessed panel, knob.
    p.rect(ix + 2, iy + 2, pw - 4, 5, INK);
    sky.rows.forEach((color, row) => p.rect(ix + 3, iy + 3 + row, pw - 6, 1, color));
    if (sky.dot) p.rect(ix + 3, iy + 3, 1, 1, sky.dot);
    p.rect(ix + 2, iy + 10, pw - 4, ih - 13, C.woodDark);
    p.rect(ix + 3, iy + 11, pw - 6, ih - 15, C.wood);
    p.rect(ix + pw - 3, iy + Math.floor(ih / 2) + 1, 1, 2, INK);
    p.rect(ix + pw - 3, iy + Math.floor(ih / 2) + 1, 1, 1, "#F2D16B");
  }
  decorate?.(ix, pw);
  // Doormat.
  p.rect(x, bottom - 1, w, 1, "#C76E4F");
}

export function drawGrip(p: Painter, x: number, y: number, w: number, h: number, hovered: boolean) {
  p.alpha(hovered ? 1 : 0.55, () => {
    p.rect(x, y + 1, w, h - 2, INK);
    p.rect(x + 1, y, w - 2, h, INK);
    p.rect(x + 1, y + 1, w - 2, h - 2, hovered ? "#6E6585" : "#4A4560");
    // Ridges to grab.
    for (let gy = y + 3; gy < y + h - 3; gy += 2) p.rect(x + 1, gy, w - 2, 1, hovered ? PAPER : "#8B86A8");
  });
}

// --- Icons (art px) ---------------------------------------------------------------

export const ICONS: Record<string, Rows> = {
  edit: ["....o..", ".o..oo.", "o..o..o", ".oo..o.", "..o...."],
  shell: ["o......", ".o.....", "..o....", ".o.....", "o..ooo."],
  shellBlink: ["o......", ".o.....", "..o....", ".o.....", "o......"],
  search: [".ooo...", "o...o..", "o...o..", "o...o..", ".ooo...", "....oo.", ".....oo"],
  web: ["..ooo..", ".o.o.o.", "o..o..o", "ooooooo", "o..o..o", ".o.o.o.", "..ooo.."],
  read: [".o...o.", "o.o.o.o", "o..o..o", "o..o..o", "o..o..o", ".oo.oo."],
  agent: [".o...o.", "ooo.ooo", ".......", "ooo.ooo", "ooo.ooo"],
  plan: ["o.ooo", ".....", "o.ooo", ".....", "o.ooo"],
  todo: ["......o", ".....o.", "o...o..", ".o.o...", "..o...."],
  question: [".ooo.", "o...o", "....o", "..oo.", "..o..", ".....", "..o.."],
  mcp: [".o.o.", ".o.o.", "ooooo", "ooooo", ".ooo.", "..o..", "..o.."],
  skill: ["...o...", "..ooo..", "ooooooo", ".ooooo.", "..ooo..", ".oo.oo.", ".o...o."],
  other: ["...o...", ".ooooo.", ".o...o.", "oo...oo", ".o...o.", ".ooooo.", "...o..."],
  bang: ["oo", "oo", "oo", "oo", "oo", "..", "oo"],
  cross: ["o...o", ".o.o.", "..o..", ".o.o.", "o...o"],
  compact: [".o...o.", "..o.o..", "ooo.ooo", "..o.o..", ".o...o."],
  home: ["...o...", "..o.o..", ".o...o.", "ooooooo", ".o...o.", ".o.o.o.", ".o.o.o."],
  hello: ["o.o.o", "o.o.o", "ooooo", "ooooo", ".ooo."],
};

export function iconSize(name: string): { w: number; h: number } {
  const rows = ICONS[name] ?? ICONS.other;
  return { w: Math.max(...rows.map((r) => r.length)), h: rows.length };
}

export function drawIcon(p: Painter, name: string, x: number, y: number, color: string) {
  const rows = ICONS[name] ?? ICONS.other;
  p.sprite(rows, { o: color }, color, x, y);
}

// --- Zzz ------------------------------------------------------------------------

const Z_SMALL: Rows = ["oooo", "..o.", ".o..", "oooo"];
const Z_BIG: Rows = ["ooooo", "...o.", "..o..", ".o...", "ooooo"];

export function drawZ(p: Painter, x: number, y: number, big: boolean, color: string) {
  p.sprite(big ? Z_BIG : Z_SMALL, { o: color }, color, x, y);
}

// --- Speech bubbles ------------------------------------------------------------------

export type BubbleShape = "round" | "spiky" | "cloud" | "ink";

/** Bubble box in art px (x, y, w, h), tail pointing down at art x `tailX`. */
export function drawBubbleBox(p: Painter, x: number, y: number, w: number, h: number, shape: BubbleShape, tailX: number, accent: string) {
  const fill = shape === "ink" ? INK : PAPER;
  const edge = shape === "ink" ? accent : INK;
  // Body with cut corners.
  p.rect(x + 1, y, w - 2, h, edge);
  p.rect(x, y + 1, w, h - 2, edge);
  p.rect(x + 1, y + 1, w - 2, h - 2, fill);
  if (shape !== "ink") p.rect(x + 1, y + h - 2, w - 2, 1, C.cream);
  if (shape === "spiky") {
    // Little spikes around the edge: a shout.
    for (let sx = x + 3; sx < x + w - 2; sx += 5) {
      p.rect(sx, y - 1, 1, 1, INK);
      p.rect(sx, y + h, 1, 1, INK);
    }
    for (let sy = y + 3; sy < y + h - 2; sy += 4) {
      p.rect(x - 1, sy, 1, 1, INK);
      p.rect(x + w, sy, 1, 1, INK);
    }
  }
  if (shape === "cloud") {
    // Bumps along the top and bottom.
    for (let sx = x + 2; sx < x + w - 3; sx += 4) {
      p.rect(sx, y - 1, 2, 1, INK);
      p.rect(sx, y, 2, 1, PAPER);
    }
    // Thought trail instead of a tail.
    const tx = Math.max(x + 2, Math.min(tailX, x + w - 3));
    p.rect(tx, y + h + 1, 2, 2, INK);
    p.rect(tx - 1, y + h + 4, 1, 1, INK);
    return;
  }
  // Tail: three rows narrowing towards the speaker.
  const tx = Math.max(x + 2, Math.min(tailX - 1, x + w - 5));
  const tailFill = shape === "ink" ? INK : C.cream;
  p.rect(tx, y + h - 1, 4, 1, tailFill);
  p.rect(tx - 1, y + h - 1, 1, 2, edge);
  p.rect(tx + 4, y + h - 1, 1, 1, edge);
  p.rect(tx, y + h, 3, 1, tailFill);
  p.rect(tx + 3, y + h, 1, 1, edge);
  p.rect(tx, y + h + 1, 2, 1, edge);
  p.rect(tx + 1, y + h, 1, 1, tailFill);
}

/** A pixel button in art px; text in font px. */
export function drawButton(p: Painter, x: number, y: number, w: number, h: number, label: string, color: string, hovered: boolean) {
  p.rect(x + 1, y, w - 2, h, INK);
  p.rect(x, y + 1, w, h - 2, INK);
  p.rect(x + 1, y + 1, w - 2, h - 2, hovered ? color : PAPER);
  p.rect(x + 1, y + h - 2, w - 2, 1, hovered ? "rgba(0,0,0,0.2)" : C.cream);
  const img = textImage(label, hovered ? PAPER : color, p.m);
  p.image(img, x * 2 + Math.floor((w * 2 - measure(label)) / 2), y * 2 + Math.floor((h * 2 - CELL_HEIGHT) / 2));
}
