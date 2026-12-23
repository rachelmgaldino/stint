import { useState } from "react";
import { categoryLook, groupBy, shortDuration, taskOf } from "../analytics";
import { longDay, startOfDay, timeRange } from "../dates";
import { t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Dot } from "./Beads";
import { CoffeeIcon, PlusIcon } from "./icons";
import { Pip, RatingFace } from "./Pip";

const PHONE_LIMIT = 5;

type Props = {
  /** The sessions and breaks that the filter and the picked task leave. */
  sessions: SessionRecord[];
  /** How many the period has in all. */
  total: number;
  byId: Map<number, Category>;
  /** The id of the session that is picked. */
  picked?: number;
  onPick(id: number): void;
  onOpen(s: SessionRecord): void;
  onAdd(): void;
};

/** The period's sessions and breaks, newest day first. */
export function SessionList({ sessions, total, byId, picked, onPick, onOpen, onAdd }: Props) {
  const [notesOnly, setNotesOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const text = t().analytics;
  // On a phone the list runs inside the page, so it shows a few and a button for the rest.
  const phone = typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches;

  const listed = sessions.filter((s) => !notesOnly || s.reflection).sort((a, b) => b.startedAt - a.startedAt);
  const clamped = phone && !showAll && listed.length > PHONE_LIMIT;
  const days = groupBy(clamped ? listed.slice(0, PHONE_LIMIT) : listed, (s) => startOfDay(s.startedAt));

  return (
    <section className="card list-card" aria-label={text.sessions}>
      <div className="card-head">
        <h2>
          {text.sessions}
          {total > 0 && <span className="muted small strong">{listed.length === total ? total : text.nOf(listed.length, total)}</span>}
        </h2>
        <div className="list-tools">
          <button className="chip-button" aria-pressed={notesOnly} onClick={() => setNotesOnly(!notesOnly)}>
            {text.notesOnly}
          </button>
          <button className="add-button" aria-label={text.addSession} title={text.addSession} onClick={onAdd}>
            <PlusIcon />
          </button>
        </div>
      </div>
      <div className="entries">
        {listed.length === 0 && (
          <div className="entries-empty">
            <Pip mood="asleep" size={72} />
            <p>{notesOnly ? text.noNotes : text.noSessions}</p>
          </div>
        )}
        {[...days].map(([day, items]) => (
          <div key={day} className="entry-day">
            <h3>{longDay(day)}</h3>
            {items.map((s) => {
              const isBreak = s.kind === "break";
              const c = categoryLook(s.categoryId, byId);
              const extra = isBreak ? [] : [s.categoryId !== null && c.name, s.rating > 0 && t().ratings[s.rating]].filter(Boolean);
              const on = s.id === picked;
              return (
                <div key={s.id} className={on ? "entry picked" : "entry"}>
                  <button className="entry-pick" aria-pressed={on} onClick={() => onPick(s.id)}>
                    <span className="entry-top">
                      <span className="entry-title">
                        {isBreak ? <CoffeeIcon /> : <Dot color={c.color} />}
                        {taskOf(s, byId).name}
                      </span>
                      <span className="entry-len">{shortDuration(s.focusedMs)}</span>
                    </span>
                    <span className="entry-when">
                      {timeRange(s.startedAt, s.endedAt)}
                      {extra.length > 0 && ` · ${extra.join(" · ")}`}
                      {!isBreak && s.rating > 0 && <RatingFace value={s.rating} size={18} />}
                    </span>
                    {s.reflection && <span className="entry-note">{s.reflection}</span>}
                  </button>
                  {on && (
                    <button className="chip-button" onClick={() => onOpen(s)}>
                      {text.editSession}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {clamped && (
        <button className="show-all" onClick={() => setShowAll(true)}>
          {text.showAll(listed.length)}
        </button>
      )}
    </section>
  );
}
