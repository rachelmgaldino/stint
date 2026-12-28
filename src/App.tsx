import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { playSound, setTitleBar, setTrayMenu, setTrayTooltip, syncAlarms, type Sound } from "./platform";
import { plannedAlarms } from "./alarms";
import * as G from "./google";
import {
  defaultSettings,
  openStore,
  type Category,
  type SessionRecord,
  type Settings,
  type Store,
} from "./store";
import * as T from "./timer";
import { addDays, clockTime, startOfDay, startOfWeek } from "./dates";
import { previousRange, rangeFor, switchRange, type Range } from "./analytics";
import { TimerPane, upClock } from "./components/TimerPane";
import { TodayRibbon, type LiveBlock } from "./components/TodayRibbon";
import { SideTracker } from "./components/SideTracker";
import { SettingsView } from "./components/SettingsView";
import { Reflection, type PendingReflection, type ReflectionUpdate } from "./components/Reflection";
import { SessionDialog } from "./components/SessionDialog";
import { CountEventsDialog, EventCard } from "./components/EventDialogs";
import { AnalyticsView } from "./components/AnalyticsView";
import { MiniTimer } from "./components/MiniTimer";
import { ChartIcon, ClockIcon, SlidersIcon } from "./components/icons";
import { GoalSprouts, Pip } from "./components/Pip";
import { soft } from "./colors";
import { setLanguage, t } from "./i18n";
import { setLook } from "./look";
import { DEMO, demoEvents } from "./demo";
import { nextBreak } from "./breaks";
import { pastIntentions } from "./intentions";
import { closeTask, countSessions, moveSessionStart, sessionKey, taskRecords } from "./tasks";
import { SIZE_STEP, cleanSize, setUiSize } from "./fit";
import { DemoBanner } from "./components/DemoBanner";
import { TestTag, UpdatePill } from "./components/UpdatePill";
import { useUpdater } from "./updates";
import { openMain, useFloatTimer, type FloatAction, type FloatState } from "./float";
import { inProgress, isLive, withLive, type Live } from "./live";

type View = "timer" | "analytics" | "settings";

/** Leaves out the events that already have a session made from them. */
function unconverted(events: G.CalendarEvent[], sessions: SessionRecord[]): G.CalendarEvent[] {
  const done = new Set(sessions.map((s) => s.fromEvent).filter(Boolean));
  return done.size ? events.filter((e) => !done.has(G.eventKey(e))) : events;
}

/** When the last of `sessions` to end before `start` ended, for the start editor's overlap warning. */
function lastEndBefore(sessions: SessionRecord[], start: number): number | null {
  return sessions.reduce<number | null>((m, s) => (s.endedAt <= start && (m === null || s.endedAt > m) ? s.endedAt : m), null);
}

const liveKey = "stint-live";

function loadLive(): Live {
  try {
    const raw = localStorage.getItem(liveKey);
    const live: unknown = raw ? JSON.parse(raw) : null;
    if (isLive(live)) return live;
  } catch {
    // Start fresh.
  }
  return { timer: T.idle, intention: "", categoryId: null };
}

function saveLive(l: Live) {
  try {
    localStorage.setItem(liveKey, JSON.stringify(l));
  } catch {
    // Not critical.
  }
}

/** Keeps `set` filled with the events between two times, checking again every five minutes. */
function useEvents(
  fetch: (from: number, to: number) => Promise<G.CalendarEvent[]>,
  from: number,
  to: number,
  set: (e: G.CalendarEvent[]) => void,
  skip = false,
) {
  useEffect(() => {
    if (skip) {
      set([]);
      return;
    }
    let stale = false;
    const load = () =>
      fetch(from, to)
        .then((e) => {
          if (!stale) set(e);
        })
        .catch((e) => console.warn("calendar events failed", e));
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => {
      stale = true;
      clearInterval(id);
    };
  }, [fetch, from, to, skip, set]);
}

export default function App() {
  const [store, setStore] = useState<Store | null>(null);
  // Why the saved data couldn't be opened.
  const [openError, setOpenError] = useState<string | null>(null);
  // The line under the header: the running session couldn't be saved, or the settings were reset.
  const [notice, setNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [categories, setCategories] = useState<Category[]>([]);
  // Removed ones too, so Analytics still names the category of past sessions.
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [view, setView] = useState<View>("timer");
  const [live, setLive] = useState<Live>(loadLive);
  const [plannedMin, setPlannedMin] = useState(defaultSettings.focusMinutes);
  const [idleKind, setIdleKind] = useState<T.Kind>("focus");
  const [pending, setPending] = useState<PendingReflection | null>(null);
  const [editing, setEditing] = useState<SessionRecord | null>(null);
  // "Keep adding" in the add dialog: on for the rest of the run once switched on.
  const [keepAdding, setKeepAdding] = useState(false);
  const [justAdded, setJustAdded] = useState<{ text: string; n: number } | null>(null);
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [week, setWeek] = useState<SessionRecord[]>([]);
  const [today, setToday] = useState<SessionRecord[]>([]);
  // The last 90 days, for the intention suggestions and the next break (focus
  // counts toward a long break across midnight, so `today` isn't enough).
  const [history, setHistory] = useState<SessionRecord[]>([]);
  const [range, setRange] = useState<Range>(() => rangeFor("day", Date.now()));
  const [rangeData, setRangeData] = useState<{ sessions: SessionRecord[]; previous: SessionRecord[]; week: SessionRecord[] }>({
    sessions: [],
    previous: [],
    week: [],
  });
  const [now, setNow] = useState(Date.now());
  const [google, setGoogle] = useState<{ connected: boolean; calendars: G.GoogleCalendar[] }>({ connected: false, calendars: [] });
  const [events, setEvents] = useState<G.CalendarEvent[]>([]);
  const [rangeEvents, setRangeEvents] = useState<G.CalendarEvent[]>([]);
  // An event opened from Analytics, and the list for counting several at once.
  const [openEvent, setOpenEvent] = useState<G.CalendarEvent | null>(null);
  const [counting, setCounting] = useState<G.CalendarEvent[] | null>(null);
  const syncing = useRef(false);
  // The start of the session being saved, so ending it again meanwhile doesn't save it twice.
  const finishing = useRef<number | null>(null);
  // The same for the side task.
  const finishingSide = useRef<number | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  // Waits for the saved settings, so a switched-off automatic check never runs.
  const updater = useUpdater(store !== null && settings.checkUpdates, settings.testBuilds);

  const { timer } = live;
  // Set before the children render, so they all read the chosen language and look.
  setLanguage(settings.language);
  setLook(settings.look);
  const text = t();
  // Focus sessions turn the whole window to night; breaks get a green stage.
  const mode = view === "timer" && timer.status !== "idle" ? timer.kind : "plan";

  useEffect(() => {
    openStore().then(async (s) => {
      const [{ settings: st, unreadable }, cats] = await Promise.all([s.settings(), s.categories()]);
      if (unreadable) setNotice(t().settingsReset);
      setSettings(st);
      setPlannedMin(st.focusMinutes);
      setCategories(cats);
      setLive((l) =>
        cats[0] && !cats.some((c) => c.id === l.categoryId) ? { ...l, categoryId: cats[0].id } : l,
      );
      setStore(s);
    }).catch((e) => {
      console.warn("opening the store failed", e);
      setOpenError(String(e));
    });
    loadGoogle();
  }, []);

  const loadGoogle = useCallback(async () => {
    const connected = await G.isConnected().catch(() => false);
    const calendars = connected ? await G.listCalendars().catch(() => []) : [];
    setGoogle({ connected, calendars });
  }, []);

  // Gives tasks that share a calendar event their own, then adds sessions that
  // have no event yet, oldest first, one per task. Running it again later
  // retries anything that failed, for example while offline.
  const syncPending = useCallback(async () => {
    const cal = settings.calendar;
    if (!store || !google.connected || syncing.current) return;
    syncing.current = true;
    try {
      // Also with sync off, like an edit: the shared events are on the calendar already.
      await G.splitShared(store, google.calendars.map((c) => c.id));
      if (!cal.syncSessions || !cal.targetId) return;
      const since = Math.max(cal.syncSince, Date.now() - 30 * 86_400_000);
      for (const s of await store.unsynced(since)) {
        // Skipped ones stay unsynced, so turning their category back on adds them.
        if (!G.syncs(s, cal)) continue;
        const c = categories.find((x) => x.id === s.categoryId);
        const eventId = await G.createEvent(cal.targetId, s, c);
        await store.setGoogleEvents([{ id: s.id, calendarId: cal.targetId, eventId }]);
      }
    } catch (e) {
      console.warn("calendar sync failed", e);
    } finally {
      syncing.current = false;
    }
  }, [store, google.connected, google.calendars, settings.calendar, categories]);

  useEffect(() => {
    syncPending();
  }, [syncPending]);

  /** A task as saved now: a split may have given it its own calendar event since `s` was loaded (G.splitShared). */
  const asSaved = async (st: Store, s: SessionRecord) =>
    s.partOf == null ? s : ((await st.sessionsPartOf(s.partOf)).find((o) => o.id === s.id) ?? s);

  /** Keeps a task's calendar event in step with an edit, or takes it off the calendar once the task is deleted (`edited` as saved before the delete). */
  const syncEdit = async (edited: SessionRecord, gone = false) => {
    if (!store || !google.connected) return;
    const parts = edited.partOf == null ? [] : await store.sessionsPartOf(edited.partOf);
    // The event ids as saved, not the dialog's copy. None, or no calendar (deleted by hand in Google): nothing to do.
    const s = parts.find((o) => o.id === edited.id) ?? edited;
    const { googleCalendarId: calendarId, googleEventId: eventId } = s;
    if (!calendarId || !eventId) return;
    // Other tasks of the session that still share this event (G.splitShared gives each its own).
    const sharing = parts.filter((o) => o.id !== s.id && o.googleEventId === eventId);
    const category = (r: SessionRecord) => categories.find((x) => x.id === r.categoryId);
    try {
      for (const step of G.editSteps(gone, G.syncs(s, settings.calendar), sharing.length)) {
        if (step === "update") await G.updateEvent(calendarId, eventId, s, category(s));
        else if (step === "takeOver") await G.updateEvent(calendarId, eventId, sharing[0], category(sharing[0]));
        else if (step === "delete") await G.deleteEvent(calendarId, eventId);
        else if (step === "detach") await store.setGoogleEvents([{ id: s.id, calendarId: null, eventId: null }]);
        else syncPending();
      }
    } catch (e) {
      console.warn("calendar edit failed", e);
    }
  };

  // Events from the visible Google calendars, or the demo's pretend calendar.
  const fetchEvents = useCallback(
    async (from: number, to: number): Promise<G.CalendarEvent[]> => {
      if (DEMO) return demoEvents(from, to, settings.language);
      const cal = settings.calendar;
      if (!google.connected || !cal.showEvents) return [];
      return G.eventsBetween(google.calendars.filter((c) => !cal.hidden.includes(c.id)), from, to);
    },
    [google, settings.calendar.showEvents, settings.calendar.hidden, settings.language],
  );

  // A day open in Analytics compares with the week before. Its events load with its week's, so the next day doesn't ask Google again.
  const around = useMemo(() => (range.kind === "day" ? switchRange(range, "week") : range), [range]);

  // The day on the Today ribbon, and the week open in Analytics.
  useEvents(fetchEvents, day, addDays(day, 1), setEvents);
  useEvents(fetchEvents, around.from, around.to, setRangeEvents, range.kind === "month");

  // Changes at midnight, so the lists below reload even while Stint sits in the tray.
  const todayStart = startOfDay(now);
  const refresh = useCallback(async () => {
    if (!store) return;
    const from = startOfWeek(day);
    const t = todayStart;
    const prev = previousRange(around);
    const rangeWeek = startOfWeek(range.from);
    const [w, td, rs, ps, rw, h] = await Promise.all([
      store.sessionsBetween(from, addDays(from, 7)),
      store.sessionsBetween(t, addDays(t, 1)),
      store.sessionsBetween(range.from, range.to),
      store.sessionsBetween(prev.from, prev.to),
      store.sessionsBetween(rangeWeek, addDays(rangeWeek, 7)),
      store.sessionsBetween(addDays(t, -90), addDays(t, 1)),
    ]);
    setHistory(h);
    setWeek(w);
    setToday(td);
    setRangeData({ sessions: rs, previous: ps, week: rw });
  }, [store, day, range, around, todayStart]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    store?.allCategories().then(setAllCategories);
  }, [store, categories]);

  // The Today ribbon follows the date over to the new day when it was on today.
  const lastToday = useRef(todayStart);
  useEffect(() => {
    const before = lastToday.current;
    lastToday.current = todayStart;
    setDay((d) => (d === before ? todayStart : d));
  }, [todayStart]);

  useEffect(() => saveLive(live), [live]);
  const past = useMemo(() => pastIntentions(history, todayStart), [history, todayStart]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    setUiSize(settings.size);
  }, [settings.size]);

  useEffect(() => {
    document.documentElement.dataset.look = settings.look;
  }, [settings.look]);

  // Read from the shell, not the root: that's where focus sessions turn night.
  const loaded = store !== null;
  useEffect(() => {
    const paint = () => {
      if (!shell.current) return;
      const css = getComputedStyle(shell.current);
      setTitleBar(css.getPropertyValue("--ground").trim(), css.getPropertyValue("--ink").trim());
    };
    paint();
    const windowsTheme = matchMedia("(prefers-color-scheme: dark)");
    windowsTheme.addEventListener("change", paint);
    return () => windowsTheme.removeEventListener("change", paint);
  }, [loaded, mode, settings.theme, settings.look]);

  const left = T.remaining(timer, now);
  // A break started from the plan card is long when it's set to the long length.
  const idleLong = idleKind === "break" && plannedMin >= settings.longBreakMinutes;

  useEffect(() => {
    const { side } = live;
    // Named as on the side task's bar.
    const sideName = side && (side.intention || categories.find((c) => c.id === side.categoryId)?.name || text.focus);
    const sideLine = side && `${sideName}: ${upClock(T.elapsed(side.timer, now))}${side.timer.status === "paused" ? text.tray.paused : ""}`;
    if (timer.status === "idle") {
      setTrayTooltip(sideLine || text.tray.idle);
      return;
    }
    const label = timer.kind === "focus" ? live.intention || text.focus : text.break;
    const paused = timer.status === "paused" ? text.tray.paused : "";
    const clock = T.isFlow(timer) ? upClock(T.elapsed(timer, now)) : T.formatClock(left);
    setTrayTooltip(`${label}: ${clock}${paused}${sideLine ? ` · ${sideLine}` : ""}`);
  }, [timer, left, now, live.intention, live.side, categories, text]);

  useEffect(() => {
    setTrayMenu(text.tray.open, text.tray.quit);
  }, [text]);

  const startTimer = (kind: T.Kind, minutes: number, long = false, flow = false) => {
    const n = Date.now();
    setLive((l) => ({ ...l, timer: flow && kind === "focus" ? T.startFlow(n) : T.start(kind, minutes * 60_000, n), long, done: [] }));
  };

  /** Next task: the one being worked on ends at `at` and the session carries on with the next. */
  const nextTask = (intention: string, categoryId: number | null, at: number) => {
    setLive((l) =>
      l.timer.status === "idle" || l.timer.kind !== "focus"
        ? l
        : { ...l, done: closeTask(l.timer, l.done ?? [], l.intention, l.categoryId, at), intention: intention.trim(), categoryId },
    );
  };
  // Focus is set to flow on the plan card.
  const idleFlow = idleKind === "focus" && settings.flow;

  const chooseKind = useCallback(
    (k: T.Kind) => {
      setIdleKind(k);
      setPlannedMin(k === "focus" ? settings.focusMinutes : nextBreak(history, settings).minutes);
    },
    [settings, history],
  );

  // `thenBreak` ends a focus session and starts a break straight away, whatever
  // the auto-break setting says. The reflection, if asked for, opens over the break.
  // The intention is cleared once you're back at the plan card, and kept when
  // the session goes on: through a break taken with Break, and Back to focus.
  // Resolves false when nothing was saved; a session that failed to save keeps running.
  const finish = useCallback(async (thenBreak = false, goingOn = false) => {
    if (timer.status === "idle" || !store || finishing.current === timer.startedAt) return false;
    finishing.current = timer.startedAt;
    const end = Date.now();
    const asking = timer.kind === "focus" && settings.askReflection;
    const record = {
      kind: timer.kind,
      intention: timer.kind === "focus" ? live.intention.trim() : "",
      categoryId: timer.kind === "focus" ? live.categoryId : null,
      startedAt: timer.startedAt,
      endedAt: end,
      plannedMs: timer.plannedMs,
      focusedMs: T.elapsed(timer, end),
      reflection: "",
      rating: timer.kind === "focus" ? settings.defaultRating : 0,
    };
    // One record per task when Next task was used, all saved before the timer moves on.
    const records = taskRecords(record, live.done ?? []);
    const ids = await store.addSessions(records).catch((e) => {
      console.warn("saving the session failed", e);
      finishing.current = null;
      setNotice(t().saveFailed(String(e)));
    });
    if (!ids) return false;
    setNotice(null);
    const parts: SessionRecord[] = records.map((r, i) => ({ ...r, id: ids[i] }));
    const id = parts[0].id;
    const breakNow = thenBreak && record.kind === "focus";
    // The session just ended counts too, though `history` doesn't have it yet.
    const next = nextBreak([record, ...history], settings);
    setLive((l) =>
      breakNow
        ? { ...l, timer: T.start("break", next.minutes * 60_000, end), long: next.long, done: [] }
        : { ...l, timer: T.idle, intention: goingOn ? l.intention : "", done: [] },
    );
    // Back at the plan card it's Focus again: a break only comes from Break (or the auto-break setting).
    chooseKind("focus");
    setDay(startOfDay(end));
    refresh();
    if (asking) {
      // Synced once the reflection is saved, so the event carries it.
      setPending(parts.length > 1 ? { ...record, id, partOf: record.startedAt, parts } : { ...record, id });
      return true;
    }
    syncPending();
    if (record.kind === "focus" && settings.autoBreak && !breakNow) startTimer("break", next.minutes, next.long);
    return true;
  }, [timer, store, live, settings, history, chooseKind, refresh, syncPending]);

  /** Pause on a focus session: save it up to now and go on a break. */
  const takeBreak = () => finish(true);

  const backToFocus = async () => {
    if (!(await finish(false, true))) return;
    setIdleKind("focus");
    setPlannedMin(settings.focusMinutes);
    startTimer("focus", settings.focusMinutes, false, settings.flow);
  };

  /** Stop and save the side task as a focus session. One that fails to save keeps running. */
  const finishSide = async () => {
    const { side } = live;
    if (!side || side.timer.status === "idle" || !store || finishingSide.current === side.timer.startedAt) return;
    finishingSide.current = side.timer.startedAt;
    const end = Date.now();
    const record: Omit<SessionRecord, "id"> = {
      kind: "focus",
      intention: side.intention,
      categoryId: side.categoryId,
      startedAt: side.timer.startedAt,
      endedAt: end,
      plannedMs: side.timer.plannedMs,
      focusedMs: T.elapsed(side.timer, end),
      reflection: "",
      rating: settings.defaultRating,
    };
    const ids = await store.addSessions([record]).catch((e) => {
      console.warn("saving the side task failed", e);
      finishingSide.current = null;
      setNotice(t().saveFailed(String(e)));
    });
    if (!ids) return;
    setNotice(null);
    setLive(({ side: _saved, ...l }) => l);
    setDay(startOfDay(end));
    refresh();
    syncPending();
  };

  // Every alarm the timer needs (end, heads-up, overflow, presence) is kept
  // scheduled with the desktop shell, which fires them on time even while this
  // window is hidden. Each one that fires bumps `fired`, so repeating alarms
  // (presence) schedule their next turn.
  const [fired, setFired] = useState(0);
  const alarmSounds = useRef(new Map<string, Sound | undefined>());
  useEffect(() => {
    const alarms = plannedAlarms(timer, settings, live.intention, Date.now());
    alarmSounds.current = new Map(alarms.map((a) => [a.key, a.sound]));
    syncAlarms(alarms, (key) => {
      const sound = alarmSounds.current.get(key);
      if (sound) playSound(sound);
      setFired((n) => n + 1);
    });
  }, [timer, settings, live.intention, text, fired]);

  const setRemaining = (minutes: number) => {
    const n = Date.now();
    const delta = minutes * 60_000 - T.remaining(timer, n);
    setLive((l) => ({ ...l, timer: T.scrub(l.timer, delta, n) }));
  };

  const closeReflection = async (update?: ReflectionUpdate) => {
    if (!store || !pending) return;
    let last = update;
    if (update && pending.parts) {
      // Each task keeps its own name and times; the session's rating goes on all, the note on the last.
      const parts = update.parts ?? pending.parts;
      await store.updateSessions(
        parts.map((p, i) => ({
          ...p,
          rating: update.rating ?? p.rating,
          reflection: i === parts.length - 1 ? (update.reflection ?? p.reflection) : p.reflection,
        })),
      );
      const end = parts[parts.length - 1];
      last = { ...update, intention: end.intention, categoryId: end.categoryId };
    } else if (update) {
      const { parts: _none, ...rest } = update;
      await store.updateSessions([{ ...pending, ...rest }]);
    }
    // On a break taken with Break, Back to focus carries on with what was just named.
    if (last?.intention !== undefined && timer.status !== "idle" && timer.kind === "break") {
      setLive((l) => ({ ...l, intention: last?.intention ?? l.intention, categoryId: last?.categoryId ?? l.categoryId }));
    }
    setPending(null);
    refresh();
    syncPending();
    // Not when a break (or a new focus session) is already under way.
    if (settings.autoBreak && timer.status === "idle") {
      const next = nextBreak(history, settings);
      startTimer("break", next.minutes, next.long);
    }
  };

  const saveSession = async (s: SessionRecord) => {
    if (!store) return;
    if (s.id === 0) {
      const { id: _new, ...rest } = s;
      await store.addSessions([rest]);
    } else {
      await store.updateSessions([s]);
      syncEdit(s);
    }
    if (s.id === 0 && keepAdding && !s.fromEvent) {
      // Stay open, cleared, with the next entry starting where this one ended.
      const text = t().dialog.added(s.kind === "focus" ? t().dialog.session : t().dialog.break, clockTime(s.startedAt), clockTime(s.endedAt));
      setJustAdded((j) => ({ text, n: (j?.n ?? 0) + 1 }));
      setEditing(nextEntry(s));
    } else {
      setEditing(null);
      setJustAdded(null);
    }
    refresh();
    syncPending();
  };

  /** A focus session cut in two tasks from the edit dialog: each gets its own calendar event. */
  const splitSession = async (first: SessionRecord, second: SessionRecord) => {
    if (!store) return;
    await store.updateSessions([first]);
    const { id: _new, ...rest } = second;
    const [id] = await store.addSessions([rest]);
    // The new task shares the first one's event, and syncPending gives each its own, however old the session (G.splitShared).
    // An event deleted by hand in Google (an id with no calendar) keeps both off the calendar.
    const { googleCalendarId: calendarId, googleEventId: eventId } = await asSaved(store, first);
    const shares = !!eventId && (!calendarId || G.syncs(second, settings.calendar));
    if (shares) await store.setGoogleEvents([{ id, calendarId: calendarId ?? null, eventId }]);
    setEditing(null);
    refresh();
    // Otherwise only the first one's event changes: it ends earlier now.
    if (!shares) syncEdit(first);
    syncPending();
  };

  const deleteSession = async (id: number) => {
    if (!store) return;
    // Read before it's deleted, for its calendar event.
    const gone = editing?.id === id ? await asSaved(store, editing) : null;
    await store.deleteSession(id);
    setEditing(null);
    refresh();
    // Its own event goes; one it still shares stays for the other tasks.
    if (gone) syncEdit(gone, true);
  };

  // Clicking a calendar event sets up a session for it.
  const planFromEvent = (e: G.CalendarEvent) => {
    if (timer.status !== "idle") return;
    setIdleKind("focus");
    // An event under way gets the time it has left, any other its full length.
    const n = Date.now();
    const from = e.start < n && e.end > n ? n : e.start;
    // An event has an end, so it gets a timer, not flow.
    if (settings.flow) void updateSettings({ ...settings, flow: false });
    setPlannedMin(Math.min(T.MAX_FOCUS_MINUTES, Math.max(1, Math.round((e.end - from) / 60_000))));
    setLive((l) => ({ ...l, intention: e.title }));
  };

  // An event that's over becomes a focus session with its times, its title as
  // the intention, and the category picked in the dialog.
  const eventSession = (e: G.CalendarEvent, categoryId: number | null): SessionRecord => {
    const end = Math.min(e.end, addDays(startOfDay(e.start), 1) - 60_000);
    return {
      ...newSession(startOfDay(e.start)),
      categoryId,
      intention: e.title,
      startedAt: e.start,
      endedAt: end,
      plannedMs: end - e.start,
      focusedMs: end - e.start,
      fromEvent: G.eventKey(e),
    };
  };

  const countEvent = (e: G.CalendarEvent) => {
    setOpenEvent(null);
    setEditing(eventSession(e, live.categoryId ?? categories[0]?.id ?? null));
  };

  const countEvents = async (list: G.CalendarEvent[], categoryId: number | null) => {
    if (!store) return;
    await store.addSessions(
      list.map((e) => {
        const { id: _new, ...rest } = eventSession(e, categoryId);
        return rest;
      }),
    );
    setCounting(null);
    refresh();
  };

  const nextEntry = (prev: SessionRecord): SessionRecord => {
    // Same length as the one just added, so a run of 25 min blocks is quick to log.
    const start = prev.endedAt;
    const end = start + (prev.endedAt - prev.startedAt);
    return {
      ...newSession(startOfDay(start)),
      kind: prev.kind,
      categoryId: prev.categoryId,
      startedAt: start,
      endedAt: end,
      plannedMs: end - start,
      focusedMs: end - start,
    };
  };

  const newSession = (day: number): SessionRecord => {
    // Default to the hour before now on today, or 9:00 on another day.
    const n = Date.now();
    const start = day === startOfDay(n) ? Math.max(day, Math.floor((n - 3_600_000) / 60_000) * 60_000) : day + 9 * 3_600_000;
    const end = Math.min(start + settings.focusMinutes * 60_000, addDays(day, 1) - 60_000);
    return {
      id: 0,
      kind: "focus",
      intention: "",
      categoryId: live.categoryId ?? categories[0]?.id ?? null,
      startedAt: start,
      endedAt: end,
      plannedMs: end - start,
      focusedMs: end - start,
      reflection: "",
      rating: 0,
    };
  };

  const adjust = (minutes: number) => {
    if (timer.status === "idle") {
      const max = idleKind === "focus" ? T.MAX_FOCUS_MINUTES : 60;
      setPlannedMin((m) => Math.min(max, Math.max(1, m + minutes)));
    } else {
      // Shift the end by exactly this much, so 2:51 + 5 is 7:51; scrub keeps at least a minute.
      setLive((l) => ({ ...l, timer: T.scrub(l.timer, minutes * 60_000, Date.now()) }));
    }
  };

  const updateSettings = async (s: Settings) => {
    setSettings(s);
    if (timer.status === "idle") setPlannedMin(idleKind === "focus" ? s.focusMinutes : s.breakMinutes);
    await store?.saveSettings(s);
  };

  const reloadCategories = async () => {
    if (!store) return;
    const cats = await store.categories();
    setCategories(cats);
    // A deleted category's sessions move to the first one: the main timer's and the side task's.
    setLive((l) => {
      if (!cats[0]) return l;
      const first = cats[0].id;
      const gone = (id: number | null) => !cats.some((c) => c.id === id);
      const main = gone(l.categoryId) ? { ...l, categoryId: first } : l;
      return l.side && gone(l.side.categoryId) ? { ...main, side: { ...l.side, categoryId: first } } : main;
    });
  };

  // Ctrl + and Ctrl − change the Size setting, Ctrl 0 resets it, like zoom in a browser.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || innerWidth <= 640) return;
      const step = ["=", "+", "Add"].includes(e.key) || e.code === "NumpadAdd" ? 1 : ["-", "_", "Subtract"].includes(e.key) || e.code === "NumpadSubtract" ? -1 : e.key === "0" || e.code === "Numpad0" ? 0 : null;
      if (step === null) return;
      e.preventDefault();
      const size = step === 0 ? 100 : cleanSize(cleanSize(settings.size) + step * SIZE_STEP);
      if (size !== settings.size) updateSettings({ ...settings, size });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Space starts, sends a focus session to a break, pauses and resumes breaks, unless the user is typing or a dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code !== "Space" || pending || editing || view !== "timer") return;
      if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName)) return;
      e.preventDefault();
      const n = Date.now();
      if (timer.status === "idle") startTimer(idleKind, plannedMin, idleLong, idleFlow);
      else if (timer.status === "running" && timer.kind === "focus") takeBreak();
      else if (timer.status === "running") setLive((l) => ({ ...l, timer: T.pause(l.timer, n) }));
      else setLive((l) => ({ ...l, timer: T.resume(l.timer, n) }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The floating timer, shown by the desktop shell while this window is away.
  const floatState = useMemo<FloatState>(
    () => ({
      timer,
      long: !!live.long,
      look: settings.look,
      theme: settings.theme,
      language: settings.language,
      onTop: settings.floatOnTop,
      style: settings.floatStyle,
      intention: live.intention,
      categoryId: live.categoryId,
      categories,
      done: live.done ?? [],
      past,
    }),
    [
      timer,
      live.long,
      settings.look,
      settings.theme,
      settings.language,
      settings.floatOnTop,
      settings.floatStyle,
      live.intention,
      live.categoryId,
      categories,
      live.done,
      past,
    ],
  );
  useFloatTimer(floatState, settings.floatTimer, settings.floatProtected, (action: FloatAction) => {
    if (typeof action === "object") {
      if ("rename" in action) setLive((l) => ({ ...l, intention: action.rename }));
      else nextTask(action.next, live.categoryId, action.at);
      return;
    }
    // The reflection opens in this window, so bring it back for it.
    const reflecting = timer.status !== "idle" && timer.kind === "focus" && settings.askReflection;
    switch (action) {
      case "break":
        void takeBreak();
        if (reflecting) openMain();
        break;
      case "end":
        void finish();
        if (reflecting) openMain();
        break;
      case "focus":
        void backToFocus();
        break;
      case "open":
        openMain();
        break;
      case "pause":
        setLive((l) => ({ ...l, timer: T.pause(l.timer, Date.now()) }));
        break;
      case "resume":
        setLive((l) => ({ ...l, timer: T.resume(l.timer, Date.now()) }));
        break;
      case "pin":
        void updateSettings({ ...settings, floatOnTop: !settings.floatOnTop });
        break;
    }
  });

  if (!store)
    return openError ? (
      <div className="loading error" role="alert">
        {text.openFailed(openError)}
      </div>
    ) : (
      <div className="loading">{text.loading}</div>
    );

  const category = categories.find((c) => c.id === live.categoryId);
  const liveBlock: LiveBlock | null =
    timer.status === "idle"
      ? null
      : {
          startedAt: timer.startedAt,
          title: timer.kind === "break" ? text.break : category?.name ?? text.focus,
          color: timer.kind === "break" ? "var(--matcha)" : soft(category?.color ?? "#f4a988"),
        };
  const { side } = live;
  const sideCategory = categories.find((c) => c.id === side?.categoryId);
  const sideBlock: LiveBlock | null =
    side && side.timer.status !== "idle"
      ? {
          startedAt: side.timer.startedAt,
          title: sideCategory?.name ?? text.focus,
          color: soft(sideCategory?.color ?? "#f4a988"),
        }
      : null;
  const focusCount = countSessions(today);
  const previousEnd = timer.status === "idle" ? null : lastEndBefore(today, timer.startedAt);
  const nextEvent =
    events
      .filter((e) => !e.allDay && e.start > now && startOfDay(e.start) === startOfDay(now))
      .sort((a, b) => a.start - b.start)[0] ?? null;

  const tabs: { id: View; label: string; icon: ReactNode }[] = [
    { id: "timer", label: text.tabs.timer, icon: <ClockIcon /> },
    { id: "analytics", label: text.tabs.analytics, icon: <ChartIcon /> },
    { id: "settings", label: text.tabs.settings, icon: <SlidersIcon /> },
  ];

  return (
    <div className="shell" data-mode={mode} ref={shell}>
      <header className="topbar">
        <div className="brand">
          <Pip size={40} label="Pip" heat={timer.status !== "idle" ? T.heat(timer, now) : idleFlow ? 0 : idleKind === "focus" ? T.heatFor(plannedMin) : 0} />
          <span>Stint</span>
          {DEMO && <DemoBanner language={settings.language} />}
          <TestTag current={updater.current} />
          <UpdatePill updater={updater} />
        </div>
        <nav className="tabs" aria-label={text.tabs.main}>
          {tabs.map((t) => (
            <button
              key={t.id}
              className={t.id === "settings" ? "tab settings-tab" : "tab"}
              aria-current={view === t.id ? "page" : undefined}
              onClick={() => setView(t.id)}
            >
              {t.icon}
              {t.label}
              {t.id === "timer" && view !== "timer" && (timer.status !== "idle" || side) && <span className="tab-dot" />}
            </button>
          ))}
        </nav>
        {mode === "focus" ? (
          <span className="status-pill focus">
            <span className="dot" />
            {text.sessionOf(focusCount + 1, Math.max(settings.dailyGoal, focusCount + 1))}
          </span>
        ) : mode === "break" ? (
          <span className="status-pill break">{text.onABreak}</span>
        ) : (
          <GoalSprouts done={focusCount} goal={settings.dailyGoal} />
        )}
      </header>

      {notice && (
        <p className="error" role="alert">
          {notice}
        </p>
      )}

      {view === "timer" ? (
        <main className="timer-page">
          <TimerPane
            timer={timer}
            now={now}
            intention={live.intention}
            categoryId={live.categoryId}
            categories={categories}
            idleKind={idleKind}
            plannedMin={plannedMin}
            nextEvent={nextEvent}
            onIntention={(intention) => setLive((l) => ({ ...l, intention }))}
            past={past}
            onPickIntention={(intention, categoryId) => setLive((l) => ({ ...l, intention, categoryId }))}
            onCategory={(categoryId) => setLive((l) => ({ ...l, categoryId }))}
            onIdleKind={chooseKind}
            onPlannedMin={(m) => {
              // Picking a length turns flow off.
              if (idleFlow) void updateSettings({ ...settings, flow: false });
              setPlannedMin(m);
            }}
            flow={settings.flow}
            onFlow={(flow) => {
              // Mid-session the running timer switches; the setting stays the default for the next session.
              if (timer.status !== "idle") {
                const n = Date.now();
                setLive((l) => ({ ...l, timer: flow ? T.toFlow(l.timer, n) : T.toTimer(l.timer, settings.focusMinutes * 60_000, n) }));
              } else if (flow !== settings.flow) void updateSettings({ ...settings, flow });
            }}
            onStart={() => startTimer(idleKind, plannedMin, idleLong, idleFlow)}
            longBreak={timer.status === "idle" ? idleLong : !!live.long}
            focusAction={settings.focusAction}
            breakAction={settings.breakAction}
            onPause={() => setLive((l) => ({ ...l, timer: T.pause(l.timer, Date.now()) }))}
            onResume={() => setLive((l) => ({ ...l, timer: T.resume(l.timer, Date.now()) }))}
            onSetRemaining={setRemaining}
            onAdjust={adjust}
            onMoveStart={(ms) => setLive((l) => ({ ...l, ...moveSessionStart(l.timer, l.done ?? [], ms, Date.now()) }))}
            previousEnd={previousEnd}
            onTakeBreak={takeBreak}
            onFinish={() => finish()}
            onBackToFocus={backToFocus}
            onDiscard={() => {
              setLive((l) => ({ ...l, timer: T.idle, done: [] }));
              setNotice(null);
            }}
            done={live.done ?? []}
            onNextTask={nextTask}
          />
          <SideTracker
            // A new one when a side task starts or ends, so an open start editor doesn't carry over to the next.
            key={side ? "side" : "none"}
            side={side}
            now={now}
            categories={categories}
            past={past}
            onStart={(intention, categoryId) => setLive((l) => ({ ...l, side: { timer: T.startFlow(Date.now()), intention, categoryId } }))}
            onPause={() => setLive((l) => (l.side ? { ...l, side: { ...l.side, timer: T.pause(l.side.timer, Date.now()) } } : l))}
            onResume={() => setLive((l) => (l.side ? { ...l, side: { ...l.side, timer: T.resume(l.side.timer, Date.now()) } } : l))}
            previousEnd={side && side.timer.status !== "idle" ? lastEndBefore(today, side.timer.startedAt) : null}
            onMoveStart={(ms) => setLive((l) => (l.side ? { ...l, side: { ...l.side, timer: T.moveStart(l.side.timer, ms, Date.now()) } } : l))}
            onStop={finishSide}
            onDiscard={() => {
              setLive(({ side: _gone, ...l }) => l);
              setNotice(null);
            }}
            // The side task becomes the main session as it is (start, pauses, flow); nothing is saved.
            onMakeMain={
              timer.status === "idle"
                ? () => setLive((l) => (l.side && l.timer.status === "idle" ? { timer: l.side.timer, intention: l.side.intention, categoryId: l.side.categoryId, done: [] } : l))
                : undefined
            }
          />
          <TodayRibbon
            day={day}
            now={now}
            week={week}
            categories={categories}
            live={[liveBlock, sideBlock].filter((b) => b !== null)}
            // With categories together, a session counts from its start to now, however its tasks divide it.
            running={inProgress(settings.categoriesApart ? live : { ...live, done: [] }, now)}
            apart={settings.categoriesApart}
            events={unconverted(events, week)}
            compact={mode !== "plan"}
            onEvent={timer.status === "idle" ? planFromEvent : undefined}
            onDay={setDay}
            onOpen={setEditing}
            onAdd={() => setEditing(newSession(day))}
          />
        </main>
      ) : view === "analytics" ? (
        <AnalyticsView
          range={range}
          sessions={withLive(rangeData.sessions, live, range, now)}
          previous={withLive(rangeData.previous, live, previousRange(around), now)}
          categories={allCategories}
          apart={settings.categoriesApart}
          onApart={(categoriesApart) => {
            // Not updateSettings, which puts an idle timer's dial back to its usual length.
            const s = { ...settings, categoriesApart };
            setSettings(s);
            void store?.saveSettings(s);
          }}
          now={now}
          events={unconverted(rangeEvents, rangeData.week)}
          onRange={setRange}
          onOpen={setEditing}
          onEvent={setOpenEvent}
          onCountEvent={countEvent}
          onCountEvents={setCounting}
          onAdd={() => setEditing(newSession(range.kind === "day" ? range.from : startOfDay(Date.now())))}
        />
      ) : (
        <main className="settings-page">
          <SettingsView
            settings={settings}
            categories={categories}
            store={store}
            google={google}
            onGoogleChanged={loadGoogle}
            onSettings={updateSettings}
            onCategoriesChanged={reloadCategories}
            updater={updater}
          />
        </main>
      )}

      {view !== "timer" && timer.status !== "idle" && (
        <MiniTimer
          timer={timer}
          now={now}
          kind={timer.kind}
          intention={live.intention}
          category={category}
          onPause={() => setLive((l) => ({ ...l, timer: T.pause(l.timer, Date.now()) }))}
          onResume={() => setLive((l) => ({ ...l, timer: T.resume(l.timer, Date.now()) }))}
          onTakeBreak={takeBreak}
          onAdjust={adjust}
          onFinish={() => finish()}
          onOpenTimer={() => setView("timer")}
        />
      )}

      {pending && (
        <Reflection
          pending={pending}
          categories={categories}
          past={past}
          sessionNumber={countSessions(today.filter((s) => s.startedAt < pending.startedAt && sessionKey(s) !== sessionKey(pending))) + 1}
          dailyGoal={settings.dailyGoal}
          onSave={closeReflection}
          onSkip={closeReflection}
        />
      )}
      {openEvent && (
        <EventCard event={openEvent} now={now} onCount={() => countEvent(openEvent)} onClose={() => setOpenEvent(null)} />
      )}
      {counting && (
        <CountEventsDialog
          events={counting}
          categories={categories}
          categoryId={live.categoryId ?? categories[0]?.id ?? null}
          onAdd={countEvents}
          onClose={() => setCounting(null)}
        />
      )}
      {editing && (
        <SessionDialog
          key={justAdded?.n ?? 0}
          session={editing}
          categories={categories}
          lengths={{ focus: settings.focusMinutes, break: settings.breakMinutes }}
          keepAdding={keepAdding}
          onKeepAdding={setKeepAdding}
          justAdded={justAdded?.text}
          onSave={saveSession}
          onDelete={deleteSession}
          onSplit={splitSession}
          onClose={() => {
            setEditing(null);
            setJustAdded(null);
          }}
        />
      )}
    </div>
  );
}
