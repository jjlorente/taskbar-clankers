import { describe, expect, it } from "vitest";
import { measure } from "./art/font";
import { LANGUAGES, setLanguage, t } from "./i18n";

describe("i18n", () => {
  it("English is the default and unknown codes fall back to it", () => {
    expect(t().yes).toBe("Yes");
    setLanguage("es");
    expect(t().yes).toBe("Sí");
    setLanguage("xx");
    expect(t().yes).toBe("Yes");
  });

  it("every language has every status and tool text", () => {
    const en = LANGUAGES.en;
    for (const [code, strings] of Object.entries(LANGUAGES)) {
      expect(Object.keys(strings.status), code).toEqual(Object.keys(en.status));
      expect(Object.keys(strings.tool), code).toEqual(Object.keys(en.tool));
      expect(Object.keys(strings.say), code).toEqual(Object.keys(en.say));
      for (const v of [...Object.values(strings.status), ...Object.values(strings.tool)]) expect(v.length, code).toBeGreaterThan(0);
    }
  });

  it("the short go-home question fits the narrowest ask bubble, house and all", () => {
    // Narrowest box 84 px, minus 6 of padding; the house takes 18.
    for (const [code, strings] of Object.entries(LANGUAGES)) expect(measure(strings.say.canIGoHomeShort) + 18, code).toBeLessThanOrEqual(78);
  });
});
