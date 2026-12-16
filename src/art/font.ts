// "Clanker Sans": an original bitmap font, drawn pixel by pixel for the office.
// Cap height 7, x-height 5, descenders 2. Each glyph is listed from the cap
// line down; `[top, rows]` says on which row (0 = cap line) its first row sits.
// Accented letters are built from the base letter plus a mark, so most Latin
// languages work (á, è, ñ, ü, ç, â...).

export const LINE_HEIGHT = 12;
/** Rows above the cap line reserved for accents on capitals. */
const HEAD = 2;
/** Height of a rendered line: accents + cap + descender. */
export const CELL_HEIGHT = HEAD + 9;

type Glyph = [top: number, rows: string];

const G: Record<string, Glyph> = {
  A: [0, ".##./#..#/#..#/####/#..#/#..#/#..#"],
  B: [0, "###./#..#/#..#/###./#..#/#..#/###."],
  C: [0, ".##./#..#/#.../#.../#.../#..#/.##."],
  D: [0, "###./#..#/#..#/#..#/#..#/#..#/###."],
  E: [0, "####/#.../#.../###./#.../#.../####"],
  F: [0, "####/#.../#.../###./#.../#.../#..."],
  G: [0, ".##./#..#/#.../#.##/#..#/#..#/.###"],
  H: [0, "#..#/#..#/#..#/####/#..#/#..#/#..#"],
  I: [0, "###/.#./.#./.#./.#./.#./###"],
  J: [0, "..##/...#/...#/...#/...#/#..#/.##."],
  K: [0, "#..#/#..#/#.#./##../#.#./#..#/#..#"],
  L: [0, "#.../#.../#.../#.../#.../#.../####"],
  M: [0, "#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#"],
  N: [0, "#..#/##.#/##.#/#.##/#.##/#..#/#..#"],
  O: [0, ".##./#..#/#..#/#..#/#..#/#..#/.##."],
  P: [0, "###./#..#/#..#/###./#.../#.../#..."],
  Q: [0, ".##./#..#/#..#/#..#/#..#/#.#./.#.#"],
  R: [0, "###./#..#/#..#/###./#.#./#..#/#..#"],
  S: [0, ".###/#.../#.../.##./...#/...#/###."],
  T: [0, "#####/..#../..#../..#../..#../..#../..#.."],
  U: [0, "#..#/#..#/#..#/#..#/#..#/#..#/.##."],
  V: [0, "#...#/#...#/#...#/.#.#./.#.#./.#.#./..#.."],
  W: [0, "#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#"],
  X: [0, "#...#/#...#/.#.#./..#../.#.#./#...#/#...#"],
  Y: [0, "#...#/#...#/.#.#./..#../..#../..#../..#.."],
  Z: [0, "####/...#/..#./.##./.#../#.../####"],

  a: [2, ".##./...#/.###/#..#/.###"],
  b: [0, "#.../#.../###./#..#/#..#/#..#/###."],
  c: [2, ".###/#.../#.../#.../.###"],
  d: [0, "...#/...#/.###/#..#/#..#/#..#/.###"],
  e: [2, ".##./#..#/####/#.../.###"],
  f: [0, ".##/#../###/#../#../#../#.."],
  g: [2, ".###/#..#/#..#/#..#/.###/...#/###."],
  h: [0, "#.../#.../###./#..#/#..#/#..#/#..#"],
  i: [0, "#/./#/#/#/#/#"],
  ı: [2, "#/#/#/#/#"],
  j: [0, ".#/../.#/.#/.#/.#/.#/.#/#."],
  ȷ: [2, ".#/.#/.#/.#/.#/.#/#."],
  k: [0, "#.../#.../#..#/#.#./##../#.#./#..#"],
  l: [0, "#./#./#./#./#./#./.#"],
  m: [2, "####./#.#.#/#.#.#/#.#.#/#.#.#"],
  n: [2, "###./#..#/#..#/#..#/#..#"],
  o: [2, ".##./#..#/#..#/#..#/.##."],
  p: [2, "###./#..#/#..#/#..#/###./#.../#..."],
  q: [2, ".###/#..#/#..#/#..#/.###/...#/...#"],
  r: [2, "#.##/##../#.../#.../#..."],
  s: [2, ".###/#.../.##./...#/###."],
  t: [0, ".#./.#./###/.#./.#./.#./..#"],
  u: [2, "#..#/#..#/#..#/#..#/.###"],
  v: [2, "#...#/#...#/.#.#./.#.#./..#.."],
  w: [2, "#...#/#.#.#/#.#.#/#.#.#/.#.#."],
  x: [2, "#...#/.#.#./..#../.#.#./#...#"],
  y: [2, "#..#/#..#/#..#/#..#/.###/...#/###."],
  z: [2, "####/..#./.#../#.../####"],

  "0": [0, ".##./#..#/#.##/##.#/#..#/#..#/.##."],
  "1": [0, ".#./##./.#./.#./.#./.#./###"],
  "2": [0, ".##./#..#/...#/..#./.#../#.../####"],
  "3": [0, "###./...#/...#/.##./...#/...#/###."],
  "4": [0, "#..#/#..#/#..#/####/...#/...#/...#"],
  "5": [0, "####/#.../###./...#/...#/#..#/.##."],
  "6": [0, ".##./#.../#.../###./#..#/#..#/.##."],
  "7": [0, "####/...#/..#./..#./.#../.#../.#.."],
  "8": [0, ".##./#..#/#..#/.##./#..#/#..#/.##."],
  "9": [0, ".##./#..#/#..#/.###/...#/...#/.##."],

  ".": [6, "#"],
  ",": [6, ".#/#."],
  ":": [2, "#/./././#"],
  ";": [2, ".#/../../../.#/#."],
  "!": [0, "#/#/#/#/#/./#"],
  "¡": [2, "#/./#/#/#/#/#"],
  "?": [0, ".##./#..#/...#/..#./.#../..../.#.."],
  "¿": [2, "..#./..../..#./.#../#.../#..#/.##."],
  "-": [4, "###"],
  "–": [4, "####"],
  "—": [4, "#####"],
  _: [7, "####"],
  "+": [2, ".#./.#./###/.#./.#."],
  "=": [3, "###/.../###"],
  "/": [0, "..#/..#/.#./.#./.#./#../#.."],
  "\\": [0, "#../#../.#./.#./.#./..#/..#"],
  "(": [0, ".#/#./#./#./#./#./.#"],
  ")": [0, "#./.#/.#/.#/.#/.#/#."],
  "[": [0, "##/#./#./#./#./#./##"],
  "]": [0, "##/.#/.#/.#/.#/.#/##"],
  "{": [0, ".##/.#./.#./#../.#./.#./.##"],
  "}": [0, "##./.#./.#./..#/.#./.#./##."],
  "<": [1, "..#/.#./#../.#./..#"],
  ">": [1, "#../.#./..#/.#./#.."],
  '"': [0, "#.#/#.#"],
  "'": [0, "#/#"],
  "`": [0, "#./.#"],
  "“": [0, ".#.#/#.#./#.#."],
  "”": [0, ".#.#/.#.#/#.#."],
  "‘": [0, ".#/#./#."],
  "’": [0, ".#/.#/#."],
  "«": [2, "..#.#/.#.#./#.#../.#.#./..#.#"],
  "»": [2, "#.#../.#.#./..#.#/.#.#./#.#.."],
  "#": [1, ".#.#./#####/.#.#./#####/.#.#."],
  "%": [0, "##..#/##.#./...#./..#../.#.../.#.##/#..##"],
  "&": [0, ".##../#..#./#.#../.#.../#.#.#/#..#./.##.#"],
  "*": [1, "#.#/.#./#.#"],
  "@": [0, ".###./#...#/#.###/#.#.#/#.###/#..../.###."],
  $: [0, "..#./.###/#.#./.##./..##/###./..#."],
  "^": [0, ".#./#.#"],
  "~": [3, ".#.#/#.#."],
  "|": [0, "#/#/#/#/#/#/#/#/#"],
  "…": [6, "#.#.#"],
  "♥": [1, ".#.#./#####/#####/.###./..#.."],
  "·": [4, "#"],
  "°": [0, ".#./#.#/.#."],
  "€": [0, "..##/.#../####/.#../####/.#../..##"],
  "✓": [1, "....#/...#./#.#../.#..."],
};

/** Marks drawn above (or below) a base letter. Rows are listed top to bottom. */
const MARKS: Record<string, string[]> = {
  "̀": ["#.", ".#"], // grave
  "́": [".#", "#."], // acute
  "̂": [".#.", "#.#"], // circumflex
  "̃": [".#.#", "#.#."], // tilde
  "̈": ["#.#"], // diaeresis
  "̧": [".#.", "#.."], // cedilla (below)
};

interface Prepared {
  w: number;
  /** Pixels as [x, y] in the line cell. */
  px: [number, number][];
}

const SPACE_W = 3;
const TRACKING = 1;
const prepared = new Map<string, Prepared>();

function parse(g: Glyph): { w: number; top: number; rows: string[] } {
  const rows = g[1].split("/");
  return { w: Math.max(...rows.map((r) => r.length)), top: g[0], rows };
}

const FALLBACK: Glyph = [1, "###/#.#/#.#/#.#/###"];

function prepare(ch: string): Prepared {
  const hit = prepared.get(ch);
  if (hit) return hit;
  let result: Prepared;
  if (ch === " " || ch === " ") {
    result = { w: SPACE_W, px: [] };
  } else if (PLAIN[ch]) {
    // A symbol the font lacks, drawn as its plain equivalent ("→" as "->").
    const px: [number, number][] = [];
    let w = 0;
    for (const c of PLAIN[ch]) {
      if (w) w += TRACKING;
      const part = prepare(c);
      for (const [x, y] of part.px) px.push([w + x, y]);
      w += part.w;
    }
    result = { w, px };
  } else if (!hasGlyph(ch)) {
    // Emoji or another alphabet: left out rather than drawn as a box.
    result = { w: 0, px: [] };
  } else {
    const parts = ch.normalize("NFD");
    let base = parts[0];
    const marks = [...parts.slice(1)].filter((m) => MARKS[m]);
    if (marks.length && base === "i") base = "ı";
    if (marks.length && base === "j") base = "ȷ";
    const glyph = G[ch] ?? G[base] ?? FALLBACK;
    const { w, top, rows } = parse(glyph);
    const px: [number, number][] = [];
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === "#") px.push([x, HEAD + top + y]);
    });
    if (!G[ch]) {
      const capital = top === 0 && base !== base.toLowerCase();
      for (const m of marks) {
        const mrows = MARKS[m];
        const mw = Math.max(...mrows.map((r) => r.length));
        const mx = Math.floor((w - mw) / 2);
        // Capitals: rows -2..-1 above the cap line. Lower case: just above the x-height.
        const below = m === "̧";
        const my = below ? HEAD + 7 : capital ? HEAD - mrows.length : HEAD + 1 - mrows.length;
        mrows.forEach((row, y) => {
          for (let x = 0; x < row.length; x++) if (row[x] === "#") px.push([mx + x, Math.max(0, my + y)]);
        });
      }
    }
    result = { w, px };
  }
  prepared.set(ch, result);
  return result;
}

/** Width of `text` in font pixels (= CSS px). */
export function measure(text: string): number {
  let w = 0;
  let n = 0;
  for (const ch of text) {
    w += prepare(ch).w;
    n++;
  }
  return n ? w + (n - 1) * TRACKING : 0;
}

export function fit(text: string, maxW: number): string {
  if (measure(text) <= maxW) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(chars.join("") + "…") > maxW) chars.pop();
  return chars.join("").trimEnd() + "…";
}

/** Word-wrap into at most `maxLines`, the last one cut with "…". */
export function wrap(text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (measure(next) <= maxW || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = words[i];
    if (lines.length === maxLines - 1) {
      line = words.slice(i).join(" ");
      break;
    }
  }
  if (line) lines.push(line);
  // A single word wider than the bubble (a path, a URL) is cut too, on any line.
  return lines.slice(0, maxLines).map((l) => fit(l, maxW));
}

const PLAIN: Record<string, string> = {
  "→": "->", "←": "<-", "⇒": "=>", "↔": "<->", "–": "-", "—": "-", "‘": "'", "’": "'", "“": '"', "”": '"',
  "ß": "ss", "ø": "o", "Ø": "O", "ł": "l", "Ł": "L", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "×": "x",
};

function hasGlyph(ch: string): boolean {
  if (ch === " " || ch === "\u00a0" || G[ch]) return true;
  const parts = ch.normalize("NFD");
  return !!G[parts[0]] && [...parts.slice(1)].every((m) => MARKS[m]);
}

const rendered = new Map<string, HTMLCanvasElement>();

/**
 * `text` painted at `m` canvas pixels per font pixel, cached. `outline` adds a
 * 1-pixel border around every letter (for names over any background).
 */
export function textImage(text: string, color: string, m: number, outline?: string): HTMLCanvasElement {
  const key = `${m}|${color}|${outline ?? ""}|${text}`;
  const hit = rendered.get(key);
  if (hit) return hit;
  const pad = outline ? 1 : 0;
  const w = measure(text) + pad * 2;
  const c = document.createElement("canvas");
  c.width = Math.max(1, w * m);
  c.height = (CELL_HEIGHT + pad * 2) * m;
  const g = c.getContext("2d")!;
  const paint = (fill: string, dx: number, dy: number) => {
    g.fillStyle = fill;
    let x = pad;
    for (const ch of text) {
      const p = prepare(ch);
      for (const [px, py] of p.px) g.fillRect((x + px + dx) * m, (pad + py + dy) * m, m, m);
      x += p.w + TRACKING;
    }
  };
  if (outline) {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) paint(outline, dx, dy);
  }
  paint(color, 0, 0);
  if (rendered.size > 400) rendered.clear();
  rendered.set(key, c);
  return c;
}

/** Offset from a line's top to where the cap line sits (for vertical centring). */
export const CAP_TOP = HEAD;

export function clearText() {
  rendered.clear();
}
