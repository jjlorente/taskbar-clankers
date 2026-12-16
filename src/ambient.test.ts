import { describe, expect, it } from "vitest";
import { Ambience, catAt, visitorAt, lineText, MAX_RUNNING, Member, planeAt, timePools, type Happening } from "./ambient";

/** Same "random" numbers on every run. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function member(key: string, i: number, extra: Partial<Member> = {}): Member {
  return { key, x: 80 + i * 96, free: true, asleep: false, status: "ready", phase: "seated", taskTotal: 0, ...extra };
}

const office = (n: number) => Array.from({ length: n }, (_, i) => member(`k${i}`, i));
// A Tuesday afternoon in May, so no time-of-day lines get in the way unless asked.
const clock = () => new Date(2026, 4, 12, 15, 30);

/** Runs the office for `ms` at 15 fps, returning every happening that started. */
function run(life: Ambience, members: Member[] | ((now: number) => Member[]), ms: number, start = 0, quiet = () => false) {
  const started: Happening[] = [];
  let maxRunning = 0;
  for (let now = start; now < start + ms; now += 66) {
    const before = new Set(life.happenings);
    life.update(now, typeof members === "function" ? members(now) : members, quiet());
    for (const h of life.happenings) if (!before.has(h)) started.push(h);
    maxRunning = Math.max(maxRunning, life.happenings.length);
  }
  return { started, maxRunning };
}

describe("office life", () => {
  it("is varied: solo things, chats, paper planes and the cat, never the same line twice in a row", () => {
    const life = new Ambience({ random: seeded(1), pace: "fast", clock });
    const { started } = run(life, office(4), 10 * 60_000);
    const kinds = new Set(started.map((h) => h.kind));
    for (const k of ["solo", "chat", "plane", "cat"]) expect(kinds, k).toContain(k);
    // The same kind of thing never twice in a row.
    for (let i = 1; i < started.length; i++) expect(started[i].kind === "solo" && started[i - 1].kind === "solo").toBe(false);
    const said = started.flatMap((h) => h.beats.filter((b) => b.line).map((b) => lineText(b.line!)));
    expect(new Set(said).size).toBeGreaterThan(80);
    for (let i = 1; i < said.length; i++) expect(said[i], `line ${i}`).not.toBe(said[i - 1]);
  });

  it("is calm: one thing at a time, with long pauses at the relaxed pace", () => {
    const life = new Ambience({ random: seeded(2), pace: "relaxed", clock });
    const { started, maxRunning } = run(life, office(4), 60 * 60_000);
    expect(maxRunning).toBe(1);
    // Between half a minute and two minutes apart, more or less: no chatter every few seconds.
    expect(started.length).toBeGreaterThan(15);
    expect(started.length).toBeLessThan(60);
    for (let i = 1; i < started.length; i++) expect(started[i].start - started[i - 1].end).toBeGreaterThanOrEqual(35_000);
  });

  it("only uses clankers who are free, and neighbours for chats", () => {
    const life = new Ambience({ random: seeded(3), pace: "fast", clock });
    const members = [member("a", 0), member("busy", 1, { free: false, status: "needsAnswer" }), member("c", 2)];
    const { started } = run(life, members, 5 * 60_000);
    expect(started.length).toBeGreaterThan(20);
    for (const h of started) {
      expect(h.keys).not.toContain("busy");
      // a and c are not next to each other: no chats, no planes.
      expect(["chat", "plane"]).not.toContain(h.kind);
    }
  });

  it("busy clankers only make silent gestures; those waiting on the person do nothing", () => {
    const life = new Ambience({ random: seeded(9), pace: "fast", clock });
    const members = [member("w1", 0, { free: false, gestures: true, status: "working" }), member("ask", 1, { free: false, status: "needsPermission" }), member("w2", 2, { free: false, gestures: true, status: "thinking" })];
    const { started } = run(life, members, 5 * 60_000);
    expect(started.length).toBeGreaterThan(10);
    for (const h of started) {
      expect(h.keys).not.toContain("ask");
      for (const b of h.beats) expect(b.line).toBeNull();
    }
  });

  it("sleepers talk in their sleep or wake up for a stretch, and nothing else", () => {
    const life = new Ambience({ random: seeded(10), pace: "fast", clock });
    const members = [member("z1", 0, { free: false, asleep: true, status: "done" }), member("z2", 1, { free: false, asleep: true, status: "done" })];
    const { started } = run(life, members, 3 * 60_000);
    const kinds = new Set(started.map((h) => h.kind));
    expect(kinds).toContain("sleeptalk");
    expect(kinds).toContain("wake");
    for (const h of started) expect(["sleeptalk", "wake", "cat", "pizza", "cake"]).toContain(h.kind);
    for (const h of started.filter((x) => x.kind === "wake")) expect(h.beats[0].act).toBe("stretch");
  });

  it("a pizza or a cake is brought in; it stays on the desk without holding anything back", () => {
    const life = new Ambience({ random: seeded(11), pace: "fast", clock });
    const members = office(3);
    let treat: Happening | undefined;
    let now = 0;
    for (; now < 10 * 60_000 && !treat; now += 66) {
      life.update(now, members);
      treat = life.happenings.find((h) => h.kind === "pizza" || h.kind === "cake");
    }
    expect(treat).toBeDefined();
    const visitor = treat!.extras[0];
    expect(visitor.kind).toBe("visitor");
    expect(visitor.item).toBe(treat!.kind);
    expect(visitorAt(visitor, visitor.from)!.carrying).toBe(true);
    expect(visitorAt(visitor, visitor.until - 10)!.carrying).toBe(false);
    // After the visit, other things go on while the treat is still on the desk.
    for (; now < treat!.end; now += 66) life.update(now, members);
    let next: Happening | undefined;
    for (; now < treat!.end + 20_000 && !next; now += 66) {
      life.update(now, members);
      next = life.happenings.find((h) => h !== treat);
    }
    expect(next).toBeDefined();
    expect(life.extras(now).find((e) => e.kind === "gift")?.item).toBe(treat!.kind);
    // Gone with the person at that desk.
    life.update(now + 100, []);
    expect(life.extras(now + 100)).toEqual([]);
  });

  it("never brings a treat to someone waiting on the person", () => {
    const life = new Ambience({ random: seeded(12), pace: "fast", clock });
    const members = [
      member("asks", 0, { free: false, status: "needsAnswer" }),
      member("works", 1, { free: false, gestures: true, status: "working" }),
      member("home", 2, { free: false, status: "done" }),
    ];
    const landed = new Set<number>();
    for (let now = 0; now < 20 * 60_000; now += 66) {
      life.update(now, members, false);
      for (const e of life.extras(now)) if (e.kind === "gift") landed.add(e.fromX);
    }
    // Gifts land 32 px into the recipient's desk: only ever the one at work.
    expect([...landed]).toEqual([members[1].x + 32]);
  });

  it("drops what someone was doing when they leave the office", () => {
    const life = new Ambience({ random: seeded(4), pace: "fast", clock });
    run(life, office(2), 4000);
    const h = life.happenings.find((x) => x.keys.length);
    expect(h).toBeDefined();
    life.update(4100, office(3).filter((m) => !h!.keys.includes(m.key)));
    expect(life.happenings).not.toContain(h);
  });

  it("holds everything back while the boss is in", () => {
    const life = new Ambience({ random: seeded(5), pace: "fast", clock });
    const { started } = run(life, office(4), 60_000, 0, () => true);
    expect(started).toEqual([]);
  });

  describe("reacts to what really happens, from close by", () => {
    function reactsTo(change: (m: Member) => Member, opts: { arrive?: boolean } = {}) {
      const life = new Ambience({ random: seeded(6), pace: "relaxed", clock });
      const members = office(6);
      const subject = members[2];
      life.update(0, opts.arrive ? members.filter((m) => m !== subject) : members.map((m) => (m === subject ? { ...m, status: "working", free: false } : m)));
      life.update(100, members.map((m) => (m === subject ? change({ ...m, free: false }) : m)));
      return life.happenings[0];
    }

    it("cheers when someone finishes, and applauds a long task list", () => {
      const h = reactsTo((m) => ({ ...m, status: "done" }));
      expect(h.kind).toBe("cheer");
      expect(h.beats[0].act).toBe("cheer");
      expect(["k1", "k3"]).toContain(h.keys[0]);
      const big = reactsTo((m) => ({ ...m, status: "done", taskTotal: 5 }));
      expect(big.kind).toBe("applause");
      expect(big.keys).toHaveLength(2);
    });

    it("comforts whoever fails, looks up at a question, welcomes and waves goodbye", () => {
      expect(reactsTo((m) => ({ ...m, status: "failed" })).kind).toBe("comfort");
      const look = reactsTo((m) => ({ ...m, status: "needsAnswer" }));
      expect(look.kind).toBe("look");
      expect(look.beats.every((b) => b.line === null)).toBe(true);
      expect(reactsTo((m) => ({ ...m, phase: "entering" }), { arrive: true }).kind).toBe("welcome");
      expect(reactsTo((m) => ({ ...m, phase: "leaving" })).kind).toBe("bye");
    });

    it("nobody far away reacts, and never more than two things at once", () => {
      const life = new Ambience({ random: seeded(7), pace: "relaxed", clock });
      const far = [member("done", 0, { status: "working", free: false }), ...[1, 2, 3, 4].map((i) => member(`busy${i}`, i, { free: false })), member("far", 5)];
      life.update(0, far);
      life.update(100, far.map((m) => (m.key === "done" ? { ...m, status: "done" } : m)));
      expect(life.happenings).toEqual([]);

      const many = office(8).map((m) => ({ ...m, status: "working" as const, free: m.key.endsWith("1") || m.key.endsWith("4") || m.key.endsWith("6") }));
      const quick = new Ambience({ random: seeded(8), pace: "fast", clock });
      quick.update(0, many);
      let now = 0;
      for (const k of ["k0", "k2", "k3", "k5", "k7"]) {
        now += 1000;
        quick.update(now, many.map((m) => (m.key === k ? { ...m, status: "failed" } : m)));
        expect(quick.happenings.length).toBeLessThanOrEqual(MAX_RUNNING);
      }
    });
  });

  it("they turn to whoever it is about: chat partners face each other and listen", () => {
    const life = new Ambience({ random: seeded(8), pace: "fast", clock });
    const { started } = run(life, office(3), 10 * 60_000);
    const chats = started.filter((h) => h.kind === "chat");
    expect(chats.length).toBeGreaterThan(3);
    for (const h of chats) {
      const [left, right] = [...h.keys].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      for (const b of h.beats) expect(b.toward, `${b.key} ${b.act}`).toBe(b.key === right ? -1 : 1);
      // Both are in it from start to end, listening when not talking.
      for (const key of [left, right]) {
        const listen = h.beats.find((b) => b.key === key && b.act === "listen")!;
        expect(listen.from).toBe(h.start);
        expect(listen.until).toBe(h.end);
      }
    }
  });

  it("someone talking is seen talking, not listening", () => {
    const life = new Ambience({ random: seeded(8), pace: "fast", clock });
    for (let now = 0; now < 10 * 60_000; now += 66) {
      life.update(now, office(3), false);
      for (const h of life.happenings) {
        for (const b of h.beats) if (b.act === "talk" && b.from <= now && now < b.until) expect(life.beat(b.key, now)!.act).toBe("talk");
      }
    }
  });

  it("yawns are catching", () => {
    const life = new Ambience({ random: seeded(9), pace: "fast", clock });
    const { started } = run(life, office(3), 20 * 60_000);
    const yawns = started.filter((h) => h.kind === "solo" && h.beats[0].act === "yawn");
    expect(yawns.length).toBeGreaterThan(0);
    for (const h of yawns) {
      expect(h.beats.length, "a neighbour yawns back").toBe(2);
      const [first, second] = h.beats;
      expect(Math.abs(Number(first.key.slice(1)) - Number(second.key.slice(1)))).toBe(1);
      expect(second.from).toBeGreaterThan(first.from);
      expect(second.line).toBeNull();
    }
  });

  it("keeps the habits of the hour: coffee in the morning, yawns and the cat after midnight, no deliveries", () => {
    const habits = (hour: number) => {
      const life = new Ambience({ random: seeded(11), pace: "fast", clock: () => new Date(2026, 4, 12, hour, 15) });
      const { started } = run(life, office(4), 30 * 60_000);
      const count = (f: (h: Happening) => boolean) => started.filter(f).length / started.length;
      return {
        coffee: count((h) => h.kind === "solo" && h.beats[0].act === "sip"),
        yawn: count((h) => h.kind === "solo" && h.beats[0].act === "yawn"),
        chat: count((h) => h.kind === "chat"),
        cat: count((h) => h.kind === "cat"),
        treats: count((h) => h.kind === "pizza" || h.kind === "cake"),
      };
    };
    const morning = habits(9);
    const small = habits(4);
    expect(morning.coffee).toBeGreaterThan(small.coffee * 0.6);
    expect(small.yawn).toBeGreaterThan(morning.yawn * 1.5);
    expect(small.chat).toBeLessThan(morning.chat);
    expect(small.cat).toBeGreaterThan(morning.cat);
    expect(small.treats).toBe(0);
    expect(morning.treats).toBeGreaterThan(0);
  });

  it("knows the time of day, the weekday and the season", () => {
    expect(timePools(new Date(2026, 4, 11, 9, 0))).toEqual(["morning", "monday", "spring"]);
    expect(timePools(new Date(2026, 4, 15, 17, 0))).toEqual(["afternoon", "friday", "spring"]);
    expect(timePools(new Date(2026, 11, 13, 23, 0))).toEqual(["night", "weekend", "december"]);
    expect(timePools(new Date(2026, 9, 30, 3, 0))).toEqual(["night", "lateNight", "halloween"]);
    expect(timePools(new Date(2026, 6, 8, 13, 0))).toEqual(["lunch", "summer"]);
  });

  it("paper planes arc from one desk to the next; the cat walks in, sits and leaves", () => {
    const plane = { kind: "plane" as const, from: 1000, until: 2000, fromX: 100, toX: 200 };
    expect(planeAt(plane, 999)).toBeNull();
    expect(planeAt(plane, 1500)).toEqual({ x: 150, lift: 14 });
    const cat = { kind: "cat" as const, from: 0, until: 0, fromX: 28, toX: 124 };
    cat.until = 2 * 3000 + 4500;
    expect(catAt(cat, 0)).toMatchObject({ x: 28, walking: true, facing: 1 });
    expect(catAt(cat, 5000)).toMatchObject({ x: 124, walking: false });
    expect(catAt(cat, 9000)!.facing).toBe(-1);
    expect(catAt(cat, cat.until)).toBeNull();
  });
});
