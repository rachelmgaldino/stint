import { useState } from "react";
import {
  averageDay,
  categoryLook,
  categoryTime,
  computeStats,
  dayTime,
  focusTime,
  focusTotal,
  nextRange,
  percentChange,
  previousRange,
  rangeFor,
  shortDuration,
  switchRange,
  taskOf,
  type Filter,
  type Picked,
  type Range,
  type RangeKind,
} from "../analytics";
import { longDay, startOfDay } from "../dates";
import type { Category, SessionRecord } from "../store";
import { CalendarIcon, ChevronLeft, ChevronRight, CoffeeIcon } from "./icons";
import { countable, type CalendarEvent } from "../google";
import { capitalize, formatDate, locale, t } from "../i18n";
import { tasksSummary } from "../report";
import { Dot } from "./Beads";
import { BoardFoot } from "./BoardFoot";
import { CopyButton, DayAnalytics } from "./DayAnalytics";
import { MonthBoard } from "./MonthBoard";
import { SessionList } from "./SessionList";
import { TimeWent } from "./TimeWent";
import { WeekBoard } from "./WeekBoard";

type Props = {
  range: Range;
  /** Sessions in the range and in the period before it, for the change figures: for a day, the week before. What is in progress is among them. */
  sessions: SessionRecord[];
  previous: SessionRecord[];
  categories: Category[];
  /** Categories count separately in the totals. */
  apart: boolean;
  onApart(v: boolean): void;
  now: number;
  /** Google Calendar events of the week that is open, or of the open day's week, without the ones already made into sessions. */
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

/** "Saturday 17 October", "12 to 18 October" or "October 2026". */
function periodLabel(r: Range): string {
  const text = t().analytics;
  if (r.kind === "day") return longDay(r.from);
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

const monthBefore = (r: Range) => formatDate(previousRange(r).from, { month: "long" });

/** "the week before" or "in October". */
const periodBefore = (r: Range) => (r.kind === "month" ? t().analytics.inMonth(monthBefore(r)) : t().analytics.weekBefore);

/** "from 32h40 the week before", or "43h33 the whole week before" while the period is still going. A day compares with an average one. */
function comparison(r: Range, now: number, before: number, focused: boolean): string {
  const text = t().analytics;
  const time = shortDuration(before);
  if (r.kind === "day") return !before ? "" : now >= r.to && focused ? text.fromAverageDay(time) : text.wasAverageDay(time);
  if (now < r.to) return before ? `${time} ${r.kind === "month" ? text.inWholeMonth(monthBefore(r)) : text.wholeWeekBefore}` : "";
  const when = periodBefore(r);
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

export function AnalyticsView({ range, sessions, previous, categories, apart, onApart, now, events, onRange, onOpen, onEvent, onCountEvent, onCountEvents, onAdd }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Picked>({});
  const text = t().analytics;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const phone = typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches;

  const matches = (f: Filter) => (s: SessionRecord) => f === "all" || (s.kind === "focus" && s.categoryId === f);
  /** What is picked, as far as the list still has it: a filter or an edit can take it away. */
  const pickedIn = (list: SessionRecord[]): Picked => ({
    task: list.some((s) => taskOf(s, byId).key === picked.task) ? picked.task : undefined,
    session: list.some((s) => s.id === picked.session) ? picked.session : undefined,
    day: picked.day,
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

  const all = computeStats(range, sessions, previous, categories, apart);
  const stats = filter === "all" ? all : computeStats(range, shown, previous.filter(matches(filter)), categories, apart);
  // A filtered category keeps its row with no time in the period, so the filter can be seen and turned off.
  const rows =
    filter === "all" || all.categories.some((c) => c.key === filter)
      ? all.categories
      : [...all.categories, { key: filter, ...categoryLook(filter, byId), ms: 0, ratio: 0, change: stats.focusChange, tasks: [] }];
  // Without time in the period a category has no chip and no column, though the week still draws its sessions.
  const spent = rows.filter((c) => c.ms > 0 || c.key === filter);
  // Under a filter the total is the category's time, like its chip.
  const add = (list: SessionRecord[]) => (filter === "all" ? focusTotal : categoryTime)(list, apart);
  const focus = shown.filter((s) => s.kind === "focus");
  const savedFocus = focus.filter((s) => !s.live);
  const focusBefore = previous.filter(matches(filter)).filter((s) => s.kind === "focus");
  const total = add(focus);
  // Categories added up can be more than the time spent focusing; one category's time can't.
  const word = apart && filter === "all" ? text.inTotal : text.inFocus;
  const totalBefore = range.kind === "day" ? averageDay(focusBefore, apart) ?? 0 : add(focusBefore);
  // Without the filtered category a week or a month is down 100%, while a day only says what an average one was.
  const focused = range.kind === "day" ? total > 0 : all.categories.length > 0;
  const over = now >= range.to;
  const dayAhead = range.kind === "day" && range.from > now;
  const toCount = events.filter((e) => countable(e, now));
  const listed = shown.filter(
    (s) => (pick.task === undefined || taskOf(s, byId).key === pick.task) && (pick.day === undefined || startOfDay(s.startedAt) === pick.day),
  );

  const went = (
    <TimeWent
      key={range.from}
      rows={spent}
      kind={range.kind}
      filter={filter}
      picked={pick.task}
      twice={stats.twice}
      apart={apart}
      onPick={(task) => setPicked(pick.task === task ? {} : { task })}
    >
      {range.kind === "day" && savedFocus.length > 0 ? (
        <CopyButton
          title={text.copyTasks}
          text={() => tasksSummary(range.from, computeStats(range, savedFocus, [], categories, apart).categories.flatMap((c) => c.tasks), add(savedFocus))}
        />
      ) : undefined}
    </TimeWent>
  );

  return (
    <main className="analytics">
      <div className="page-head">
        <h1>{periodLabel(range)}</h1>
        <div className="period-nav">
          <label className="apart-switch" title={t().settings.categoriesApartHint}>
            <span className="toggle">
              <input type="checkbox" role="switch" checked={apart} onChange={(e) => onApart(e.target.checked)} />
              <span className="switch" aria-hidden="true" />
            </span>
            {t().settings.categoriesApart}
          </label>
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

      <div className="period-sum">
        <p className="sum-total">
          <span>
            <strong>{dayTime(total, dayAhead)}</strong> {word}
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
                {over && range.kind !== "day" && <Change value={c.change} />}
              </button>
            ))}
          </div>
        )}
        {/* Hidden, not gone, so the page doesn't jump. */}
        <p className="sum-breaks" style={{ visibility: filter === "all" && !dayAhead ? "visible" : "hidden" }}>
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

      {range.kind === "day" ? (
        <DayAnalytics
          day={range.from}
          now={now}
          sessions={shown}
          listed={listed}
          total={sessions.length}
          events={events}
          categories={categories}
          apart={apart}
          byId={byId}
          filter={filter}
          picked={pick}
          onPick={setPicked}
          onOpen={onOpen}
          onEvent={onEvent}
          onCountEvent={onCountEvent}
          onAdd={onAdd}
        >
          {went}
        </DayAnalytics>
      ) : (
        <>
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
                apart={apart}
                byId={byId}
                events={events}
                picked={pick}
                onPick={setPicked}
                onDay={(d) => go(rangeFor("day", d))}
                onEvent={onEvent}
              />
            ) : (
              <MonthBoard
                now={now}
                sessions={sessions}
                shown={shown}
                rows={rows}
                perDay={stats.perDay}
                apart={apart}
                byId={byId}
                picked={pick}
                phone={phone}
                onPick={setPicked}
                onWeek={(d) => go(rangeFor("week", d))}
              />
            )}
            <BoardFoot
              range={range}
              now={now}
              before={periodBefore(range)}
              stats={stats}
              averageBefore={averageDay(focusBefore, apart)}
              shown={shown}
              rows={rows}
              total={total}
              word={word}
              apart={apart}
              byId={byId}
              filter={filter}
              picked={pick}
              onPick={setPicked}
              onDay={(d) => go(rangeFor("day", d))}
            />
          </section>

          <div className="went-row">
            {went}
            <SessionList
              sessions={listed}
              total={sessions.length}
              byId={byId}
              picked={pick.session}
              phone={phone}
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
