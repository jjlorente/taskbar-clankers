// Office life: little things the clankers do and say when nobody needs them.
// Pure decoration on top of the real office. It never changes a session, adds
// no click areas, and only uses clankers that are free (no bubble of their
// own) or, without a word, those busy working; the renderer checks that again
// on every frame, so real statuses always win over chatter. Calm on purpose: one thing at a time (two at most, when
// something real happens), long pauses between them, no line twice in a row.

import { dayPartOf, season, wallClock, type DayPart } from "./season";
import { t, type Life } from "./i18n";
import type { Phase } from "./scene";
import type { Status } from "./types";

/** What a clanker does with their body while a beat lasts. */
export type Act =
  | "talk"
  | "stretch"
  | "yawn"
  | "sip"
  | "phone"
  | "snack"
  | "laugh"
  | "wave"
  | "cheer"
  | "clap"
  | "think"
  | "nod"
  | "duck"
  | "doodle"
  | "throw"
  | "startled"
  | "look"
  | "sleeptalk"
  /** Bopping to music. */
  | "bop"
  /** Listening to someone, nodding now and then. */
  | "listen";

export type LinePool = Exclude<keyof Life, "chats">;

/** A line to say: `turn` is the step of a chat (0 for single lines). */
export interface Line {
  pool: LinePool | "chats";
  index: number;
  turn: number;
}

/** One clanker doing one thing, from `from` to `until`. */
export interface Beat {
  key: string;
  from: number;
  until: number;
  act: Act;
  line: Line | null;
  /** -1: looks to the left (at a neighbour, the door) instead of at their own desk. */
  toward?: 1 | -1;
}

export type Treat = "pizza" | "cake";

/** Something in the office that isn't a clanker: a paper plane, the cat, a visitor, a treat left on a desk. */
export interface Extra {
  kind: "plane" | "cat" | "visitor" | "gift";
  from: number;
  until: number;
  /** CSS px: where it starts, where it turns (the cat sits there) and where it ends. */
  fromX: number;
  toX: number;
  /** What a visitor brings, or the treat left on a desk. */
  item?: Treat;
  /** What a visitor says while handing it over. */
  line?: Line;
  /** Whose desk a visitor brings it to. */
  forKey?: string;
}

export type Kind = "solo" | "chat" | "plane" | "cat" | "sleeptalk" | "wake" | "pizza" | "cake" | "cheer" | "applause" | "comfort" | "welcome" | "bye" | "look";

export interface Happening {
  kind: Kind;
  keys: string[];
  beats: Beat[];
  extras: Extra[];
  start: number;
  end: number;
}

/** A clanker in the office this frame, left to right. */
export interface Member {
  key: string;
  /** Centre of the clanker (CSS px). */
  x: number;
  /** Seated with nothing of their own to say: free to join in. */
  free: boolean;
  /** Busy at the desk but not waiting on the person: may move (a sip, a stretch) without a word. */
  gestures?: boolean;
  /** Fast asleep at the desk (they may talk in their sleep). */
  asleep: boolean;
  status: Status;
  phase: Phase;
  taskTotal: number;
}

export type Pace = "relaxed" | "demo" | "fast";

interface PaceRules {
  /** Wait before the first thing, and between things (ms, random within). */
  first: [number, number];
  gap: [number, number];
  /** Between reactions to real events. */
  cooldown: number;
  /** When nobody was free, look again after this. */
  retry: number;
  /** Weight of the office cat among the spontaneous things. */
  cat: number;
  /** Weight of a pizza delivery (a birthday cake comes half as often). */
  treat: number;
  /** How long a treat stays on the desk. */
  treatMs: number;
}

const PACES: Record<Pace, PaceRules> = {
  relaxed: { first: [20_000, 45_000], gap: [35_000, 100_000], cooldown: 12_000, retry: 6_000, cat: 3, treat: 2, treatMs: 90_000 },
  demo: { first: [2_000, 4_000], gap: [5_000, 11_000], cooldown: 3_000, retry: 1_500, cat: 8, treat: 6, treatMs: 20_000 },
  fast: { first: [500, 1_000], gap: [900, 2_000], cooldown: 800, retry: 500, cat: 12, treat: 10, treatMs: 8_000 },
};

let defaultPace: Pace = "relaxed";

/** How lively the office is (the demo makes it quick). */
export function setLifePace(pace: Pace) {
  defaultPace = pace;
}

export const SOLO_MS = 3400;
export const TURN_MS = 2500;
export const REACTION_MS = 2400;
/** Never more than this many things at once. */
export const MAX_RUNNING = 2;
/** Reactions come from close by: at most this many desks away. */
const REACH = 3;
const CAT_SPEED_PX_S = 32;
const VISITOR_SPEED_PX_S = 50;
/** A visitor stops this long to hand over what they bring. */
export const HANDOVER_MS = 1800;
const CAT_SIT_MS = 4500;
/** Lines kept out of the draw after being said. */
const MEMORY = 40;

/** Which act goes with each kind of line. */
const ACT_OF: Record<LinePool, Act> = {
  idle: "talk",
  stretch: "stretch",
  yawn: "yawn",
  coffee: "sip",
  phone: "phone",
  snack: "snack",
  duck: "duck",
  doodle: "doodle",
  plant: "look",
  morning: "sip",
  lunch: "snack",
  afternoon: "sip",
  evening: "stretch",
  night: "yawn",
  monday: "yawn",
  friday: "cheer",
  weekend: "stretch",
  december: "talk",
  winter: "sip",
  valentine: "talk",
  spring: "stretch",
  summer: "talk",
  autumn: "look",
  halloween: "laugh",
  lateNight: "yawn",
  sleep: "sleeptalk",
  cheer: "cheer",
  applause: "clap",
  comfort: "nod",
  welcome: "wave",
  bye: "wave",
  throw: "throw",
  hit: "startled",
  cat: "laugh",
  wake: "stretch",
  music: "bop",
  pizza: "cheer",
  birthday: "clap",
  gift: "laugh",
  delivery: "talk",
  surprise: "talk",
};

/** Solo things and how often each comes up. */
const SOLO: [LinePool, number][] = [
  ["idle", 6],
  ["coffee", 3],
  ["stretch", 2],
  ["yawn", 2],
  ["phone", 2],
  ["snack", 2],
  ["duck", 1],
  ["doodle", 2],
  ["plant", 1],
  ["music", 2],
];

/** These can also happen without a word. */
const SILENT_OK = new Set<LinePool>(["stretch", "yawn", "coffee", "snack", "doodle", "music"]);

/** Habits by time of day: coffee in the morning, snacks at lunch, yawns after midnight. */
const HABITS: Record<DayPart, Partial<Record<LinePool, number>>> = {
  morning: { coffee: 3, stretch: 2, yawn: 1.5 },
  midday: { snack: 3, phone: 1.5 },
  afternoon: { doodle: 1.5, plant: 2 },
  evening: { music: 2, phone: 2, stretch: 1.5 },
  night: { yawn: 3, coffee: 2, music: 2 },
  lateNight: { yawn: 4, coffee: 3, stretch: 2, idle: 0.5 },
};

/** And what happens more or less often: fewer chats and no deliveries in the small hours, the cat prowls at night. */
const RHYTHM: Record<DayPart, Partial<Record<Kind, number>>> = {
  morning: { cake: 1.5 },
  midday: { pizza: 2.5, chat: 1.3 },
  afternoon: { cake: 1.5 },
  evening: { pizza: 1.5 },
  night: { chat: 0.6, cat: 2, sleeptalk: 2, cake: 0 },
  lateNight: { chat: 0.4, plane: 0.5, cat: 2.5, sleeptalk: 2.5, pizza: 0, cake: 0 },
};

/** Lines that fit the time of day, the weekday or the season. */
export function timePools(d: Date): LinePool[] {
  const h = d.getHours();
  const day = d.getDay();
  const out: LinePool[] = [];
  if (h >= 6 && h < 11) out.push("morning");
  if (h >= 12 && h < 15) out.push("lunch");
  if (h >= 16 && h < 18) out.push("afternoon");
  if (h >= 19 && h < 22) out.push("evening");
  if (h >= 22 || h < 5) out.push("night");
  if (h >= 2 && h < 6) out.push("lateNight");
  if (day === 1 && h < 13) out.push("monday");
  if (day === 5 && h >= 12) out.push("friday");
  if (day === 0 || day === 6) out.push("weekend");
  const now = season(d.getTime());
  out.push(now === "christmas" ? "december" : now);
  return out;
}

/** The words of a line, in the current language. */
export function lineText(line: Line): string {
  const life = t().life;
  if (line.pool === "chats") {
    const chat = life.chats[line.index % life.chats.length];
    return chat[line.turn] ?? "";
  }
  const pool = life[line.pool];
  return pool[line.index % pool.length];
}

/** Where a paper plane is: x in CSS px, `lift` in CSS px above its start height. */
export function planeAt(e: Extra, now: number): { x: number; lift: number } | null {
  if (now < e.from || now >= e.until) return null;
  const k = (now - e.from) / (e.until - e.from);
  return { x: e.fromX + (e.toX - e.fromX) * k, lift: Math.round(Math.sin(k * Math.PI) * 14) };
}

/** The cat walks in from the door, sits a while, and walks back out. */
export function catAt(e: Extra, now: number): { x: number; walking: boolean; facing: 1 | -1 } | null {
  if (now < e.from || now >= e.until) return null;
  const walk = catWalkMs(e);
  const t = now - e.from;
  if (t < walk) return { x: e.fromX + (e.toX - e.fromX) * (t / walk), walking: true, facing: e.toX >= e.fromX ? 1 : -1 };
  if (t < walk + CAT_SIT_MS) return { x: e.toX, walking: false, facing: 1 };
  const k = Math.min(1, (t - walk - CAT_SIT_MS) / walk);
  return { x: e.toX + (e.fromX - e.toX) * k, walking: true, facing: e.fromX >= e.toX ? 1 : -1 };
}

/** A visitor walks in carrying something, hands it over at a desk and walks back out. */
export function visitorAt(e: Extra, now: number): { x: number; walking: boolean; facing: 1 | -1; carrying: boolean; talking: boolean } | null {
  if (now < e.from || now >= e.until) return null;
  const walk = visitorWalkMs(e);
  const t = now - e.from;
  if (t < walk) return { x: e.fromX + (e.toX - e.fromX) * (t / walk), walking: true, facing: 1, carrying: true, talking: false };
  // Stops beside the desk, past the clanker, and turns round to hand it over.
  if (t < walk + HANDOVER_MS) return { x: e.toX, walking: false, facing: -1, carrying: t < walk + HANDOVER_MS / 2, talking: true };
  const k = Math.min(1, (t - walk - HANDOVER_MS) / walk);
  return { x: e.toX + (e.fromX - e.toX) * k, walking: true, facing: -1, carrying: false, talking: false };
}

function visitorWalkMs(e: Extra): number {
  return (Math.abs(e.toX - e.fromX) / VISITOR_SPEED_PX_S) * 1000;
}

function catWalkMs(e: Extra): number {
  return (Math.abs(e.toX - e.fromX) / CAT_SPEED_PX_S) * 1000;
}

export interface AmbienceOptions {
  random?: () => number;
  pace?: Pace;
  /** The wall clock for `now` (time-of-day lines). */
  clock?: (now: number) => Date;
  /** Where the cat comes in (CSS px). */
  doorX?: number;
}

export class Ambience {
  private running: Happening[] = [];
  /** Treats left on desks: they stay a while, without holding anything else back. */
  private gifts: { key: string; extra: Extra }[] = [];
  private nextAt: number | null = null;
  private lastKind: Kind | null = null;
  private recent: string[] = [];
  private lastReactionAt = -Infinity;
  private seen = new Map<string, { status: Status; phase: Phase }>();
  private synced = false;
  private readonly random: () => number;
  private readonly clock: (now: number) => Date;
  private readonly fixedPace: Pace | null;
  private readonly doorX: number;

  constructor(opts: AmbienceOptions = {}) {
    this.random = opts.random ?? Math.random;
    this.clock = opts.clock ?? wallClock;
    this.fixedPace = opts.pace ?? null;
    this.doorX = opts.doorX ?? 28;
  }

  private get rules(): PaceRules {
    return PACES[this.fixedPace ?? defaultPace];
  }

  /** What is going on now (for tests and drawing). */
  get happenings(): readonly Happening[] {
    return this.running;
  }

  /** Called every frame with who is in the office; `quiet` holds everything back (the boss is in). */
  update(now: number, members: Member[], quiet = false) {
    const present = new Set(members.map((m) => m.key));
    this.running = this.running.filter((h) => h.end > now && h.keys.every((k) => present.has(k)));
    this.gifts = this.gifts.filter((g) => g.extra.until > now && present.has(g.key));
    if (this.synced) this.react(now, members);
    for (const m of members) this.seen.set(m.key, { status: m.status, phase: m.phase });
    for (const key of [...this.seen.keys()]) if (!present.has(key)) this.seen.delete(key);
    this.synced = true;

    if (this.nextAt === null) this.nextAt = now + this.between(this.rules.first);
    if (quiet || now < this.nextAt || this.running.length > 0) return;
    const h = this.spontaneous(now, members);
    if (h) {
      this.running.push(h);
      this.lastKind = h.kind;
      this.nextAt = h.end + this.between(this.rules.gap);
    } else {
      this.nextAt = now + this.rules.retry;
    }
  }

  /** What `key` is doing right now, if anything. */
  beat(key: string, now: number): Beat | null {
    let found: Beat | null = null;
    for (const h of this.running) {
      for (const b of h.beats) {
        if (b.key !== key || b.from > now || now >= b.until) continue;
        // Talking wins over listening.
        if (!found || (b.line && !found.line) || (!!b.line === !!found.line && b.from > found.from)) found = b;
      }
    }
    return found;
  }

  /** Paper planes and cats about now. */
  extras(now: number): Extra[] {
    const all = [...this.running.flatMap((h) => h.extras), ...this.gifts.map((g) => g.extra)];
    return all.filter((e) => e.from <= now && now < e.until);
  }

  // --- Reactions to what really happens --------------------------------------------

  private react(now: number, members: Member[]) {
    members.forEach((m, i) => {
      const before = this.seen.get(m.key);
      if (!before) {
        if (m.phase === "entering") this.reaction("welcome", i, members, now);
        return;
      }
      if (before.phase !== "leaving" && m.phase === "leaving") {
        this.reaction("bye", i, members, now);
        return;
      }
      if (before.status === m.status) return;
      const wasBusy = before.status === "working" || before.status === "thinking" || before.status === "compacting";
      if (m.status === "done" && wasBusy) this.reaction(m.taskTotal >= 3 ? "applause" : "cheer", i, members, now);
      else if (m.status === "failed") this.reaction("comfort", i, members, now);
      else if (m.status === "needsAnswer" || m.status === "needsPermission") this.reaction("look", i, members, now);
    });
  }

  private reaction(kind: Kind, at: number, members: Member[], now: number) {
    if (this.running.length >= MAX_RUNNING || now - this.lastReactionAt < this.rules.cooldown) return;
    const busy = this.busyKeys();
    const near = members
      .map((m, i) => ({ m, d: Math.abs(i - at) }))
      .filter(({ m, d }) => d > 0 && d <= REACH && (m.free || m.gestures) && !busy.has(m.key))
      .sort((a, b) => Number(b.m.free) - Number(a.m.free) || a.d - b.d || (this.random() < 0.5 ? -1 : 1))
      .map(({ m }) => m);
    if (near.length === 0) return;
    const who = kind === "applause" || kind === "look" ? near.slice(0, 2) : near.slice(0, 1);
    const pool: LinePool | null = kind === "look" ? null : (kind as LinePool);
    const beats = who.map((m, i): Beat => {
      const from = now + 300 + i * 450;
      // Facing whoever it is about: the door for hellos and goodbyes, otherwise the one it happened to.
      const toward = kind === "welcome" || kind === "bye" || members.indexOf(m) > at ? -1 : 1;
      // Busy ones only cheer or wave; the words are for those who are free.
      return { key: m.key, from, until: from + REACTION_MS, act: pool ? ACT_OF[pool] : "look", line: pool && m.free ? this.pick(pool) : null, toward };
    });
    const end = Math.max(...beats.map((b) => b.until));
    this.running.push({ kind, keys: who.map((m) => m.key), beats, extras: [], start: now, end });
    this.lastReactionAt = now;
  }

  // --- Things that just happen -----------------------------------------------------

  private spontaneous(now: number, members: Member[]): Happening | null {
    const busy = this.busyKeys();
    const free = members.filter((m) => m.free && !busy.has(m.key));
    const movers = members.filter((m) => (m.free || m.gestures) && !busy.has(m.key));
    const sleepers = members.filter((m) => m.asleep && !busy.has(m.key));
    const pairs: [Member, Member][] = [];
    for (let i = 0; i + 1 < members.length; i++) {
      const [a, b] = [members[i], members[i + 1]];
      if (a.free && b.free && !busy.has(a.key) && !busy.has(b.key)) pairs.push([a, b]);
    }
    const seated = members.filter((m) => m.phase === "seated");
    const options: [Kind, number][] = [];
    if (movers.length) options.push(["solo", 45]);
    if (pairs.length) options.push(["chat", 30], ["plane", 8]);
    if (sleepers.length) options.push(["sleeptalk", 6], ["wake", 8]);
    if (seated.length) options.push(["cat", this.rules.cat]);
    // Never to someone waiting on the person: the courier's line would cover their question.
    const unfed = seated.filter((m) => (m.free || m.gestures || m.asleep) && !this.gifts.some((g) => g.key === m.key));
    if (unfed.length) options.push(["pizza", this.rules.treat], ["cake", this.rules.treat / 2]);
    const rhythm = RHYTHM[dayPartOf(this.clock(now).getHours())];
    for (const o of options) o[1] *= rhythm[o[0]] ?? 1;
    const varied = options.filter(([k, w]) => k !== this.lastKind && w > 0);
    const kind = this.weighted(varied.length ? varied : options);
    if (!kind) return null;
    switch (kind) {
      case "solo":
        return this.solo(now, this.any(movers), members, busy);
      case "chat":
        return this.chat(now, this.any(pairs));
      case "plane":
        return this.plane(now, this.any(pairs));
      case "sleeptalk": {
        const m = this.any(sleepers);
        return this.single("sleeptalk", now, m, "sleeptalk", this.pick("sleep"));
      }
      case "wake": {
        // Wakes up for a stretch (and maybe a word), then dozes off again.
        const m = this.any(sleepers);
        return this.single("wake", now, m, "stretch", this.random() < 0.6 ? this.pick("wake") : null);
      }
      case "cat":
        return this.cat(now, seated, free);
      case "pizza":
      case "cake":
        return this.treat(now, kind, unfed, members, free);
      default:
        return null;
    }
  }

  private solo(now: number, m: Member, members: Member[] = [], busy = new Set<string>()): Happening {
    const clock = this.clock(now);
    const timely = timePools(clock);
    const habits = HABITS[dayPartOf(clock.getHours())];
    const solo = SOLO.map(([p, w]): [LinePool, number] => [p, w * (habits[p] ?? 1)]);
    if (!m.free) {
      // Busy: just a little gesture, no bubble over their work.
      const pool = this.weighted(solo.filter(([p]) => SILENT_OK.has(p)))!;
      return this.single("solo", now, m, ACT_OF[pool], null);
    }
    const pool = timely.length && this.random() < 0.35 ? this.any(timely) : this.weighted(solo)!;
    const silent = SILENT_OK.has(pool) && this.random() < 0.2;
    const h = this.single("solo", now, m, ACT_OF[pool], silent ? null : this.pick(pool));
    // Yawns are catching: a free neighbour looks over and yawns too.
    if (ACT_OF[pool] === "yawn") {
      const i = members.indexOf(m);
      const next = [members[i + 1], members[i - 1]].find((n) => n && (n.free || n.gestures) && !busy.has(n.key));
      if (next) {
        const from = now + 1300;
        h.beats.push({ key: next.key, from, until: from + 2200, act: "yawn", line: null, toward: members.indexOf(next) > i ? -1 : 1 });
        h.keys.push(next.key);
        h.end = Math.max(h.end, from + 2200);
      }
    }
    return h;
  }

  private single(kind: Kind, now: number, m: Member, act: Act, line: Line | null): Happening {
    const until = now + (line ? SOLO_MS : SOLO_MS - 1000);
    return { kind, keys: [m.key], beats: [{ key: m.key, from: now, until, act, line }], extras: [], start: now, end: until };
  }

  private chat(now: number, pair: [Member, Member]): Happening {
    const line = this.pick("chats");
    const turns = t().life.chats[line.index % t().life.chats.length].length;
    const [first, second] = this.random() < 0.5 ? pair : [pair[1], pair[0]];
    // They turn to each other: the one on the right looks left.
    const toward = (m: Member): 1 | -1 => (m === pair[1] ? -1 : 1);
    const beats: Beat[] = [];
    for (let turn = 0; turn < turns; turn++) {
      const from = now + turn * TURN_MS;
      const who = turn % 2 ? second : first;
      beats.push({ key: who.key, from, until: from + TURN_MS - 200, act: "talk", line: { ...line, turn }, toward: toward(who) });
    }
    const last = beats[beats.length - 1];
    const end = last.until + 600;
    // Both stay turned to each other for the whole chat, listening when not talking...
    for (const m of pair) beats.push({ key: m.key, from: now, until: end, act: "listen", line: null, toward: toward(m) });
    // ...and the one who spoke last gets a laugh back.
    const other = last.key === first.key ? second : first;
    beats.push({ key: other.key, from: last.from + 300, until: end, act: "laugh", line: null, toward: toward(other) });
    return { kind: "chat", keys: [first.key, second.key], beats, extras: [], start: now, end };
  }

  private plane(now: number, pair: [Member, Member]): Happening {
    const [from, to] = this.random() < 0.5 ? pair : [pair[1], pair[0]];
    const flyAt = now + 700;
    const lands = flyAt + 1200;
    const beats: Beat[] = [
      { key: from.key, from: now, until: flyAt + 300, act: "throw", line: this.random() < 0.5 ? this.pick("throw") : null, toward: to.x < from.x ? -1 : 1 },
      { key: to.key, from: lands, until: lands + 2000, act: "startled", line: this.pick("hit"), toward: from.x < to.x ? -1 : 1 },
    ];
    const extras: Extra[] = [{ kind: "plane", from: flyAt, until: lands, fromX: from.x + 6, toX: to.x }];
    return { kind: "plane", keys: [from.key, to.key], beats, extras, start: now, end: lands + 2000 };
  }

  private cat(now: number, seated: Member[], free: Member[]): Happening {
    const spot = this.any(seated).x + Math.round((this.random() - 0.5) * 40);
    const e: Extra = { kind: "cat", from: now, until: 0, fromX: this.doorX, toX: Math.max(this.doorX + 40, spot) };
    e.until = now + 2 * catWalkMs(e) + CAT_SIT_MS;
    const sitsAt = now + catWalkMs(e);
    const beats: Beat[] = [];
    // Whoever is free and closest to where it sits says something.
    const fan = [...free].sort((a, b) => Math.abs(a.x - e.toX) - Math.abs(b.x - e.toX))[0];
    if (fan && Math.abs(fan.x - e.toX) < 140) beats.push({ key: fan.key, from: sitsAt + 400, until: sitsAt + 400 + SOLO_MS, act: "laugh", line: this.pick("cat"), toward: e.toX < fan.x - 4 ? -1 : 1 });
    return { kind: "cat", keys: beats.map((b) => b.key), beats, extras: [e], start: now, end: e.until };
  }

  /** Someone comes in with a pizza or a birthday cake for one desk; the neighbours cheer. */
  private treat(now: number, kind: "pizza" | "cake", unfed: Member[], members: Member[], free: Member[]): Happening {
    const to = this.any(unfed);
    const e: Extra = { kind: "visitor", item: kind, from: now, until: 0, fromX: this.doorX, toX: to.x + 62, line: this.pick(kind === "pizza" ? "delivery" : "surprise"), forKey: to.key };
    const walk = visitorWalkMs(e);
    e.until = now + 2 * walk + HANDOVER_MS;
    const handed = now + walk + HANDOVER_MS / 2;
    this.gifts.push({ key: to.key, extra: { kind: "gift", item: kind, from: handed, until: handed + this.rules.treatMs, fromX: to.x + 32, toX: to.x + 32 } });
    const beats: Beat[] = [];
    if (to.free) beats.push({ key: to.key, from: handed + 200, until: handed + 200 + REACTION_MS, act: "laugh", line: this.pick("gift") });
    const at = members.indexOf(to);
    const fans = free.filter((m) => m !== to && Math.abs(members.indexOf(m) - at) <= REACH).slice(0, 2);
    fans.forEach((m, i) => {
      const from = handed + 700 + i * 450;
      beats.push({ key: m.key, from, until: from + REACTION_MS, act: kind === "pizza" ? "cheer" : "clap", line: this.pick(kind === "pizza" ? "pizza" : "birthday"), toward: m.x > to.x ? -1 : 1 });
    });
    const end = Math.max(e.until, ...beats.map((b) => b.until));
    return { kind, keys: beats.map((b) => b.key), beats, extras: [e], start: now, end };
  }

  // --- Helpers -----------------------------------------------------------------------

  private busyKeys(): Set<string> {
    return new Set(this.running.flatMap((h) => h.keys));
  }

  /** A line from `pool` not said lately. */
  private pick(pool: LinePool | "chats"): Line {
    const size = pool === "chats" ? t().life.chats.length : t().life[pool].length;
    const fresh: number[] = [];
    for (let i = 0; i < size; i++) if (!this.recent.includes(`${pool}:${i}`)) fresh.push(i);
    const last = this.recent[this.recent.length - 1];
    const choices = fresh.length ? fresh : [...Array(size).keys()].filter((i) => `${pool}:${i}` !== last);
    const index = choices.length ? this.any(choices) : 0;
    this.recent.push(`${pool}:${index}`);
    if (this.recent.length > MEMORY) this.recent.shift();
    return { pool, index, turn: 0 };
  }

  private any<T>(list: readonly T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))];
  }

  private weighted<T>(list: [T, number][]): T | null {
    const total = list.reduce((s, [, w]) => s + w, 0);
    if (total <= 0) return null;
    let r = this.random() * total;
    for (const [item, w] of list) {
      r -= w;
      if (r < 0) return item;
    }
    return list[list.length - 1][0];
  }

  private between([lo, hi]: [number, number]): number {
    return lo + this.random() * (hi - lo);
  }
}
