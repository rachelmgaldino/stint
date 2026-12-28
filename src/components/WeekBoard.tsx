import type { CSSProperties } from "react";
import { categoryLook, dayTime, focusTotal, shortDuration, taskOf, timesOf, type Picked, type Range } from "../analytics";
import { boardHours, eventsOn, stringsOf, toneOf, type OnString, type Paint } from "../beads";
import { tone } from "../colors";
import { startOfDay, timeRange, weekDays } from "../dates";
import { eventKey, type CalendarEvent } from "../google";
import { capitalize, formatDate, t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Beads, BoardTip, LiveDot } from "./Beads";
import { CoffeeIcon } from "./icons";

const MIN = 60_000;

type Props = {
  range: Range;
  now: number;
  /** Every session of the week: they set the hours, and which weekend days show, whatever the filter. */
  sessions: SessionRecord[];
  /** What the filter leaves of them. */
  shown: SessionRecord[];
  /** Categories count separately in the totals. */
  apart: boolean;
  byId: Map<number, Category>;
  events: CalendarEvent[];
  picked: Picked;
  onPick(p: Picked): void;
  onDay(d: number): void;
  onEvent(e: CalendarEvent): void;
};

/** The week as strings of beads: a row per day, each thing placed by the clock, striped where it runs beside another, and what is picked lit up. */
export function WeekBoard({ range, now, sessions, shown, apart, byId, events, picked, onPick, onDay, onEvent }: Props) {
  const text = t().analytics;
  const today = startOfDay(now);
  const days = weekDays(range.from).map((day) => {
    const here = (s: SessionRecord) => startOfDay(s.startedAt) === day;
    const list = shown.filter(here);
    return {
      day,
      list,
      total: focusTotal(list.filter((s) => s.kind === "focus"), apart),
      worked: sessions.some((s) => here(s) && s.kind === "focus"),
      events: eventsOn(day, events),
    };
  });
  const { from, to } = boardHours([...sessions.map((s) => ({ start: s.startedAt, end: s.endedAt })), ...days.flatMap((d) => d.events)]);
  /** How far along the board an hour is, in %. */
  const along = (hour: number) => ((hour - from) / (to - from)) * 100;
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((h) => h % 2 === 0);
  const halves = Array.from({ length: (to - from) * 2 }, (_, i) => from + 0.25 + i / 2);

  const onePicked = picked.session !== undefined || picked.task !== undefined;
  const isPicked = (s: SessionRecord) => (picked.session !== undefined ? s.id === picked.session : taskOf(s, byId).key === picked.task);

  const run = (x: OnString, day: number) => {
    const at = (ms: number) => along((ms - day) / (60 * MIN));
    const left = at(x.start);
    const style = { left: `${left}%`, width: `${at(x.end) - left}%` };
    /** Some minutes' place in the button, by the width of the board: % of a short one is too coarse for a long string. */
    const place = (p: { start: number; end: number }) => ({ left: `${at(p.start) - left}cqw`, width: `${at(p.end) - at(p.start)}cqw` });
    const late = left >= 52 ? " late" : "";
    const bands = (
      <span>
        {x.bands.map(({ nth, of, ...p }) => (
          <span
            key={p.start}
            className={`run-band${nth === 0 ? " top" : ""}${nth === of - 1 ? " bottom" : ""}`}
            style={{ ...place(p), top: `${(nth / of) * 100}%`, height: `${100 / of}%` }}
          />
        ))}
      </span>
    );
    if ("event" in x) {
      const e = x.event;
      const when = timeRange(e.start, e.end);
      return (
        <button
          key={eventKey(e)}
          className={`run run-event${late}${onePicked ? " faded" : ""}`}
          style={{ ...style, "--event": e.color } as CSSProperties}
          aria-label={`${e.title}, ${when}`}
          onClick={() => onEvent(e)}
        >
          <span className={x.beside ? "event-box beside" : "event-box"} />
          {x.name && (
            <span className="run-name" style={place(x.name)}>
              {e.title}
            </span>
          )}
          {bands}
          <BoardTip name={e.title} detail={when} />
        </button>
      );
    }
    const s = x.session;
    const isBreak = s.kind === "break";
    const { key, name } = taskOf(s, byId);
    const when = timesOf(s);
    const on = isPicked(s);
    const dim = onePicked && !on;
    const middle = at((x.start + x.end) / 2);
    const cat = dim ? "cat dim" : "cat";
    const largest = Math.max(...x.paint.flatMap((p) => p.string.beads));

    const draw = ({ start, end, on: among, string }: Paint) => {
      const nth = among.indexOf(s);
      const color = isBreak ? "var(--matcha)" : tone(categoryLook(s.categoryId, byId).color, toneOf(s, among, isPicked));
      /** How much to cut off an end of the string. Its own ends stay whole, as a small bead is wider than its minutes. */
      const cut = (ms: number) => (ms > 0 ? `${(ms / (string.end - string.start)) * 100}%` : "-5px");
      // A fill starts a little early where it takes over from another one, so no seam shows between them.
      const paintStart = nth === 0 && start > string.start ? start - 0.4 * MIN : start;
      const clipPath = `inset(-5px ${cut(string.end - end)} -5px ${cut(paintStart - string.start)})`;
      return (
        <span
          key={start}
          className={nth > 0 ? "paint stripes" : "paint"}
          style={{ ...place(string), clipPath, "--nth": nth, "--of": among.length } as CSSProperties}
        >
          {isBreak && nth === 0 ? (
            <span className="string pause" style={{ "--bead": Math.min(1, string.beads[0] / 30) } as CSSProperties} aria-hidden="true">
              <span className={`join ${cat}`} />
              <span className={`bead ${cat}`}>{string.beads[0] >= 15 && <CoffeeIcon />}</span>
            </span>
          ) : (
            <Beads beads={string.beads} full={30} color={color} dim={dim} />
          )}
        </span>
      );
    };

    return (
      <button
        key={s.id}
        className={`run${isBreak ? " run-break" : ""}${late}${x.end - x.start < 15 * MIN ? " small" : ""}`}
        style={{ ...style, "--bead": Math.min(1, largest / 30) } as CSSProperties}
        aria-label={`${name}, ${when}`}
        aria-pressed={on}
        onClick={() => onPick(on ? {} : isBreak ? { session: s.id } : { task: key })}
      >
        {x.paint.map(draw)}
        <span className="pick-ring" aria-hidden="true" />
        {s.live === "running" && <LiveDot />}
        {bands}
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
        const nowAlong = along((now - day) / (60 * MIN));
        const free = (h: number) => !strings.some((x) => (x.start - day) / (60 * MIN) < h + 0.25 && (x.end - day) / (60 * MIN) > h - 0.25);
        return (
          <div key={day} className="board-row">
            <button className={day === today ? "day-open today" : "day-open"} title={text.openDay(name)} onClick={() => onDay(day)}>
              <span>
                {name} {day === today && <span className="today-tag">{t().timer.today}</span>}
              </span>
              <strong className={time === 0 ? "muted" : time === best ? "best" : undefined} title={time > 0 && time === best ? text.bestDay : undefined}>
                {dayTime(time, day > today)}
              </strong>
            </button>
            <div className="board-day">
              <div className="strings">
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
