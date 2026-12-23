import type { CSSProperties } from "react";
import { categoryLook, focusTime, shortDuration, taskOf, type Picked, type Range } from "../analytics";
import { boardHours, stringsOf, type OnString } from "../beads";
import { addDays, startOfDay, timeRange, weekDays } from "../dates";
import { eventKey, type CalendarEvent } from "../google";
import { capitalize, formatDate, t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Beads, BoardTip } from "./Beads";
import { CoffeeIcon } from "./icons";

const MIN = 60_000;

type Props = {
  range: Range;
  now: number;
  /** Every session of the week: they set the hours, and which weekend days show, whatever the filter. */
  sessions: SessionRecord[];
  /** What the filter leaves of them. */
  shown: SessionRecord[];
  byId: Map<number, Category>;
  events: CalendarEvent[];
  picked: Picked;
  onPick(p: Picked): void;
  onDay(d: number): void;
  onEvent(e: CalendarEvent): void;
};

/** The week as strings of beads: a row per day, each thing placed by the clock, and what is picked lit up. */
export function WeekBoard({ range, now, sessions, shown, byId, events, picked, onPick, onDay, onEvent }: Props) {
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

  const onePicked = picked.session !== undefined || picked.task !== undefined;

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
          className={`run run-event${side}${onePicked ? " faded" : ""}`}
          style={{ ...style, "--event": e.color } as CSSProperties}
          aria-label={`${e.title}, ${when}`}
          onClick={() => onEvent(e)}
        >
          {x.end - x.start >= 45 * MIN && <span className="run-name">{e.title}</span>}
          <BoardTip name={e.title} detail={when} />
        </button>
      );
    }
    const s = x.session;
    const isBreak = s.kind === "break";
    const { key, name } = taskOf(s, byId);
    const when = timeRange(s.startedAt, s.endedAt);
    const clock = (s.endedAt - s.startedAt) / MIN;
    const on = picked.session !== undefined ? s.id === picked.session : key === picked.task;
    const dim = onePicked && !on;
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
        <span className="pick-ring" aria-hidden="true" />
        {isBreak ? (
          <span className="string pause" aria-hidden="true">
            <span className={`join ${paint}`} />
            <span className={`bead ${paint}`}>{clock >= 15 && <CoffeeIcon />}</span>
          </span>
        ) : (
          <Beads beads={x.beads} full={30} color={categoryLook(s.categoryId, byId).color} dim={dim} />
        )}
        {on && <span className={`run-time${middle < 5 ? " first" : middle > 95 ? " last" : ""}`}>{when}</span>}
        <BoardTip name={isBreak ? `${name} ${shortDuration(s.focusedMs)}` : name} detail={when} />
      </button>
    );
  };

  const best = Math.max(...days.map((d) => d.total));

  return (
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
                  <span key={h} className="empty-slot" style={{ left: `${along(h)}%` }} />
                ))}
                {day === today && nowAlong >= 0 && nowAlong <= 100 && <span className="board-now" style={{ left: `${nowAlong}%` }} />}
                {strings.map((x) => run(x, day))}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
