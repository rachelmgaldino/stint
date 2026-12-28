import { describe, expect, it } from "vitest";
import * as T from "./timer";
import type { SessionRecord } from "./store";
import {
  closeTask,
  countSessions,
  currentTaskMs,
  currentTaskStart,
  joinParts,
  moveSessionStart,
  moveSwitch,
  splitRecord,
  taskRecords,
} from "./tasks";

const MIN = 60_000;
const START = new Date(2026, 9, 24, 10, 0).getTime();
const at = (m: number) => START + m * MIN;

function session(over: Partial<SessionRecord> = {}): Omit<SessionRecord, "id"> {
  return {
    kind: "focus",
    intention: "Ponto",
    categoryId: 1,
    startedAt: START,
    endedAt: at(53),
    plannedMs: 60 * MIN,
    focusedMs: 53 * MIN,
    reflection: "",
    rating: 2,
    ...over,
  };
}

describe("closing tasks while the session runs", () => {
  const timer = T.start("focus", 60 * MIN, START);

  it("starts the first task with the session and the next where the last one ended", () => {
    expect(currentTaskStart(timer, [])).toBe(START);
    const done = closeTask(timer, [], "Task AFD", 1, at(22));
    expect(done).toEqual([{ intention: "Task AFD", categoryId: 1, endedAt: at(22), focusedMs: 22 * MIN }]);
    expect(currentTaskStart(timer, done)).toBe(at(22));
    expect(currentTaskMs(timer, done, at(53))).toBe(31 * MIN);
  });

  it("leaves pauses out of a task's time", () => {
    const paused = T.resume(T.pause(timer, at(10)), at(15));
    const done = closeTask(paused, [], "Task AFD", 1, at(22));
    expect(done[0].focusedMs).toBe(17 * MIN);
  });
});

describe("moveSessionStart", () => {
  const timer = T.start("focus", 60 * MIN, START);
  const done = closeTask(timer, [], "A", 1, at(60));
  const focused = (list: { focusedMs: number }[]) => list.map((d) => d.focusedMs / MIN);

  it("gives the time of an earlier start to the first task", () => {
    const moved = moveSessionStart(timer, done, at(-60), at(120));
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(60 * MIN);
    const records = taskRecords(session({ startedAt: at(-60), endedAt: at(120), focusedMs: T.elapsed(moved.timer, at(120)) }), moved.done);
    expect(records.map((r) => [r.startedAt, r.endedAt, r.focusedMs / MIN])).toEqual([
      [at(-60), at(60), 120],
      [at(60), at(120), 60],
    ]);
  });

  it("takes the time of a later start off the first task", () => {
    const moved = moveSessionStart(timer, done, at(20), at(120));
    expect(focused(moved.done)).toEqual([40]);
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(60 * MIN);
  });

  it("leaves the tasks after the first as they were", () => {
    const three = closeTask(timer, done, "B", 2, at(90));
    const moved = moveSessionStart(timer, three, at(-15), at(120));
    expect(focused(moved.done)).toEqual([75, 30]);
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(30 * MIN);
  });

  it("keeps pauses out, before and after the switch, and while paused", () => {
    // 10 minutes paused in the first task, and paused since 20 minutes into the second.
    const paused = T.resume(T.pause(timer, at(10)), at(20));
    const first = closeTask(paused, [], "A", 1, at(60));
    const moved = moveSessionStart(T.pause(paused, at(80)), first, at(-30), at(120));
    expect(focused(moved.done)).toEqual([80]);
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(20 * MIN);
  });

  it("stops a start later than the first task's end there, so the next task keeps its time", () => {
    const moved = moveSessionStart(timer, done, at(90), at(120));
    expect(currentTaskStart(moved.timer, [])).toBe(at(60));
    expect(focused(moved.done)).toEqual([0]);
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(60 * MIN);
    // Moving it back gives the first task its time again.
    expect(focused(moveSessionStart(moved.timer, moved.done, START, at(120)).done)).toEqual([60]);
  });

  it("stops the start where a first task with a pause has no time left", () => {
    // 10 minutes paused, so 50 of focus.
    const paused = T.resume(T.pause(timer, at(10)), at(20));
    const moved = moveSessionStart(paused, closeTask(paused, [], "A", 1, at(60)), at(55), at(120));
    expect(currentTaskStart(moved.timer, [])).toBe(at(50));
    expect(focused(moved.done)).toEqual([0]);
    expect(currentTaskMs(moved.timer, moved.done, at(120))).toBe(60 * MIN);
  });

  it("only moves the timer when Next task wasn't used", () => {
    expect(moveSessionStart(timer, [], at(-60), at(30))).toEqual({ timer: T.moveStart(timer, at(-60), at(30)), done: [] });
  });
});

describe("taskRecords", () => {
  it("saves a session with one task as it is", () => {
    expect(taskRecords(session(), [])).toEqual([session()]);
  });

  it("saves one linked record per task, ending with the current one", () => {
    const done = [{ intention: "Task AFD", categoryId: 1, endedAt: at(22), focusedMs: 22 * MIN }];
    const [a, b] = taskRecords(session({ categoryId: 2 }), done);
    expect(a).toMatchObject({ intention: "Task AFD", categoryId: 1, startedAt: START, endedAt: at(22), focusedMs: 22 * MIN, partOf: START });
    expect(b).toMatchObject({ intention: "Ponto", categoryId: 2, startedAt: at(22), endedAt: at(53), focusedMs: 31 * MIN, partOf: START });
  });

  it("never lets a moved start run a task backwards", () => {
    const done = [{ intention: "A", categoryId: 1, endedAt: at(5), focusedMs: 5 * MIN }];
    const [a] = taskRecords(session({ startedAt: at(8) }), done);
    expect(a.startedAt).toBe(at(5));
  });
});

let id = 0;
const rec = (over: Partial<SessionRecord>): SessionRecord => ({ ...session(), id: ++id, partOf: null, ...over });

describe("putting sessions back together", () => {
  const a = rec({ intention: "A", startedAt: START, endedAt: at(22), focusedMs: 22 * MIN, partOf: START });
  const b = rec({ intention: "B", startedAt: at(22), endedAt: at(53), focusedMs: 31 * MIN, partOf: START });
  const solo = rec({ intention: "C", startedAt: at(70), endedAt: at(95), focusedMs: 25 * MIN });
  const pause = rec({ kind: "break", intention: "", startedAt: at(53), endedAt: at(63) });
  const all = [b, solo, a, pause];

  it("counts a session with several tasks once", () => {
    expect(countSessions(all)).toBe(2);
  });

  it("joins the tasks of a session into one", () => {
    const joined = joinParts([a, b, solo]);
    expect(joined).toHaveLength(2);
    expect(joined[0]).toMatchObject({ intention: "A", startedAt: START, endedAt: at(53), focusedMs: 53 * MIN });
  });
});

describe("moveSwitch", () => {
  const parts = [
    { startedAt: START, endedAt: at(22), focusedMs: 22 * MIN },
    { startedAt: at(22), endedAt: at(53), focusedMs: 31 * MIN },
  ];

  it("moves the minute one task ended and the next began", () => {
    const [a, b] = moveSwitch(parts, 1, at(30));
    expect(a).toEqual({ startedAt: START, endedAt: at(30), focusedMs: 30 * MIN });
    expect(b).toEqual({ startedAt: at(30), endedAt: at(53), focusedMs: 23 * MIN });
  });

  it("keeps a minute on each side", () => {
    const [a, b] = moveSwitch(parts, 1, at(60));
    expect(a.endedAt).toBe(at(52));
    expect(b.focusedMs).toBe(MIN);
  });
});

describe("splitRecord", () => {
  const whole = rec({ intention: "A", startedAt: START, endedAt: at(60), focusedMs: 50 * MIN });

  it("cuts a session in two linked tasks that share its focus time", () => {
    const [a, b] = splitRecord(whole, at(24), "B", 2);
    expect(a).toMatchObject({ id: whole.id, intention: "A", endedAt: at(24), focusedMs: 20 * MIN, partOf: START });
    expect(b).toMatchObject({ id: 0, intention: "B", categoryId: 2, startedAt: at(24), endedAt: at(60), focusedMs: 30 * MIN, partOf: START });
  });

  it("leaves the calendar event with the first task, so the new one gets its own", () => {
    const [a, b] = splitRecord({ ...whole, googleCalendarId: "me@x", googleEventId: "ev1" }, at(24), "B", 2);
    expect([a.googleCalendarId, a.googleEventId]).toEqual(["me@x", "ev1"]);
    expect([b.googleCalendarId, b.googleEventId]).toEqual([null, null]);
  });

  it("keeps the link of a session that already had several tasks", () => {
    const later = rec({ startedAt: at(30), endedAt: at(60), focusedMs: 30 * MIN, partOf: START });
    expect(splitRecord(later, at(40), "C", 1)[1].partOf).toBe(START);
  });

  it("keeps a minute on each side", () => {
    const [a, b] = splitRecord(whole, at(90), "B", 1);
    expect(a.endedAt).toBe(at(59));
    expect(b.startedAt).toBe(at(59));
  });
});
