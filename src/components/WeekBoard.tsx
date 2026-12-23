import type { CSSProperties } from "react";
import { categoryLook, focusTime, shortDuration, taskOf, type CategoryRow, type Filter, type Picked, type Range } from "../analytics";
import { boardHours, stringsOf, type OnString } from "../beads";
import { addDays, longDay, startOfDay, timeRange, weekDays } from "../dates";
import { eventKey, type CalendarEvent } from "../google";
import { capitalize, formatDate, t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Beads, Dot } from "./Beads";
import { CoffeeIcon } from "./icons";

const MIN = 60_000;

type Props = {
  range: Range;
  now: number;
  /** Every session of the week: they set the hours, and which weekend days show, whatever the filter. */
  sessions: SessionRecord[];
  /** What the filter leaves of them. */
  shown: SessionRecord[];
  rows: CategoryRow[];
  /** The focus time at the top of the page, which a picked task is a share of. */
  total: number;
  /** Focus of an average day, this week and the week before. */
  average: number | null;
  averageBefore: number | null;
  byId: Map<number, Category>;
  filter: Filter;
  events: CalendarEvent[];
  picked: Picked;
  onPick(p: Picked): void;
  onDay(d: number): void;
  onEvent(e: CalendarEvent): void;
};

/** The label over something on a string, on hover or keyboard focus. */
const Tip = ({ name, range }: { name: string; range: string }) => (
  <span className="run-tip">
    <strong>{name}</strong>
    <span>{range}</span>
  </span>
);

/** The week as strings of beads: a row per day, each thing placed by the clock, and what is picked lit up. */
export function WeekBoard({ range, now, sessions, shown, rows, total, average, averageBefore, byId, filter, events, picked, onPick, onDay, onEvent }: Props) {
  const text = t().analytics;
  const today = startOfDay(now);
  const days = weekDays(range.from).map((day) => {
    const next = addDays(day, 1);
    const here = (s: SessionRecord) => startOfDay(s.startedAt) === day;
    const list = shown.filter(here);
    return {
      day,
      list,
      total: focusTime(list.filter((s) => s.kind === "focus")),
      worked: sessions.some((s) => here(s) && s.kind === "focus"),
      // Cut to the day, so an event past midnight shows on both.
      events: events
        .filter((e) => !e.allDay && e.end > day && e.start < next)
        .map((event) => ({ event, start: Math.max(event.start, day), end: Math.min(event.end, next) })),
    };
  });
  const { from, to } = boardHours([...sessions.map((s) => ({ start: s.startedAt, end: s.endedAt })), ...days.flatMap((d) => d.events)]);
  /** How far along the board an hour is, in %. */
  const along = (hour: number) => ((hour - from) / (to - from)) * 100;
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((h) => h % 2 === 0);
  const halves = Array.from({ length: (to - from) * 2 }, (_, i) => from + 0.25 + i / 2);

  const only = filter === "all" ? null : categoryLook(filter, byId).name;
  const session = shown.find((s) => s.id === picked.session);
  const task = rows.flatMap((c) => c.tasks.map((x) => ({ ...x, color: c.color }))).find((x) => x.key === picked.task);
  /** What is lit up, in the words of the foot. */
  const lit = session
    ? {
        name: taskOf(session, byId).name,
        color: session.kind === "break" ? "var(--matcha)" : categoryLook(session.categoryId, byId).color,
        note: [longDay(session.startedAt), timeRange(session.startedAt, session.endedAt), shortDuration(session.focusedMs)].join(", "),
      }
    : task && {
        name: task.name,
        color: task.color,
        note: text.pickedTask(shortDuration(task.ms), task.days, text.nSessions(task.sessions), total ? Math.round((task.ms / total) * 100) : 0, only),
      };

  const run = (x: OnString, day: number) => {
    const left = along((x.start - day) / (60 * MIN));
    const width = along((x.end - day) / (60 * MIN)) - left;
    const style = { left: `${left}%`, width: `${width}%`, "--lane": x.lane };
    const side = `${x.lane > 0 ? " low" : ""}${left >= 52 ? " late" : ""}`;
    if ("event" in x) {
      const e = x.event;
      const when = timeRange(e.start, e.end);
      return (
        <button
          key={eventKey(e)}
          className={`run run-event${side}${lit ? " faded" : ""}`}
          style={{ ...style, "--event": e.color } as CSSProperties}
          aria-label={`${e.title}, ${when}`}
          onClick={() => onEvent(e)}
        >
          {x.end - x.start >= 45 * MIN && <span className="run-name">{e.title}</span>}
          <Tip name={e.title} range={when} />
        </button>
      );
    }
    const s = x.session;
    const isBreak = s.kind === "break";
    const { key, name } = taskOf(s, byId);
    const when = timeRange(s.startedAt, s.endedAt);
    const clock = (s.endedAt - s.startedAt) / MIN;
    const on = session ? s === session : key === picked.task;
    const dim = lit !== undefined && !on;
    const middle = left + width / 2;
    const paint = dim ? "cat dim" : "cat";
    return (
      <button
        key={s.id}
        className={`run${side}${clock < 15 ? " small" : ""}`}
        style={{ ...style, "--bead": Math.min(1, (isBreak ? clock : s.focusedMs / MIN) / 30) } as CSSProperties}
        aria-label={`${name}, ${when}`}
        aria-pressed={on}
        onClick={() => onPick(on ? {} : isBreak ? { session: s.id } : { task: key })}
      >
        <span className="run-ring" aria-hidden="true" />
        {isBreak ? (
          <span className="string pause" aria-hidden="true">
            <span className={`join ${paint}`} />
            <span className={`bead ${paint}`}>{clock >= 15 && <CoffeeIcon />}</span>
          </span>
        ) : (
          <Beads beads={x.beads} full={30} color={categoryLook(s.categoryId, byId).color} dim={dim} />
        )}
        {on && <span className={`run-time${middle < 5 ? " first" : middle > 95 ? " last" : ""}`}>{when}</span>}
        <Tip name={isBreak ? `${name} ${shortDuration(s.focusedMs)}` : name} range={when} />
      </button>
    );
  };

  const best = Math.max(...days.map((d) => d.total));
  const counted = days.filter((d) => d.total > 0).length;
  const which =
    only !== null
      ? text.withCategory(only)
      : now < range.to
        ? text.youFocusedSoFar
        : counted === 5 && !days[5].total && !days[6].total
          ? text.youFocusedNoWeekend
          : text.youFocused;

  return (
    <>
      <div className="board" style={{ "--slots": (to - from) * 2 } as CSSProperties}>
        <div className="board-row board-head" aria-hidden="true">
          <span>{text.oneBead}</span>
          <div className="board-hours">
            {hours.map((h) => (
              <span key={h} style={{ left: `${along(h)}%` }}>
                {String(h % 24).padStart(2, "0")}
              </span>
            ))}
          </div>
        </div>
        {days.map(({ day, list, total: time, worked, events: timed }, i) => {
          if (i > 4 && !worked && timed.length === 0) return null;
          const name = `${capitalize(formatDate(day, { weekday: "long" }))} ${new Date(day).getDate()}`;
          const strings = stringsOf(list, timed);
          const lanes = Math.max(1, ...strings.map((x) => x.lane + 1));
          const nowAlong = along((now - day) / (60 * MIN));
          // The picked times of a lower string hang under it, so a task there needs more room.
          const room = strings.some((x) => x.lane > 0 && "session" in x) ? 40 : 24;
          const free = (h: number) => !strings.some((x) => (x.start - day) / (60 * MIN) < h + 0.25 && (x.end - day) / (60 * MIN) > h - 0.25);
          return (
            <div key={day} className="board-row">
              <button className={day === today ? "day-open today" : "day-open"} title={text.openDay(name)} onClick={() => onDay(day)}>
                <span>
                  {name} {day === today && <span className="today-tag">{t().timer.today}</span>}
                </span>
                {time > 0 ? (
                  <strong className={time === best ? "best" : undefined} title={time === best ? text.bestDay : undefined}>
                    {shortDuration(time)}
                  </strong>
                ) : (
                  <strong className="muted">{day > today ? "–" : "0h"}</strong>
                )}
              </button>
              <div className="board-day">
                <div className="strings" style={{ "--lanes": lanes, "--room": `${room}px` } as CSSProperties}>
                  {hours.map((h) => (
                    <span key={h} className="hour-line" style={{ left: `${along(h)}%` }} />
                  ))}
                  {halves.filter(free).map((h) => (
                    <span key={h} className="empty-half" style={{ left: `${along(h)}%` }} />
                  ))}
                  {day === today && nowAlong >= 0 && nowAlong <= 100 && <span className="board-now" style={{ left: `${nowAlong}%` }} />}
                  {strings.map((x) => run(x, day))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="board-foot">
        <div className="foot-average">
          <span>{text.averageWeek}</span>
          <strong>{average === null ? "–" : shortDuration(average)}</strong>
        </div>
        {lit ? (
          <>
            <div className="foot-note">
              <strong className="foot-lit" title={lit.name}>
                <Dot color={lit.color} />
                <span>{lit.name}</span>
              </strong>
              <span>{lit.note}</span>
            </div>
            <button className="foot-clear" onClick={() => onPick({})}>
              {text.showAllBeads}
            </button>
          </>
        ) : (
          <div className="foot-note">
            <span>
              {average !== null && averageBefore !== null && (
                <>
                  <strong>{shortDuration(averageBefore)}</strong> {text.weekBefore}.{" "}
                </>
              )}
              {average === null ? text.noAverage : text.countsDays(counted, which)}
            </span>
            {average !== null && <span>{text.beadLegend}</span>}
          </div>
        )}
      </div>
    </>
  );
}
