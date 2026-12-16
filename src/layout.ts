// Where everything goes in the strip. Pure functions, unit tested.

import type { SessionView } from "./types";

export const STRIP_HEIGHT = 96;
/** Space above the characters for speech bubbles and tooltips. */
export const TOP_MARGIN = 36;
export const GAP = 8;

/** Handle to drag the office somewhere else, at the far left. */
export const GRIP = { x: 2, y: 48, w: 8, h: 40 };
/** The door characters come in and leave through. */
export const DOOR = { x: 16, y: 36, w: 24, h: 60 };
/** Desks start right of the door. */
export const OFFICE_LEFT = DOOR.x + DOOR.w + 2 * GAP;
export const RIGHT_MARGIN = 12;

export const DESK_WIDTH = 88;
export const MIN_DESK_WIDTH = 60;
/** Extra width per visible subagent. */
export const SUBAGENT_WIDTH = 18;
export const MAX_VISIBLE_SUBAGENTS = 6;
/** Room kept at the right for the "+N" badge when not everyone fits. */
export const OVERFLOW_BADGE_WIDTH = 32;
/** Horizontal position of a seated character inside its desk slot. */
export const SEAT_OFFSET = 20;

export interface Placed {
  /** Id of the desk (desks outlive the people sitting at them). */
  desk: number;
  session: SessionView;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Width of the desk itself (without the interns standing next to it). */
  deskW: number;
  visibleSubagents: number;
}

/** A desk nobody sits at right now. */
export interface EmptyDesk {
  desk: number;
  x: number;
  deskW: number;
}

export interface Layout {
  placed: Placed[];
  empty: EmptyDesk[];
  /** Sessions that did not fit. */
  hidden: number;
}

/** A desk in the row, left to right, and who sits at it (if anyone). */
export interface Slot {
  desk: number;
  session: SessionView | null;
}

function naturalWidth(s: SessionView | null, desk: number): number {
  return desk + (s ? Math.min(s.subagents.length, MAX_VISIBLE_SUBAGENTS) * SUBAGENT_WIDTH : 0);
}

/** One desk per session, ordered by slot (when nobody has a desk yet). */
export function computeLayout(sessions: SessionView[], width: number): Layout {
  const ordered = [...sessions].sort((a, b) => a.slot - b.slot || a.key.localeCompare(b.key));
  return layoutDesks(
    ordered.map((session, desk) => ({ desk, session })),
    width,
  );
}

/** Place a row of desks, some of them empty. */
export function layoutDesks(slots: Slot[], width: number): Layout {
  const available = Math.max(0, width - OFFICE_LEFT - RIGHT_MARGIN);
  const total = (list: Slot[], desk: number) => list.reduce((sum, s) => sum + naturalWidth(s.session, desk) + GAP, 0);

  // Empty desks are the first thing to go when the office does not fit.
  let row = slots;
  if (total(row, DESK_WIDTH) > available) row = slots.filter((s) => s.session);

  // Then shrink desks before hiding anyone.
  let desk = DESK_WIDTH;
  if (total(row, desk) > available) {
    const extras = total(row, 0);
    desk = Math.max(MIN_DESK_WIDTH, Math.floor((available - extras) / Math.max(1, row.length)));
  }

  const placed: Placed[] = [];
  const empty: EmptyDesk[] = [];
  let x = OFFICE_LEFT;
  for (let i = 0; i < row.length; i++) {
    const { session: s, desk: id } = row[i];
    const w = naturalWidth(s, desk);
    const isLast = i === row.length - 1;
    const limit = OFFICE_LEFT + available - (isLast ? 0 : OVERFLOW_BADGE_WIDTH);
    if (x + w > limit) break;
    if (s) {
      const visibleSubagents = Math.min(s.subagents.length, MAX_VISIBLE_SUBAGENTS);
      placed.push({ desk: id, session: s, x, y: TOP_MARGIN, w, h: STRIP_HEIGHT - TOP_MARGIN, deskW: desk, visibleSubagents });
    } else {
      empty.push({ desk: id, x, deskW: desk });
    }
    x += w + GAP;
  }
  const sessions = slots.filter((s) => s.session).length;
  return { placed, empty, hidden: sessions - placed.length };
}

/** Narrowest office (room for the door, a tooltip and an empty desk). */
export const MIN_OFFICE_WIDTH = 240;
/** Room right of the last desk for its bubble and the "+N" badge. */
export const OFFICE_RIGHT_PADDING = 32;

/** How wide the office window should be to show this layout. */
export function officeWidth(layout: Layout): number {
  const right = Math.max(OFFICE_LEFT, ...layout.placed.map((p) => p.x + p.w), ...layout.empty.map((e) => e.x + e.deskW));
  return Math.max(MIN_OFFICE_WIDTH, Math.ceil(right + OFFICE_RIGHT_PADDING));
}

export function seatX(p: Placed): number {
  return p.x + SEAT_OFFSET;
}

export function doorX(): number {
  return DOOR.x + DOOR.w / 2;
}
