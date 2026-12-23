import { describe, expect, it } from "vitest";
import { beadsOf, boardHours, stringsOf, type TimedEvent } from "./beads";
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
  });

  it("shares a leftover under a fifth of a bead between the full ones", () => {
    expect(beadsOf(64, 30)).toEqual([32, 32]);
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
