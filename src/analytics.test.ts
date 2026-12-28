import { describe, expect, it } from "vitest";
import { compactDuration, computeStats, focusTime, focusTotal, nextRange, percentChange, previousRange, rangeFor, splitDay, switchRange, taskOf, timesOf, withOverlaps } from "./analytics";
import type { Category, SessionRecord } from "./store";

const MIN = 60_000;
const cats: Category[] = [
  { id: 1, name: "Peoplenity", color: "#d94545" },
  { id: 2, name: "Study", color: "#4f8ee8" },
];

let nextId = 1;
function session(kind: "focus" | "break", start: number, minutes: number, extra: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: nextId++,
    kind,
    intention: "",
    categoryId: kind === "focus" ? 1 : null,
    startedAt: start,
    endedAt: start + minutes * MIN,
    plannedMs: minutes * MIN,
    focusedMs: minutes * MIN,
    reflection: "",
    rating: 0,
    ...extra,
  };
}

describe("ranges", () => {
  const sat = new Date(2026, 9, 17, 21).getTime();

  it("builds day, week and month ranges", () => {
    expect(rangeFor("day", sat).from).toBe(new Date(2026, 9, 17).getTime());
    expect(rangeFor("week", sat).from).toBe(new Date(2026, 9, 12).getTime());
    const month = rangeFor("month", sat);
    expect(month.from).toBe(new Date(2026, 9, 1).getTime());
    expect(month.to).toBe(new Date(2026, 10, 1).getTime());
  });

  it("steps to the previous and next period", () => {
    expect(previousRange(rangeFor("month", sat)).from).toBe(new Date(2026, 8, 1).getTime());
    expect(nextRange(rangeFor("week", sat)).from).toBe(new Date(2026, 9, 19).getTime());
  });

  it("keeps the same day when switching between day, week and month", () => {
    const wed = new Date(2026, 9, 21, 10).getTime();
    let r = rangeFor("day", wed);
    for (const kind of ["week", "month", "week", "day", "week", "month", "week", "month", "week"] as const) {
      r = switchRange(r, kind);
      expect(r.kind).toBe(kind);
      expect(r.anchor).toBe(new Date(2026, 9, 21).getTime());
    }
    expect(r.from).toBe(new Date(2026, 9, 19).getTime());
    expect(switchRange(r, "month").from).toBe(new Date(2026, 9, 1).getTime());
    expect(switchRange(r, "day").from).toBe(new Date(2026, 9, 21).getTime());
  });

  it("moves the anchor along with the arrows", () => {
    const wed = new Date(2026, 9, 21).getTime();
    const lastWeek = previousRange(rangeFor("week", wed));
    expect(lastWeek.from).toBe(new Date(2026, 9, 12).getTime());
    expect(switchRange(lastWeek, "day").from).toBe(new Date(2026, 9, 14).getTime());
    const sep = previousRange(rangeFor("month", new Date(2026, 9, 31).getTime()));
    expect(sep.anchor).toBe(new Date(2026, 8, 30).getTime());
    // Coming back to the period with today in it lands on today.
    expect(nextRange(lastWeek, wed + 3600_000).anchor).toBe(wed);
  });
});

describe("focusTime", () => {
  const at = (h: number, m: number) => new Date(2026, 9, 17, h, m).getTime();
  const span = (from: number, to: number, focusMin: number) => ({ startedAt: from, endedAt: to, focusedMs: focusMin * MIN });

  it("adds up sessions that don't overlap exactly, back-to-back tasks and pauses included", () => {
    // 9:00–9:30, then Next task 9:30–10:00, then 11:00–11:20 with 5 minutes paused.
    expect(focusTime([span(at(9, 0), at(9, 30), 30), span(at(9, 30), at(10, 0), 30), span(at(11, 0), at(11, 20), 15)])).toBe(75 * MIN);
    expect(focusTime([])).toBe(0);
  });

  it("keeps a record's focus when it is longer than its clock time and nothing overlaps it", () => {
    // Next task at 9:30, then the start moved to 9:40: the first task keeps its 30 minutes on a 9:30–9:30 record.
    expect(focusTime([span(at(9, 30), at(9, 30), 30), span(at(9, 30), at(10, 0), 0)])).toBe(30 * MIN);
  });

  it("counts 20 minutes on two tasks at once as 20 minutes", () => {
    expect(focusTime([span(at(9, 0), at(9, 20), 20), span(at(9, 0), at(9, 20), 20)])).toBe(20 * MIN);
  });

  it("counts overlapping sessions as the clock time they cover", () => {
    // A side task 9:00–10:00 with a session 9:20–9:40 inside it.
    expect(focusTime([span(at(9, 0), at(10, 0), 60), span(at(9, 20), at(9, 40), 20)])).toBe(60 * MIN);
    // 9:00–9:30 and 9:20–10:00 cover 9:00–10:00.
    expect(focusTime([span(at(9, 0), at(9, 30), 30), span(at(9, 20), at(10, 0), 40)])).toBe(60 * MIN);
  });

  it("counts their focus added up when that is less than the clock time", () => {
    // 9:00–10:00 and 9:30–10:30 cover 90 minutes, but each was paused down to 20.
    expect(focusTime([span(at(9, 0), at(10, 0), 20), span(at(9, 30), at(10, 30), 20)])).toBe(40 * MIN);
  });

  it("joins a chain of overlaps and keeps the sessions apart from it separate, in any order", () => {
    // 9:00–10:00, 9:50–10:20 and 10:10–10:40 cover 9:00–10:40 (100 minutes); 11:00–11:10 adds 10.
    const list = [span(at(10, 10), at(10, 40), 30), span(at(9, 0), at(10, 0), 60), span(at(11, 0), at(11, 10), 10), span(at(9, 50), at(10, 20), 30)];
    expect(focusTime(list)).toBe(110 * MIN);
  });
});

describe("focusTotal", () => {
  const hour = (categoryId: number | null) => session("focus", new Date(2026, 9, 17, 9).getTime(), 60, { categoryId });
  /** The hours that sessions at the same hour add up to, with categories together and apart. */
  const hours = (...ids: (number | null)[]) => [false, true].map((apart) => focusTotal(ids.map(hour), apart) / (60 * MIN));

  it("counts time at once once or, with categories apart, once in each category", () => {
    expect(hours(1, 2)).toEqual([1, 2]);
    expect(hours(1, 1)).toEqual([1, 1]);
    expect(hours(1, 2, 1)).toEqual([1, 2]);
    expect(hours()).toEqual([0, 0]);
  });

  it("takes focus without a category as a category of its own", () => {
    expect(hours(null, 1)).toEqual([1, 2]);
    expect(hours(null, null)).toEqual([1, 1]);
  });
});

describe("withOverlaps", () => {
  // Times in minutes. Each bar comes out as its name, the earlier bar it shares time with and how much of it is shared.
  const bar = (name: string, from: number, to: number) => ({ name, start: from * MIN, end: to * MIN });
  const laid = (...bars: ReturnType<typeof bar>[]) => withOverlaps(bars).map((b) => [b.bar.name, b.under?.name, b.shared]);

  it("puts bars in start order, with nothing shared when they don't overlap", () => {
    expect(laid(bar("b", 40, 60), bar("a", 0, 30))).toEqual([
      ["a", undefined, 0],
      ["b", undefined, 0],
    ]);
    expect(laid()).toEqual([]);
  });

  it("shares nothing when one starts as the other ends", () => {
    expect(laid(bar("b", 30, 60), bar("a", 0, 30))).toEqual([
      ["a", undefined, 0],
      ["b", undefined, 0],
    ]);
  });

  it("shares the whole of a bar inside another", () => {
    expect(laid(bar("a", 0, 60), bar("b", 20, 40))).toEqual([
      ["a", undefined, 0],
      ["b", "a", 1],
    ]);
  });

  it("shares the beginning of the later bar, as a fraction of that bar", () => {
    // 20 to 30 is 10 of b's 40 minutes.
    expect(laid(bar("b", 20, 60), bar("a", 0, 30))).toEqual([
      ["a", undefined, 0],
      ["b", "a", 0.25],
    ]);
  });

  it("puts the longer first when two start together", () => {
    expect(laid(bar("short", 0, 20), bar("long", 0, 60))).toEqual([
      ["long", undefined, 0],
      ["short", "long", 1],
    ]);
  });

  it("takes the one that ends last when two are still running", () => {
    // c is 30 to 70. First the one before last ends last (at 50), then the last one does, though it is the shorter.
    expect(laid(bar("a", 0, 50), bar("b", 10, 40), bar("c", 30, 70))[2]).toEqual(["c", "a", 0.5]);
    expect(laid(bar("a", 0, 40), bar("b", 20, 50), bar("c", 30, 70))[2]).toEqual(["c", "b", 0.5]);
  });

  it("finds a long bar still running behind one that ended", () => {
    expect(laid(bar("a", 0, 60), bar("b", 10, 20), bar("c", 30, 50), bar("d", 60, 70))).toEqual([
      ["a", undefined, 0],
      ["b", "a", 1],
      ["c", "a", 1],
      ["d", undefined, 0],
    ]);
  });

  it("shares nothing with a bar that has no length, and still finds the long one behind it", () => {
    // Next task at 10, then the start moved later: the first task is saved as 10 to 10.
    expect(laid(bar("none", 10, 10), bar("c", 20, 40), bar("a", 0, 60))).toEqual([
      ["a", undefined, 0],
      ["none", undefined, 0],
      ["c", "a", 1],
    ]);
  });
});

describe("timesOf", () => {
  it("says now only for what is still running", () => {
    const s = session("focus", new Date(2026, 9, 17, 13, 41).getTime(), 30);
    expect(timesOf(s)).toBe("1:41 to 2:11\u00a0PM");
    expect(timesOf({ ...s, live: "ended" })).toBe("1:41 to 2:11\u00a0PM");
    expect(timesOf({ ...s, live: "running" })).toBe("1:41\u00a0PM to now");
  });
});

describe("computeStats", () => {
  const day = new Date(2026, 9, 17).getTime();
  const at = (h: number, m: number) => day + (h * 60 + m) * MIN;
  const range = rangeFor("day", day);
  const sessions = [
    session("break", at(9, 13), 17),
    session("focus", at(9, 31), 63, { rating: 2 }),
    session("break", at(10, 35), 16),
    session("focus", at(10, 51), 38, { rating: 3, intention: "Hiring" }),
    session("break", at(11, 29), 9),
    session("focus", at(11, 38), 97, { rating: 3, categoryId: 2 }),
  ];
  const previous = [session("focus", at(9, 0) - 86_400_000, 100)];
  const s = computeStats(range, sessions, previous, cats);

  it("totals focus and break time and compares with the previous day", () => {
    expect(s.totalFocus).toBe(198 * MIN);
    expect(s.totalBreak).toBe(42 * MIN);
    expect(s.focusChange).toBeCloseTo(98);
    expect(s.focusPerBreak).toBeCloseTo(198 / 42);
  });

  it("splits the focus by category, leaving breaks out", () => {
    expect(s.categories.map((c) => [c.name, c.ms / MIN])).toEqual([
      ["Peoplenity", 101],
      ["Study", 97],
    ]);
    const total = s.categories.reduce((a, c) => a + c.ratio, 0);
    expect(total).toBeCloseTo(1);
  });

  it("groups each category's focus by task, falling back to the category name", () => {
    expect(s.categories.map((c) => c.tasks.map((task) => [task.name, task.sessions]))).toEqual([
      [
        ["Peoplenity", 1],
        ["Hiring", 1],
      ],
      [["Study", 1]],
    ]);
  });

  it("counts focus on two tasks at once once, while categories and tasks keep their full time", () => {
    // Payroll 9:00–10:00 and a side task 9:20–9:40 in another category: 60 minutes of focus, not 80.
    const overlapping = [
      session("focus", at(9, 0), 60, { intention: "Payroll" }),
      session("focus", at(9, 20), 20, { intention: "Laundry", categoryId: 2 }),
      session("break", at(10, 0), 10),
    ];
    // The day before: two tasks timed together 14:00–14:30, so 30 minutes.
    const before = [session("focus", at(14, 0) - 86_400_000, 30), session("focus", at(14, 0) - 86_400_000, 30)];
    const o = computeStats(range, overlapping, before, cats);
    expect(o.totalFocus).toBe(60 * MIN);
    expect(o.perDay).toEqual([{ day, ms: 60 * MIN }]);
    // 60 against 30 the day before.
    expect(o.focusChange).toBeCloseTo(100);
    expect(o.focusPerBreak).toBeCloseTo(6);
    expect(o.categories.map((c) => [c.name, c.ms / MIN, c.change])).toEqual([
      ["Peoplenity", 60, 0],
      ["Study", 20, null],
    ]);
    expect(o.categories.map((c) => c.ratio)).toEqual([0.75, 0.25]);
    expect(o.categories.map((c) => c.tasks.map((task) => [task.name, task.ms / MIN]))).toEqual([[["Payroll", 60]], [["Laundry", 20]]]);
  });

  it("gives focus without a category its own row, sharing the focus time only", () => {
    const list = [session("focus", at(9, 0), 60), session("focus", at(11, 0), 60, { categoryId: null }), session("break", at(10, 0), 15)];
    const before = [session("focus", at(9, 0) - 86_400_000, 40, { categoryId: null })];
    const o = computeStats(range, list, before, cats);
    expect(o.categories.map((c) => [c.key, c.name, c.ms / MIN, c.ratio, c.change])).toEqual([
      [1, "Peoplenity", 60, 0.5, null],
      [null, "No category", 60, 0.5, 50],
    ]);
  });

  it("says a category is gone when it isn't in the list", () => {
    const o = computeStats(range, [session("focus", at(9, 0), 60, { categoryId: 9 })], [], cats);
    expect(o.categories.map((c) => c.name)).toEqual(["Removed category"]);
  });

  it("lists tasks inside their category, most time first, with their sessions and days", () => {
    const tomorrow = 86_400_000;
    const list = [
      session("focus", at(9, 0), 30, { intention: "Review" }),
      session("focus", at(10, 0), 30, { intention: "Review " }),
      session("focus", at(11, 0), 90, { intention: "Payroll" }),
      session("focus", at(14, 0), 20, { intention: "Review", categoryId: 2 }),
      session("focus", at(14, 0) + tomorrow, 20, { intention: "Review", categoryId: 2 }),
    ];
    const o = computeStats(rangeFor("week", day), list, [], cats);
    expect(o.categories.map((c) => c.tasks.map((task) => [task.name, task.ms / MIN, task.sessions, task.days]))).toEqual([
      [
        ["Payroll", 90, 1, 1],
        ["Review", 60, 2, 1],
      ],
      [["Review", 40, 2, 2]],
    ]);
    const keys = o.categories.flatMap((c) => c.tasks.map((task) => task.key));
    expect(new Set(keys).size).toBe(3);
  });

  it("calls a task without a name by its category, or Focus without one", () => {
    const list = [session("focus", at(9, 0), 60, { categoryId: 2 }), session("focus", at(11, 0), 30, { categoryId: null })];
    const o = computeStats(range, list, [], cats);
    expect(o.categories.map((c) => c.tasks.map((task) => task.name))).toEqual([["Study"], ["Focus"]]);
  });

  it("calls a break Break, and never takes it for a task", () => {
    const byId = new Map(cats.map((c) => [c.id, c]));
    const rest = taskOf(session("break", at(9, 0), 10), byId);
    expect(rest.name).toBe("Break");
    expect(rest.key).not.toBe(taskOf(session("focus", at(9, 0), 10, { categoryId: null, intention: "Break" }), byId).key);
  });

  it("averages only the days with focus", () => {
    const monday = new Date(2026, 9, 12, 9).getTime();
    const list = [
      session("focus", monday, 120),
      session("focus", monday + 2 * 86_400_000, 180),
      session("focus", monday + 2 * 86_400_000 + 240 * MIN, 60),
      session("focus", monday + 3 * 86_400_000, 30, { focusedMs: 0 }),
      session("break", monday + 4 * 86_400_000, 30),
    ];
    expect(computeStats(rangeFor("week", monday), list, [], cats).average).toBe(180 * MIN);
  });

  it("has no average without focus", () => {
    expect(computeStats(range, [session("break", at(9, 0), 15)], [], cats).average).toBeNull();
  });

  it("says how much time ran at the same time as something else", () => {
    // 9:00 to 10:00 and 9:30 to 10:30 cover an hour and a half.
    const o = computeStats(range, [session("focus", at(9, 0), 60), session("focus", at(9, 30), 60)], [], cats);
    expect(o.totalFocus).toBe(90 * MIN);
    expect(o.twice).toBe(30 * MIN);
    expect(o.average).toBe(90 * MIN);
  });

  it("splits a day by category, saying what two of them shared", () => {
    const work = session("focus", at(9, 0), 60);
    const also = session("focus", at(9, 30), 60);
    const study = session("focus", at(10, 0), 45, { categoryId: 2 });
    const { categories } = computeStats(range, [work, also, study], [], cats);
    // Work runs from 9:00 to 10:30 on two tasks, and Study beside its last half hour.
    expect(splitDay([study, also, work], categories)).toEqual({ parts: ["Peoplenity 1h30", "Study 45m"], beside: 30 * MIN });
    expect(splitDay([study], categories)).toEqual({ parts: ["Study 45m"], beside: 0 });
    // Apart, the day counts that half hour for both.
    expect(splitDay([study, also, work], categories, true)).toEqual({ parts: ["Peoplenity 1h30", "Study 45m"], beside: 0 });
  });

  it("doesn't call a minute's crossing shared, as times are saved to the minute in places", () => {
    const list = [session("focus", at(9, 0), 61), session("focus", at(10, 0), 60, { categoryId: 2 })];
    expect(splitDay(list, computeStats(range, list, [], cats).categories).beside).toBe(0);
  });

  it("with categories apart, adds up the categories, each with its own time at once counted once", () => {
    const friday = -86_400_000;
    const list = [
      // Saturday: Peoplenity 9:00 to 10:30 on one task twice, and Study beside it from 10:00 to 10:45.
      session("focus", at(9, 0), 60, { intention: "Payroll" }),
      session("focus", at(9, 30), 60, { intention: "Payroll" }),
      session("focus", at(10, 0), 45, { categoryId: 2 }),
      session("break", at(11, 0), 30),
      // Friday: an hour on both.
      session("focus", at(14, 0) + friday, 60, { intention: "Payroll" }),
      session("focus", at(14, 0) + friday, 60, { categoryId: 2 }),
    ];
    // The week before: Peoplenity twice in one hour, and Study beside it for 25 minutes.
    const before = [
      session("focus", at(9, 0) + 7 * friday, 60),
      session("focus", at(9, 0) + 7 * friday, 60),
      session("focus", at(9, 0) + 7 * friday, 25, { categoryId: 2 }),
    ];
    const o = computeStats(rangeFor("week", day), list, before, cats, true);
    expect(o.categories.map((c) => [c.name, c.ms / MIN])).toEqual([
      ["Peoplenity", 90 + 60],
      ["Study", 45 + 60],
    ]);
    expect(o.totalFocus).toBe(255 * MIN);
    expect(o.categories.map((c) => c.ratio)).toEqual([150 / 255, 105 / 255]);
    expect(o.perDay.map((d) => d.ms / MIN)).toEqual([0, 0, 0, 0, 120, 135, 0]);
    expect(o.average).toBe(127.5 * MIN);
    // Only the half hour of Peoplenity beside itself.
    expect(o.twice).toBe(30 * MIN);
    // 255 against 85 minutes, 150 against 60 and 105 against 25.
    expect(o.focusChange).toBeCloseTo(200);
    expect(o.categories.map((c) => c.change)).toEqual([150, 320]);
    // Breaks compare with the time spent focusing: 105 minutes on Saturday and 60 on Friday, for 30 of break.
    expect(o.focusPerBreak).toBe(5.5);
    // A task keeps every session added up.
    expect(o.categories.map((c) => c.tasks.map((task) => task.ms / MIN))).toEqual([[180], [105]]);
  });

  it("has no change for a category that is new in this period", () => {
    const before = [session("focus", at(9, 0) - 86_400_000, 30)];
    const o = computeStats(range, [session("focus", at(9, 0), 60, { categoryId: 2 })], before, cats);
    expect(o.categories.map((c) => c.change)).toEqual([null]);
  });

  it("formats durations and changes", () => {
    expect(compactDuration(198 * MIN)).toBe("3h18min");
    expect(compactDuration(43 * MIN)).toBe("43min");
    expect(compactDuration(120 * MIN)).toBe("2h");
    expect(percentChange(65, 100)).toBe(-35);
    expect(percentChange(5, 0)).toBeNull();
  });
});
