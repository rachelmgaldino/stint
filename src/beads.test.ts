import { describe, expect, it } from "vitest";
import { beadsOf, boardHours, dayStory, dayStrings, eventsOn, daySlots, monthWeeks, stringsOf, type TimedEvent } from "./beads";
import { inputTime } from "./dates";
import type { SessionRecord } from "./store";

const MIN = 60_000;
/** A time on Monday 14 December 2026; hours past 24 are the day after. */
const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m).getTime();

function session(start: number, end: number, categoryId: number | null, extra: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: start + (categoryId ?? 0),
    kind: "focus",
    intention: "",
    categoryId,
    startedAt: start,
    endedAt: end,
    plannedMs: end - start,
    focusedMs: end - start,
    reflection: "",
    rating: 0,
    ...extra,
  };
}

const rest = (start: number, end: number) => session(start, end, null, { kind: "break" });

const event = (start: number, end: number): TimedEvent => ({
  start,
  end,
  event: { id: "e", calendarId: "c", title: "Call", color: "#4f8ee8", start, end, allDay: false },
});

/** Each thing as "start hour, string", in the order they are drawn. */
const lanes = (sessions: SessionRecord[], events: TimedEvent[] = []) =>
  stringsOf(sessions, events).map((x) => [new Date(x.start).getHours(), x.lane]);

describe("beads", () => {
  it("fills whole beads and puts what is left on a smaller one", () => {
    expect(beadsOf(70, 30)).toEqual([30, 30, 10]);
    expect(beadsOf(60, 30)).toEqual([30, 30]);
    expect(beadsOf(36, 30)).toEqual([30, 6]);
    expect(beadsOf(280, 60)).toEqual([60, 60, 60, 60, 40]);
  });

  it("shares a leftover under a fifth of a bead between the full ones", () => {
    expect(beadsOf(64, 30)).toEqual([32, 32]);
    expect(beadsOf(248, 60)).toEqual([62, 62, 62, 62]);
  });

  it("keeps a short session as one bead, and one without focus too", () => {
    expect(beadsOf(5, 30)).toEqual([5]);
    expect(beadsOf(0, 30)).toEqual([0]);
  });
});

describe("a day's strings", () => {
  it("keeps tasks of a category that follow each other on the same string", () => {
    // Work starts beside Study, so on the second string, and its next task stays there although the first is free by then.
    const work = [session(at(9), at(10), 1), session(at(10), at(11), 1), session(at(11), at(12), 1)];
    // Newest first, as the store lists them.
    expect(lanes([session(at(8), at(9, 30), 2), ...work].reverse())).toEqual([[8, 0], [9, 1], [10, 1], [11, 1]]);
  });

  it("starts another category on the first string that is free", () => {
    expect(lanes([session(at(8), at(9, 30), 2), session(at(9), at(10), 1), session(at(10), at(11), 2)])).toEqual([[8, 0], [9, 1], [10, 0]]);
  });

  it("takes times saved 30 seconds over each other as one after the other", () => {
    const over = 30_000;
    expect(lanes([session(at(8), at(9, 30), 2), session(at(9), at(10) + over, 1), session(at(10), at(11), 1)])).toEqual([[8, 0], [9, 1], [10, 1]]);
    expect(lanes([session(at(8), at(9) + over, 1), session(at(9), at(10), 2), rest(at(10) - over, at(11))])).toEqual([[8, 0], [9, 0], [9, 0]]);
  });

  it("hangs what runs at the same time on the next string", () => {
    expect(lanes([session(at(9), at(12), 1), session(at(10), at(11), 2)])).toEqual([[9, 0], [10, 1]]);
    expect(lanes([session(at(9), at(12), 1), session(at(11, 59), at(13), 1)])).toEqual([[9, 0], [11, 1]]);
  });

  it("hangs focus first, then breaks, then calendar events", () => {
    expect(lanes([rest(at(9), at(10)), session(at(9, 30), at(12), 1)], [event(at(9), at(11))])).toEqual([[9, 0], [9, 1], [9, 2]]);
    const kinds = stringsOf([rest(at(9), at(10)), session(at(9, 30), at(12), 1)], [event(at(9), at(11))]);
    expect(kinds.map((x) => ("event" in x ? "event" : x.session.kind))).toEqual(["focus", "break", "event"]);
  });

  it("covers a paused session's whole time, with beads for its focus alone", () => {
    const [x] = stringsOf([session(at(9), at(11, 30), 1, { focusedMs: 90 * MIN })], []);
    expect([x.start, x.end]).toEqual([at(9), at(11, 30)]);
    expect("beads" in x && x.beads).toEqual([30, 30, 30]);
  });
});

describe("the board's hours", () => {
  const span = (start: number, end: number) => ({ start, end });

  it("runs from 8 to 20 with nothing earlier or later", () => {
    expect(boardHours([])).toEqual({ from: 8, to: 20 });
    expect(boardHours([span(at(9), at(19))])).toEqual({ from: 8, to: 20 });
  });

  it("opens up to the hour of the earliest and the latest", () => {
    expect(boardHours([span(at(7, 37), at(9)), span(at(19), at(20, 28))])).toEqual({ from: 7, to: 21 });
  });

  it("keeps a session past midnight on the day it started", () => {
    expect(boardHours([span(at(22), at(26))])).toEqual({ from: 8, to: 26 });
  });
});

describe("a day's strings in the month", () => {
  const short = session(at(8), at(9), 2);
  const long = session(at(9), at(11), 1);
  const none = session(at(13), at(13, 30), null);

  it("draws a string per category, in the month's order and not the clock's", () => {
    expect(dayStrings([none, long, short], [1, 2, null], 60)).toEqual([
      { category: 1, start: 0, min: 120, lit: true },
      { category: 2, start: 127, min: 60, lit: true },
      { category: null, start: 194, min: 30, lit: true },
    ]);
    expect(dayStrings([none, short], [1, 2, null], 60).map((x) => x.category)).toEqual([2, null]);
  });

  it("counts a category's tasks at the same time once", () => {
    // 9:00 to 11:00 and 10:30 to 11:30 cover two hours and a half.
    expect(dayStrings([long, session(at(10, 30), at(11, 30), 1)], [1], 60).map((x) => x.min)).toEqual([150]);
  });

  it("brings what is picked to the front of its string", () => {
    // The picked half hour runs beside the long task until 11:00, so 15 of its minutes are the category's own.
    const picked = session(at(10, 45), at(11, 15), 1);
    expect(dayStrings([short, long, picked], [1, 2], 60, (s) => s === picked)).toEqual([
      { category: 1, start: 0, min: 30, lit: true },
      { category: 1, start: 37, min: 105, lit: false },
      { category: 2, start: 149, min: 60, lit: false },
    ]);
  });

  it("leaves out a session without focus", () => {
    expect(dayStrings([session(at(9), at(10), 1, { focusedMs: 0 }), short], [1, 2], 60).map((x) => x.category)).toEqual([2]);
  });

  it("spaces beads of two hours twice as far", () => {
    expect(dayStrings([long, short], [1, 2], 120).map((x) => x.start)).toEqual([0, 134]);
  });
});

describe("the month board", () => {
  /** A day with these minutes of categories 1, 2 and so on. */
  const day = (...minutes: number[]) =>
    dayStrings(minutes.map((m, i) => session(at(8), at(8, m), i + 1)), minutes.map((_, i) => i + 1), 60);

  it("is 8 hours wide with only shorter days", () => {
    expect(daySlots([], 60)).toBe(8);
    expect(daySlots([day(90), day(200, 100)], 60)).toBe(8);
    expect(daySlots([], 120)).toBe(4);
  });

  it("makes room for the longest day, the gaps between its strings too", () => {
    expect(daySlots([day(90), day(620), day(200, 100)], 60)).toBe(11);
    // 530 minutes and two gaps of 7: a little over nine hours.
    expect(daySlots([day(265, 265)], 60)).toBe(10);
  });

  it("adds up calendar weeks, cut at the month's edges", () => {
    // November 2026 starts on a Sunday and ends on a Monday. Each day has as many minutes as its number.
    const perDay = Array.from({ length: 30 }, (_, i) => ({ day: new Date(2026, 10, i + 1).getTime(), ms: (i + 1) * MIN }));
    const weeks = monthWeeks(perDay);
    const date = (ms: number) => new Date(ms).getDate();
    expect(weeks.map((w) => [date(w.days[0].day), date(w.days[w.days.length - 1].day)])).toEqual([[1, 1], [2, 8], [9, 15], [16, 22], [23, 29], [30, 30]]);
    expect(weeks.map((w) => w.ms / MIN)).toEqual([1, 35, 84, 133, 182, 30]);
  });
});

describe("the day's story", () => {
  /** Each row in words: what is in it with the string it hangs on, the minutes of free time, or now. */
  const told = (sessions: SessionRecord[], events: TimedEvent[] = [], now: number | null = null, filtered = false) =>
    dayStory(sessions, events, now, filtered).map((row) =>
      row.kind === "things"
        ? row.things.map((x) => `${inputTime(x.start)} on ${x.lane + 1} of ${row.lanes}`)
        : row.kind === "free"
          ? `${(row.end - row.start) / MIN} min free`
          : "now",
    );
  const alone = (time: string) => [`${time} on 1 of 1`];

  it("tells free time from half an hour on", () => {
    expect(told([session(at(10, 30), at(11), 1), session(at(9), at(10), 1)])).toEqual([alone("09:00"), "30 min free", alone("10:30")]);
    expect(told([session(at(10, 29), at(11), 1), session(at(9), at(10), 1)])).toEqual([alone("09:00"), alone("10:29")]);
  });

  it("measures free time from the last thing to end, not the last to start", () => {
    const list = [session(at(9), at(12), 1), session(at(9, 30), at(10), 2), session(at(12, 40), at(13), 1)];
    expect(told(list)).toEqual([["09:00 on 1 of 2", "09:30 on 2 of 2"], "40 min free", alone("12:40")]);
  });

  it("counts only what is left of today's free time, after the line for now", () => {
    const list = [session(at(13), at(14), 1)];
    expect(told(list, [event(at(16), at(17))], at(15))).toEqual([alone("13:00"), "now", "60 min free", alone("16:00")]);
    expect(told(list, [event(at(16), at(17))], at(15, 40))).toEqual([alone("13:00"), "now", alone("16:00")]);
  });

  it("puts the line for now last when nothing comes after it", () => {
    expect(told([session(at(9), at(10), 1)], [], at(12))).toEqual([alone("09:00"), "now"]);
    // An event still running started before now.
    expect(told([], [event(at(11), at(13))], at(12))).toEqual([alone("11:00"), "now"]);
    expect(told([], [], at(12))).toEqual([]);
  });

  it("doesn't call the time before the first thing free", () => {
    expect(told([], [event(at(16), at(17))], at(8))).toEqual(["now", alone("16:00")]);
  });

  it("puts two sessions at the same time in one row, each on its string", () => {
    expect(told([session(at(9, 30), at(10), 2), session(at(9), at(11), 1)])).toEqual([["09:00 on 1 of 2", "09:30 on 2 of 2"]]);
  });

  it("puts an event during a session beside it", () => {
    expect(told([session(at(9), at(11), 1)], [event(at(10), at(10, 30))])).toEqual([["09:00 on 1 of 2", "10:00 on 2 of 2"]]);
  });

  it("tells sessions saved seconds over each other one after the other", () => {
    expect(told([session(at(9), at(10) + 30_000, 1), session(at(10), at(11), 2)])).toEqual([alone("09:00"), alone("10:00")]);
  });

  it("tells no free time under a filter, where hidden work could be", () => {
    expect(told([session(at(9), at(10), 1), session(at(12), at(13), 1)], [], null, true)).toEqual([alone("09:00"), alone("12:00")]);
  });
});

describe("a day's calendar events", () => {
  it("shows one past midnight on both days, cut to each, and leaves out the all-day ones", () => {
    const { event: call } = event(at(23), at(25));
    const events = [call, { ...call, id: "holiday", allDay: true }];
    expect(eventsOn(at(0), events)).toEqual([{ event: call, start: at(23), end: at(24) }]);
    expect(eventsOn(at(24), events)).toEqual([{ event: call, start: at(24), end: at(25) }]);
    expect(eventsOn(at(48), events)).toEqual([]);
    expect(eventsOn(at(24), [event(at(23), at(24)).event])).toEqual([]);
  });
});
