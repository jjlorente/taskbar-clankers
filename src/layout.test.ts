import { describe, expect, it } from "vitest";
import { computeLayout, DESK_WIDTH, DOOR, GAP, MAX_VISIBLE_SUBAGENTS, MIN_DESK_WIDTH, OFFICE_LEFT, RIGHT_MARGIN, SUBAGENT_WIDTH, TOP_MARGIN } from "./layout";
import { session } from "./testing";

describe("computeLayout", () => {
  it("places sessions left to right by slot, right of the door", () => {
    const l = computeLayout([session(2), session(0), session(1)], 1920);
    expect(l.placed.map((p) => p.session.slot)).toEqual([0, 1, 2]);
    expect(l.placed[0].x).toBe(OFFICE_LEFT);
    expect(OFFICE_LEFT).toBeGreaterThan(DOOR.x + DOOR.w);
    expect(l.placed[1].x).toBe(OFFICE_LEFT + DESK_WIDTH + GAP);
    expect(l.placed[0].y).toBe(TOP_MARGIN);
    expect(l.hidden).toBe(0);
  });

  it("gives bosses room for their interns, capped", () => {
    const l = computeLayout([session(0, {}, 2), session(1, {}, 20)], 1920);
    expect(l.placed[0].w).toBe(DESK_WIDTH + 2 * SUBAGENT_WIDTH);
    expect(l.placed[0].deskW).toBe(DESK_WIDTH);
    expect(l.placed[1].w).toBe(DESK_WIDTH + MAX_VISIBLE_SUBAGENTS * SUBAGENT_WIDTH);
    expect(l.placed[1].visibleSubagents).toBe(MAX_VISIBLE_SUBAGENTS);
  });

  it("shrinks desks before hiding anyone", () => {
    const sessions = Array.from({ length: 10 }, (_, i) => session(i));
    const l = computeLayout(sessions, 800);
    expect(l.hidden).toBe(0);
    expect(l.placed[0].w).toBeLessThan(DESK_WIDTH);
    expect(l.placed[0].w).toBeGreaterThanOrEqual(MIN_DESK_WIDTH);
    const last = l.placed[l.placed.length - 1];
    expect(last.x + last.w).toBeLessThanOrEqual(800 - RIGHT_MARGIN);
  });

  it("hides the rest when even small desks do not fit", () => {
    const sessions = Array.from({ length: 30 }, (_, i) => session(i));
    const l = computeLayout(sessions, 800);
    expect(l.hidden).toBeGreaterThan(0);
    expect(l.placed.length + l.hidden).toBe(30);
    const last = l.placed[l.placed.length - 1];
    expect(last.x + last.w).toBeLessThanOrEqual(800 - RIGHT_MARGIN);
  });

  it("handles no sessions and zero width", () => {
    expect(computeLayout([], 1920)).toEqual({ placed: [], empty: [], hidden: 0 });
    expect(computeLayout([session(0)], 0).hidden).toBe(1);
  });
});

describe("officeWidth", () => {
  it("fits the desks plus room for the last bubble", async () => {
    const { officeWidth, MIN_OFFICE_WIDTH, OFFICE_RIGHT_PADDING } = await import("./layout");
    expect(officeWidth(computeLayout([], 1920))).toBe(MIN_OFFICE_WIDTH);
    const l = computeLayout([session(0), session(1), session(2)], 1920);
    const last = l.placed[2];
    expect(officeWidth(l)).toBe(last.x + last.w + OFFICE_RIGHT_PADDING);
  });
});
