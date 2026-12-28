import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { categoryLook, shortDuration, sum, timesOf, type Filter, type Picked } from "../analytics";
import { beadsOf, dayStory, eventsOn, type InStory, type StoryRow } from "../beads";
import { clockTime, startOfDay, timeRange } from "../dates";
import { countable, eventKey, type CalendarEvent } from "../google";
import { t } from "../i18n";
import { copyText, saveReport } from "../platform";
import { dayCsv, daySummary, isoDay } from "../report";
import type { Category, SessionRecord } from "../store";
import { joinParts } from "../tasks";
import { Beads, LiveDot } from "./Beads";
import { CalendarIcon, CoffeeIcon, CopyIcon, DownloadIcon, PlusIcon } from "./icons";
import { Pip } from "./Pip";
import { Entry } from "./SessionList";

const MIN = 60_000;

type Props = {
  day: number;
  now: number;
  /** The day's sessions and breaks under the filter. */
  sessions: SessionRecord[];
  /** The ones of the picked task, or all of them without one. */
  listed: SessionRecord[];
  /** How many the day has in all. */
  total: number;
  /** The week's calendar events that haven't been made into sessions. */
  events: CalendarEvent[];
  categories: Category[];
  /** Categories count separately in the totals. */
  apart: boolean;
  byId: Map<number, Category>;
  filter: Filter;
  picked: Picked;
  onPick(p: Picked): void;
  onOpen(s: SessionRecord): void;
  onEvent(e: CalendarEvent): void;
  /** Makes a past event into a focus session. */
  onCountEvent(e: CalendarEvent): void;
  onAdd(): void;
  /** Where the time went. */
  children: ReactNode;
};

/** Saves the day as a CSV or copies a short summary, each saying so for a moment. */
function DayExport({ day, sessions, categories, apart }: { day: number; sessions: SessionRecord[]; categories: Category[]; apart: boolean }) {
  const text = t().report;
  const [done, setDone] = useState<"csv" | "copy" | "failed" | null>(null);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(null), 1800);
    return () => clearTimeout(id);
  }, [done]);

  const save = async () => {
    try {
      if (await saveReport(`stint-${isoDay(day)}.csv`, dayCsv(day, sessions, categories, apart))) setDone("csv");
    } catch (e) {
      console.warn("export failed", e);
      setDone("failed");
    }
  };
  const copy = async () => {
    await copyText(daySummary(day, sessions, categories, apart));
    setDone("copy");
  };

  return (
    <div className="day-export">
      <button className="export-button" title={text.csvTitle} aria-label={text.csvTitle} onClick={save} disabled={!sessions.length}>
        <DownloadIcon />
        {done === "csv" ? text.saved : done === "failed" ? text.failed : text.csv}
      </button>
      <button className="export-button" title={text.copyTitle} aria-label={text.copyTitle} onClick={copy} disabled={!sessions.length}>
        <CopyIcon />
        {done === "copy" ? text.copied : text.copy}
      </button>
    </div>
  );
}

/** A small Copy button that says Copied for a moment. */
export function CopyButton({ title, text }: { title: string; text(): string }) {
  const words = t().report;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button
      className="export-button"
      title={title}
      aria-label={title}
      onClick={async () => {
        await copyText(text());
        setCopied(true);
      }}
    >
      <CopyIcon />
      {copied ? words.copied : words.copy}
    </button>
  );
}

/** The day: everything that happened from top to bottom, and where the time went. */
export function DayAnalytics({ day, now, sessions, listed, total, events, categories, apart, byId, filter, picked, onPick, onOpen, onEvent, onCountEvent, onAdd, children }: Props) {
  const [notesOnly, setNotesOnly] = useState(false);
  const text = t().analytics;
  const today = startOfDay(now);
  const filtered = filter !== "all";
  const story = dayStory(sessions, eventsOn(day, events), day === today ? now : null, filtered);
  const marked = notesOnly ? listed.filter((s) => s.reflection) : listed;
  const noNotes = notesOnly && !sessions.some((s) => s.reflection);
  const nothing = filtered ? text.noneInCategory(filter === null ? null : categoryLook(filter, byId).name) : text.nothingOnDay;
  const onePicked = picked.session !== undefined || picked.task !== undefined;
  const lit = (s: SessionRecord) => (picked.session !== undefined ? s.id === picked.session : marked.includes(s));

  const focus = sessions.filter((s) => s.kind === "focus");
  const breaks = sessions.filter((s) => s.kind === "break");
  const between = story.filter((r) => r.kind === "free").filter((r) => sessions.some((s) => s.startedAt < r.start) && sessions.some((s) => s.startedAt >= r.end));
  const time = (ms: number) => (ms > 0 ? shortDuration(ms) : "–");
  const rhythm = sessions.length > 0 && [
    [text.started, clockTime(Math.min(...sessions.map((s) => s.startedAt)))],
    ...(day === today ? [] : [[text.ended, clockTime(Math.max(...sessions.map((s) => s.endedAt)))]]),
    // A session with several tasks is one stretch.
    [text.longest, time(Math.max(0, ...joinParts(focus).map((s) => s.focusedMs)))],
    ...(filtered ? [] : [[text.freeBetween, time(between.reduce((a, r) => a + r.end - r.start, 0))], [text.breaks, time(sum(breaks))]]),
  ];

  const keyOf = (x: InStory) => ("event" in x ? eventKey(x.event) : x.session.id);

  /** What hangs on the string, and its card. */
  const thing = (x: InStory) => {
    if ("event" in x) {
      const e = x.event;
      return (
        <>
          <span className="event-bead" aria-hidden="true" />
          <div className="story-event">
            <button className="entry-pick" onClick={() => onEvent(e)}>
              <span className="entry-top">
                <span className="entry-title">{e.title}</span>
                <span className="entry-len">{shortDuration(e.end - e.start)}</span>
              </span>
              <span className="entry-when">
                <CalendarIcon />
                {t().events.onCalendar} · {timeRange(e.start, e.end)}
              </span>
            </button>
            {countable(e, now) && (
              <button className="chip-button" onClick={() => onCountEvent(e)}>
                {t().events.count}
              </button>
            )}
          </div>
        </>
      );
    }
    const s = x.session;
    const on = s.id === picked.session;
    const pick = () => onPick(on ? {} : { session: s.id });
    if (s.kind === "break") {
      return (
        <>
          <span className="story-cup" aria-hidden="true">
            <span className="string pause">
              <span className={lit(s) ? "bead cat" : "bead cat dim"}>
                <CoffeeIcon />
              </span>
            </span>
          </span>
          <div className={lit(s) ? "story-break" : "story-break muted"}>
            <button aria-pressed={on} onClick={pick}>
              <strong>{t().break}</strong>
              {s.live === "running" && <LiveDot />}
              <span className="muted">{timesOf(s)}</span>
              <span className="entry-len">{shortDuration(s.focusedMs)}</span>
            </button>
            {on && !s.live && (
              <button className="chip-button" onClick={() => onOpen(s)}>
                {text.editSession}
              </button>
            )}
          </div>
        </>
      );
    }
    return (
      <>
        <span className="story-string" aria-hidden="true">
          <Beads beads={beadsOf(s.focusedMs / MIN, 15)} full={15} color={categoryLook(s.categoryId, byId).color} dim={!lit(s)} />
        </span>
        <Entry session={s} byId={byId} picked={on} dim={!lit(s)} onPick={pick} onOpen={onOpen}>
          {s.fromEvent && (
            <span className="entry-from" title={t().events.madeFrom} role="img" aria-label={t().events.madeFrom}>
              <CalendarIcon />
            </span>
          )}
        </Entry>
      </>
    );
  };

  const row = (r: StoryRow) => {
    if (r.kind === "now") {
      return (
        <li key="now" className="story-row story-now" aria-current="time">
          <span className="story-time">{clockTime(now)}</span>
        </li>
      );
    }
    if (r.kind === "free") {
      return (
        <li key={`free ${r.start}`} className="story-row">
          <span className="story-free">{text.free(shortDuration(r.end - r.start))}</span>
        </li>
      );
    }
    const { things, lanes } = r;
    // Side by side, each start opens a line of the grid at least as tall as the minutes to the next one.
    const starts = [...new Set(things.map((x) => x.start))];
    const lines = starts.slice(1).map((s, i) => `minmax(${(s - starts[i]) / MIN}px, auto)`);
    return (
      <li key={keyOf(things[0])} className="story-row">
        <span className="story-time">{clockTime(things[0].start)}</span>
        <div className="story-room" style={{ "--lanes": lanes } as CSSProperties}>
          <div className="story-things" style={{ gridTemplateRows: [...lines, "auto"].join(" ") }}>
            {things.map((x) => {
              const after = starts.findIndex((s) => s > x.start && s >= x.end - MIN);
              const style = {
                "--lane": x.lane,
                "--min": "session" in x ? x.session.focusedMs / MIN : 0,
                "--event": "event" in x ? x.event.color : undefined,
                gridColumn: x.lane + 1,
                alignSelf: x.lane > 0 ? "start" : undefined,
                gridRow: `${starts.indexOf(x.start) + 1} / ${after === -1 ? starts.length + 1 : after + 1}`,
              } as CSSProperties;
              const framed = onePicked && "session" in x && lit(x.session);
              const faded = "event" in x && (onePicked || notesOnly);
              return (
                <Fragment key={keyOf(x)}>
                  {x.lane > 0 && things.find((o) => o.lane === x.lane) === x && (
                    <span className="story-beside" style={{ "--lane": x.lane } as CSSProperties}>
                      {text.atTheSameTime}
                    </span>
                  )}
                  <div className={`story-item${framed ? " framed" : ""}${faded ? " faded" : ""}`} style={style}>
                    {thing(x)}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
      </li>
    );
  };

  return (
    <>
      <div className="went-row">
        <section className="card day-card" aria-label={text.yourDay}>
          <div className="card-head">
            <h2>
              {text.yourDay}
              {total > 0 && <span className="muted small strong">{marked.length === total ? total : text.nOf(marked.length, total)}</span>}
            </h2>
            <div className="list-tools">
              {onePicked && (
                <button className="chip-button clear-pick" onClick={() => onPick({})}>
                  {text.showWholeDay}
                </button>
              )}
              <DayExport day={day} sessions={sessions.filter((s) => !s.live)} categories={categories} apart={apart} />
              <button className="chip-button" aria-pressed={notesOnly} onClick={() => setNotesOnly(!notesOnly)}>
                {text.notesOnly}
              </button>
              <button className="add-button" aria-label={text.addSession} title={text.addSession} onClick={onAdd}>
                <PlusIcon />
              </button>
            </div>
          </div>
          {noNotes || story.length === 0 ? (
            <div className="entries-empty">
              <Pip mood="asleep" size={72} />
              <p>{noNotes ? text.noNotesOnDay : day > today ? text.dayToCome : nothing}</p>
            </div>
          ) : (
            <ol className="story">{story.map(row)}</ol>
          )}
          {sessions.length > 0 && !noNotes && <p className="day-legend">{text.beadLegendDay}</p>}
        </section>
        <div className="day-side">
          {children}
          {rhythm && (
            <section className="card rhythm" aria-label={text.rhythm}>
              <h2>{text.rhythm}</h2>
              <dl>
                {rhythm.map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
