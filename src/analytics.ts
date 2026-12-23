import { addDays, startOfDay, startOfWeek } from "./dates";
import type { Category, SessionRecord } from "./store";
import { soft } from "./colors";
import { t } from "./i18n";
import { firstParts } from "./tasks";

export type RangeKind = "day" | "week" | "month";
/** anchor is the day the person is looking at inside the range, so switching between
 * Day, Week and Month keeps to it instead of drifting to the start of each period. */
export type Range = { kind: RangeKind; from: number; to: number; anchor: number };

export function rangeFor(kind: RangeKind, ms: number): Range {
  const anchor = startOfDay(ms);
  if (kind === "day") {
    return { kind, from: anchor, to: addDays(anchor, 1), anchor };
  }
  if (kind === "week") {
    const from = startOfWeek(ms);
    return { kind, from, to: addDays(from, 7), anchor };
  }
  const d = new Date(ms);
  const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const to = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return { kind, from, to, anchor };
}

/** The same anchor day seen as another kind of range: the week holding the day, the month holding the week's day. */
export function switchRange(r: Range, kind: RangeKind): Range {
  return rangeFor(kind, r.anchor);
}

/** Moves a range by whole periods, keeping the anchor's place in it (a Wednesday stays a
 * Wednesday, the 31st becomes the month's last day). Lands on today when today is in the new range. */
function shiftRange(r: Range, steps: number, now?: number): Range {
  let anchor: number;
  if (r.kind === "month") {
    const a = new Date(r.anchor);
    const last = new Date(a.getFullYear(), a.getMonth() + steps + 1, 0).getDate();
    anchor = new Date(a.getFullYear(), a.getMonth() + steps, Math.min(a.getDate(), last)).getTime();
  } else {
    anchor = addDays(r.anchor, steps * (r.kind === "week" ? 7 : 1));
  }
  const next = rangeFor(r.kind, anchor);
  return now !== undefined && now >= next.from && now < next.to ? rangeFor(r.kind, now) : next;
}

/** The range of the same kind just before this one. */
export function previousRange(r: Range, now?: number): Range {
  return shiftRange(r, -1, now);
}

/** The range of the same kind just after this one. */
export function nextRange(r: Range, now?: number): Range {
  return shiftRange(r, 1, now);
}

/** The category Analytics is narrowed to: its id, null for focus without one, or "all". */
export type Filter = number | null | "all";

/** What is lit up: a task by its key, a session by its id, or a whole day of the month. A session picked inside a picked task or day lights up alone. */
export type Picked = { task?: string; session?: number; day?: number };

export type TaskRow = { key: string; name: string; ms: number; sessions: number; days: number };

export type CategoryRow = {
  /** Category id, or null for focus without one. */
  key: number | null;
  name: string;
  /** The fill it is drawn in, already softened. */
  color: string;
  ms: number;
  /** Share of the focus time, every session added up. */
  ratio: number;
  change: number | null;
  tasks: TaskRow[];
};

export type IntentionRow = { name: string; color: string; ms: number; ratio: number; sessions: number };

export type Stats = {
  totalFocus: number;
  totalBreak: number;
  /** Focus of an average day, or null without focus. */
  average: number | null;
  /** Focus that ran at the same time as other focus, which the total counts once. */
  twice: number;
  avgFocusPerDay: number;
  focusChange: number | null;
  breakChange: number | null;
  avgChange: number | null;
  /** Focus time per break time, or null with no breaks. */
  focusPerBreak: number | null;
  ratings: { focused: number; neutral: number; distracted: number };
  mostFocused: string | null;
  mostDistracted: string | null;
  categories: CategoryRow[];
  intentions: IntentionRow[];
  /** Focus time per day of the range. */
  perDay: { day: number; ms: number }[];
};

export const sum = (list: SessionRecord[]) => list.reduce((a, s) => a + s.focusedMs, 0);

export function groupBy<T, K>(list: T[], keyOf: (x: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const x of list) groups.set(keyOf(x), [...(groups.get(keyOf(x)) ?? []), x]);
  return groups;
}

/**
 * Focus time with sessions that overlap (a side task timed beside another)
 * counted once: together they count the clock time they cover, or their focus
 * added up when that is less. Exact without pauses; a pause while another
 * session ran on can count up to its length too much, never too little.
 * Sessions that don't overlap add up their focus as they are.
 */
export function focusTime(list: Pick<SessionRecord, "startedAt" | "endedAt" | "focusedMs">[]): number {
  let total = 0;
  // The run of overlapping sessions being added up: its clock span, focus and size.
  let from = 0;
  let to = -Infinity;
  let focus = 0;
  let n = 0;
  const count = () => (n > 1 ? Math.min(to - from, focus) : focus);
  for (const s of [...list].sort((a, b) => a.startedAt - b.startedAt)) {
    if (s.startedAt >= to) {
      total += count();
      [from, to, focus, n] = [s.startedAt, s.endedAt, 0, 0];
    }
    to = Math.max(to, s.endedAt);
    focus += s.focusedMs;
    n++;
  }
  return total + count();
}

/**
 * Bars on one track in the order to draw them: by start, the longer first when
 * two start together. The time a bar shares with an earlier one is then always
 * its own beginning: `shared` is how much of the bar that is, from 0 to 1, and
 * `under` the earlier one (the one that ends last when several still run).
 */
export function withOverlaps<B extends { start: number; end: number }>(bars: B[]): { bar: B; under?: B; shared: number }[] {
  let last: B | undefined;
  return [...bars]
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .map((bar) => {
      const under = last && Math.min(last.end, bar.end) > bar.start ? last : undefined;
      const shared = under ? (Math.min(under.end, bar.end) - bar.start) / (bar.end - bar.start) : 0;
      if (!last || bar.end > last.end) last = bar;
      return { bar, under, shared };
    });
}

export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/**
 * Days that count towards the daily average: the whole range for a past
 * period, or the days up to and including today for the current one.
 */
export function daysCounted(r: Range, now: number): number {
  const end = Math.min(r.to, addDays(startOfDay(now), 1));
  if (end <= r.from) return 1;
  return Math.max(1, Math.round((end - r.from) / 86_400_000));
}

/** Focus of an average day, counting only the days that have any; null with none. */
export function averageDay(focus: SessionRecord[]): number | null {
  const totals = [...groupBy(focus, (s) => startOfDay(s.startedAt)).values()].map(focusTime).filter((ms) => ms > 0);
  return totals.length ? totals.reduce((a, ms) => a + ms, 0) / totals.length : null;
}

/** A day's focus by category, "Study 5h", and the time that two of them shared, which its total counts once. */
export function splitDay(focus: SessionRecord[], rows: CategoryRow[]): { parts: string[]; beside: number } {
  const spent = rows.map((c) => ({ name: c.name, ms: focusTime(focus.filter((s) => s.categoryId === c.key)) })).filter((c) => c.ms > 0);
  const beside = spent.reduce((a, c) => a + c.ms, 0) - focusTime(focus);
  return { parts: spent.map((c) => `${c.name} ${shortDuration(c.ms)}`), beside: beside > 60_000 ? beside : 0 };
}

/** What a category is called and the fill it is drawn in. */
export function categoryLook(id: number | null, byId: Map<number, Category>): Pick<CategoryRow, "name" | "color"> {
  if (id === null) return { name: t().report.noCategory, color: "var(--placeholder)" };
  const c = byId.get(id);
  return c ? { name: c.name, color: soft(c.color) } : { name: t().analytics.removedCategory, color: "var(--placeholder)" };
}

/** What a session was spent on: its task, called by its category, or "Focus", when it has no name. The same name in two categories is two tasks. */
export function taskOf(s: SessionRecord, byId: Map<number, Category>): Pick<TaskRow, "key" | "name"> {
  const category = s.categoryId !== null ? byId.get(s.categoryId)?.name : undefined;
  const name = s.kind === "break" ? t().break : s.intention.trim() || category || t().focus;
  return { key: `${s.kind} ${s.categoryId} ${name}`, name };
}

function categoryWithMost(focus: SessionRecord[], rating: number, names: Map<number, Category>): string | null {
  const tally = new Map<number, { n: number; ms: number }>();
  for (const s of focus) {
    if (s.rating !== rating || s.categoryId === null) continue;
    const t = tally.get(s.categoryId) ?? { n: 0, ms: 0 };
    tally.set(s.categoryId, { n: t.n + 1, ms: t.ms + s.focusedMs });
  }
  let best: [number, { n: number; ms: number }] | null = null;
  for (const entry of tally) {
    if (!best || entry[1].n > best[1].n || (entry[1].n === best[1].n && entry[1].ms > best[1].ms)) best = entry;
  }
  return best ? (names.get(best[0])?.name ?? null) : null;
}

export function computeStats(
  range: Range,
  sessions: SessionRecord[],
  previous: SessionRecord[],
  categories: Category[],
  now: number,
): Stats {
  const names = new Map(categories.map((c) => [c.id, c]));
  const focus = sessions.filter((s) => s.kind === "focus");
  const breaks = sessions.filter((s) => s.kind === "break");
  const prevFocus = previous.filter((s) => s.kind === "focus");
  const prevBreaks = previous.filter((s) => s.kind === "break");
  const totalFocus = focusTime(focus);
  const prevTotal = focusTime(prevFocus);
  const totalBreak = sum(breaks);
  const days = daysCounted(range, now);
  const prevAvg = prevTotal / daysCounted(previousRange(range), now);

  const added = sum(focus);
  const categoryRows: CategoryRow[] = [...groupBy(focus, (s) => s.categoryId).entries()]
    .map(([id, list]) => {
      const ms = sum(list);
      return {
        key: id,
        ...categoryLook(id, names),
        ms,
        ratio: added ? ms / added : 0,
        change: percentChange(ms, sum(prevFocus.filter((s) => s.categoryId === id))),
        tasks: [...groupBy(list, (s) => taskOf(s, names).key).entries()]
          .map(([key, parts]) => ({
            key,
            name: taskOf(parts[0], names).name,
            ms: sum(parts),
            sessions: parts.length,
            days: new Set(parts.map((s) => startOfDay(s.startedAt))).size,
          }))
          .sort((a, b) => b.ms - a.ms),
      };
    })
    .sort((a, b) => b.ms - a.ms);

  // Sessions without an intention are grouped under their category's name.
  const byIntention = new Map<string, { color: string; ms: number; sessions: number }>();
  for (const s of focus) {
    const c = s.categoryId !== null ? names.get(s.categoryId) : undefined;
    const name = s.intention.trim() || c?.name || t().analytics.noIntention;
    const row = byIntention.get(name) ?? { color: c?.color ?? "var(--accent)", ms: 0, sessions: 0 };
    byIntention.set(name, { ...row, ms: row.ms + s.focusedMs, sessions: row.sessions + 1 });
  }
  const intentions = [...byIntention.entries()]
    .map(([name, r]) => ({ name, ...r, ratio: totalFocus ? r.ms / totalFocus : 0 }))
    .sort((a, b) => b.ms - a.ms);

  const perDay: Stats["perDay"] = [];
  for (let d = range.from; d < range.to; d = addDays(d, 1)) {
    perDay.push({ day: d, ms: focusTime(focus.filter((s) => startOfDay(s.startedAt) === d)) });
  }

  return {
    totalFocus,
    totalBreak,
    average: averageDay(focus),
    twice: added - totalFocus,
    avgFocusPerDay: totalFocus / days,
    focusChange: percentChange(totalFocus, prevTotal),
    breakChange: percentChange(totalBreak, sum(prevBreaks)),
    avgChange: percentChange(totalFocus / days, prevAvg),
    focusPerBreak: totalBreak > 0 ? totalFocus / totalBreak : null,
    // A session with several tasks is rated once.
    ratings: {
      focused: firstParts(focus).filter((s) => s.rating === 3).length,
      neutral: firstParts(focus).filter((s) => s.rating === 2).length,
      distracted: firstParts(focus).filter((s) => s.rating === 1).length,
    },
    mostFocused: categoryWithMost(focus, 3, names),
    mostDistracted: categoryWithMost(focus, 1, names),
    categories: categoryRows,
    intentions,
    perDay,
  };
}

/** A day's time: "2h33", or "0h" and "–" for a day without any that has come or not. */
export function dayTime(ms: number, ahead: boolean): string {
  return ms > 0 ? shortDuration(ms) : ahead ? "–" : "0h";
}

/** "3h18min", "43min", "0min" as in Session's stats. */
export function compactDuration(ms: number): string {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  if (h === 0) return `${m}min`;
  return m % 60 === 0 ? `${h}h` : `${h}h${m % 60}min`;
}

/** "2h33", "24m", "3h" for tight spots like the phone's week chart. */
export function shortDuration(ms: number): string {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  if (h === 0) return `${m}m`;
  return m % 60 === 0 ? `${h}h` : `${h}h${String(m % 60).padStart(2, "0")}`;
}
