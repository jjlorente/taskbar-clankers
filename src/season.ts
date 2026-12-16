// The office follows the calendar and the clock: what hangs on the door and the
// desks changes with the season, and the light (and people's habits) with the time
// of day. Everything here is local time on the person's machine.

/** What the office is decorated for. */
export type Season = "winter" | "valentine" | "spring" | "summer" | "autumn" | "halloween" | "christmas";

export const SEASONS: readonly Season[] = ["winter", "valentine", "spring", "summer", "autumn", "halloween", "christmas"];

/** Part of the day, from the hour. */
export type DayPart = "morning" | "midday" | "afternoon" | "evening" | "night" | "lateNight";

export function seasonOf(d: Date): Season {
  const month = d.getMonth();
  const day = d.getDate();
  if (month === 11) return "christmas";
  if (month === 1 && day >= 7 && day <= 14) return "valentine";
  if (month === 9 && day >= 24) return "halloween";
  if ((month === 2 && day >= 20) || month === 3 || month === 4) return "spring";
  if (month >= 5 && month <= 7) return "summer";
  if (month >= 8 && month <= 10) return "autumn";
  return "winter";
}

export function dayPartOf(hour: number): DayPart {
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 15) return "midday";
  if (hour >= 15 && hour < 19) return "afternoon";
  if (hour >= 19 && hour < 22) return "evening";
  if (hour >= 22 || hour < 2) return "night";
  return "lateNight";
}

// The demo can pin both (?season=summer&hour=23) to show them off.
let seasonOverride: Season | null = null;
let hourOverride: number | null = null;

export function setSeason(season: Season | null) {
  seasonOverride = season;
}

export function setHour(hour: number | null) {
  hourOverride = hour;
}

/** The local date and time for `now`, with the demo's pinned hour if any. */
export function wallClock(now: number): Date {
  const d = new Date(now);
  if (hourOverride !== null) d.setHours(hourOverride);
  return d;
}

export function season(now: number): Season {
  return seasonOverride ?? seasonOf(new Date(now));
}

export function dayPart(now: number): DayPart {
  return dayPartOf(wallClock(now).getHours());
}

/** 0 by day, up to 1 in the dead of night: how much screens and lamps glow. */
export function darkness(now: number): number {
  switch (dayPart(now)) {
    case "evening":
      return 0.5;
    case "night":
    case "lateNight":
      return 1;
    default:
      return 0;
  }
}
