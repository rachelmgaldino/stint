import { useState, type CSSProperties, type ReactNode } from "react";
import { shortDuration, type CategoryRow, type Filter, type RangeKind } from "../analytics";
import { t } from "../i18n";
import { Dot } from "./Beads";
import { Pip } from "./Pip";

/** Tasks a category shows before "4 more". */
const FIRST = 5;

type Props = {
  rows: CategoryRow[];
  kind: RangeKind;
  filter: Filter;
  /** The key of the task that is picked. */
  picked?: string;
  /** Time that ran together with something else, or with the filtered category itself, which is counted once. */
  twice: number;
  /** Categories count separately in the totals. */
  apart: boolean;
  onPick(task: string): void;
  /** Takes the place of the hint beside the title. */
  children?: ReactNode;
};

/** The period's focus by category on one bar, and each category's tasks. */
export function TimeWent({ rows, kind, filter, picked, twice, apart, onPick, children }: Props) {
  const [open, setOpen] = useState<CategoryRow["key"][]>([]);
  const text = t().analytics;
  const any = rows.some((c) => c.tasks.length > 0);
  const share = (c: CategoryRow) => `${Math.round(c.ratio * 100)}%`;
  const inFilter = (c: CategoryRow) => filter === "all" || filter === c.key;
  const time = shortDuration(twice);

  return (
    <section className="card time-went" aria-label={text.whereTimeWent}>
      <div className="card-head">
        <h2>{text.whereTimeWent}</h2>
        {any && (children ?? <span className="muted small strong">{text.pickTask}</span>)}
      </div>
      {!any && (
        <div className="entries-empty">
          <Pip mood="asleep" size={72} />
          <p>{kind === "day" ? text.noSessionsOnDay : text.noSessions}</p>
        </div>
      )}
      {any && rows.length > 1 && (
        <div role="img" aria-label={rows.map((c) => `${c.name} ${share(c)}`).join(", ")}>
          {rows.length === 2 && (
            <div className="split-ends">
              {rows.map((c) => (
                <span key={c.key} className={inFilter(c) ? "" : "muted"}>
                  {share(c)}
                </span>
              ))}
            </div>
          )}
          <div className="split-bar">
            {rows.map((c) => (
              <span
                key={c.key}
                className={inFilter(c) ? "cat" : "cat dim"}
                style={{ "--cat": c.color, flexGrow: Math.max(1, Math.round(c.ratio * 100)) } as CSSProperties}
              />
            ))}
          </div>
        </div>
      )}
      {any && (
        <div className="went-cats">
          {rows.filter(inFilter).map((c) => {
            const isOpen = open.includes(c.key);
            const list = isOpen ? c.tasks : c.tasks.filter((x, i) => i < FIRST || x.key === picked);
            const rest = c.tasks.filter((x) => !list.includes(x));
            return (
              <div key={c.key} className="went-cat">
                <div className="went-head">
                  <Dot color={c.color} />
                  <strong>{c.name}</strong>
                  {rows.length > 2 && <span className="muted">{share(c)}</span>}
                  <strong className="went-time">{shortDuration(c.ms)}</strong>
                </div>
                {list.map((x) => {
                  const dim = picked !== undefined && picked !== x.key;
                  return (
                    <button
                      key={x.key}
                      className={dim ? "went-task muted" : "went-task"}
                      title={x.name}
                      aria-pressed={x.key === picked}
                      onClick={() => onPick(x.key)}
                    >
                      <Dot color={c.color} dim={dim} />
                      <span>{x.name}</span>
                      <span className="went-count">{text.nSessions(x.sessions)}</span>
                      <span className="went-time">{shortDuration(x.ms)}</span>
                    </button>
                  );
                })}
                {(isOpen || rest.length > 0) && (
                  <button
                    className="went-more"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? open.filter((k) => k !== c.key) : [...open, c.key])}
                  >
                    {isOpen ? text.fewer : text.more(rest.length, shortDuration(rest.reduce((a, x) => a + x.ms, 0)))}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {Math.round(twice / 60_000) > 0 && (
        <p className="went-twice">
          {filter === "all" ? text.ranTogether(time, kind, apart) : text.ranTogetherIn(time, rows.find(inFilter)!.name)}
        </p>
      )}
    </section>
  );
}
