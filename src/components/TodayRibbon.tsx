import type { CSSProperties } from "react";
import type { Category, SessionRecord } from "../store";
import { addDays, clockTime, dayLabel, startOfDay, timeRange, weekDays } from "../dates";
import { formatDuration } from "../timer";
import { eventLanes, type CalendarEvent } from "../google";
import { addsUp, focusTotal, withOverlaps } from "../analytics";
import { soft } from "../colors";
import { PlusIcon } from "./icons";
import { formatDate, t } from "../i18n";

const HOUR = 3_600_000;

/** A session in progress (the main timer's or the side task's), drawn on the ribbon as it grows. */
export type LiveBlock = { startedAt: number; title: string; color: string };

type Props = {
  day: number;
  now: number;
  week: SessionRecord[];
  categories: Category[];
  live: LiveBlock[];
  /** The same sessions as records, for the totals: one per task with categories apart, one per session without. */
  running: SessionRecord[];
  /** Categories count separately in the totals. */
  apart: boolean;
  /** Google Calendar events for this day. */
  events: CalendarEvent[];
  /** A slim bar without hours or the week, shown during a session; events sit inside the track. */
  compact?: boolean;
  /** Set up a session from an event; absent while a timer runs. */
  onEvent?(e: CalendarEvent): void;
  onDay(day: number): void;
  onOpen(s: SessionRecord): void;
  onAdd(): void;
};

/** The day as a horizontal ribbon, from 08 to 20 or wider. */
export function TodayRibbon({ day, now, week, categories, live, running, apart, events, compact, onEvent, onDay, onOpen, onAdd }: Props) {
  const today = startOfDay(now);
  const isToday = day === today;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const text = t();
  const sessions = week.filter((s) => startOfDay(s.startedAt) === day).sort((a, b) => a.startedAt - b.startedAt);
  const shownLive = isToday ? live : [];
  // The sessions in progress count toward today before they're saved, whatever day they started on.
  const shownRunning = isToday ? running : [];
  const totalOf = (list: SessionRecord[]) => focusTotal(list.filter((s) => s.kind === "focus"), apart);
  const counted = [...sessions, ...shownRunning].filter((s) => s.kind === "focus");
  const dayTotal = totalOf(counted);
  const timed = eventLanes(events.filter((e) => !e.allDay && e.end > day && e.start < addDays(day, 1)));

  // Hours shown: 08 to 20, widened to fit everything on the day and, today, the current time, in steps of two.
  const hoursOf = (ms: number) => Math.min(24, Math.max(0, (ms - day) / HOUR));
  const marks = [
    ...sessions.flatMap((s) => [hoursOf(s.startedAt), hoursOf(s.endedAt)]),
    ...timed.flatMap(({ event: e }) => [hoursOf(e.start), hoursOf(e.end)]),
    ...shownLive.map((l) => hoursOf(l.startedAt)),
    ...(isToday ? [hoursOf(now)] : []),
  ];
  let from = Math.min(8, ...marks.map((h) => Math.floor(h / 2) * 2));
  let to = Math.max(20, ...marks.map((h) => Math.ceil(h / 2) * 2));
  from = Math.max(0, from);
  to = Math.min(24, to);
  const span = to - from;
  const pos = (ms: number) => ((hoursOf(ms) - from) / span) * 100;
  const place = (start: number, end: number): CSSProperties => {
    const left = pos(start);
    return { left: `${left}%`, width: `max(4px, calc(${Math.max(0, pos(end) - left)}% - 2px))` };
  };
  const labels = Array.from({ length: span / 2 + 1 }, (_, i) => from + i * 2);

  const colorOf = (s: SessionRecord) =>
    s.kind === "break" ? "var(--matcha)" : soft((s.categoryId !== null && byId.get(s.categoryId)?.color) || "#f4a988");
  const titleOf = (s: SessionRecord) =>
    s.kind === "break" ? text.break : (s.categoryId !== null && byId.get(s.categoryId)?.name) || text.focus;

  const eventChips = timed.map(({ event: e, lane, lanes }) => {
    const label = `${e.title}, ${timeRange(e.start, e.end)}`;
    return (
      <button
        key={`${e.calendarId}/${e.id}`}
        className="ribbon-event"
        style={{ ...place(e.start, e.end), "--lane": lane, "--lanes": lanes, "--event": e.color } as CSSProperties}
        disabled={!onEvent}
        onClick={() => onEvent?.(e)}
        title={onEvent ? text.ribbon.eventHint(label) : label}
        aria-label={label}
      />
    );
  });

  const bars = withOverlaps([
    // Cut at midnight like the ribbon, so the shared part is a fraction of the bar as drawn.
    ...sessions.map((s) => ({ start: s.startedAt, end: Math.min(s.endedAt, addDays(day, 1)), color: colorOf(s), session: s })),
    ...shownLive.map((l) => ({ start: l.startedAt, end: now, color: l.color, live: l })),
  ]);

  const segments = (
    <>
      {bars.map(({ bar, under, shared }) => {
        const style = { ...place(bar.start, bar.end), "--seg": bar.color, "--under": under?.color, "--shared": shared } as CSSProperties;
        if ("live" in bar) {
          const l = bar.live;
          return (
            <div
              key={`live${l.startedAt}`}
              className="ribbon-seg live"
              style={style}
              title={text.ribbon.since(l.title, clockTime(l.startedAt))}
            />
          );
        }
        const s = bar.session;
        return (
          <button
            key={s.id}
            className="ribbon-seg"
            style={style}
            onClick={() => onOpen(s)}
            title={`${titleOf(s)}${s.intention ? `: ${s.intention}` : ""}, ${timeRange(s.startedAt, s.endedAt)}`}
            aria-label={`${titleOf(s)}${s.intention ? `: ${s.intention}` : ""}, ${timeRange(s.startedAt, s.endedAt)}`}
          />
        );
      })}
      {isToday && <i className="ribbon-now" style={{ left: `${pos(now)}%` }} />}
    </>
  );

  if (compact) {
    return (
      <section className="ribbon compact" aria-label={text.ribbon.today}>
        <span className="ribbon-title">{text.ribbon.today}</span>
        <div className="ribbon-track">
          {/* Events sit under the sessions, so a session over a meeting covers it. */}
          {eventChips}
          {segments}
        </div>
        <span className="ribbon-total">{formatDuration(dayTotal)}</span>
      </section>
    );
  }

  const days = weekDays(day);
  const totals = days.map((d) => totalOf([...week.filter((s) => startOfDay(s.startedAt) === d), ...(d === today ? shownRunning : [])]));
  const most = Math.max(...totals, 1);

  return (
    <section className="ribbon" aria-label={text.ribbon.day}>
      <div className="ribbon-main">
        <div className="ribbon-head">
          <h2>
            {isToday ? text.ribbon.today : dayLabel(day)}
            <span className="ribbon-sum">{addsUp(counted, apart) ? `${formatDuration(dayTotal)} ${text.analytics.inTotal}` : text.ribbon.focused(formatDuration(dayTotal))}</span>
          </h2>
          <div className="ribbon-tools">
            {!isToday && (
              <button className="chip-button" onClick={() => onDay(today)}>
                {text.ribbon.backToToday}
              </button>
            )}
            <button className="add-button" aria-label={text.ribbon.addSession} title={text.ribbon.addSession} onClick={onAdd}>
              <PlusIcon />
            </button>
          </div>
        </div>
        <div className="ribbon-body">
          <div className="ribbon-events">{eventChips}</div>
          <div className="ribbon-track">{segments}</div>
          <div className="ribbon-hours" aria-hidden="true">
            {labels.map((h) => (
              <span key={h}>{String(h % 24).padStart(2, "0")}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="ribbon-week">
        <span className="ribbon-week-title">{text.ribbon.thisWeek}</span>
        <div className="week-bars">
          {days.map((d, i) => {
            const label = `${dayLabel(d)}: ${totals[i] ? formatDuration(totals[i]) : text.ribbon.noFocus}`;
            return (
              <button
                key={d}
                className={d === day ? "week-bar selected" : "week-bar"}
                aria-label={label}
                aria-pressed={d === day}
                title={label}
                onClick={() => onDay(d)}
              >
                <span
                  className={d === today ? "bar today" : totals[i] ? "bar" : "bar empty"}
                  style={{ height: Math.max(6, Math.round((totals[i] / most) * 50)) }}
                />
                <span className="dow">{formatDate(d, { weekday: "narrow" }).toUpperCase()}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

