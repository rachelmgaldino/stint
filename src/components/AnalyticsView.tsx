import { useState } from "react";
import {
  averageDay,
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
  type Picked,
  type Range,
  type RangeKind,
} from "../analytics";
import { dayLabel, longDay, startOfDay } from "../dates";
import type { Category, SessionRecord } from "../store";
import { soft } from "../colors";
import { CalendarIcon, ChevronLeft, ChevronRight, CoffeeIcon } from "./icons";
import { countable, type CalendarEvent } from "../google";
import { capitalize, formatDate, locale, t } from "../i18n";
import { Dot } from "./Beads";
import { DayAnalytics } from "./DayAnalytics";
import { SessionList } from "./SessionList";
import { TimeWent } from "./TimeWent";
import { WeekBoard } from "./WeekBoard";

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
  // Without time in the period a category has no chip and no column, though the week still draws its sessions.
  const spent = rows.filter((c) => c.ms > 0 || c.key === filter);
  // Under a filter the total adds every session up, like the category's chip.
  const add = filter === "all" ? focusTime : sum;
  const focus = shown.filter((s) => s.kind === "focus");
  const focusBefore = previous.filter(matches(filter)).filter((s) => s.kind === "focus");
  const total = add(focus);
  const totalBefore = add(focusBefore);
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
        {(spent.length > 1 || filter !== "all") && (
          <div className="chips" role="group" aria-label={text.filter}>
            <button className="chip" aria-pressed={filter === "all"} onClick={() => choose("all")}>
              {text.all}
            </button>
            {spent.map((c) => (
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
            <span className="muted small strong">{peakLine(focus)}</span>
          </h2>
          {toCount.length > 0 && (
            <button className="chip-button count-events" onClick={() => onCountEvents(toCount)}>
              <CalendarIcon />
              {t().events.countEvents}
            </button>
          )}
        </div>
        {range.kind === "week" ? (
          <WeekBoard
            range={range}
            now={now}
            sessions={sessions}
            shown={shown}
            rows={rows}
            total={total}
            average={stats.average}
            averageBefore={averageDay(focusBefore)}
            byId={byId}
            filter={filter}
            events={events}
            picked={pick}
            onPick={setPicked}
            onDay={(d) => go(rangeFor("day", d))}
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
          rows={spent}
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
