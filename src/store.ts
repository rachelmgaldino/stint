import { isTauri } from "@tauri-apps/api/core";
import { MAX_FOCUS_MINUTES, type Kind } from "./timer";
import { languages, type Language } from "./i18n";
import { looks, type Look } from "./look";
import { SIZE_MAX, SIZE_MIN } from "./fit";
import { DEMO, DEMO_KEY, demoData } from "./demo";

export type Category = { id: number; name: string; color: string };

export type SessionRecord = {
  id: number;
  kind: Kind;
  intention: string;
  categoryId: number | null;
  startedAt: number;
  endedAt: number;
  plannedMs: number;
  focusedMs: number;
  reflection: string;
  /** 1 = distracted, 2 = neutral, 3 = focused. 0 when not rated. */
  rating: number;
  /** The Google Calendar event made for this session, once synced. */
  googleEventId?: string | null;
  googleCalendarId?: string | null;
  /** The Google Calendar event this session was made from ("calendarId/eventId"). */
  fromEvent?: string | null;
  /**
   * When a session had more than one task, each task is saved as its own
   * record and they all carry the session's start time here, so analytics
   * and the calendar can put the session back together. Null otherwise.
   */
  partOf?: number | null;
  /** Only in Analytics, on what isn't saved yet: a task ended with Next task, or the one still running. */
  live?: "ended" | "running";
};

/** A Google Calendar event, with the calendar it is in. */
export type EventRef = { calendarId: string; eventId: string };

const refKey = (e: EventRef) => `${e.calendarId}/${e.eventId}`;

export const themes = ["system", "light", "dark"] as const;
export type Theme = (typeof themes)[number];

export type Settings = {
  focusMinutes: number;
  /** The usual (short) break. */
  breakMinutes: number;
  longBreakMinutes: number;
  /** Minutes of focus, since the last long break, that earn a long break. */
  longBreakAfter: number;
  /** Focus counts up with no time limit (flow) instead of down from a length. Remembers the last choice. */
  flow: boolean;
  /** Which button is the big one during focus. */
  focusAction: "break" | "end";
  /** Which button is the big one on a break. */
  breakAction: "focus" | "end";
  theme: Theme;
  look: Look;
  /** How big the desktop app draws, in percent, on top of fitting the window. */
  size: number;
  language: Language;
  sound: boolean;
  /** Start a break automatically after the reflection is saved. */
  autoBreak: boolean;
  /** Focus sessions per day, shown as dots above the timer. */
  dailyGoal: number;
  /** Time on two categories at once counts in full for each, instead of once. */
  categoriesApart: boolean;
  /** Open the reflection dialog when a focus session ends. */
  askReflection: boolean;
  /** The mood a session gets when it isn't rated, and the dialog's preset. */
  defaultRating: number;
  notifyFocusEnd: boolean;
  notifyBreakEnd: boolean;
  /** A heads-up a few minutes before a session or break ends. */
  notifySoon: boolean;
  soonMinutes: number;
  soonSound: boolean;
  /** A soft sound every few minutes of focus, to pull attention back. */
  presence: boolean;
  presenceMinutes: number;
  /** Nudges once a session or break runs this far over, or stays paused this long. */
  overflowFocus: boolean;
  overflowFocusMinutes: number;
  overflowPause: boolean;
  overflowPauseMinutes: number;
  overflowBreak: boolean;
  overflowBreakMinutes: number;
  calendar: CalendarSettings;
  /** Look for a new version when Stint opens and every few hours. */
  checkUpdates: boolean;
  /** Also offer the "PR #N test" builds of open pull requests. */
  testBuilds: boolean;
  /** Show a small floating timer while Stint is minimized or in the tray. */
  floatTimer: boolean;
  /** Keep the floating timer above other apps (the pin on the pill). */
  floatOnTop: boolean;
  /** Keep the floating timer out of screenshots and screen sharing. */
  floatProtected: boolean;
  /** Which floating timer shows: the round bubble or the pill at the top of the screen. */
  floatStyle: FloatStyle;
};

const floatStyles = ["bubble", "pill"] as const;
export type FloatStyle = (typeof floatStyles)[number];

export type CalendarSettings = {
  /** Add each finished session to Google Calendar. */
  syncSessions: boolean;
  /** Also add breaks, not only focus sessions. */
  syncBreaks: boolean;
  /** Categories whose sessions are not added to Google Calendar. */
  skipCategories: number[];
  /** The Google calendar sessions are added to. */
  targetId: string | null;
  /** Sessions from this time on are synced; earlier ones are left alone. */
  syncSince: number;
  /** Show Google Calendar events on the day timeline. */
  showEvents: boolean;
  /** Calendars whose events are not shown. */
  hidden: string[];
};

export const defaultSettings: Settings = {
  focusMinutes: 25,
  breakMinutes: 5,
  longBreakMinutes: 15,
  longBreakAfter: 90,
  flow: false,
  focusAction: "break",
  breakAction: "focus",
  theme: "system",
  look: "lavender",
  size: 100,
  language: "en",
  sound: true,
  autoBreak: false,
  dailyGoal: 4,
  categoriesApart: false,
  askReflection: true,
  defaultRating: 2,
  notifyFocusEnd: true,
  notifyBreakEnd: true,
  notifySoon: true,
  soonMinutes: 1,
  soonSound: true,
  presence: false,
  presenceMinutes: 10,
  overflowFocus: true,
  overflowFocusMinutes: 10,
  overflowPause: true,
  overflowPauseMinutes: 10,
  overflowBreak: true,
  overflowBreakMinutes: 10,
  checkUpdates: true,
  testBuilds: false,
  floatTimer: true,
  floatOnTop: true,
  floatProtected: true,
  floatStyle: "bubble",
  calendar: { syncSessions: false, syncBreaks: false, skipCategories: [], targetId: null, syncSince: 0, showEvents: false, hidden: [] },
};

// The ranges of the Settings steppers (SettingsView.tsx), so a setting edited by
// hand, or saved by another version, can't load out of bounds.
const ranges = {
  focusMinutes: [1, MAX_FOCUS_MINUTES],
  breakMinutes: [1, 59],
  longBreakMinutes: [2, 60],
  longBreakAfter: [15, 300],
  dailyGoal: [1, 20],
  defaultRating: [0, 3],
  soonMinutes: [1, 15],
  presenceMinutes: [1, 30],
  overflowFocusMinutes: [1, 60],
  overflowPauseMinutes: [1, 60],
  overflowBreakMinutes: [1, 60],
  size: [SIZE_MIN, SIZE_MAX],
} satisfies { [K in keyof Settings]?: [min: number, max: number] };

// Settings that pick from a list. A value off it has nothing to draw: an unknown look blanks Settings.
const choices = {
  focusAction: ["break", "end"],
  breakAction: ["focus", "end"],
  theme: themes,
  look: looks,
  language: languages.map((l) => l.id),
  floatStyle: floatStyles,
} satisfies { [K in keyof Settings]?: readonly Settings[K][] };

/** `saved` with each value that doesn't have its default's type put back to the default. Keys it doesn't know are kept. */
function typed<T extends object>(defaults: T, saved: unknown): T {
  const s: Record<string, unknown> = saved && typeof saved === "object" ? { ...saved } : {};
  for (const [k, d] of Object.entries(defaults)) {
    const v = s[k];
    // A null default (the calendar id) stands for a string.
    const ok = Array.isArray(d)
      ? Array.isArray(v)
      : d === null
        ? v === null || typeof v === "string"
        : typeof v === typeof d && (typeof v !== "number" || Number.isFinite(v));
    if (!ok) s[k] = d;
  }
  return s as T;
}

export function withDefaults(saved: unknown): Settings {
  const v: Record<string, unknown> = typed(defaultSettings, saved);
  for (const [k, [min, max]] of Object.entries(ranges)) v[k] = Math.min(max, Math.max(min, Math.round(v[k] as number)));
  for (const [k, list] of Object.entries(choices)) {
    if (!(list as readonly unknown[]).includes(v[k])) v[k] = defaultSettings[k as keyof Settings];
  }
  const s = v as Settings;
  // A long break is told from a short one by its length (breaks.ts), so it's always
  // longer. Settings saved before the steppers were tied may have them the other way.
  return { ...s, calendar: typed(defaultSettings.calendar, s.calendar), longBreakMinutes: Math.max(s.longBreakMinutes, s.breakMinutes + 1) };
}

type LoadedSettings = { settings: Settings; unreadable: boolean };

/**
 * The saved settings, checked by withDefaults. Settings that can't be read at all
 * (bad JSON, or not an object) give the defaults instead, saved over them at once
 * so Stint still opens and says so on this start only.
 */
async function readSettings(saved: unknown, save: (s: Settings) => Promise<void>): Promise<LoadedSettings> {
  if (saved === undefined || (typeof saved === "object" && saved !== null && !Array.isArray(saved))) {
    return { settings: withDefaults(saved), unreadable: false };
  }
  await save(defaultSettings);
  return { settings: defaultSettings, unreadable: true };
}

export interface Store {
  categories(): Promise<Category[]>;
  /** Every category, removed ones too, for the calendar events of past sessions. */
  allCategories(): Promise<Category[]>;
  addCategory(name: string, color: string): Promise<Category>;
  updateCategory(c: Category): Promise<void>;
  removeCategory(id: number): Promise<void>;
  /** Saves the order categories are listed in everywhere, first to last, in one write. */
  reorderCategories(ids: number[]): Promise<void>;
  /** Saves the records in one write, so all of them or none; returns their ids in the same order. */
  addSessions(list: Omit<SessionRecord, "id">[]): Promise<number[]>;
  /** Saves changes to the records in one write, so all of them or none. */
  updateSessions(list: SessionRecord[]): Promise<void>;
  deleteSession(id: number): Promise<void>;
  sessionsBetween(from: number, to: number): Promise<SessionRecord[]>;
  /** The records whose `partOf` is this: every task of one session, first task first. */
  sessionsPartOf(partOf: number): Promise<SessionRecord[]>;
  /** Sessions started since `since` that have no calendar event yet, leaving out ones made from an event. */
  unsynced(since: number): Promise<SessionRecord[]>;
  /** The records whose calendar event another record has too, first started first. Records with an event and no calendar are left out. */
  sharingEvents(): Promise<SessionRecord[]>;
  /** Saves the calendar event of each record in one write, so all of them or none. */
  setGoogleEvents(list: { id: number; calendarId: string | null; eventId: string | null }[]): Promise<void>;
  /** Lists calendar events to delete once no record has them. */
  addEventsToDelete(list: EventRef[]): Promise<void>;
  /** The listed events that no record has, ready to delete. */
  eventsToDelete(): Promise<EventRef[]>;
  /** Takes deleted events off the list. */
  dropEventsToDelete(list: EventRef[]): Promise<void>;
  /** `unreadable`: the saved settings couldn't be read at all, so the defaults were saved over them. */
  settings(): Promise<LoadedSettings>;
  saveSettings(s: Settings): Promise<void>;
}

type SessionRow = {
  id: number;
  kind: Kind;
  intention: string;
  category_id: number | null;
  started_at: number;
  ended_at: number;
  planned_ms: number;
  focused_ms: number;
  reflection: string;
  rating: number;
  google_event_id: string | null;
  google_calendar_id: string | null;
  from_event: string | null;
  part_of: number | null;
};

function fromRow(r: SessionRow): SessionRecord {
  return {
    id: r.id,
    kind: r.kind,
    intention: r.intention,
    categoryId: r.category_id,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    plannedMs: r.planned_ms,
    focusedMs: r.focused_ms,
    reflection: r.reflection,
    rating: r.rating,
    googleEventId: r.google_event_id,
    googleCalendarId: r.google_calendar_id,
    fromEvent: r.from_event,
    partOf: r.part_of,
  };
}

/** One VALUES list for several rows and its parameters, numbered from $1: "($1, $2), ($3, $4)". */
function valuesOf(rows: unknown[][]): [string, unknown[]] {
  let n = 0;
  return [rows.map((r) => `(${r.map(() => `$${++n}`).join(", ")})`).join(", "), rows.flat()];
}

/** "$1, $2, $3" for a list of `n` parameters. */
const params = (n: number) => Array.from({ length: n }, (_, i) => `$${i + 1}`).join(", ");

// The events to delete are rows of the settings table, one per event, so the
// list needs no table of its own.
const deleteKey = "delete-event:";

const isRef = (e: unknown): e is EventRef =>
  !!e && typeof e === "object" && typeof (e as EventRef).calendarId === "string" && typeof (e as EventRef).eventId === "string";

// The tables are created by the migrations in src-tauri/src/lib.rs.
// The plugin runs each call on any free connection of a pool, so a BEGIN and a
// COMMIT sent as separate calls may not share one: a write that must save several
// rows together is a single statement instead.
async function sqliteStore(): Promise<Store> {
  const { default: Database } = await import("@tauri-apps/plugin-sql");
  const db = await Database.load("sqlite:stint.db");
  const store: Store = {
    categories: () =>
      db.select<Category[]>(
        "SELECT id, name, color FROM categories WHERE archived = 0 ORDER BY position, id",
      ),
    allCategories: () => db.select<Category[]>("SELECT id, name, color FROM categories ORDER BY position, id"),
    async addCategory(name, color) {
      // New categories go to the end of the list.
      const r = await db.execute(
        "INSERT INTO categories (name, color, position) VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))",
        [name, color],
      );
      return { id: r.lastInsertId ?? 0, name, color };
    },
    async updateCategory(c) {
      await db.execute("UPDATE categories SET name = $1, color = $2 WHERE id = $3", [
        c.name,
        c.color,
        c.id,
      ]);
    },
    async removeCategory(id) {
      // Archived rather than deleted so past sessions keep their category.
      await db.execute("UPDATE categories SET archived = 1 WHERE id = $1", [id]);
    },
    async reorderCategories(ids) {
      if (!ids.length) return;
      const [rows, values] = valuesOf(ids.map((id, i) => [id, i + 1]));
      await db.execute(
        `WITH v (id, position) AS (VALUES ${rows})
         UPDATE categories SET position = v.position FROM v WHERE categories.id = v.id`,
        values,
      );
    },
    async addSessions(list) {
      if (!list.length) return [];
      const [rows, values] = valuesOf(
        list.map((s) => [
          s.kind,
          s.intention,
          s.categoryId,
          s.startedAt,
          s.endedAt,
          s.plannedMs,
          s.focusedMs,
          s.reflection,
          s.rating,
          s.fromEvent ?? null,
          s.partOf ?? null,
        ]),
      );
      const added = await db.select<{ id: number }[]>(
        `INSERT INTO sessions
           (kind, intention, category_id, started_at, ended_at, planned_ms, focused_ms, reflection, rating, from_event, part_of)
         VALUES ${rows} RETURNING id`,
        values,
      );
      // RETURNING gives the rows in no set order; AUTOINCREMENT ids grow in the order of VALUES.
      return added.map((r) => r.id).sort((a, b) => a - b);
    },
    async updateSessions(list) {
      if (!list.length) return;
      const [rows, values] = valuesOf(
        list.map((s) => [s.id, s.intention, s.categoryId, s.startedAt, s.endedAt, s.focusedMs, s.reflection, s.rating, s.partOf ?? null]),
      );
      await db.execute(
        `WITH v (id, intention, category_id, started_at, ended_at, focused_ms, reflection, rating, part_of) AS (VALUES ${rows})
         UPDATE sessions SET intention = v.intention, category_id = v.category_id, started_at = v.started_at,
           ended_at = v.ended_at, focused_ms = v.focused_ms, reflection = v.reflection, rating = v.rating, part_of = v.part_of
         FROM v WHERE sessions.id = v.id`,
        values,
      );
    },
    async deleteSession(id) {
      await db.execute("DELETE FROM sessions WHERE id = $1", [id]);
    },
    async sessionsBetween(from, to) {
      const rows = await db.select<SessionRow[]>(
        "SELECT * FROM sessions WHERE started_at >= $1 AND started_at < $2 ORDER BY started_at DESC",
        [from, to],
      );
      return rows.map(fromRow);
    },
    async sessionsPartOf(partOf) {
      const rows = await db.select<SessionRow[]>(
        "SELECT * FROM sessions WHERE part_of = $1 ORDER BY started_at",
        [partOf],
      );
      return rows.map(fromRow);
    },
    async unsynced(since) {
      const rows = await db.select<SessionRow[]>(
        // A session made from an event is on the calendar already.
        "SELECT * FROM sessions WHERE started_at >= $1 AND google_event_id IS NULL AND from_event IS NULL ORDER BY started_at",
        [since],
      );
      return rows.map(fromRow);
    },
    async sharingEvents() {
      const rows = await db.select<SessionRow[]>(
        `SELECT * FROM sessions WHERE google_event_id IN
           (SELECT google_event_id FROM sessions WHERE google_event_id IS NOT NULL AND google_calendar_id IS NOT NULL
            GROUP BY google_event_id HAVING COUNT(*) > 1)
         ORDER BY started_at`,
      );
      return rows.map(fromRow);
    },
    async setGoogleEvents(list) {
      if (!list.length) return;
      const [rows, values] = valuesOf(list.map((e) => [e.id, e.calendarId, e.eventId]));
      await db.execute(
        `WITH v (id, calendar_id, event_id) AS (VALUES ${rows})
         UPDATE sessions SET google_calendar_id = v.calendar_id, google_event_id = v.event_id FROM v WHERE sessions.id = v.id`,
        values,
      );
    },
    async addEventsToDelete(list) {
      if (!list.length) return;
      const [rows, values] = valuesOf(list.map((e) => [deleteKey + refKey(e), JSON.stringify(e)]));
      await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ${rows}`, values);
    },
    async eventsToDelete() {
      const rows = await db.select<{ value: string }[]>("SELECT value FROM settings WHERE key LIKE $1", [`${deleteKey}%`]);
      const listed = rows
        .map((r) => {
          try {
            return JSON.parse(r.value) as unknown;
          } catch {
            return null;
          }
        })
        .filter(isRef);
      if (!listed.length) return [];
      const ids = listed.map((e) => e.eventId);
      const used = await db.select<{ id: string }[]>(
        `SELECT DISTINCT google_event_id AS id FROM sessions WHERE google_event_id IN (${params(ids.length)})`,
        ids,
      );
      const kept = new Set(used.map((r) => r.id));
      return listed.filter((e) => !kept.has(e.eventId));
    },
    async dropEventsToDelete(list) {
      if (!list.length) return;
      await db.execute(
        `DELETE FROM settings WHERE key IN (${params(list.length)})`,
        list.map((e) => deleteKey + refKey(e)),
      );
    },
    async settings() {
      const rows = await db.select<{ value: string }[]>(
        "SELECT value FROM settings WHERE key = 'app'",
      );
      let saved: unknown;
      try {
        saved = rows[0] && JSON.parse(rows[0].value);
      } catch {
        // Unreadable, like any saved value that isn't an object.
        saved = null;
      }
      return readSettings(saved, store.saveSettings);
    },
    async saveSettings(s) {
      await db.execute(
        "INSERT INTO settings (key, value) VALUES ('app', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(s)],
      );
    },
  };
  return store;
}

type Saved = { categories: (Category & { archived?: boolean })[]; sessions: SessionRecord[]; settings: Settings; toDelete?: EventRef[] };

const seedCategories: Category[] = [
  { id: 1, name: "Work", color: "#e8594f" },
  { id: 2, name: "Study", color: "#4f8ee8" },
  { id: 3, name: "Personal", color: "#52b788" },
];

// Used when the UI runs in a plain browser (npm run dev, or the web demo), so
// the app can be tried without the desktop shell.
function browserStore(): Store {
  const key = DEMO ? DEMO_KEY : "stint-data";
  // What this visit saved when localStorage couldn't take it (blocked site data,
  // some private modes, full storage), read back instead so the app still works.
  let kept: Saved | null = null;
  const load = (): Saved => {
    if (kept) return kept;
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch {
      // Fall through to a fresh store.
    }
    if (DEMO) {
      const fresh = demoData(defaultSettings);
      save(fresh);
      return fresh;
    }
    return { categories: [...seedCategories], sessions: [], settings: defaultSettings };
  };
  const save = (d: Saved) => {
    try {
      localStorage.setItem(key, JSON.stringify(d));
      kept = null;
    } catch {
      kept = d;
    }
  };
  const nextId = (items: { id: number }[]) => items.reduce((m, i) => Math.max(m, i.id), 0) + 1;
  const store: Store = {
    async categories() {
      return load().categories.filter((c) => !c.archived);
    },
    async allCategories() {
      return load().categories.map(({ id, name, color }) => ({ id, name, color }));
    },
    async addCategory(name, color) {
      const d = load();
      const c = { id: nextId(d.categories), name, color };
      d.categories.push(c);
      save(d);
      return c;
    },
    async updateCategory(c) {
      const d = load();
      d.categories = d.categories.map((x) => (x.id === c.id ? { ...x, ...c } : x));
      save(d);
    },
    async removeCategory(id) {
      const d = load();
      d.categories = d.categories.map((x) => (x.id === id ? { ...x, archived: true } : x));
      save(d);
    },
    async reorderCategories(ids) {
      // The stored array order is the list order; archived ones keep their place at the end.
      const d = load();
      const rank = (c: Category) => (ids.includes(c.id) ? ids.indexOf(c.id) : ids.length);
      d.categories = [...d.categories].sort((a, b) => rank(a) - rank(b));
      save(d);
    },
    async addSessions(list) {
      const d = load();
      const ids = list.map((s) => {
        const id = nextId(d.sessions);
        d.sessions.push({ ...s, id });
        return id;
      });
      save(d);
      return ids;
    },
    async updateSessions(list) {
      const d = load();
      const changed = new Map(list.map((s) => [s.id, s]));
      d.sessions = d.sessions.map((x) => ({ ...x, ...changed.get(x.id) }));
      save(d);
    },
    async deleteSession(id) {
      const d = load();
      d.sessions = d.sessions.filter((x) => x.id !== id);
      save(d);
    },
    async sessionsBetween(from, to) {
      return load()
        .sessions.filter((s) => s.startedAt >= from && s.startedAt < to)
        .sort((a, b) => b.startedAt - a.startedAt);
    },
    async sessionsPartOf(partOf) {
      return load()
        .sessions.filter((s) => s.partOf === partOf)
        .sort((a, b) => a.startedAt - b.startedAt);
    },
    async unsynced(since) {
      return load()
        .sessions.filter((s) => s.startedAt >= since && !s.googleEventId && !s.fromEvent)
        .sort((a, b) => a.startedAt - b.startedAt);
    },
    async sharingEvents() {
      const all = load().sessions;
      const count = new Map<string, number>();
      for (const s of all) if (s.googleEventId && s.googleCalendarId) count.set(s.googleEventId, (count.get(s.googleEventId) ?? 0) + 1);
      return all.filter((s) => s.googleEventId && count.get(s.googleEventId)! > 1).sort((a, b) => a.startedAt - b.startedAt);
    },
    async setGoogleEvents(list) {
      const d = load();
      const set = new Map(list.map((e) => [e.id, e]));
      d.sessions = d.sessions.map((x) => {
        const e = set.get(x.id);
        return e ? { ...x, googleCalendarId: e.calendarId, googleEventId: e.eventId } : x;
      });
      save(d);
    },
    async addEventsToDelete(list) {
      const d = load();
      const known = new Set((d.toDelete ?? []).map(refKey));
      d.toDelete = [...(d.toDelete ?? []), ...list.filter((e) => !known.has(refKey(e)))];
      save(d);
    },
    async eventsToDelete() {
      const d = load();
      const used = new Set(d.sessions.map((s) => s.googleEventId));
      return (d.toDelete ?? []).filter((e) => !used.has(e.eventId));
    },
    async dropEventsToDelete(list) {
      const d = load();
      const gone = new Set(list.map(refKey));
      d.toDelete = (d.toDelete ?? []).filter((e) => !gone.has(refKey(e)));
      save(d);
    },
    async settings() {
      return readSettings(load().settings, store.saveSettings);
    },
    async saveSettings(s) {
      const d = load();
      d.settings = s;
      save(d);
    },
  };
  return store;
}

export function openStore(): Promise<Store> {
  return isTauri() ? sqliteStore() : Promise.resolve(browserStore());
}
