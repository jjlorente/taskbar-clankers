// Talks to the Rust side, or to a demo backend when opened in a normal browser
// (handy for working on the art without running the app).

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { DemoOffice } from "./demo";
import { setBossEvery } from "./scene";
import type { Bounds, HitBox, JumpOutcome, SessionView, Settings } from "./types";

export interface Listeners {
  sessions: (s: SessionView[]) => void;
  hover: (target: string | null) => void;
  settings: (s: Settings) => void;
  bounds: (b: Bounds) => void;
}

export interface Backend {
  start(on: Listeners): Promise<void>;
  setHitboxes(boxes: HitBox[]): void;
  jump(key: string): Promise<JumpOutcome>;
  /** "Yes, you can go home." */
  dismiss(key: string): void;
  /** Mouse down on the grip: drag the office. */
  beginMove(): void;
  /** How wide the office window should be, in CSS pixels. */
  setOfficeWidth(width: number): void;
}

const tauriBackend: Backend = {
  async start(on) {
    await listen<SessionView[]>("sessions", (e) => on.sessions(e.payload));
    await listen<string | null>("hover", (e) => on.hover(e.payload));
    await listen<Settings>("settings", (e) => on.settings(e.payload));
    await listen<Bounds>("bounds", (e) => on.bounds(e.payload));
    on.settings(await invoke<Settings>("get_settings"));
    const bounds = await invoke<Bounds | null>("get_bounds");
    if (bounds) on.bounds(bounds);
    on.sessions(await invoke<SessionView[]>("get_sessions"));
  },
  setHitboxes(boxes) {
    invoke("set_hitboxes", { boxes }).catch(() => {});
  },
  async jump(key) {
    try {
      return await invoke<JumpOutcome>("jump_to_session", { key });
    } catch {
      return "notFound";
    }
  },
  dismiss(key) {
    invoke("dismiss_session", { key }).catch(() => {});
  },
  beginMove() {
    invoke("begin_move").catch(() => {});
  },
  setOfficeWidth(width) {
    invoke("set_office_width", { width }).catch(() => {});
  },
};

function demoBackend(): Backend {
  const office = new DemoOffice(Date.now());
  let push: (s: SessionView[]) => void = () => {};
  return {
    async start(on) {
      push = on.sessions;
      // Preview another language with ?lang=es
      const query = new URLSearchParams(location.search);
      on.settings({ language: query.get("lang") ?? "en" });
      // The boss visits often in the demo, so it can be seen.
      setBossEvery(30_000);
      on.bounds({ maxWidth: window.innerWidth });
      window.addEventListener("resize", () => on.bounds({ maxWidth: window.innerWidth }));
      const tick = () => push(office.sessions(Date.now()));
      tick();
      setInterval(tick, 500);
    },
    setHitboxes() {},
    async jump() {
      return "appInFront";
    },
    dismiss(key) {
      office.dismiss(key);
      push(office.sessions(Date.now()));
    },
    beginMove() {},
    setOfficeWidth() {},
  };
}

export const backend: Backend = isTauri() ? tauriBackend : demoBackend();
