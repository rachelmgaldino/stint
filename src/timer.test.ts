import { describe, expect, it } from "vitest";
import {
  elapsed,
  formatClock,
  formatDuration,
  parseDuration,
  heat,
  heatFor,
  idle,
  moveStart,
  pause,
  progress,
  remaining,
  resume,
  scrub,
  start,
} from "./timer";
import * as T from "./timer";

const MIN = 60_000;

describe("timer", () => {
  it("counts down from the start time", () => {
    const t = start("focus", 25 * MIN, 1_000);
    expect(remaining(t, 1_000)).toBe(25 * MIN);
    expect(remaining(t, 1_000 + 5 * MIN)).toBe(20 * MIN);
  });

  it("freezes while paused and excludes the pause from elapsed time", () => {
    let t = start("focus", 25 * MIN, 0);
    t = pause(t, 10 * MIN);
    expect(remaining(t, 30 * MIN)).toBe(15 * MIN);
    t = resume(t, 20 * MIN);
    expect(remaining(t, 20 * MIN)).toBe(15 * MIN);
    expect(elapsed(t, 25 * MIN)).toBe(15 * MIN);
  });

  it("goes negative after the end so overtime can be shown", () => {
    const t = start("focus", 1 * MIN, 0);
    expect(remaining(t, 3 * MIN)).toBe(-2 * MIN);
    expect(progress(t, 3 * MIN)).toBe(1);
  });

  it("scrubs time on and off, keeping at least a minute", () => {
    let t = start("focus", 25 * MIN, 0);
    t = scrub(t, 5 * MIN, 0);
    expect(remaining(t, 0)).toBe(30 * MIN);
    expect(t.status !== "idle" && t.plannedMs).toBe(30 * MIN);
    t = scrub(t, -60 * MIN, 0);
    expect(remaining(t, 0)).toBe(1 * MIN);
  });

  it("scrubs a paused timer", () => {
    let t = pause(start("break", 5 * MIN, 0), 1 * MIN);
    t = scrub(t, 2 * MIN, 2 * MIN);
    expect(remaining(t, 9 * MIN)).toBe(6 * MIN);
  });

  it("moves the start earlier, keeping the planned length", () => {
    // Started the timer at 13:15 for 50 minutes, but began working at 13:00.
    let t = start("focus", 50 * MIN, 75 * MIN);
    t = moveStart(t, 60 * MIN, 80 * MIN);
    expect(t.status !== "idle" && t.startedAt).toBe(60 * MIN);
    expect(elapsed(t, 80 * MIN)).toBe(20 * MIN);
    expect(remaining(t, 80 * MIN)).toBe(30 * MIN);
    expect(t.status !== "idle" && t.plannedMs).toBe(50 * MIN);
  });

  it("can push a session into overtime by moving its start", () => {
    const t = moveStart(start("focus", 25 * MIN, 60 * MIN), 0, 60 * MIN);
    expect(remaining(t, 60 * MIN)).toBe(-35 * MIN);
  });

  it("moves the start of a paused timer", () => {
    let t = pause(start("break", 10 * MIN, 30 * MIN), 34 * MIN);
    t = moveStart(t, 25 * MIN, 40 * MIN);
    expect(remaining(t, 40 * MIN)).toBe(1 * MIN);
    expect(elapsed(t, 40 * MIN)).toBe(9 * MIN);
  });

  it("never moves the start past now", () => {
    const t = moveStart(start("focus", 25 * MIN, 0), 10 * MIN, 5 * MIN);
    expect(t.status !== "idle" && t.startedAt).toBe(5 * MIN);
    expect(elapsed(t, 5 * MIN)).toBe(0);
    expect(moveStart(idle, 0, 0)).toBe(idle);
  });

  it("ignores actions that don't apply", () => {
    expect(pause(idle, 0)).toBe(idle);
    expect(resume(idle, 0)).toBe(idle);
    expect(scrub(idle, MIN, 0)).toBe(idle);
    const running = start("focus", MIN, 0);
    expect(resume(running, 0)).toBe(running);
  });
});

describe("flow", () => {
  it("counts up with no end, through a pause", () => {
    let t = T.startFlow(0);
    expect(T.isFlow(t)).toBe(true);
    expect(T.remaining(t, 90 * MIN)).toBe(Infinity);
    expect(T.progress(t, 90 * MIN)).toBe(0);
    t = T.pause(t, 30 * MIN);
    expect(T.isFlow(t)).toBe(true);
    t = T.resume(t, 40 * MIN);
    expect(T.isFlow(t)).toBe(true);
    expect(T.elapsed(t, 50 * MIN)).toBe(40 * MIN);
  });

  it("can't be scrubbed, but its start can move", () => {
    const t = T.startFlow(10 * MIN);
    expect(T.scrub(t, 5 * MIN, 20 * MIN)).toBe(t);
    expect(T.elapsed(T.moveStart(t, 0, 20 * MIN), 20 * MIN)).toBe(20 * MIN);
  });

  it("gets warm after an hour", () => {
    expect(T.heat(T.startFlow(0), 61 * MIN)).toBe(1);
  });

  it("switches to a countdown mid-session, keeping the time focused so far", () => {
    // Flow from 0, paused from 10 to 15: 35 minutes focused at 40.
    const t = T.toTimer(T.resume(T.pause(T.startFlow(0), 10 * MIN), 15 * MIN), 25 * MIN, 40 * MIN);
    expect(t).toStrictEqual({ status: "running", kind: "focus", startedAt: 0, endsAt: 65 * MIN, plannedMs: 60 * MIN, pausedMs: 5 * MIN });
    expect(T.elapsed(t, 40 * MIN)).toBe(35 * MIN);
    expect(T.remaining(t, 40 * MIN)).toBe(25 * MIN);
  });

  it("switches a paused flow to a countdown that stays paused", () => {
    const t = T.toTimer(T.pause(T.startFlow(0), 20 * MIN), 25 * MIN, 30 * MIN);
    expect(t).toStrictEqual({ status: "paused", kind: "focus", startedAt: 0, remainingMs: 25 * MIN, plannedMs: 45 * MIN, pausedMs: 0, pausedAt: 20 * MIN });
    expect(T.elapsed(t, 30 * MIN)).toBe(20 * MIN);
    expect(T.remaining(t, 30 * MIN)).toBe(25 * MIN);
  });

  it("switches a countdown to flow mid-session", () => {
    // 25 minutes from 0, paused from 10 to 15: 15 minutes focused at 20.
    const t = T.toFlow(T.resume(T.pause(T.start("focus", 25 * MIN, 0), 10 * MIN), 15 * MIN), 20 * MIN);
    expect(T.isFlow(t)).toBe(true);
    expect(t).toStrictEqual({ status: "running", kind: "focus", startedAt: 0, endsAt: 20 * MIN, plannedMs: 0, pausedMs: 5 * MIN, flow: true });
    expect(T.remaining(t, 20 * MIN)).toBe(Infinity);
    expect(T.elapsed(t, 20 * MIN)).toBe(15 * MIN);
  });

  it("switches a paused countdown to flow that stays paused", () => {
    const t = T.toFlow(T.pause(T.start("focus", 25 * MIN, 0), 10 * MIN), 12 * MIN);
    expect(T.isFlow(t)).toBe(true);
    expect(t).toStrictEqual({ status: "paused", kind: "focus", startedAt: 0, remainingMs: 0, plannedMs: 0, pausedMs: 0, pausedAt: 10 * MIN, flow: true });
    expect(T.remaining(t, 12 * MIN)).toBe(Infinity);
    expect(T.elapsed(t, 12 * MIN)).toBe(10 * MIN);
  });

  it("switches to flow from overtime", () => {
    // A 25-minute session 15 minutes past its end.
    const t = T.toFlow(T.start("focus", 25 * MIN, 0), 40 * MIN);
    expect(T.isFlow(t)).toBe(true);
    expect(t).toStrictEqual({ status: "running", kind: "focus", startedAt: 0, endsAt: 40 * MIN, plannedMs: 0, pausedMs: 0, flow: true });
    expect(T.remaining(t, 40 * MIN)).toBe(Infinity);
    expect(T.elapsed(t, 40 * MIN)).toBe(40 * MIN);
  });

  it("keeps the time focused through a switch to flow and back", () => {
    const inFlow = T.toFlow(T.start("focus", 25 * MIN, 0), 10 * MIN);
    expect(T.isFlow(inFlow)).toBe(true);
    const t = T.toTimer(inFlow, 25 * MIN, 30 * MIN);
    expect(T.isFlow(t)).toBe(false);
    expect(T.elapsed(t, 30 * MIN)).toBe(30 * MIN);
    expect(T.remaining(t, 30 * MIN)).toBe(25 * MIN);
    expect(t).toMatchObject({ plannedMs: 55 * MIN });
  });

  it("leaves idle, breaks and a session already in that mode alone", () => {
    expect(T.toTimer(idle, 25 * MIN, 0)).toBe(idle);
    expect(T.toFlow(idle, 0)).toBe(idle);
    const brk = T.start("break", 5 * MIN, 0);
    expect(T.toTimer(brk, 25 * MIN, MIN)).toBe(brk);
    expect(T.toFlow(brk, MIN)).toBe(brk);
    const timed = T.start("focus", 25 * MIN, 0);
    expect(T.toTimer(timed, 10 * MIN, MIN)).toBe(timed);
    const flow = T.startFlow(0);
    expect(T.toFlow(flow, MIN)).toBe(flow);
  });
});

describe("formatting", () => {
  it("formats the clock", () => {
    expect(formatClock(25 * MIN)).toBe("25:00");
    expect(formatClock(25 * MIN - 400)).toBe("25:00");
    expect(formatClock(9_000)).toBe("0:09");
    expect(formatClock(65 * MIN + 9_000)).toBe("1:05:09");
    expect(formatClock(-192_000)).toBe("+3:12");
  });

  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(25 * MIN)).toBe("25m");
    expect(formatDuration(60 * MIN)).toBe("1h");
    expect(formatDuration(85 * MIN)).toBe("1h 25m");
  });

  it("reads typed durations", () => {
    for (const [text, min] of [
      ["25", 25],
      ["90m", 90],
      ["45 min", 45],
      ["1:30", 90],
      ["1h30", 90],
      ["1h 30m", 90],
      ["1h30min", 90],
      ["2h", 120],
      ["1.5h", 90],
      ["1,5h", 90],
      ["0", 0],
    ] as const)
      expect(parseDuration(text), text).toBe(min);
    for (const text of ["", "abc", "1:75", "1h75", "-5", "1h-"]) expect(parseDuration(text), text).toBeNull();
  });

  it("warms the mascot past one hour of focus and overheats it past two", () => {
    expect(heatFor(60)).toBe(0);
    expect(heatFor(61)).toBe(1);
    expect(heatFor(120)).toBe(1);
    expect(heatFor(121)).toBe(2);
  });

  it("heats a running session by the time focused so far, overtime included", () => {
    expect(heat(start("focus", 150 * MIN, 0), 1 * MIN)).toBe(0);
    expect(heat(start("focus", 150 * MIN, 0), 61 * MIN)).toBe(1);
    expect(heat(start("focus", 150 * MIN, 0), 121 * MIN)).toBe(2);
    // A 50 minute session left running into overtime.
    expect(heat(start("focus", 50 * MIN, 0), 70 * MIN)).toBe(1);
    expect(heat(pause(start("focus", 90 * MIN, 0), 30 * MIN), 200 * MIN)).toBe(0);
    expect(heat(start("break", 180 * MIN, 0), 150 * MIN)).toBe(0);
    expect(heat(idle, 150 * MIN)).toBe(0);
  });
});
