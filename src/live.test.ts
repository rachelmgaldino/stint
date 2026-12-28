import { describe, expect, it } from "vitest";
import { rangeFor } from "./analytics";
import { inProgress, isLive, withLive, type Live } from "./live";
import type { SessionRecord } from "./store";
import { idle, pause, start, startFlow } from "./timer";

const MIN = 60_000;
const T0 = new Date(2026, 10, 8, 9, 0).getTime();
// What saveLive writes and loadLive reads back.
const saved = (x: unknown) => JSON.parse(JSON.stringify(x));
const live = { timer: start("focus", 25 * MIN, T0), intention: "Write report", categoryId: 1 };

describe("isLive", () => {
  it("takes every timer the app saves", () => {
    expect(isLive(saved({ timer: idle, intention: "", categoryId: null }))).toBe(true);
    expect(isLive(saved(live))).toBe(true);
    expect(isLive(saved({ ...live, timer: pause(live.timer, T0 + 10 * MIN) }))).toBe(true);
    expect(isLive(saved({ ...live, timer: startFlow(T0) }))).toBe(true);
    expect(isLive(saved({ ...live, timer: start("break", 15 * MIN, T0), long: true, done: [] }))).toBe(true);
    const done = [{ intention: "Plan", categoryId: null, endedAt: T0 + 10 * MIN, focusedMs: 10 * MIN }];
    expect(isLive(saved({ ...live, done }))).toBe(true);
  });

  it("drops a saved value that isn't one, which used to throw on every start", () => {
    for (const x of [null, 0, "focus", [], {}, { timer: null, intention: "", categoryId: null }]) expect(isLive(x)).toBe(false);
  });

  it("drops a timer with missing or wrong fields, which would save NaN times", () => {
    const { endsAt: _gone, ...noEnd } = live.timer as Extract<typeof live.timer, { status: "running" }>;
    expect(isLive({ ...live, timer: noEnd })).toBe(false);
    expect(isLive({ ...live, timer: { ...live.timer, status: "stopped" } })).toBe(false);
    expect(isLive({ ...live, timer: { ...live.timer, kind: "nap" } })).toBe(false);
    expect(isLive({ ...live, timer: { ...live.timer, startedAt: "09:00" } })).toBe(false);
    expect(isLive({ ...live, timer: { ...live.timer, flow: "yes" } })).toBe(false);
    const { pausedAt: _away, ...noPause } = pause(live.timer, T0 + MIN) as Extract<typeof live.timer, { status: "paused" }>;
    expect(isLive({ ...live, timer: noPause })).toBe(false);
  });

  it("takes a side task running or paused beside the main timer", () => {
    const side = { timer: startFlow(T0 + MIN), intention: "Laundry", categoryId: 2 };
    expect(isLive(saved({ ...live, side }))).toBe(true);
    expect(isLive(saved({ ...live, side: { ...side, timer: pause(side.timer, T0 + 5 * MIN) } }))).toBe(true);
    expect(isLive(saved({ timer: idle, intention: "", categoryId: null, side: { ...side, categoryId: null } }))).toBe(true);
  });

  it("drops a damaged side task, which would show a tracker that can't run", () => {
    const side = { timer: startFlow(T0), intention: "Laundry", categoryId: 2 };
    for (const bad of [null, {}, "Laundry", { ...side, timer: idle }, { ...side, timer: { ...side.timer, startedAt: "09:00" } }, { ...side, intention: 5 }, { ...side, categoryId: "2" }]) {
      expect(isLive({ ...live, side: bad })).toBe(false);
    }
  });

  it("drops wrong fields around the timer", () => {
    expect(isLive({ ...live, intention: 5 })).toBe(false);
    expect(isLive({ ...live, categoryId: "1" })).toBe(false);
    expect(isLive({ ...live, long: "yes" })).toBe(false);
    expect(isLive({ ...live, done: {} })).toBe(false);
    expect(isLive({ ...live, done: [{ intention: "Plan", categoryId: null, endedAt: T0 }] })).toBe(false);
  });
});

describe("withLive", () => {
  const at = (min: number) => T0 + min * MIN;
  const day = rangeFor("day", T0);
  const kept: SessionRecord = {
    id: 7,
    kind: "focus",
    intention: "Mail",
    categoryId: 2,
    startedAt: at(-60),
    endedAt: at(-30),
    plannedMs: 30 * MIN,
    focusedMs: 30 * MIN,
    reflection: "",
    rating: 3,
  };
  const session: Live = {
    timer: start("focus", 90 * MIN, T0),
    intention: " Review ",
    categoryId: 1,
    done: [
      { intention: "Plan", categoryId: 1, endedAt: at(30), focusedMs: 30 * MIN },
      { intention: "Draft", categoryId: 2, endedAt: at(50), focusedMs: 20 * MIN },
    ],
  };
  /** What an entry shows, with its times in minutes from T0. */
  const brief = (list: SessionRecord[]) =>
    list.map((s) => [s.intention, s.categoryId, (s.startedAt - T0) / MIN, (s.endedAt - T0) / MIN, s.focusedMs / MIN, s.live]);

  it("gives each task of the running session its own times, and only the last one runs until now", () => {
    expect(brief(withLive([kept], session, day, at(60)))).toEqual([
      ["Review", 1, 50, 60, 10, "running"],
      ["Draft", 2, 30, 50, 20, "ended"],
      ["Plan", 1, 0, 30, 30, "ended"],
      ["Mail", 2, -60, -30, 30, undefined],
    ]);
  });

  it("leaves a pause out of the focus time", () => {
    const paused = { ...live, timer: pause(live.timer, at(10)) };
    expect(brief(withLive([], paused, day, at(25)))).toEqual([["Write report", 1, 0, 25, 10, "running"]]);
  });

  it("shows a running break without the task that comes after it", () => {
    const [rest, ...others] = withLive([], { ...live, timer: start("break", 15 * MIN, T0) }, day, at(5));
    expect(rest).toMatchObject({ kind: "break", intention: "", categoryId: null, focusedMs: 5 * MIN, live: "running" });
    expect(others).toEqual([]);
  });

  it("puts a side task by its start among the others, even when it runs alone", () => {
    const side = { timer: startFlow(at(-45)), intention: "Laundry", categoryId: 2 };
    const between = { ...kept, id: 8, intention: "Call", startedAt: at(-20), endedAt: at(-10) };
    const names = (l: Live) => withLive([between, kept], l, day, at(20)).map((s) => s.intention);
    expect(names({ ...live, side })).toEqual(["Write report", "Call", "Laundry", "Mail"]);
    expect(names({ ...live, timer: idle, side })).toEqual(["Call", "Laundry", "Mail"]);
  });

  it("never ends a timer before it started, when the clock is a tick behind", () => {
    expect(brief(withLive([], live, day, T0 - 200))).toEqual([["Write report", 1, 0, 0, 0, "running"]]);
  });

  it("only has what is saved when nothing runs", () => {
    expect(withLive([kept], { ...live, timer: idle }, day, at(20))).toEqual([kept]);
  });

  it("keeps each task on the day it started", () => {
    const late: Live = { ...live, timer: startFlow(at(14 * 60)), done: [{ intention: "Plan", categoryId: 1, endedAt: at(15 * 60 + 10), focusedMs: 70 * MIN }] };
    const names = (ms: number) => withLive([], late, rangeFor("day", ms), at(16 * 60)).map((s) => s.intention);
    expect(names(at(0))).toEqual(["Plan"]);
    expect(names(at(16 * 60))).toEqual(["Write report"]);
    expect(names(at(-24 * 60))).toEqual([]);
  });

  it("starts from everything in progress, whatever day it started on", () => {
    // It is 1:00: a session from 23:00 with a switch at 0:10, and a side task from 23:30.
    const late: Live = {
      timer: startFlow(at(14 * 60)),
      intention: "Review",
      categoryId: 2,
      done: [{ intention: "Plan", categoryId: 1, endedAt: at(15 * 60 + 10), focusedMs: 70 * MIN }],
      side: { timer: startFlow(at(14 * 60 + 30)), intention: "Laundry", categoryId: null },
    };
    expect(brief(inProgress(late, at(16 * 60)))).toEqual([
      ["Laundry", null, 870, 960, 90, "running"],
      ["Plan", 1, 840, 910, 70, "ended"],
      ["Review", 2, 910, 960, 50, "running"],
    ]);
  });

  it("gives each one an id of its own that no saved one has, and keeps it as the session goes on", () => {
    const side = { timer: startFlow(at(40)), intention: "Laundry", categoryId: 2 };
    const ids = (l: Live) => new Map(withLive([kept], l, day, at(60)).map((s) => [s.intention, s.id]));
    const before = ids({ ...session, intention: "Draft", done: session.done!.slice(0, 1) });
    const after = ids({ ...session, side });
    expect(new Set(after.values()).size).toBe(5);
    expect([...after.values()].filter((id) => id >= 0)).toEqual([7]);
    expect([after.get("Plan"), after.get("Draft")]).toEqual([before.get("Plan"), before.get("Draft")]);
  });
});
