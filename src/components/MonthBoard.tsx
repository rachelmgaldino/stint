import type { CSSProperties } from "react";
import { categoryLook, groupBy, shortDuration, splitDay, sum, taskOf, type CategoryRow, type Picked, type Stats } from "../analytics";
import { beadsOf, dayStrings, monthSlots, monthWeeks } from "../beads";
import { longDay, startOfDay, weekDays } from "../dates";
import { capitalize, formatDate, t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Beads, BoardTip } from "./Beads";

type Props = {
  now: number;
  /** Every session of the month: they set how wide a bead is, and whether the weekend shows, whatever the filter. */
  sessions: SessionRecord[];
  /** What the filter leaves of them. */
  shown: SessionRecord[];
  /** The month's categories, most time first: the order of the strings on every day. */
  rows: CategoryRow[];
  /** Focus time of each day under the filter. */
  perDay: Stats["perDay"];
  byId: Map<number, Category>;
  picked: Picked;
  /** Days are too narrow for beads of one hour on a phone, so they are of two. */
  phone: boolean;
  onPick(p: Picked): void;
  onWeek(d: number): void;
};

/** The month as strings of beads: a row per week, and on each day a string per category, as long as its time. */
export function MonthBoard({ now, sessions, shown, rows, perDay, byId, picked, phone, onPick, onWeek }: Props) {
  const text = t().analytics;
  const today = startOfDay(now);
  const full = phone ? 120 : 60;
  const order = rows.map((c) => c.key);
  const focusDays = groupBy(sessions.filter((s) => s.kind === "focus"), (s) => startOfDay(s.startedAt));
  const slots = monthSlots([...focusDays.values()].map((focus) => dayStrings(focus, order, full)), full);
  /** 0 is Monday. */
  const column = (day: number) => (new Date(day).getDay() + 6) % 7;
  const columns = [...focusDays.keys()].some((day) => column(day) > 4) ? 7 : 5;
  const best = Math.max(...perDay.map((d) => d.ms));
  const timeOf = (ms: number, ahead: boolean) => (ms > 0 ? shortDuration(ms) : ahead ? "–" : "0h");

  /** A task or a session is picked, not a whole day. */
  const onePicked = picked.session !== undefined || picked.task !== undefined;
  const lit = (s: SessionRecord) =>
    picked.session !== undefined
      ? s.id === picked.session
      : picked.task !== undefined
        ? taskOf(s, byId).key === picked.task
        : picked.day === undefined || startOfDay(s.startedAt) === picked.day;

  const cell = ({ day, ms }: Stats["perDay"][number]) => {
    const list = shown.filter((s) => startOfDay(s.startedAt) === day);
    const focus = list.filter((s) => s.kind === "focus");
    const strings = dayStrings(focus, order, full, lit);
    const end = Math.max(0, ...strings.map((x) => x.start + x.min));
    const pickedTime = onePicked ? sum(list.filter(lit)) : 0;
    const { parts, beside } = splitDay(focus, rows);
    const breaks = sum(list.filter((s) => s.kind === "break"));
    const split = [...parts, beside > 0 && text.beside(shortDuration(beside)), breaks > 0 && `${shortDuration(breaks)} ${text.ofBreaks}`].filter(Boolean);
    const on = day === picked.day;
    const time = timeOf(ms, day > today);
    /** How far along the day's line some minutes are, in %. */
    const along = (min: number) => `${(min / full / slots) * 100}%`;
    return (
      <button
        key={day}
        className={`month-day${column(day) > 2 ? " late" : ""}`}
        style={{ gridColumn: column(day) + 1 }}
        aria-label={`${longDay(day)}, ${time}`}
        aria-current={day === today ? "date" : undefined}
        aria-pressed={on}
        onClick={() => onPick(on ? {} : { day })}
      >
        <span className="month-top">
          <span className="month-date">{new Date(day).getDate()}</span>
          <strong className={ms === 0 ? "muted" : ms === best ? "best" : undefined}>{time}</strong>
          {pickedTime > 0 ? (
            <span className="month-picked">{shortDuration(pickedTime)}</span>
          ) : (
            day === today && <span className="today-tag">{t().timer.today}</span>
          )}
        </span>
        <span className="month-line">
          {/* A string may reach a little into a free bead: its dot still fits. */}
          {Array.from({ length: slots }, (_, i) => i).filter((i) => (i + 0.13) * full > end).map((i) => (
            <span key={i} className="empty-slot" style={{ left: along((i + 0.5) * full) }} />
          ))}
          {strings.map((x) => (
            <span key={`${x.category} ${x.lit}`} className="month-string" style={{ left: along(x.start), width: along(x.min) }}>
              {onePicked && x.lit && <span className="pick-ring" />}
              <Beads beads={beadsOf(x.min, full)} full={full} color={categoryLook(x.category, byId).color} dim={!x.lit} />
            </span>
          ))}
        </span>
        <BoardTip name={longDay(day)} detail={split.join(", ") || (day > today ? text.stillToCome : text.noFocusOnDay)} />
      </button>
    );
  };

  return (
    <div className="board month-board" style={{ "--slots": slots, "--columns": columns } as CSSProperties}>
      <div className="board-row board-head" aria-hidden="true">
        <span>{text.oneBeadHours(full / 60)}</span>
        <div className="month-days">
          {weekDays(now).slice(0, columns).map((day) => {
            // "Segunda-feira" is only "Segunda" here.
            const name = capitalize(formatDate(day, { weekday: "long" })).split("-")[0];
            return (
              <span key={day}>
                {name.slice(0, 3)}
                <span className="name-rest">{name.slice(3)}</span>
              </span>
            );
          })}
        </div>
      </div>
      {monthWeeks(perDay).map(({ days, ms }) => {
        const drawn = days.filter((d) => column(d.day) < columns);
        if (drawn.length === 0) return null;
        const from = days[0].day;
        const to = days[days.length - 1].day;
        const name = from === to ? `${new Date(from).getDate()}` : text.daySpan(new Date(from).getDate(), new Date(to).getDate());
        const current = days.some((d) => d.day === today);
        return (
          <div key={from} className="board-row">
            <button
              className={current ? "day-open today" : "day-open"}
              title={text.openWeek(name, formatDate(from, { month: "long" }))}
              onClick={() => onWeek(current ? today : from)}
            >
              <span>
                {name} {current && <span className="today-tag">{text.thisWeek.toLowerCase()}</span>}
              </span>
              <strong className={ms > 0 ? undefined : "muted"}>{timeOf(ms, from > today)}</strong>
            </button>
            <div className="month-days">{drawn.map(cell)}</div>
          </div>
        );
      })}
    </div>
  );
}
