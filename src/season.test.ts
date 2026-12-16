import { afterEach, describe, expect, it } from "vitest";
import { darkness, dayPart, dayPartOf, season, seasonOf, setHour, setSeason } from "./season";

const on = (month: number, day: number) => seasonOf(new Date(2026, month - 1, day, 12));

describe("the office calendar", () => {
  afterEach(() => {
    setSeason(null);
    setHour(null);
  });

  it("decorates for the season", () => {
    expect(on(1, 10)).toBe("winter");
    expect(on(2, 6)).toBe("winter");
    expect(on(2, 7)).toBe("valentine");
    expect(on(2, 14)).toBe("valentine");
    expect(on(2, 15)).toBe("winter");
    expect(on(3, 19)).toBe("winter");
    expect(on(3, 20)).toBe("spring");
    expect(on(5, 31)).toBe("spring");
    expect(on(6, 1)).toBe("summer");
    expect(on(8, 31)).toBe("summer");
    expect(on(9, 1)).toBe("autumn");
    expect(on(10, 23)).toBe("autumn");
    expect(on(10, 24)).toBe("halloween");
    expect(on(10, 31)).toBe("halloween");
    expect(on(11, 1)).toBe("autumn");
    expect(on(12, 1)).toBe("christmas");
    expect(on(12, 31)).toBe("christmas");
  });

  it("knows the part of the day", () => {
    const parts = Array.from({ length: 24 }, (_, h) => dayPartOf(h));
    expect(parts).toEqual([
      "night", "night", "lateNight", "lateNight", "lateNight", "lateNight",
      "morning", "morning", "morning", "morning", "morning", "morning",
      "midday", "midday", "midday",
      "afternoon", "afternoon", "afternoon", "afternoon",
      "evening", "evening", "evening",
      "night", "night",
    ]);
  });

  it("can be pinned for the demo, and glows in the dark", () => {
    const noon = new Date(2026, 4, 12, 12).getTime();
    expect(darkness(noon)).toBe(0);
    setSeason("halloween");
    setHour(3);
    expect(season(noon)).toBe("halloween");
    expect(dayPart(noon)).toBe("lateNight");
    expect(darkness(noon)).toBe(1);
    setHour(20);
    expect(darkness(noon)).toBe(0.5);
  });
});
