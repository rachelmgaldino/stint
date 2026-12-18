import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  countable,
  editSteps,
  eventKey,
  eventLanes,
  nearestColorId,
  sessionEvent,
  sharedEvents,
  splitShared,
  syncs,
  toCalendarEvent,
  type CalendarEvent,
} from "./google";
import { openStore, type SessionRecord, type Store } from "./store";

const MIN = 60_000;

// A pretend Google Calendar behind the shell's google_request (src-tauri/src/google.rs),
// and a log of every request and store call, in order.
const google = vi.hoisted(() => ({
  events: new Map<string, { calendar: string; summary: string; start: string; end: string; colorId?: string; status?: string }>(),
  made: 0,
  log: [] as string[],
  /** A request this answers true for fails, the way a dropped connection does. */
  failing: (_request: string): boolean => false,
  /** Runs before each request is answered, as something the user does meanwhile. */
  meanwhile: async (_request: string) => {},
  /** Once set, everything fails: Stint was closed. */
  closed: false,
  /** Stint is closed once the log has this many entries. */
  closeAt: 0,
  note(entry: string) {
    this.log.push(entry);
    if (this.log.length === this.closeAt) this.closed = true;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: async (
    _cmd: string,
    a: { method: string; path: string; body: { summary: string; start: { dateTime: string }; end: { dateTime: string }; colorId: string } },
  ) => {
    const request = `${a.method} ${a.method === "POST" ? a.body.summary : decodeURIComponent(a.path.split("/").pop()!)}`;
    if (google.closed || google.failing(request)) throw "error sending request for url (https://www.googleapis.com/calendar/v3/...)";
    await google.meanwhile(request);
    google.note(request);
    if (a.method === "POST") {
      const id = `new${++google.made}`;
      const calendar = decodeURIComponent(a.path.split("/")[2]);
      google.events.set(id, { calendar, summary: a.body.summary, start: a.body.start.dateTime, end: a.body.end.dateTime, colorId: a.body.colorId });
      return { id };
    }
    // A deleted event: Google returns it as "cancelled" for a while, then not at all.
    const e = google.events.get(request.slice(a.method.length + 1));
    if (a.method === "GET") {
      if (!e) throw "Google Calendar returned 404 Not Found: {}";
      return { id: request.slice(4), status: e.status ?? "confirmed" };
    }
    if (a.method === "DELETE") {
      if (!e || e.status === "cancelled") throw "Google Calendar returned 410 Gone: {}";
      google.events.delete(request.slice(7));
      return null;
    }
    throw `unexpected ${request}`;
  },
}));

describe("google calendar helpers", () => {
  it("maps category colours to the closest Google event colour", () => {
    expect(nearestColorId("#e8594f")).toBe("4"); // Work red → Flamingo
    expect(nearestColorId("#4f8ee8")).toBe("1"); // Study blue → Lavender
    expect(nearestColorId("#52b788")).toBe("2"); // Personal green → Sage
    expect(nearestColorId("var(--accent)")).toBe("7");
  });

  it("reads timed and all-day events and skips Stint's own", () => {
    const cal = { id: "me@x", color: "#039be5" };
    const timed = toCalendarEvent(
      { id: "a", summary: "Standup", start: { dateTime: "2026-10-18T09:00:00Z" }, end: { dateTime: "2026-10-18T09:15:00Z" } },
      cal,
    );
    expect(timed).toMatchObject({ title: "Standup", allDay: false, end: Date.parse("2026-10-18T09:15:00Z") });
    const allDay = toCalendarEvent({ id: "b", start: { date: "2026-10-18" }, end: { date: "2026-10-19" } }, cal);
    expect(allDay).toMatchObject({ title: "(No title)", allDay: true, start: new Date(2026, 9, 18).getTime() });
    const ours = toCalendarEvent(
      { id: "c", start: { dateTime: "2026-10-18T09:00:00Z" }, end: { dateTime: "2026-10-18T10:00:00Z" }, extendedProperties: { private: { stint: "1" } } },
      cal,
    );
    expect(ours).toBeNull();
  });

  it("describes a session as an event", () => {
    const start = Date.parse("2026-10-18T13:00:00Z");
    const s: SessionRecord = {
      id: 7,
      kind: "focus",
      intention: "Hiring plan",
      categoryId: 1,
      startedAt: start,
      endedAt: start + 50 * MIN,
      plannedMs: 45 * MIN,
      focusedMs: 50 * MIN,
      reflection: "Drafted the role.",
      rating: 3,
    };
    const e = sessionEvent(s, { id: 1, name: "Work", color: "#e8594f" });
    expect(e.summary).toBe("Hiring plan · Work");
    expect(e.description).toContain("Focused: 50m");
    expect(e.description).toContain("Mood: Focused");
    expect(e.description).toContain("Drafted the role.");
    expect(e.end.dateTime).toBe("2026-10-18T13:50:00.000Z");
    expect(e.extendedProperties.private.stint).toBe("1");
  });

  it("gives each task of a session with several its own event, with its own name, times and focus", () => {
    const start = Date.parse("2026-10-24T13:00:00Z");
    const part = (id: number, intention: string, from: number, to: number, reflection = ""): SessionRecord => ({
      id,
      kind: "focus",
      intention,
      categoryId: 1,
      startedAt: start + from * MIN,
      endedAt: start + to * MIN,
      plannedMs: 60 * MIN,
      focusedMs: (to - from) * MIN,
      reflection,
      rating: 3,
      partOf: start,
    });
    const work = { id: 1, name: "Peoplenity", color: "#8f7fe0" };
    // The session's mood is on every task; its note on the last one (closeReflection).
    const [a, b] = [part(8, "Task AFD", 0, 22), part(9, "Ponto", 22, 53, "Compared both reports.")].map((p) => sessionEvent(p, work));
    expect(a.summary).toBe("Task AFD · Peoplenity");
    expect(a.description).toBe("Focused: 22m\nMood: Focused\n\nAdded by Stint");
    expect([a.start.dateTime, a.end.dateTime]).toEqual(["2026-10-24T13:00:00.000Z", "2026-10-24T13:22:00.000Z"]);
    expect(a.extendedProperties.private.stintId).toBe("8");
    expect(b.summary).toBe("Ponto · Peoplenity");
    expect(b.description).toBe("Focused: 31m\nMood: Focused\n\nCompared both reports.\n\nAdded by Stint");
    expect([b.start.dateTime, b.end.dateTime]).toEqual(["2026-10-24T13:22:00.000Z", "2026-10-24T13:53:00.000Z"]);
    expect(b.extendedProperties.private.stintId).toBe("9");
  });

  it("groups the records that share a calendar event, first task first", () => {
    const rec = (id: number, startedAt: number, calendar: string | null, event: string | null): SessionRecord => ({
      id,
      kind: "focus",
      intention: "",
      categoryId: 1,
      startedAt,
      endedAt: startedAt + 10 * MIN,
      plannedMs: 10 * MIN,
      focusedMs: 10 * MIN,
      reflection: "",
      rating: 2,
      googleCalendarId: calendar,
      googleEventId: event,
    });
    const list = [
      rec(2, 20 * MIN, "me@x", "ev1"),
      rec(1, 0, "me@x", "ev1"),
      rec(3, 30 * MIN, "me@x", "ev2"),
      rec(4, 40 * MIN, "work@x", "ev2"),
      rec(5, 50 * MIN, null, null),
      rec(6, 60 * MIN, null, null),
      rec(7, 70 * MIN, "me@x", "ev3"),
      rec(8, 80 * MIN, "me@x", "ev3"),
      rec(9, 90 * MIN, "me@x", "ev3"),
    ];
    // One event id in two calendars is two events; records with no event share nothing.
    expect(sharedEvents(list).map((g) => g.map((s) => s.id))).toEqual([[1, 2], [7, 8, 9]]);
  });

  it("keeps an event in step with an edit or a delete, task by task", () => {
    // [gone, synced, other tasks still sharing the event] → steps
    const cases: [boolean, boolean, number, string[]][] = [
      [false, true, 0, ["update"]],
      [true, true, 0, ["delete"]],
      // Moved into a category that isn't synced.
      [false, false, 0, ["delete", "detach"]],
      // Still sharing: the split makes every task's event again, the edit included.
      [false, true, 1, ["split"]],
      [false, true, 2, ["split"]],
      // Moved out while sharing: detached first, then the rest is reshaped.
      [false, false, 1, ["detach", "takeOver"]],
      [false, false, 2, ["detach", "split"]],
      // Deleted while sharing: the same, with no record left to detach.
      [true, true, 1, ["takeOver"]],
      [true, false, 1, ["takeOver"]],
      [true, true, 2, ["split"]],
    ];
    for (const [gone, synced, sharing, steps] of cases) expect([gone, synced, sharing, editSteps(gone, synced, sharing)]).toEqual([gone, synced, sharing, steps]);
  });

  it("puts overlapping events side by side", () => {
    const ev = (id: string, h1: number, h2: number): CalendarEvent => ({
      id,
      calendarId: "c",
      title: id,
      color: "#000",
      start: h1 * 60 * MIN,
      end: h2 * 60 * MIN,
      allDay: false,
    });
    const laid = eventLanes([ev("a", 9, 11), ev("b", 10, 12), ev("c", 11, 12), ev("d", 13, 14)]);
    const by = Object.fromEntries(laid.map((l) => [l.event.id, [l.lane, l.lanes]]));
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
  });

  it("lays out sessions and events together", () => {
    const lanes = eventLanes([
      { start: 0, end: 30 * MIN, kind: "session" },
      { start: 10 * MIN, end: 20 * MIN, kind: "event" },
      { start: 40 * MIN, end: 50 * MIN, kind: "event" },
    ]);
    expect(lanes.map((l) => [l.event.kind, l.lane, l.lanes])).toEqual([
      ["session", 0, 2],
      ["event", 1, 2],
      ["event", 0, 1],
    ]);
  });

  it("syncs a session unless its category is skipped, and breaks only when asked", () => {
    const s: SessionRecord = {
      id: 1,
      kind: "focus",
      intention: "",
      categoryId: 2,
      startedAt: 0,
      endedAt: 30 * MIN,
      plannedMs: 30 * MIN,
      focusedMs: 30 * MIN,
      reflection: "",
      rating: 2,
    };
    const cal = { syncBreaks: false, skipCategories: [2] };
    expect(syncs(s, cal)).toBe(false);
    expect(syncs({ ...s, categoryId: 1 }, cal)).toBe(true);
    expect(syncs({ ...s, categoryId: null }, cal)).toBe(true);
    expect(syncs({ ...s, kind: "break", categoryId: null }, cal)).toBe(false);
    expect(syncs({ ...s, kind: "break", categoryId: null }, { ...cal, syncBreaks: true })).toBe(true);
  });

  it("counts only timed events that are over", () => {
    const e: CalendarEvent = { id: "x", calendarId: "me", title: "Review", color: "#e67c73", start: 0, end: 60 * MIN, allDay: false };
    expect(eventKey(e)).toBe("me/x");
    expect(countable(e, 60 * MIN)).toBe(true);
    expect(countable(e, 30 * MIN)).toBe(false);
    expect(countable({ ...e, allDay: true }, 120 * MIN)).toBe(false);
  });
});

describe("splitting an event that several tasks share", () => {
  const T0 = Date.parse("2026-10-24T13:00:00Z");
  // The connected account's calendars.
  const calendars = ["me@x", "work@x"];
  const at = (m: number) => new Date(T0 + m * MIN).toISOString();
  const task = (intention: string, from: number, to: number, event: string): Omit<SessionRecord, "id"> => ({
    kind: "focus",
    intention,
    categoryId: 1,
    startedAt: T0 + from * MIN,
    endedAt: T0 + to * MIN,
    plannedMs: 60 * MIN,
    focusedMs: (to - from) * MIN,
    reflection: "",
    rating: 0,
    partOf: T0,
    googleCalendarId: "me@x",
    googleEventId: event,
  });
  let saved: Store;
  let store: Store;

  /** The calendar event each task has now, by name. */
  const eventsOf = async () => Object.fromEntries((await saved.sessionsBetween(T0, T0 + 86_400_000)).map((s) => [s.intention, s.googleEventId]));

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) });
    saved = await openStore();
    // Synced before the update: A and B, the two tasks of one session, share "A +1 · Work"; C, a session of its own, has its own event.
    await saved.addSessions([task("A", 0, 22, "ev1"), task("B", 22, 53, "ev1"), { ...task("C", 60, 90, "ev9"), partOf: null }]);
    google.events = new Map([
      ["ev1", { calendar: "me@x", summary: "A +1 · Work", start: at(0), end: at(53) }],
      ["ev9", { calendar: "me@x", summary: "C · Work", start: at(60), end: at(90) }],
    ]);
    Object.assign(google, { made: 0, log: [], failing: () => false, meanwhile: async () => {}, closed: false, closeAt: 0 });
    // The store splitShared gets writes each call to the log, and fails once Stint is closed.
    store = new Proxy(saved, {
      get: (s, k: keyof Store) =>
        (...args: unknown[]) => {
          if (google.closed) return Promise.reject(new Error("closed"));
          google.note(k);
          return (s[k] as (...a: unknown[]) => Promise<unknown>)(...args);
        },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Every request and store call of a split, in order.
  const steps = [
    "sharingEvents",
    "allCategories",
    "GET ev1",
    "POST A · Work",
    "addEventsToDelete",
    "POST B · Work",
    "addEventsToDelete",
    "addEventsToDelete",
    "setGoogleEvents",
    "eventsToDelete",
    "dropEventsToDelete",
    "eventsToDelete",
    "DELETE ev1",
    "dropEventsToDelete",
  ];

  it("makes each task's event first, saves them together, and only then deletes the shared one", async () => {
    await splitShared(store, calendars);
    expect(google.log).toEqual(steps);
    expect(await eventsOf()).toEqual({ A: "new1", B: "new2", C: "ev9" });
    expect(Object.fromEntries(google.events)).toEqual({
      ev9: { calendar: "me@x", summary: "C · Work", start: at(60), end: at(90) },
      new1: { calendar: "me@x", summary: "A · Work", start: at(0), end: at(22), colorId: "4" },
      new2: { calendar: "me@x", summary: "B · Work", start: at(22), end: at(53), colorId: "4" },
    });
    // Done: the next sync finds nothing to split or delete.
    google.log = [];
    await splitShared(store, calendars);
    expect(google.log).toEqual(["sharingEvents", "eventsToDelete"]);
  });

  it("keeps the shared event when a new one fails, and adds nothing twice on the next run", async () => {
    google.failing = (r) => r === "POST B · Work";
    await splitShared(store, calendars);
    // The event made for A before the failure is deleted again, so only the shared one shows A and B.
    expect(await eventsOf()).toEqual({ A: "ev1", B: "ev1", C: "ev9" });
    expect([...google.events.keys()]).toEqual(["ev1", "ev9"]);
    google.failing = () => false;
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new2", B: "new3", C: "ev9" });
    expect([...google.events.keys()].sort()).toEqual(["ev9", "new2", "new3"]);
  });

  it("deletes the shared event on a later run when deleting it failed", async () => {
    google.failing = (r) => r === "DELETE ev1";
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new1", B: "new2", C: "ev9" });
    expect(await saved.eventsToDelete()).toEqual([{ calendarId: "me@x", eventId: "ev1" }]);
    google.failing = () => false;
    await splitShared(store, calendars);
    expect(google.events.has("ev1")).toBe(false);
    expect(await saved.eventsToDelete()).toEqual([]);
  });

  it("never deletes a listed event that a task still has", async () => {
    // Listed by a run that stopped before the tasks let go of it; now Google refuses new events.
    await saved.addEventsToDelete([{ calendarId: "me@x", eventId: "ev1" }]);
    google.failing = (r) => r.startsWith("POST");
    await splitShared(store, calendars);
    expect(google.events.has("ev1")).toBe(true);
    expect(await eventsOf()).toEqual({ A: "ev1", B: "ev1", C: "ev9" });
  });

  it("deletes the new event of a task deleted while the split runs", async () => {
    google.meanwhile = async (r) => {
      if (r === "POST B · Work") await saved.deleteSession(2);
    };
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new1", C: "ev9" });
    expect([...google.events.keys()].sort()).toEqual(["ev9", "new1"]);
    expect(await saved.eventsToDelete()).toEqual([]);
  });

  it("goes on with another calendar's shared events after a failure, and leaves the failing calendar's for the next sync", async () => {
    // D and E share ev2 in another calendar; F and G share ev3 in the first one.
    await saved.addSessions([
      { ...task("D", 100, 110, "ev2"), googleCalendarId: "work@x", partOf: T0 + 100 * MIN },
      { ...task("E", 110, 120, "ev2"), googleCalendarId: "work@x", partOf: T0 + 100 * MIN },
      { ...task("F", 130, 140, "ev3"), partOf: T0 + 130 * MIN },
      { ...task("G", 140, 150, "ev3"), partOf: T0 + 130 * MIN },
    ]);
    google.events.set("ev2", { calendar: "work@x", summary: "D +1 · Work", start: at(100), end: at(120) });
    google.events.set("ev3", { calendar: "me@x", summary: "F +1 · Work", start: at(130), end: at(150) });
    google.failing = (r) => r === "POST A · Work";
    await splitShared(store, calendars);
    // One request for the failing calendar, so a calendar that refuses everything costs one per sync.
    expect(google.log.filter((r) => r.startsWith("POST"))).toEqual(["POST D · Work", "POST E · Work"]);
    expect(await eventsOf()).toEqual({ A: "ev1", B: "ev1", C: "ev9", D: "new1", E: "new2", F: "ev3", G: "ev3" });
    expect(google.events.has("ev2")).toBe(false);
    google.failing = () => false;
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new3", B: "new4", C: "ev9", D: "new1", E: "new2", F: "new5", G: "new6" });
    expect([...google.events.keys()].filter((k) => k.startsWith("ev"))).toEqual(["ev9"]);
  });

  // `left`: an event made just before the close and not yet listed. It stays on the calendar, the
  // same gap as any event made just before Stint closes (S5-B2; client-chosen ids in S5-I1).
  // Rachel's choices for old shared events (2026-12-16).
  it.each([
    { form: "returns it as cancelled", gone: () => (google.events.get("ev1")!.status = "cancelled") },
    { form: "no longer has it (404)", gone: () => google.events.delete("ev1") },
  ])("makes nothing again for a shared event deleted by hand: Google $form", async ({ gone }) => {
    gone();
    await splitShared(store, calendars);
    expect(google.log.filter((r) => /^(POST|DELETE)/.test(r))).toEqual([]);
    // The tasks keep its id with no calendar: not split again, and not added by the sync either.
    const now = await saved.sessionsBetween(T0, T0 + 86_400_000);
    expect(now.map((s) => [s.intention, s.googleCalendarId, s.googleEventId])).toEqual([
      ["C", "me@x", "ev9"],
      ["B", null, "ev1"],
      ["A", null, "ev1"],
    ]);
    expect(await saved.unsynced(0)).toEqual([]);
    google.log = [];
    await splitShared(store, calendars);
    expect(google.log).toEqual(["sharingEvents", "eventsToDelete"]);
  });

  it("leaves a shared event for the next sync when checking it fails", async () => {
    google.failing = (r) => r === "GET ev1";
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "ev1", B: "ev1", C: "ev9" });
    expect(google.events.has("ev1")).toBe(true);
    google.failing = () => false;
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new1", B: "new2", C: "ev9" });
  });

  it("leaves alone a shared event in a calendar the connected account doesn't have", async () => {
    // After reconnecting with another account: Google would answer 404, as for a deleted event.
    await splitShared(store, ["other@x"]);
    expect(google.log).toEqual(["sharingEvents", "allCategories", "eventsToDelete"]);
    expect(await eventsOf()).toEqual({ A: "ev1", B: "ev1", C: "ev9" });
  });

  it("gives a task in a removed category its category's name and colour", async () => {
    const [b] = (await saved.sessionsBetween(T0, T0 + 86_400_000)).filter((s) => s.intention === "B");
    await saved.updateSessions([{ ...b, categoryId: 2 }]);
    await saved.removeCategory(2);
    await splitShared(store, calendars);
    expect(google.events.get("new2")).toMatchObject({ summary: "B · Study", colorId: nearestColorId("#4f8ee8") });
  });

  it("keeps every task of a shared event on the calendar, whatever its category is now", async () => {
    // B moved into Personal: whether Personal is synced is for the sync and for edits, not the split.
    const [b] = (await saved.sessionsBetween(T0, T0 + 86_400_000)).filter((s) => s.intention === "B");
    await saved.updateSessions([{ ...b, categoryId: 3 }]);
    await splitShared(store, calendars);
    expect(await eventsOf()).toEqual({ A: "new1", B: "new2", C: "ev9" });
    expect(google.events.get("new2")).toMatchObject({ summary: "B · Personal", start: at(22), end: at(53) });
    expect(google.events.has("ev1")).toBe(false);
  });

  it.each(steps.map((step, i) => ({ step, n: i + 1, left: step.startsWith("POST") ? 1 : 0 })))(
    "is safe to close right after step $n ($step): every task keeps an event, and the next run finishes",
    async ({ n, left }) => {
      google.closeAt = n;
      await splitShared(store, calendars).catch(() => {});
      for (const s of await saved.sessionsBetween(T0, T0 + 86_400_000)) expect(google.events.has(s.googleEventId!)).toBe(true);
      Object.assign(google, { closed: false, closeAt: 0 });
      await splitShared(store, calendars);
      const now = await eventsOf();
      expect(new Set([now.A, now.B, now.C]).size).toBe(3);
      expect(now.C).toBe("ev9");
      for (const id of Object.values(now)) expect(google.events.has(id!)).toBe(true);
      expect(google.events.has("ev1")).toBe(false);
      expect(await saved.eventsToDelete()).toEqual([]);
      expect(google.events.size).toBe(3 + left);
    },
  );
});
