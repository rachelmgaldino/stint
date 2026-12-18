import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CalendarSettings, Category, EventRef, SessionRecord, Store } from "./store";
import { formatDuration } from "./timer";
import { t } from "./i18n";

// Google Calendar, through the desktop shell (src-tauri/src/google.rs), which
// holds the tokens. None of this works in a plain browser.

export type GoogleCalendar = { id: string; name: string; color: string; primary: boolean; writable: boolean };

export type CalendarEvent = {
  id: string;
  calendarId: string;
  title: string;
  color: string;
  start: number;
  end: number;
  allDay: boolean;
};

export const googleAvailable = isTauri;

/** Names an event across calendars; a session made from it keeps this. */
export const eventKey = (e: CalendarEvent) => `${e.calendarId}/${e.id}`;

/** An event can count as focus once it is over, if it has a time of day. */
export const countable = (e: CalendarEvent, now: number) => !e.allDay && e.end <= now;

export const connect = (clientId: string, clientSecret: string) =>
  invoke<void>("google_connect", { clientId, clientSecret });
export const isConnected = () => (isTauri() ? invoke<boolean>("google_status") : Promise.resolve(false));
export const disconnect = () => invoke<void>("google_disconnect");

function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  return invoke<T>("google_request", { method, path, body: body ?? null });
}

const enc = encodeURIComponent;

type ListEntry = { id: string; summary: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; accessRole: string };

export async function listCalendars(): Promise<GoogleCalendar[]> {
  const r = await request<{ items?: ListEntry[] }>("GET", "/users/me/calendarList?maxResults=250");
  return (r.items ?? [])
    .map((c) => ({
      id: c.id,
      name: c.summaryOverride || c.summary,
      color: c.backgroundColor ?? "#4f8ee8",
      primary: !!c.primary,
      writable: c.accessRole === "owner" || c.accessRole === "writer",
    }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

type ApiEvent = {
  id: string;
  summary?: string;
  status?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
};

/** Parses "2026-10-18" as local midnight, the way an all-day event means it. */
function localDate(d: string): number {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).getTime();
}

export function toCalendarEvent(e: ApiEvent, cal: { id: string; color: string }): CalendarEvent | null {
  // Skip cancelled events and the ones Stint itself added for sessions.
  if (e.status === "cancelled" || e.extendedProperties?.private?.stint) return null;
  const allDay = !e.start.dateTime;
  const start = allDay ? localDate(e.start.date!) : Date.parse(e.start.dateTime!);
  const end = allDay ? localDate(e.end.date!) : Date.parse(e.end.dateTime!);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return { id: e.id, calendarId: cal.id, title: e.summary || "(No title)", color: cal.color, start, end, allDay };
}

export async function eventsBetween(cals: GoogleCalendar[], from: number, to: number): Promise<CalendarEvent[]> {
  const q = `timeMin=${enc(new Date(from).toISOString())}&timeMax=${enc(new Date(to).toISOString())}&singleEvents=true&orderBy=startTime&maxResults=250`;
  const lists = await Promise.all(
    cals.map((c) =>
      request<{ items?: ApiEvent[] }>("GET", `/calendars/${enc(c.id)}/events?${q}`)
        .then((r) => (r.items ?? []).map((e) => toCalendarEvent(e, c)).filter((e): e is CalendarEvent => e !== null))
        .catch(() => [] as CalendarEvent[]),
    ),
  );
  return lists.flat().sort((a, b) => a.start - b.start);
}

// Google's fixed event colours, by colorId.
const eventColors: [string, string][] = [
  ["1", "#7986cb"],
  ["2", "#33b679"],
  ["3", "#8e24aa"],
  ["4", "#e67c73"],
  ["5", "#f6bf26"],
  ["6", "#f4511e"],
  ["7", "#039be5"],
  ["8", "#616161"],
  ["9", "#3f51b5"],
  ["10", "#0b8043"],
  ["11", "#d50000"],
];

const rgb = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The Google event colour closest to a category colour. */
export function nearestColorId(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "7";
  const [r, g, b] = rgb(hex);
  let best = eventColors[0];
  let bestD = Infinity;
  for (const c of eventColors) {
    const [r2, g2, b2] = rgb(c[1]);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best[0];
}

/** Whether a session belongs on Google Calendar: breaks only when asked for, and not from a skipped category. */
export function syncs(s: SessionRecord, cal: Pick<CalendarSettings, "syncBreaks" | "skipCategories">): boolean {
  if (s.kind === "break") return cal.syncBreaks;
  return s.categoryId === null || !cal.skipCategories.includes(s.categoryId);
}

/**
 * What an edit or a delete does to a task's calendar event: "detach" clears the
 * task's event ids, "takeOver" makes the event the one other task's own, and
 * "split" hands the event's other tasks to splitShared.
 */
export type EditStep = "update" | "delete" | "detach" | "takeOver" | "split";

/**
 * The steps, in order, for a task's event after an edit, or after the task is
 * deleted (`gone`). `synced`: whether its category is synced now. `sharing`:
 * how many other tasks still share its event.
 */
export function editSteps(gone: boolean, synced: boolean, sharing: number): EditStep[] {
  // Moved into a category that isn't synced: off the calendar, and its ids cleared once that worked.
  if (!sharing) return gone ? ["delete"] : synced ? ["update"] : ["delete", "detach"];
  // Still on the shared event: the split makes every task's event again, this edit included.
  if (!gone && synced) return ["split"];
  // Leaving it: the event stays for the others, reshaped like a split, whatever their categories.
  return [...(gone ? [] : ["detach" as const]), sharing > 1 ? "split" : "takeOver"];
}

/**
 * The calendar event that stands for a session. Each task of a session with
 * several is a record of its own, with its own event.
 */
export function sessionEvent(s: SessionRecord, category: Category | undefined) {
  const isBreak = s.kind === "break";
  const text = t();
  const name = isBreak ? text.break : category?.name ?? text.focus;
  const lines = [
    isBreak ? text.event.break(formatDuration(s.focusedMs)) : text.event.focused(formatDuration(s.focusedMs)),
    s.rating > 0 ? text.event.mood(text.ratings[s.rating]) : "",
    s.reflection ? `\n${s.reflection}` : "",
  ].filter(Boolean);
  return {
    summary: !isBreak && s.intention ? `${s.intention} · ${name}` : name,
    description: `${lines.join("\n")}\n\n${text.event.addedBy}`,
    start: { dateTime: new Date(s.startedAt).toISOString() },
    end: { dateTime: new Date(Math.max(s.endedAt, s.startedAt + 60_000)).toISOString() },
    colorId: isBreak ? "8" : nearestColorId(category?.color ?? ""),
    transparency: "transparent",
    reminders: { useDefault: false },
    extendedProperties: { private: { stint: "1", stintId: String(s.id) } },
  };
}

export async function createEvent(calendarId: string, s: SessionRecord, c: Category | undefined): Promise<string> {
  const r = await request<{ id: string }>("POST", `/calendars/${enc(calendarId)}/events`, sessionEvent(s, c));
  return r.id;
}

export async function updateEvent(calendarId: string, eventId: string, s: SessionRecord, c: Category | undefined) {
  await request("PUT", `/calendars/${enc(calendarId)}/events/${enc(eventId)}`, sessionEvent(s, c));
}

export async function deleteEvent(calendarId: string, eventId: string) {
  await request("DELETE", `/calendars/${enc(calendarId)}/events/${enc(eventId)}`);
}

/** The records that share one calendar event, a list per event, first task first. */
export function sharedEvents(list: SessionRecord[]): SessionRecord[][] {
  const byEvent = new Map<string, SessionRecord[]>();
  for (const s of [...list].sort((a, b) => a.startedAt - b.startedAt)) {
    if (!s.googleEventId || !s.googleCalendarId) continue;
    const key = `${s.googleCalendarId}/${s.googleEventId}`;
    byEvent.set(key, [...(byEvent.get(key) ?? []), s]);
  }
  return [...byEvent.values()].filter((g) => g.length > 1);
}

// The shell passes Google's answer on as "Google Calendar returned 410 Gone: ..." (src-tauri/src/google.rs).
const notThere = (e: unknown) => /returned (404|410) /.test(String(e));

/**
 * Whether an event is still on its calendar. Google returns a deleted event with
 * the status "cancelled" until it drops it, and then answers 404 or 410, which
 * a calendar this account can't open answers too. Any other failure throws.
 */
export async function eventExists(calendarId: string, eventId: string): Promise<boolean> {
  try {
    const e = await request<{ status?: string } | null>("GET", `/calendars/${enc(calendarId)}/events/${enc(eventId)}`);
    return e?.status !== "cancelled";
  } catch (err) {
    if (notThere(err)) return false;
    throw err;
  }
}

type SplitStore = Pick<
  Store,
  "sharingEvents" | "allCategories" | "setGoogleEvents" | "addEventsToDelete" | "eventsToDelete" | "dropEventsToDelete"
>;

/**
 * Gives each task that shares a calendar event with other tasks its own event,
 * then deletes the shared one: the tasks of a session synced while a session
 * was one event, and a task split off a synced one. Safe to stop at any step.
 * The tasks keep the shared event until all their own events are made and
 * saved together. Each new event and then the shared one are listed for
 * deletion before that write, and a listed event is deleted, now or by a later
 * run, only once no record has it.
 *
 * It only reshapes what's on the calendar: every task of a shared event that
 * still exists gets its own event, whatever its category is now, and a shared
 * event deleted by hand in Google isn't made again. `calendars`: the connected
 * account's.
 */
export async function splitShared(store: SplitStore, calendars: string[]) {
  const groups = sharedEvents(await store.sharingEvents());
  // Removed categories too, so a past task's event keeps its category's name and colour.
  const categories = groups.length ? await store.allCategories() : [];
  // After a failure, that calendar's other shared events wait for the next sync, so a calendar
  // that refuses every new event (read-only, another account) costs one request per sync.
  const failed = new Set<string>();
  for (const group of groups) {
    // Set on every record of a group (sharedEvents).
    const calendarId = group[0].googleCalendarId!;
    const shared = group[0].googleEventId!;
    // One this account can't open would look deleted (eventExists), so it waits.
    if (failed.has(calendarId) || !calendars.includes(calendarId)) continue;
    const made: EventRef[] = [];
    try {
      if (!(await eventExists(calendarId, shared))) {
        // Deleted by hand: no new events. The tasks keep its id with no calendar, so the sync neither splits nor adds them.
        await store.setGoogleEvents(group.map((s) => ({ id: s.id, calendarId: null, eventId: shared })));
        continue;
      }
      for (const s of group) {
        made.push({ calendarId, eventId: await createEvent(calendarId, s, categories.find((c) => c.id === s.categoryId)) });
        // Listed until its task has it, so a run that stops or fails from here on leaves no copy behind.
        await store.addEventsToDelete(made.slice(-1));
      }
      await store.addEventsToDelete([{ calendarId, eventId: shared }]);
      await store.setGoogleEvents(group.map((s, i) => ({ id: s.id, ...made[i] })));
      // Off the list once their tasks have them. A task deleted meanwhile has none, so its event stays listed.
      const free = new Set((await store.eventsToDelete()).map((e) => e.eventId));
      await store.dropEventsToDelete(made.filter((e) => !free.has(e.eventId)));
    } catch (e) {
      console.warn("splitting a calendar event failed", e);
      failed.add(calendarId);
    }
  }
  for (const e of await store.eventsToDelete()) {
    try {
      // Already gone (deleted on Google, or by a run that stopped before taking it off the list) is done too.
      await deleteEvent(e.calendarId, e.eventId).catch((err) => {
        if (!notThere(err)) throw err;
      });
      await store.dropEventsToDelete([e]);
    } catch (err) {
      console.warn("calendar delete failed", err);
    }
  }
}

/**
 * Side-by-side columns for overlapping events: each event gets a lane, and
 * `lanes` is how many share its cluster of overlaps.
 */
export function eventLanes<E extends { start: number; end: number }>(events: E[]): { event: E; lane: number; lanes: number }[] {
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { event: E; lane: number; lanes: number }[] = [];
  let cluster: typeof out = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const c of cluster) c.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const event of sorted) {
    if (event.start >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= event.start);
    if (lane === -1) lane = laneEnds.push(0) - 1;
    laneEnds[lane] = event.end;
    clusterEnd = Math.max(clusterEnd, event.end);
    cluster.push({ event, lane, lanes: 0 });
  }
  close();
  return out;
}
