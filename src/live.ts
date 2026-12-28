import type { Range } from "./analytics";
import type { SessionRecord } from "./store";
import { taskRecords, type DoneTask } from "./tasks";
import * as T from "./timer";

// The running timer and what it's for, kept in localStorage so a restart of
// the app doesn't lose a session in progress.
// `long` marks a break that is a long one. `done` holds the tasks finished
// earlier in the running focus session with Next task; `intention` is the one now.
// `side` is the side task running beside the main timer, if any.
export type Live = { timer: T.Timer; intention: string; categoryId: number | null; long?: boolean; done?: DoneTask[]; side?: Side };

/** A second task timed in flow beside the main timer: no alarms, breaks or reflection. */
export type Side = { timer: T.Timer; intention: string; categoryId: number | null };

/** What is in progress, as it would be saved `now`: the side task and each task of the running session. */
export function inProgress(live: Live, now: number): SessionRecord[] {
  /** What a timer has so far, with ids no saved record has, counting down from `id`. */
  const records = ({ timer, intention, categoryId }: Side, done: DoneTask[], id: number): SessionRecord[] => {
    if (timer.status === "idle") return [];
    const { kind, startedAt, plannedMs } = timer;
    // The app's clock ticks a few times a second, so a timer that just started can be ahead of it.
    const endedAt = Math.max(now, startedAt);
    const task = kind === "focus" ? { intention: intention.trim(), categoryId } : { intention: "", categoryId: null };
    const record = { kind, ...task, startedAt, endedAt, plannedMs, focusedMs: T.elapsed(timer, endedAt), reflection: "", rating: 0 };
    return taskRecords(record, done).map((r, i, all) => ({ ...r, id: id - i, live: i < all.length - 1 ? "ended" : "running" }));
  };
  return [...(live.side ? records(live.side, [], -1) : []), ...records(live, live.done ?? [], -2)];
}

/** A period's saved sessions with what is in progress, newest first. */
export function withLive(saved: SessionRecord[], live: Live, range: Range, now: number): SessionRecord[] {
  return [...inProgress(live, now).filter((s) => s.startedAt >= range.from && s.startedAt < range.to), ...saved].sort((a, b) => b.startedAt - a.startedAt);
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isNumber = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const isCategoryId = (x: unknown) => x === null || isNumber(x);

function isTimer(t: unknown): t is T.Timer {
  if (!isObject(t)) return false;
  if (t.status === "idle") return true;
  const own = t.status === "running" ? [t.endsAt] : t.status === "paused" ? [t.remainingMs, t.pausedAt] : null;
  return (
    own !== null &&
    (t.kind === "focus" || t.kind === "break") &&
    [...own, t.startedAt, t.plannedMs, t.pausedMs].every(isNumber) &&
    (t.flow === undefined || typeof t.flow === "boolean")
  );
}

const isDoneTask = (d: unknown): d is DoneTask =>
  isObject(d) && typeof d.intention === "string" && isCategoryId(d.categoryId) && isNumber(d.endedAt) && isNumber(d.focusedMs);

// A side task is only saved while it runs, so its timer is never idle.
const isSide = (s: unknown): s is Side =>
  isObject(s) && isTimer(s.timer) && s.timer.status !== "idle" && typeof s.intention === "string" && isCategoryId(s.categoryId);

/** True for a saved `Live` the app can run with, false for a damaged or hand-edited one. */
export function isLive(l: unknown): l is Live {
  return (
    isObject(l) &&
    isTimer(l.timer) &&
    typeof l.intention === "string" &&
    isCategoryId(l.categoryId) &&
    (l.long === undefined || typeof l.long === "boolean") &&
    (l.done === undefined || (Array.isArray(l.done) && l.done.every(isDoneTask))) &&
    (l.side === undefined || isSide(l.side))
  );
}
