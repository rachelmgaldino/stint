import { addsUp, categoryLook, shortDuration, splitDay, taskOf, timesOf, type CategoryRow, type Filter, type Picked, type Range, type Stats } from "../analytics";
import { longDay, startOfDay } from "../dates";
import { locale, t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Dot } from "./Beads";

type Props = {
  range: Range;
  now: number;
  /** The period before, in words: "the week before", "in October". */
  before: string;
  stats: Stats;
  /** Focus of an average day in the period before. */
  averageBefore: number | null;
  /** The period's sessions under the filter. */
  shown: SessionRecord[];
  rows: CategoryRow[];
  /** The focus time at the top of the page, which a picked task is a share of. */
  total: number;
  /** Categories count separately in the totals. */
  apart: boolean;
  byId: Map<number, Category>;
  filter: Filter;
  picked: Picked;
  onPick(p: Picked): void;
  onDay(d: number): void;
};

/** Under the week and the month: how long an average day is, and what is lit up. */
export function BoardFoot({ range, now, before, stats, averageBefore, shown, rows, total, apart, byId, filter, picked, onPick, onDay }: Props) {
  const text = t().analytics;
  const { average, perDay } = stats;
  const month = range.kind === "month";
  const only = filter === "all" ? null : categoryLook(filter, byId).name;

  /** A whole day, in the words of the foot. */
  const dayNote = (d: number) => {
    const list = shown.filter((s) => startOfDay(s.startedAt) === d);
    const focus = list.filter((s) => s.kind === "focus");
    const { parts, beside } = splitDay(focus, rows, apart);
    if (parts.length === 0) return `${d > now ? text.stillToCome : text.noFocusOnDay}.`;
    const time = shortDuration(perDay.find((x) => x.day === d)!.ms);
    const word = addsUp(focus, apart) ? text.inTotal : text.inFocus;
    return text.pickedDay(`${time} ${word}`, new Intl.ListFormat(locale()).format(parts), beside ? shortDuration(beside) : null, text.nSessions(list.length));
  };
  const session = shown.find((s) => s.id === picked.session);
  const task = rows.flatMap((c) => c.tasks.map((x) => ({ ...x, color: c.color }))).find((x) => x.key === picked.task);
  const addedUp = addsUp(shown.filter((s) => s.kind === "focus"), apart);
  /** The day that is picked, while nothing on it is. */
  const day = session || task ? undefined : picked.day;
  const lit = session
    ? {
        name: taskOf(session, byId).name,
        color: session.kind === "break" ? "var(--matcha)" : categoryLook(session.categoryId, byId).color,
        note: [longDay(session.startedAt), timesOf(session), shortDuration(session.focusedMs)].join(", "),
      }
    : task
      ? {
          name: task.name,
          color: task.color,
          note: text.pickedTask(shortDuration(task.ms), task.days, text.nSessions(task.sessions), total ? Math.round((task.ms / total) * 100) : 0, only, addedUp),
        }
      : day !== undefined
        ? { name: longDay(day), note: dayNote(day) }
        : undefined;

  const counted = perDay.filter((d) => d.ms > 0).length;
  const which =
    only !== null
      ? text.withCategory(only)
      : now < range.to
        ? text.youFocusedSoFar
        : !month && counted === 5 && !perDay[5].ms && !perDay[6].ms
          ? text.youFocusedNoWeekend
          : text.youFocused;

  return (
    <div className="board-foot">
      <div className="foot-average">
        <span>{month ? text.averageDay : text.averageWeek}</span>
        <strong>{average === null ? "–" : shortDuration(average)}</strong>
      </div>
      {lit ? (
        <>
          <div className="foot-note">
            <strong className="foot-lit" title={lit.name}>
              {lit.color && <Dot color={lit.color} />}
              <span>{lit.name}</span>
            </strong>
            <span>{lit.note}</span>
          </div>
          <div className="foot-buttons">
            {day !== undefined && <button onClick={() => onDay(day)}>{text.openTheDay}</button>}
            <button onClick={() => onPick({})}>{text.showAllBeads}</button>
          </div>
        </>
      ) : (
        <div className="foot-note">
          <span>
            {average !== null && averageBefore !== null && (
              <>
                <strong>{shortDuration(averageBefore)}</strong> {before}.{" "}
              </>
            )}
            {average === null ? text.noAverage : text.countsDays(counted, which)}
          </span>
          {average !== null && <span>{month ? text.beadLegendMonth : text.beadLegend}</span>}
        </div>
      )}
    </div>
  );
}
