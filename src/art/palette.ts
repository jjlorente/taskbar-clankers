// The "Milky Coffee" palette, plus the per-slot
// looks (shirt, hair, skin, trousers) that make every character different.

export const INK = "#2A2233";
export const PAPER = "#FFF6E6";
export const CREAM = "#E9E1D3";

export const C = {
  ink: INK,
  deep: "#4A4560",
  lilac: "#6E6585",
  lavender: "#8B86A8",
  cream: CREAM,
  paper: PAPER,
  woodShadow: "#5E3B33",
  woodDark: "#8A5A44",
  wood: "#B07A55",
  woodLight: "#D9A774",
  screen: "#1F2638",
  laptop: "#3A3F55",
  laptopEdge: "#59607A",
  glow: "#8FE3D0",
  glowDim: "#4E8E8A",
  alert: "#E8524A",
  question: "#F2A33A",
  ok: "#5FBF8F",
  compact: "#7A6CD9",
  think: "#8B86A8",
  fail: "#B8384A",
  plant: "#5F9E5C",
  plantDark: "#3F7A4A",
  plantLight: "#8CC77A",
  pot: "#C76E4F",
  potDark: "#8F4A3C",
  metal: "#8A8FA6",
  metalDark: "#565A70",
  chair: "#4A4560",
  chairLight: "#6E6585",
  lamp: "#FFD38A",
  shadow: "rgba(42,34,51,0.28)",
} as const;

/** Colours a sprite letter can stand for; per-character roles are filled in by `look()`. */
export type Pal = Record<string, string>;

export interface Look {
  key: string;
  pal: Pal;
  hairStyle: number;
  glasses: boolean;
}

const SHIRTS: [string, string, string][] = [
  ["#6CC4A1", "#3F8F7E", "#A8E6C4"], // mint
  ["#F08A6C", "#B85A4F", "#FFBE9A"], // coral
  ["#9D8FE0", "#6A5DB0", "#C9C0F5"], // lavender
  ["#E2B54A", "#A97E35", "#F5DC8A"], // mustard
  ["#6C9EE8", "#4A6DB0", "#A9C8F5"], // cornflower
  ["#E77FA6", "#AE5079", "#F7B3CC"], // rose
  ["#8FBF5A", "#5E8A3A", "#C1E08E"], // leaf
];
const HAIRS: [string, string, string][] = [
  ["#5B3A3E", "#3E2A33", "#8A5A4E"], // chestnut
  // Lifted a touch from pure black so the outline still reads on a dark taskbar.
  ["#3A3348", "#282238", "#625A82"], // near black
  ["#C9833F", "#93572E", "#E8B36A"], // ginger
  ["#E8C66A", "#B8913F", "#FFF0A8"], // blond
  ["#7A4A6B", "#553049", "#A3708F"], // plum dye
];
const SKINS: [string, string, string][] = [
  ["#F4CBA6", "#D9997F", "#F09A8A"],
  ["#D9A07A", "#B07458", "#E0846E"],
  ["#A86F4C", "#7E4F36", "#C0705A"],
  ["#7A4B35", "#5A3426", "#9A5A48"],
];
const PANTS: [string, string][] = [
  ["#4A5A86", "#36426A"], // denim
  ["#5E4B44", "#463631"], // brown
  ["#3E3B4F", "#2E2B3D"], // charcoal
  ["#6B6F4A", "#4F5236"], // olive
];

/** Small deterministic hash so the same project keeps the same face. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const HAIR_STYLES = 4;

const cache = new Map<string, Look>();

export function look(slot: number, seed: string): Look {
  const id = `${slot}|${seed}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const h = hash(seed);
  const [c, cs, cl] = SHIRTS[slot % SHIRTS.length];
  // Hair never the same colour family as the shirt (mustard/blond, coral/ginger).
  let hairIndex = (h >>> 3) % HAIRS.length;
  const shirt = slot % SHIRTS.length;
  if ((shirt === 3 && hairIndex === 3) || (shirt === 1 && hairIndex === 2) || (shirt === 5 && hairIndex === 4)) hairIndex = (hairIndex + 1) % HAIRS.length;
  const [hh, hs, hl] = HAIRS[hairIndex];
  const [s, ss, b] = SKINS[(h >>> 7) % SKINS.length];
  const [p, ps] = PANTS[(h >>> 11) % PANTS.length];
  const pal: Pal = {
    o: INK,
    c, C: cs, l: cl,
    h: hh, H: hs, j: hl,
    s, S: ss, b,
    p, P: ps,
    f: "#3B2E2E", F: "#6A5550",
    e: INK, w: PAPER, m: "#8A3A3A",
    k: C.deep, g: C.metal, G: C.metalDark,
    r: C.chair, R: C.chairLight,
    x: C.paper, y: C.cream,
  };
  const result = { key: `${slot}:${h}`, pal, hairStyle: (h >>> 15) % HAIR_STYLES, glasses: (h >>> 19) % 5 === 0 };
  cache.set(id, result);
  return result;
}

/** Interns get a simpler look derived from the boss's slot and their index. */
export function internLook(slot: number, index: number, agentType: string | null): Look {
  return look((slot + index + 3) % SHIRTS.length, `${agentType ?? "intern"}#${index}#${slot}`);
}
