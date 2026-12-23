import { focusTime, groupBy, type Stats } from "./analytics";
import { addDays, startOfDay, startOfWeek } from "./dates";
import { eventLanes, type CalendarEvent } from "./google";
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

/** The space after a category's string, in whole beads. */
const GAP = 7 / 60;

/** One category's time on a day, or the lit part of it: how long it is and where it starts on the day's line, in minutes. */
export type DayString = { category: number | null; start: number; min: number; lit: boolean };

/**
 * A day's focus as one string per category, in the same `order` every day, with
 * what `picked` lights up first on its string. `full` is the minutes of a whole bead.
 */
export function dayStrings(focus: SessionRecord[], order: (number | null)[], full: number, picked: (s: SessionRecord) => boolean = () => true): DayString[] {
  const strings: DayString[] = [];
  let start = 0;
  for (const category of order) {
    const list = focus.filter((s) => s.categoryId === category);
    const lit = focusTime(list.filter(picked)) / MIN;
    for (const [min, on] of [[lit, true], [focusTime(list) / MIN - lit, false]] as const) {
      // It would read 0m.
      if (min < 0.5) continue;
      strings.push({ category, start, min, lit: on });
      start += min + GAP * full;
    }
  }
  return strings;
}

/** How many whole beads wide every day of a month or a week is: enough for the longest one, and for 8 hours. */
export function daySlots(days: DayString[][], full: number): number {
  const ends = days.flatMap((strings) => strings.map((x) => x.start + x.min + GAP * full));
  return Math.ceil(Math.max(8 * 60, ...ends) / full);
}

/** The calendar events with a time of day that touch a day, cut to it, so one past midnight shows on both. */
export function eventsOn(day: number, events: CalendarEvent[]): TimedEvent[] {
  const next = addDays(day, 1);
  return events
    .filter((e) => !e.allDay && e.end > day && e.start < next)
    .map((event) => ({ event, start: Math.max(event.start, day), end: Math.min(event.end, next) }));
}

/** The month's days by calendar week, cut at its edges, with each week's focus time. */
export function monthWeeks(perDay: Stats["perDay"]): { days: Stats["perDay"]; ms: number }[] {
  return [...groupBy(perDay, (d) => startOfWeek(d.day)).values()].map((days) => ({ days, ms: days.reduce((a, d) => a + d.ms, 0) }));
}

/** Something in the day's story, and which of the strings beside each other it hangs on. */
export type InStory = Span & { lane: number } & ({ session: SessionRecord } | { event: CalendarEvent });

/** A row of the day's story: free time, the time it is now, or what ran at the same time, on as many strings as that needs. */
export type StoryRow = (Span & { kind: "free" }) | { kind: "now" } | { kind: "things"; lanes: number; things: InStory[] };

/**
 * A day from top to bottom, with its free time from half an hour on. `now` is
 * null on any day but today, where only what is left of the free time counts.
 * Under a filter none is told: hidden work could be there.
 */
export function dayStory(sessions: SessionRecord[], events: TimedEvent[], now: number | null, filtered: boolean): StoryRow[] {
  const all = [...sessions.map((session) => ({ start: session.startedAt, end: session.endedAt, session })), ...events];
  const rows: StoryRow[] = [];
  let things: InStory[] = [];
  let reached = -Infinity;
  let waiting = now !== null && all.length > 0;
  // Ends count a minute early: times are saved to the minute in places, and a crossing of less still follows.
  for (const { event: x, lane, lanes } of eventLanes(all.map((thing) => ({ start: thing.start, end: thing.end - MIN, thing })))) {
    if (x.start >= reached - MIN) {
      const ahead = now !== null && x.start > now;
      if (ahead && waiting) {
        rows.push({ kind: "now" });
        waiting = false;
      }
      const start = ahead ? Math.max(reached, now) : reached;
      if (!filtered && reached > -Infinity && x.start - start >= 30 * MIN) rows.push({ kind: "free", start, end: x.start });
      things = [];
      rows.push({ kind: "things", lanes, things });
    }
    things.push({ ...x.thing, lane });
    reached = Math.max(reached, x.thing.end);
  }
  if (waiting) rows.push({ kind: "now" });
  return rows;
}
