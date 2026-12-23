import { startOfDay } from "./dates";
import type { CalendarEvent } from "./google";
import type { SessionRecord } from "./store";

const MIN = 60_000;

type Span = { start: number; end: number };

/** A calendar event, or the part of it that falls on one day. */
export type TimedEvent = Span & { event: CalendarEvent };

/** Something hanging on one of a day's strings, 0 being the first. */
export type OnString = Span & { lane: number } & ({ session: SessionRecord; beads: number[] } | { event: CalendarEvent });

/**
 * Minutes as beads: whole ones of `full` minutes, then a smaller one with what
 * is left. Under a fifth of a bead is too small to see, so the whole ones share it.
 */
export function beadsOf(min: number, full: number): number[] {
  const whole = Math.floor(min / full);
  const left = min - whole * full;
  return whole > 0 && left < full / 5 ? Array(whole).fill(min / whole) : [...Array(whole).fill(full), left];
}

/** Whether two things run at the same time. Times are saved to the minute in places, so less than one doesn't count. */
const overlap = (a: Span, b: Span) => Math.min(a.end, b.end) - Math.max(a.start, b.start) >= MIN;

/** A day's focus, breaks and calendar events on strings: each takes the first one that is free. */
export function stringsOf(sessions: SessionRecord[], events: TimedEvent[]): OnString[] {
  const strings: Span[][] = [];
  const hang = (x: Span) => {
    let lane = strings.findIndex((s) => !s.some((o) => overlap(o, x)));
    if (lane === -1) lane = strings.push([]) - 1;
    strings[lane].push(x);
    return lane;
  };

  // Tasks of one category that follow each other hang together, so they stay on the same string.
  const stretches: (Span & { tasks: SessionRecord[] })[] = [];
  for (const s of sessions.filter((x) => x.kind === "focus").sort((a, b) => a.startedAt - b.startedAt)) {
    const before = stretches.find((x) => x.tasks[0].categoryId === s.categoryId && Math.abs(s.startedAt - x.end) < MIN);
    if (before) {
      before.end = s.endedAt;
      before.tasks.push(s);
    } else stretches.push({ start: s.startedAt, end: s.endedAt, tasks: [s] });
  }
  const hung = (session: SessionRecord, lane: number) => ({
    start: session.startedAt,
    end: session.endedAt,
    lane,
    session,
    beads: beadsOf(session.focusedMs / MIN, 30),
  });

  return [
    ...stretches.flatMap((x) => {
      const lane = hang(x);
      return x.tasks.map((s) => hung(s, lane));
    }),
    ...sessions.filter((s) => s.kind === "break").map((s) => hung(s, hang({ start: s.startedAt, end: s.endedAt }))),
    ...events.map((x) => ({ ...x, lane: hang(x) })),
  ];
}

/** The board's first and last hour: 8 and 20, or further out. What runs past midnight stays on the day it started, so the last can be over 24. */
export function boardHours(spans: Span[]): { from: number; to: number } {
  const hour = (x: Span, at: number) => (at - startOfDay(x.start)) / (60 * MIN);
  return {
    from: Math.min(8, ...spans.map((x) => Math.floor(hour(x, x.start)))),
    to: Math.max(20, ...spans.map((x) => Math.ceil(hour(x, x.end)))),
  };
}
