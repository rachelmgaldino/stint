import { focusTime, groupBy, type Stats } from "./analytics";
import { addDays, startOfDay, startOfWeek } from "./dates";
import { eventLanes, type CalendarEvent } from "./google";
import type { SessionRecord } from "./store";

const MIN = 60_000;

type Span = { start: number; end: number };

/** A calendar event, or the part of it that falls on one day. */
export type TimedEvent = Span & { event: CalendarEvent };

/** Minutes in which something is one of `of` things at the same time, the `nth` from the top, 0 being the first. */
type Band = Span & { nth: number; of: number };

/** What a session draws on a string for some minutes: the fill if it is the first of the ones `on`, or else a stripe over it. */
export type Paint = Span & { on: SessionRecord[]; string: Span & { beads: number[] } };

/** Something on a day's line, with the bands to click it by. An event is `beside` the focus or break it shares time with, and has its `name` where there is room. */
export type OnString = Span & { bands: Band[] } & ({ session: SessionRecord; paint: Paint[] } | { event: CalendarEvent; beside: boolean; name?: Span });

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

/** By start, the longer one first when two start together. */
const byStart = (a: Span, b: Span) => a.start - b.start || b.end - a.end;

/** `x` cut wherever something it shares time with starts or ends, and what is on in each piece, in the order of `all`. */
function piecesOf<T extends Span>(x: T, all: T[]): (Span & { on: T[] })[] {
  const beside = all.filter((o) => o === x || overlap(o, x));
  const inside = beside.flatMap((o) => [o.start, o.end]).filter((ms) => ms > x.start && ms < x.end);
  const cuts = [x.start, ...[...new Set(inside)].sort((a, b) => a - b), x.end];
  return cuts.slice(1).map((end, i) => ({ start: cuts[i], end, on: beside.filter((o) => o.start <= cuts[i] && o.end >= end) }));
}

/** A day's focus, then its breaks and calendar events, all on one line. Focus at the same time shares a string, and a break hangs on it only for the minutes beside it. */
export function stringsOf(sessions: SessionRecord[], events: TimedEvent[]): OnString[] {
  const timed = (kind: SessionRecord["kind"]) =>
    sessions
      .filter((s) => s.kind === kind)
      .map((session) => ({ start: session.startedAt, end: session.endedAt, session }))
      .sort(byStart);
  const focus = timed("focus");
  const breaks = timed("break");
  const sortedEvents = [...events].sort(byStart);
  const all = [...focus, ...breaks, ...sortedEvents];

  const strings: (Span & { tasks: SessionRecord[] })[] = [];
  for (const x of focus) {
    const string = strings.find((o) => overlap(o, x));
    if (string) {
      string.end = Math.max(string.end, x.end);
      string.tasks.push(x.session);
    } else strings.push({ start: x.start, end: x.end, tasks: [x.session] });
  }
  const hung = strings.map((x) => ({ ...x, beads: beadsOf(focusTime(x.tasks) / MIN, 30) }));

  const bands = (x: (typeof all)[number]) => piecesOf(x, all).map(({ start, end, on }) => ({ start, end, nth: on.indexOf(x), of: on.length }));

  /** What a session draws: the minutes without any of `before`, then its stripes over them. */
  const paint = (x: (typeof focus)[number], before: typeof focus): Paint[] => {
    // Seconds left of a break beside focus are no line of their own. A break of seconds is.
    const least = x.session.kind === "break" ? Math.min(MIN, x.end - x.start) : 0;
    return [
      ...piecesOf(x, [...before, x]).filter((p) => p.on.length === 1 && p.end - p.start >= least),
      ...piecesOf(x, [...focus, ...breaks]).filter((p) => before.includes(p.on[0])),
    ].map(({ start, end, on }) => ({
      start,
      end,
      on: on.map((o) => o.session),
      string: hung.find((o) => o.tasks.includes(on[0].session)) ?? { start, end, beads: [(end - start) / MIN] },
    }));
  };

  return [
    ...focus.map((x, i) => ({ ...x, bands: bands(x), paint: paint(x, focus.slice(0, i)) })),
    ...breaks.map((x) => ({ ...x, bands: bands(x), paint: paint(x, focus) })),
    ...sortedEvents.map((x, i) => {
      // A later event lies on top, so it covers the name and an earlier one doesn't.
      const free = piecesOf(x, [...focus, ...breaks, ...sortedEvents.slice(i)]).filter((p) => p.on.length === 1);
      const [longest] = free.sort((a, b) => b.end - b.start - (a.end - a.start));
      return {
        ...x,
        bands: bands(x),
        beside: [...focus, ...breaks].some((o) => overlap(o, x)),
        name: longest && longest.end - longest.start >= 45 * MIN ? longest : undefined,
      };
    }),
  ];
}

/** Which tone of its category's colour a session has among the ones `on` at the same time, 0 being the colour itself. Lit and faded ones count apart, as that already tells them from each other. */
export const toneOf = (s: SessionRecord, on: SessionRecord[], lit: (s: SessionRecord) => boolean) =>
  on.slice(0, on.indexOf(s)).filter((o) => o.categoryId === s.categoryId && lit(o) === lit(s)).length;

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

/** How many whole beads wide every day of a month is: enough for the longest one, and for 8 hours. */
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
