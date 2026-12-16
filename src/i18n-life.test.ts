import { describe, expect, it } from "vitest";
import { wrap } from "./art/font";
import { LANGUAGES } from "./i18n";

// Text room in a bubble over a desk of the usual width (see the renderer).
const TEXT_W = 80;

describe("office life lines", () => {
  const en = LANGUAGES.en.life;

  it("every language has the same lists, the same sizes and the same chat turns", () => {
    for (const [code, strings] of Object.entries(LANGUAGES)) {
      const life = strings.life;
      expect(Object.keys(life), code).toEqual(Object.keys(en));
      for (const k of Object.keys(en) as (keyof typeof en)[]) expect(life[k].length, `${code} ${k}`).toBe(en[k].length);
      life.chats.forEach((c, i) => expect(c.length, `${code} chat ${i}`).toBe(en.chats[i].length));
    }
  });

  it("there are hundreds of them, with no duplicates within a list", () => {
    for (const [code, strings] of Object.entries(LANGUAGES)) {
      const life = strings.life;
      const all = Object.entries(life).flatMap(([, v]) => (v as (string | string[])[]).flat());
      expect(all.length, code).toBeGreaterThan(300);
      for (const [k, v] of Object.entries(life)) {
        const lines = (v as (string | string[])[]).map((x) => (Array.isArray(x) ? x.join("|") : x));
        expect(new Set(lines).size, `${code} ${k}`).toBe(lines.length);
      }
    }
  });

  it("every line fits in a two-line bubble", () => {
    const tooLong: string[] = [];
    for (const [code, strings] of Object.entries(LANGUAGES)) {
      for (const v of Object.values(strings.life)) {
        for (const line of (v as (string | string[])[]).flat()) {
          if (wrap(line, TEXT_W, 9).length > 2) tooLong.push(`${code}: ${line}`);
        }
      }
    }
    expect(tooLong).toEqual([]);
  });
});
