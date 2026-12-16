import { backend } from "./backend";
import { setLanguage, t } from "./i18n";
import { Layout, officeWidth, STRIP_HEIGHT } from "./layout";
import { drawScene, Toast } from "./renderer";
import { Cast, hitBoxes, hitTest, parseTarget, Target, UiState } from "./scene";
import type { HitBox } from "./types";

const FPS = 15;
const TOAST_MS = 3500;
const ANGRY_MS = 3500;

const canvas = document.getElementById("office") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const cast = new Cast();
const ui: UiState = { declined: new Map(), angryUntil: new Map() };
const toasts = new Map<string, Toast>();
let layout: Layout = { placed: [], empty: [], hidden: 0 };
let boxes: HitBox[] = [];
/** Width of the window (for drawing). */
let width = 0;
/** Widest the office may get on its monitor (for the layout). */
let maxWidth = window.screen.availWidth || 1920;
let lastOfficeWidth = 0;
let hoveredByBackend: Target | null = null;
let hoveredByMouse: Target | null = null;
let lastBoxes = "";

/** Lay out, move everyone along and tell the backend what is clickable. */
function step(now: number) {
  layout = cast.layout(maxWidth, now);
  const wanted = Math.min(maxWidth, officeWidth(layout));
  if (wanted !== lastOfficeWidth) {
    lastOfficeWidth = wanted;
    backend.setOfficeWidth(wanted);
  }
  boxes = hitBoxes(layout, cast, ui, now);
  const signature = JSON.stringify(boxes);
  if (signature !== lastBoxes) {
    lastBoxes = signature;
    backend.setHitboxes(boxes);
  }
}

// The scene's clock never goes back: if the computer's clock is set back,
// animations carry on instead of freezing until it catches up again.
let clockOffset = 0;
let lastClock = 0;
function clock(): number {
  const wall = Date.now() + clockOffset;
  if (wall < lastClock - 2000) clockOffset += lastClock - wall;
  lastClock = Math.max(lastClock, Date.now() + clockOffset);
  return lastClock;
}

function resize() {
  width = window.innerWidth;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(STRIP_HEIGHT * dpr);
  canvas.style.height = `${STRIP_HEIGHT}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  step(clock());
}

let reported = false;
function frame() {
  try {
    const now = clock();
    for (const [key, toast] of toasts) if (toast.untilMs <= now) toasts.delete(key);
    step(now);
    const hovered = hoveredByMouse ?? hoveredByBackend;
    canvas.style.cursor = hovered?.kind === "grip" ? "grab" : hovered ? "pointer" : "default";
    drawScene(ctx, layout, cast, { now, hovered, toasts, ui }, width);
  } catch (err) {
    // One bad frame must not stop the office: log it once, try again next frame.
    if (!reported) console.error("frame failed", err);
    reported = true;
  }
}

async function openSession(key: string) {
  const session = cast.actors.get(key)?.session;
  if (!session) return;
  toasts.clear();
  const outcome = await backend.jump(key);
  const text = t().jump(outcome, session);
  if (text) toasts.set(key, { text, untilMs: clock() + TOAST_MS });
}

canvas.addEventListener("mousemove", (e) => {
  hoveredByMouse = hitTest(boxes, e.offsetX, e.offsetY);
});
canvas.addEventListener("mouseleave", () => {
  hoveredByMouse = null;
});
canvas.addEventListener("mousedown", (e) => {
  if (e.button === 0 && hitTest(boxes, e.offsetX, e.offsetY)?.kind === "grip") backend.beginMove();
});
canvas.addEventListener("click", (e) => {
  const target = hitTest(boxes, e.offsetX, e.offsetY);
  hoveredByMouse = target;
  if (!target || target.kind === "grip") return;
  const actor = cast.actors.get(target.key);
  if (!actor) return;
  switch (target.kind) {
    case "session":
      void openSession(target.key);
      break;
    case "yes":
      backend.dismiss(target.key);
      break;
    case "no":
      // Stays, grumpy, and its session opens so the person can give it more work.
      ui.declined.set(target.key, actor.session.statusSinceMs);
      ui.angryUntil.set(target.key, clock() + ANGRY_MS);
      void openSession(target.key);
      break;
    case "ask":
      // The folded "Can I go home?" house: show the question again.
      cast.openAsk(target.key, clock());
      break;
  }
  step(clock());
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

window.addEventListener("resize", resize);
resize();
setInterval(frame, 1000 / FPS);

backend
  .start({
    sessions: (next) => {
      cast.update(next, clock());
      // Forget answers about sessions that are gone.
      for (const map of [ui.declined, ui.angryUntil]) for (const key of map.keys()) if (!cast.actors.has(key)) map.delete(key);
      step(clock());
    },
    hover: (id) => {
      hoveredByBackend = parseTarget(id);
      // The backend sees the cursor even when the window lets clicks through
      // and gets no mouse events: nothing under it means nothing hovered.
      if (!hoveredByBackend) hoveredByMouse = null;
    },
    settings: (s) => setLanguage(s.language),
    bounds: (b) => {
      maxWidth = b.maxWidth;
      step(clock());
    },
  })
  .catch((err) => console.error("backend start failed", err));
