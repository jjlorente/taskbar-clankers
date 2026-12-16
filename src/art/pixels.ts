// Pixel drawing on a crisp grid. One art pixel is 2 CSS px; text uses 1 CSS px
// "font pixels". Everything is drawn into a buffer at `m` buffer pixels per CSS
// px (an integer), then copied to the screen in one go (see renderer.ts).

import type { Pal } from "./palette";

/** A sprite is a list of rows; each character is a palette letter, "." is empty. */
export type Rows = readonly string[];

export const ART = 2; // CSS px per art pixel

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

const rasters = new Map<string, HTMLCanvasElement>();
let rasterIds = new WeakMap<Rows, number>();
let nextId = 1;

function rowsId(rows: Rows): number {
  let id = rasterIds.get(rows);
  if (!id) {
    id = nextId++;
    rasterIds.set(rows, id);
  }
  return id;
}

/** Rows painted at `px` canvas pixels per sprite pixel, cached. */
export function raster(rows: Rows, pal: Pal, palKey: string, px: number, flip = false): HTMLCanvasElement {
  const key = `${rowsId(rows)}|${palKey}|${px}|${flip ? 1 : 0}`;
  const hit = rasters.get(key);
  if (hit) return hit;
  const w = Math.max(...rows.map((r) => r.length));
  const c = newCanvas(w * px, rows.length * px);
  const g = c.getContext("2d")!;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = pal[row[x]];
      if (row[x] === "." || !color) continue;
      g.fillStyle = color;
      g.fillRect((flip ? w - 1 - x : x) * px, y * px, px, px);
    }
  });
  rasters.set(key, c);
  return c;
}

export function spriteWidth(rows: Rows): number {
  return Math.max(...rows.map((r) => r.length));
}

/** Drop cached rasters, e.g. when the screen scale changes. */
export function clearRasters() {
  rasters.clear();
  rasterIds = new WeakMap();
}

export class Painter {
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    /** Buffer pixels per CSS px. */
    readonly m: number,
  ) {}

  /** Buffer pixels per art pixel. */
  get a(): number {
    return ART * this.m;
  }

  /** Fill art-pixel rectangle. */
  rect(ax: number, ay: number, aw: number, ah: number, color: string) {
    if (aw <= 0 || ah <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(ax * this.a, ay * this.a, aw * this.a, ah * this.a);
  }

  /** Fill rectangle in CSS px (snapped to whole CSS px). */
  rectCss(x: number, y: number, w: number, h: number, color: string) {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(x) * this.m, Math.round(y) * this.m, Math.round(w) * this.m, Math.round(h) * this.m);
  }

  /** Draw a sprite with its top-left at art pixel (ax, ay). */
  sprite(rows: Rows, pal: Pal, palKey: string, ax: number, ay: number, flip = false) {
    this.ctx.drawImage(raster(rows, pal, palKey, this.a, flip), Math.round(ax) * this.a, Math.round(ay) * this.a);
  }

  /** Draw a prepared canvas at CSS px. */
  image(img: HTMLCanvasElement, x: number, y: number) {
    this.ctx.drawImage(img, Math.round(x) * this.m, Math.round(y) * this.m);
  }

  alpha<T>(value: number, draw: () => T): T {
    const before = this.ctx.globalAlpha;
    this.ctx.globalAlpha = before * value;
    try {
      return draw();
    } finally {
      this.ctx.globalAlpha = before;
    }
  }
}

/** Art pixel that contains a CSS coordinate. */
export function toArt(css: number): number {
  return Math.round(css / ART);
}
