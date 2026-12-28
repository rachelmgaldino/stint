import { afterEach, describe, expect, it } from "vitest";
import { dayCsv, daySummary, hoursMinutes, isoDay, tasksSummary } from "./report";
import { setLanguage } from "./i18n";
import type { Category, SessionRecord } from "./store";

const MIN = 60_000;
const cats: Category[] = [
  { id: 1, name: "Peoplenity", color: "#d94545" },
  { id: 2, name: "Study", color: "#4f8ee8" },
];
const day = new Date(2026, 9, 19).getTime();
const at = (h: number, m = 0) => new Date(2026, 9, 19, h, m).getTime();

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

const sessions = [
  session("focus", at(13), 30, { categoryId: 2, intention: "Course" }),
  session("focus", at(9), 90, { intention: "Payroll, March", rating: 3, reflection: 'Said "done"' }),
  session("break", at(10, 30), 15),
];

// setLanguage sets the page's lang, so tests give it a stand-in document.
(globalThis as { document?: unknown }).document ??= { documentElement: {} };
afterEach(() => setLanguage("en"));

describe("day report", () => {
  it("names the file's day and writes hours as h:mm", () => {
    expect(isoDay(day)).toBe("2026-10-19");
    expect(hoursMinutes(95 * MIN)).toBe("1:35");
    expect(hoursMinutes(0)).toBe("0:00");
  });

  it("lists the day in order with totals per category", () => {
    setLanguage("en");
    const rows = dayCsv(day, sessions, cats).replace("﻿", "").trim().split("\r\n");
    expect(rows[0]).toBe("Date,Start,End,Type,Category,Intention,Duration,Hours,Felt,Notes");
    expect(rows[1]).toBe('2026-10-19,09:00,10:30,Focus,Peoplenity,"Payroll, March",1:30,1.50,Focused,"Said ""done"""');
    expect(rows[2]).toBe("2026-10-19,10:30,10:45,Break,,,0:15,0.25,,");
    expect(rows[3]).toBe("2026-10-19,13:00,13:30,Focus,Study,Course,0:30,0.50,,");
    expect(rows.slice(4)).toEqual([
      "",
      "Totals,,,,,,Duration,Hours",
      "2026-10-19,,,Focus,Peoplenity,,1:30,1.50",
      "2026-10-19,,,Focus,Study,,0:30,0.50",
      "2026-10-19,,,All focus,,,2:00,2.00",
      "2026-10-19,,,All breaks,,,0:15,0.25",
    ]);
  });

  it("uses semicolons and decimal commas in Portuguese", () => {
    setLanguage("pt-BR");
    const rows = dayCsv(day, sessions, cats).replace("﻿", "").split("\r\n");
    expect(rows[1]).toBe('2026-10-19;09:00;10:30;Foco;Peoplenity;Payroll, March;1:30;1,50;Focada;"Said ""done"""');
  });

  it("counts focus on two tasks at once once in the totals, each category keeping its full time", () => {
    setLanguage("en");
    // Payroll 9:00–10:00 with a side task 9:20–9:40 in Study: 1 hour of focus.
    const overlapping = [
      session("focus", at(9), 60, { intention: "Payroll" }),
      session("focus", at(9, 20), 20, { categoryId: 2, intention: "Laundry" }),
    ];
    const rows = dayCsv(day, overlapping, cats).replace("﻿", "").trim().split("\r\n");
    expect(rows.slice(-3)).toEqual([
      "2026-10-19,,,Focus,Peoplenity,,1:00,1.00",
      "2026-10-19,,,Focus,Study,,0:20,0.33",
      "2026-10-19,,,All focus,,,1:00,1.00",
    ]);
    expect(daySummary(day, overlapping, cats).split("\n")[1]).toBe("Focused 1h in 2 sessions");
    const tasks = [
      { name: "Payroll", ms: 60 * MIN },
      { name: "Laundry", ms: 20 * MIN },
    ];
    expect(tasksSummary(day, tasks, 60 * MIN).split("\n").slice(1)).toEqual(["Payroll: 1h", "Laundry: 20min", "", "All focus: 1h"]);
  });

  it("with categories apart, counts each one's time at once once, and adds them up", () => {
    setLanguage("en");
    // Peoplenity 9:00 to 10:30 on two tasks, and Study beside it for the last half hour.
    const overlapping = [
      session("focus", at(9), 60, { intention: "Payroll" }),
      session("focus", at(9, 30), 60, { intention: "Hiring" }),
      session("focus", at(10), 30, { categoryId: 2, intention: "Course" }),
    ];
    const rows = dayCsv(day, overlapping, cats, true).trim().split("\r\n");
    expect(rows.slice(-3)).toEqual([
      "2026-10-19,,,Focus,Peoplenity,,1:30,1.50",
      "2026-10-19,,,Focus,Study,,0:30,0.50",
      "2026-10-19,,,All categories,,,2:00,2.00",
    ]);
    const lines = daySummary(day, overlapping, cats, true).split("\n");
    expect([lines[1], ...lines.slice(4, 6)]).toEqual(["Total of 2h in 3 sessions", "Peoplenity: 1h30min", "Study: 30min"]);
    expect(tasksSummary(day, [], 120 * MIN, true).split("\n").pop()).toBe("All categories: 2h");

    // One category alone has nothing to add up: its time is all focus.
    const alone = overlapping.slice(0, 2);
    expect(daySummary(day, alone, cats, true).split("\n")[1]).toBe("Focused 1h30min in 2 sessions");
    expect(dayCsv(day, alone, cats, true).trim().split("\r\n").pop()).toBe("2026-10-19,,,All focus,,,1:30,1.50");
  });

  it("puts removed categories under one name, still counted apart", () => {
    setLanguage("en");
    // In the same hour, two tasks of one and a task of the other.
    const removed = [8, 9, 8].map((categoryId) => session("focus", at(9), 60, { categoryId }));
    const totals = (apart: boolean) => dayCsv(day, removed, cats, apart).trim().split("\r\n").slice(-2);
    expect(totals(false)).toEqual(["2026-10-19,,,Focus,Removed category,,3:00,3.00", "2026-10-19,,,All focus,,,1:00,1.00"]);
    expect(totals(true)).toEqual(["2026-10-19,,,Focus,Removed category,,2:00,2.00", "2026-10-19,,,All categories,,,2:00,2.00"]);
  });

  it("sums the day up in a few lines", () => {
    setLanguage("en");
    expect(daySummary(day, sessions, cats)).toBe(
      [
        "Stint · Monday, 19 October 2026",
        "Focused 2h in 2 sessions, breaks 15min",
        "9:00\u00a0AM to 1:30\u00a0PM",
        "",
        "Peoplenity: 1h30min",
        "Study: 30min",
        "",
        "9:00–10:30\u00a0AM  Peoplenity · Payroll, March (1h30min)",
        "10:30–10:45\u00a0AM  Break (15min)",
        "1:00–1:30\u00a0PM  Study · Course (30min)",
      ].join("\n"),
    );
  });
});
