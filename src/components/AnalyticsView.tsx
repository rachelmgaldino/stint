import { useState, type CSSProperties } from "react";
import {
  categoryLook,
  compactDuration,
  computeStats,
  focusTime,
  nextRange,
  percentChange,
  previousRange,
  rangeFor,
  shortDuration,
  sum,
  switchRange,
  taskOf,
  type Filter,
  type Range,
  type RangeKind,
} from "../analytics";
import { dayLabel, longDay, startOfDay, timeRange, weekDays } from "../dates";
import type { Category, SessionRecord } from "../store";
import { soft } from "../colors";
import { CalendarIcon, ChevronLeft, ChevronRight, CoffeeIcon } from "./icons";
import { countable, eventKey, eventLanes, type CalendarEvent } from "../google";
import { capitalize, formatDate, locale, t } from "../i18n";
import { Dot } from "./Beads";
import { DayAnalytics } from "./DayAnalytics";
import { SessionList } from "./SessionList";
import { TimeWent } from "./TimeWent";
import { countSessions } from "../tasks";

type Props = {
  range: Range;
  /** Sessions in the range and in the period before it, for the change figures. */
  sessions: SessionRecord[];
  previous: SessionRecord[];
  week: SessionRecord[];
  categories: Category[];
  now: number;
  dailyGoal: number;
  /** Google Calendar events in the range, without the ones already made into sessions. */
  events: CalendarEvent[];
  onRange(r: Range): void;
  onOpen(s: SessionRecord): void;
  onEvent(e: CalendarEvent): void;
  /** Makes a past event into a focus session. */
  onCountEvent(e: CalendarEvent): void;
  /** Opens the picker for counting several past events as focus. */
  onCountEvents(list: CalendarEvent[]): void;
  onAdd(): void;
};

/** What is lit up: a task by its key, a session by its id. A session picked inside a picked task lights up alone. */
type Picked = { task?: string; session?: number };

/** "Today", "Saturday 17 October", "12 to 18 October" or "October 2026". */
function periodLabel(r: Range, now: number): string {
  const text = t().analytics;
  if (r.kind === "day") {
    if (r.from === startOfDay(now)) return text.today;
    return longDay(r.from);
  }
  if (r.kind === "week") {
    const a = new Date(r.from);
    const b = new Date(r.to - 1);
    const month = (d: Date) => formatDate(d.getTime(), { month: "long" });
    return a.getMonth() === b.getMonth()
      ? text.weekSpan(a.getDate(), b.getDate(), month(b))
      : text.weekSpanAcross(a.getDate(), month(a), b.getDate(), month(b));
  }
  return capitalize(formatDate(r.from, { month: "long", year: "numeric" }));
}

/** "from 32h40 the week before", or "43h33 the whole week before" while the period is still going. */
function comparison(r: Range, now: number, before: number, focused: boolean): string {
  const text = t().analytics;
  const month = formatDate(previousRange(r).from, { month: "long" });
  const time = shortDuration(before);
  if (now < r.to) return before ? `${time} ${r.kind === "month" ? text.inWholeMonth(month) : text.wholeWeekBefore}` : "";
  const when = r.kind === "month" ? text.inMonth(month) : text.weekBefore;
  if (!focused) return before ? `${time} ${when}` : "";
  return before ? text.comparedWith(time, when) : text.nothingLogged(when);
}

/** A friendly line about when most of the focus happened. */
function peakLine(focus: SessionRecord[]): string {
  const byPart: SessionRecord[][] = [[], [], []];
  for (const s of focus) {
    const h = new Date(s.startedAt).getHours();
    byPart[h < 12 ? 0 : h < 17 ? 1 : 2].push(s);
  }
  const parts = byPart.map((list) => focusTime(list));
  if (!parts.some((v) => v > 0)) return t().analytics.nothingYet;
  return t().analytics.peak[parts.indexOf(Math.max(...parts))];
}

/** Each day of the week as a column, with its focus sessions placed by time of day. */
function WhenChart({
  days,
  sessions,
  events,
  selected,
  now,
  goal,
  categoryColor,
  onDay,
  onOpen,
  onEvent,
}: {
  days: number[];
  sessions: SessionRecord[];
  /** Calendar events, drawn beside the sessions with a dashed edge. */
  events: CalendarEvent[];
  selected: number | null;
  now: number;
  /** Focus sessions per day; each column gets a dot per session towards it. */
  goal: number;
  /** The session's category colour as picked, not softened: blocks tint and outline with it. */
  categoryColor(s: SessionRecord): string;
  onDay(d: number): void;
  onOpen(s: SessionRecord): void;
  onEvent(e: CalendarEvent): void;
}) {
  const focus = sessions.filter((s) => s.kind === "focus");
  const hourOf = (ms: number) => (ms - startOfDay(ms)) / 3_600_000;
  // Each timed event, cut to the day it falls on, so one past midnight shows on both.
  const timed = days.flatMap((d) =>
    events
      .filter((e) => !e.allDay && e.end > d && e.start < d + 86_400_000)
      .map((e) => ({ e, day: d, start: Math.max(e.start, d), end: Math.min(e.end, d + 86_400_000) })),
  );
  const spans = [
    ...focus.map((s) => ({ start: s.startedAt, end: s.endedAt })),
    ...timed.map((x) => ({ start: x.start, end: x.end })),
  ];
  const from = Math.max(0, Math.min(8, ...spans.map((s) => Math.floor(hourOf(s.start)))));
  const to = Math.min(24, Math.max(20, ...spans.map((s) => Math.ceil(hourOf(s.start) + (s.end - s.start) / 3_600_000))));
  const span = to - from;
  const step = span > 12 ? 4 : 3;
  const labels = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => from + i * step);
  const today = startOfDay(now);
  const totals = days.map((d) => focusTime(focus.filter((s) => startOfDay(s.startedAt) === d)));
  const best = Math.max(...totals) > 0 ? days[totals.indexOf(Math.max(...totals))] : null;

  return (
    <div className="when-chart">
      <div className="when-hours" aria-hidden="true">
        {labels.map((h) => (
          <span key={h} style={{ top: `${((h - from) / span) * 100}%` }}>
            {String(h % 24).padStart(2, "0")}
          </span>
        ))}
      </div>
      <div className="when-days">
        {days.map((d) => {
          const list = focus.filter((s) => startOfDay(s.startedAt) === d);
          const total = focusTime(list);
          const date = new Date(d);
          return (
            <div key={d} className="when-day">
              <button
                className={d === selected ? "when-head selected" : d === today ? "when-head today" : "when-head"}
                onClick={() => onDay(d)}
                aria-pressed={d === selected}
              >
                <span className="t-long">{capitalize(formatDate(d, { weekday: "short" }))}</span>
                <span className="t-short">{capitalize(formatDate(d, { weekday: "narrow" }))}</span> {date.getDate()}
              </button>
              <div className="when-col">
                {eventLanes([
                  ...list.map((x) => ({ start: x.startedAt, end: x.endedAt, session: x })),
                  ...timed.filter((x) => x.day === d).map((x) => ({ start: x.start, end: x.end, event: x.e })),
                ]).map(({ event: item, lane, lanes }) => {
                  const top = ((hourOf(item.start) - from) / span) * 100;
                  const height = ((item.end - item.start) / 3_600_000 / span) * 100;
                  const place = { top: `${top}%`, height: `max(8px, ${height}%)`, "--lane": lane, "--lanes": lanes } as CSSProperties;
                  // Sessions leave a 1px gap above and below, so back-to-back ones read as separate blocks.
                  const block = { ...place, top: `calc(${top}% + 1px)`, height: `max(6px, calc(${height}% - 2px))` } as CSSProperties;
                  if ("event" in item) {
                    const e = item.event;
                    const label = `${e.title}, ${timeRange(e.start, e.end)}`;
                    return (
                      <button
                        key={eventKey(e)}
                        className="when-event"
                        style={{ ...place, "--event": e.color } as CSSProperties}
                        onClick={() => onEvent(e)}
                        title={t().events.hint(label)}
                        aria-label={label}
                      >
                        <span>{e.title}</span>
                      </button>
                    );
                  }
                  const s = item.session;
                  return (
                    <button
                      key={s.id}
                      className="when-block"
                      style={{ ...block, "--cat": categoryColor(s) } as CSSProperties}
                      onClick={() => onOpen(s)}
                      title={`${s.intention || t().focus}, ${timeRange(s.startedAt, s.endedAt)}`}
                      aria-label={`${s.intention || t().focus}, ${timeRange(s.startedAt, s.endedAt)}`}
                    />
                  );
                })}
              </div>
              <div className={d === best ? "when-total best" : "when-total"} title={d === best ? t().analytics.bestDay : undefined}>
                {total ? (
                  <>
                    <span className="t-long">{compactDuration(total)}</span>
                    <span className="t-short">{shortDuration(total)}</span>
                  </>
                ) : (
                  "–"
                )}
              </div>
              <div className="when-goal" aria-hidden="true">
                {Array.from({ length: Math.max(goal, countSessions(list)) }, (_, i) => (
                  <span key={i} className={i < countSessions(list) ? "on" : ""} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="change muted">–</span>;
  const rounded = Math.round(value);
  const arrow = rounded > 0 ? "↑" : rounded < 0 ? "↓" : "→";
  return (
    <span className="change">
      {rounded > 0 ? "+" : rounded < 0 ? "−" : ""}
      {Math.abs(rounded)}% {arrow}
    </span>
  );
}

function DayChart({ perDay, kind, color }: { perDay: { day: number; ms: number }[]; kind: RangeKind; color: string }) {
  const max = Math.max(...perDay.map((d) => d.ms), 60 * 60_000);
  // Gridlines every hour, or every 2 hours when the tallest day is long.
  const step = max > 6 * 3_600_000 ? 2 * 3_600_000 : 3_600_000;
  const lines = Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step);
  return (
    <div className="day-chart-wrap">
      <div className="day-chart" role="img" aria-label={t().analytics.perDayChart}>
        {lines.map((v) => (
          <div key={v} className="grid-line" style={{ bottom: `${(v / max) * 100}%` }}>
            <span>{v / 3_600_000}h</span>
          </div>
        ))}
        <div className={kind === "month" ? "bars dense" : "bars"}>
          {perDay.map((d) => {
            const date = new Date(d.day);
            const label =
              kind === "week" ? capitalize(formatDate(d.day, { weekday: "short" })) : String(date.getDate());
            return (
              <div key={d.day} className="bar-slot" tabIndex={0} aria-label={`${dayLabel(d.day)}: ${compactDuration(d.ms)}`}>
                <div className="bar" style={{ height: `${(d.ms / max) * 100}%`, background: color }} />
                <div className="bar-tip">
                  {dayLabel(d.day)}
                  <strong>{compactDuration(d.ms)}</strong>
                </div>
                <span className={kind === "month" && date.getDate() % 5 !== 1 ? "bar-label faint" : "bar-label"}>
                  {label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function AnalyticsView({ range, sessions, previous, week, categories, now, dailyGoal, events, onRange, onOpen, onEvent, onCountEvent, onCountEvents, onAdd }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Picked>({});
  const text = t().analytics;
  const byId = new Map(categories.map((c) => [c.id, c]));

  const matches = (f: Filter) => (s: SessionRecord) => f === "all" || (s.kind === "focus" && s.categoryId === f);
  /** What is picked, as far as the list still has it: a filter or an edit can take it away. */
  const pickedIn = (list: SessionRecord[]): Picked => ({
    task: list.some((s) => taskOf(s, byId).key === picked.task) ? picked.task : undefined,
    session: list.some((s) => s.id === picked.session) ? picked.session : undefined,
  });
  const shown = sessions.filter(matches(filter));
  const pick = pickedIn(shown);
  const choose = (f: Filter) => {
    setFilter(f);
    setPicked(pickedIn(sessions.filter(matches(f))));
  };
  const go = (r: Range) => {
    setPicked({});
    onRange(r);
  };

  const all = computeStats(range, sessions, previous, categories, now);
  const stats = filter === "all" ? all : computeStats(range, shown, previous.filter(matches(filter)), categories, now);
  // A filtered category keeps its row with no time in the period, so the filter can be seen and turned off.
  const rows =
    filter === "all" || all.categories.some((c) => c.key === filter)
      ? all.categories
      : [...all.categories, { key: filter, ...categoryLook(filter, byId), ms: 0, ratio: 0, change: stats.focusChange, tasks: [] }];
  // Under a filter the total adds every session up, like the category's chip.
  const totalOf = (list: SessionRecord[]) => (filter === "all" ? focusTime : sum)(list.filter((s) => s.kind === "focus"));
  const total = totalOf(shown);
  const totalBefore = totalOf(previous.filter(matches(filter)));
  const focused = all.categories.length > 0;
  const over = now >= range.to;
  const toCount = events.filter((e) => countable(e, now));

  return (
    <main className={`analytics ${range.kind}-range`}>
      <div className="page-head">
        <h1>{periodLabel(range, now)}</h1>
        <div className="period-nav">
          <button
            className="round-button today-button"
            disabled={range.anchor === startOfDay(now)}
            onClick={() => go(rangeFor(range.kind, now))}
          >
            {text.today}
          </button>
          <button className="round-button" aria-label={text.previous} onClick={() => go(previousRange(range, now))}>
            <ChevronLeft />
          </button>
          <div className="segmented dark" role="group" aria-label={text.range}>
            {(["day", "week", "month"] as RangeKind[]).map((k) => (
              <button
                key={k}
                aria-pressed={range.kind === k}
                onClick={() => go(switchRange(range, k))}
              >
                {text.kinds[k]}
              </button>
            ))}
          </div>
          <button className="round-button" aria-label={text.next} onClick={() => go(nextRange(range, now))}>
            <ChevronRight />
          </button>
        </div>
      </div>

      {range.kind === "day" ? (
        <DayAnalytics
          day={range.from}
          sessions={shown}
          week={week.filter(matches(filter))}
          stats={stats}
          categories={categories}
          now={now}
          dailyGoal={dailyGoal}
          events={events}
          onDay={(d) => go(rangeFor("day", d))}
          onOpen={onOpen}
          onEvent={onEvent}
          onCountEvent={onCountEvent}
          onAdd={onAdd}
        />
      ) : (
      <>
      <div className="period-sum">
        <p className="sum-total">
          <span>
            <strong>{total ? shortDuration(total) : "0h"}</strong> {text.inFocus}
          </span>
          <span className="muted">
            {over && focused && totalBefore > 0 && <Change value={percentChange(total, totalBefore)} />}{" "}
            {comparison(range, now, totalBefore, focused)}
          </span>
        </p>
        {(rows.length > 1 || filter !== "all") && (
          <div className="chips" role="group" aria-label={text.filter}>
            <button className="chip" aria-pressed={filter === "all"} onClick={() => choose("all")}>
              {text.all}
            </button>
            {rows.map((c) => (
              <button key={c.key} className="chip" aria-pressed={filter === c.key} onClick={() => choose(c.key)}>
                <Dot color={c.color} />
                {c.name}
                <strong>{shortDuration(c.ms)}</strong>
                {over && <Change value={c.change} />}
              </button>
            ))}
          </div>
        )}
        {/* Hidden, not gone, under a filter, so the page doesn't jump. */}
        <p className="sum-breaks" style={{ visibility: filter === "all" ? "visible" : "hidden" }}>
          <CoffeeIcon />
          {all.focusPerBreak === null ? (
            text.noBreaks
          ) : (
            <>
              <span>
                <strong>{shortDuration(all.totalBreak)}</strong> {text.ofBreaks}
              </span>
              <span className="muted">
                {text.focusPerBreak(all.focusPerBreak.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }))}
              </span>
            </>
          )}
        </p>
      </div>

      <section className="card when-card" aria-label={text.whenYouFocused}>
        <div className="card-head">
          <h2>
            {text.whenYouFocused}
            <span className="muted small strong">{peakLine(shown.filter((s) => s.kind === "focus"))}</span>
          </h2>
          {toCount.length > 0 && (
            <button className="chip-button count-events" onClick={() => onCountEvents(toCount)}>
              <CalendarIcon />
              {t().events.countEvents}
            </button>
          )}
        </div>
        {range.kind === "week" ? (
          <WhenChart
            days={weekDays(range.from)}
            sessions={shown}
            events={events}
            selected={null}
            now={now}
            goal={dailyGoal}
            categoryColor={(s) => (s.categoryId !== null && byId.get(s.categoryId)?.color) || "#f4a988"}
            onDay={(d) => go(rangeFor("day", d))}
            onOpen={onOpen}
            onEvent={onEvent}
          />
        ) : (
          <DayChart
            perDay={stats.perDay}
            kind={range.kind}
            color={filter === "all" ? soft("#a7aeec") : categoryLook(filter, byId).color}
          />
        )}
      </section>

      <div className="went-row">
        <TimeWent
          key={range.from}
          rows={rows}
          kind={range.kind}
          filter={filter}
          picked={pick.task}
          twice={filter === "all" ? all.twice : 0}
          onPick={(task) => setPicked(pick.task === task ? {} : { task })}
        />
        <SessionList
          sessions={pick.task ? shown.filter((s) => taskOf(s, byId).key === pick.task) : shown}
          total={sessions.length}
          byId={byId}
          picked={pick.session}
          onPick={(session) => setPicked({ ...pick, session: pick.session === session ? undefined : session })}
          onOpen={onOpen}
          onAdd={onAdd}
        />
      </div>
      </>
      )}
    </main>
  );
}
