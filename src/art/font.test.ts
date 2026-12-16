import { describe, expect, it } from "vitest";
import { fit, measure, wrap } from "./font";

describe("pixel font text", () => {
  it("never lets a long first word stretch the bubble", () => {
    const lines = wrap("src/components/settings/AdvancedSettingsPanel.tsx is updated", 104, 2);
    for (const l of lines) expect(measure(l)).toBeLessThanOrEqual(104);
  });

  it("draws arrows and dashes plainly, and leaves out what it cannot draw", () => {
    expect(measure("a→b")).toBe(measure("a->b"));
    expect(measure("ok 🎉")).toBeLessThan(measure("ok 1"));
    expect(fit("héllo wörld", 200)).toBe("héllo wörld");
  });

  it("empty or blank text gives no lines", () => {
    expect(wrap("", 100, 2)).toEqual([]);
    expect(wrap("   ", 100, 2)).toEqual([]);
  });
});
