import { useState, type ReactNode } from "react";
import { categoryLook, groupBy, shortDuration, taskOf, timesOf } from "../analytics";
import { longDay, startOfDay } from "../dates";
import { t } from "../i18n";
import type { Category, SessionRecord } from "../store";
import { Dot, LiveDot } from "./Beads";
import { CoffeeIcon, PlusIcon } from "./icons";
import { Pip, RatingFace } from "./Pip";

const PHONE_LIMIT = 5;

type Props = {
  /** The sessions and breaks that the filter and the picked task or day leave, newest first. */
  sessions: SessionRecord[];
  /** How many the period has in all. */
  total: number;
  byId: Map<number, Category>;
  /** The id of the session that is picked. */
  picked?: number;
  /** On a phone the list runs inside the page, so it shows a few and a button for the rest. */
  phone: boolean;
  onPick(id: number): void;
  onOpen(s: SessionRecord): void;
  onAdd(): void;
};

type EntryProps = {
  session: SessionRecord;
  byId: Map<number, Category>;
  picked: boolean;
  /** Something else is lit up. */
  dim?: boolean;
  onPick(): void;
  onOpen(s: SessionRecord): void;
  /** Goes before the times. */
  children?: ReactNode;
};

/** A session or break: its name, times, category, how it felt and note, and "Edit session" while it is picked, once it is saved. */
export function Entry({ session: s, byId, picked, dim, onPick, onOpen, children }: EntryProps) {
  const isBreak = s.kind === "break";
  const c = categoryLook(s.categoryId, byId);
  const extra = isBreak ? [] : [s.categoryId !== null && c.name, s.rating > 0 && t().ratings[s.rating]].filter(Boolean);
  return (
    <div className={`entry${picked ? " picked" : ""}${dim ? " muted" : ""}`}>
      <button className="entry-pick" aria-pressed={picked} onClick={onPick}>
        <span className="entry-top">
          <span className="entry-title">
            {isBreak ? <CoffeeIcon /> : <Dot color={c.color} dim={dim} />}
            {taskOf(s, byId).name}
          </span>
          <span className="entry-len">{shortDuration(s.focusedMs)}</span>
        </span>
        <span className="entry-when">
          {children}
          {s.live === "running" && <LiveDot />}
          {timesOf(s)}
          {extra.length > 0 && (
            <>
              {" ·"}
              <span>
                {extra.join(" · ")}
                {s.rating > 0 && <RatingFace value={s.rating} size={18} />}
              </span>
            </>
          )}
        </span>
        {s.reflection && <span className="entry-note">{s.reflection}</span>}
      </button>
      {picked && !s.live && (
        <button className="chip-button" onClick={() => onOpen(s)}>
          {t().analytics.editSession}
        </button>
      )}
    </div>
  );
}

/** The period's sessions and breaks, newest day first. */
export function SessionList({ sessions, total, byId, picked, phone, onPick, onOpen, onAdd }: Props) {
  const [notesOnly, setNotesOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const text = t().analytics;

  const listed = sessions.filter((s) => !notesOnly || s.reflection);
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
            {items.map((s) => (
              <Entry key={s.id} session={s} byId={byId} picked={s.id === picked} onPick={() => onPick(s.id)} onOpen={onOpen} />
            ))}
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
