import { useState } from "react";
import type { Category } from "../store";
import type { Side } from "../live";
import type { PastIntention } from "../intentions";
import * as T from "../timer";
import { soft } from "../colors";
import { clockTime } from "../dates";
import { upClock } from "./TimerPane";
import { IntentionField } from "./IntentionField";
import { StartEditor } from "./StartEditor";
import { ArrowToTopIcon, ClockIcon, PauseIcon, PlayIcon, PlusIcon, StopIcon } from "./icons";
import { t } from "../i18n";

type Props = {
  side: Side | undefined;
  now: number;
  categories: Category[];
  /** Intentions used before, for the suggestions under the field. */
  past: PastIntention[];
  onStart(intention: string, categoryId: number | null): void;
  onPause(): void;
  onResume(): void;
  /** When the last saved session today ended before it started, to warn about an overlap. */
  previousEnd: number | null;
  /** Say it really began at another time. */
  onMoveStart(startedAt: number): void;
  /** Saves it as a focus session. */
  onStop(): void;
  onDiscard(): void;
  /** Move it to the main timer as it is; absent while the main timer runs. */
  onMakeMain?(): void;
};

/**
 * The side task: a second task timed beside the main timer, for another
 * activity going on at the same time. It counts up, with no alarms, breaks
 * or reflection, and can't be renamed while it runs.
 */
export function SideTracker(p: Props) {
  const text = t();
  // The side task being named, before it starts.
  const [draft, setDraft] = useState<{ name: string; categoryId: number | null } | null>(null);
  const [editingStart, setEditingStart] = useState(false);

  if (p.side) {
    const { timer, intention, categoryId } = p.side;
    const category = p.categories.find((c) => c.id === categoryId);
    const name = intention || category?.name || text.focus;
    // Two rows like the task card's: what and since when, then the time and the actions.
    return (
      <section className="side-tracker" aria-label={text.side.label}>
        <div className="task-card-top">
          <span className="side-what">
            <span className="side-label">{text.side.label}</span>
            {category && <span className="dot" style={{ background: soft(category.color) }} />}
            <span className="side-name" title={name}>
              {name}
            </span>
          </span>
          <span className="task-card-tools">
            {p.onMakeMain && (
              <button className="task-start" title={text.side.makeMainHint} aria-label={text.side.makeMainHint} onClick={p.onMakeMain}>
                <ArrowToTopIcon />
                <span className="desk-only">{text.side.makeMain}</span>
              </button>
            )}
            {timer.status !== "idle" && (
              <button
                className="task-start"
                title={text.timer.changeStartLabel(clockTime(timer.startedAt))}
                aria-label={text.timer.changeStartLabel(clockTime(timer.startedAt))}
                onClick={() => setEditingStart(true)}
              >
                <ClockIcon />
                {text.timer.since(clockTime(timer.startedAt))}
              </button>
            )}
          </span>
        </div>
        <div className="task-card-foot">
          <span className="task-card-tools">
            <span className="side-clock">{upClock(T.elapsed(timer, p.now))}</span>
            {timer.status === "paused" && <span className="side-paused">{text.timer.paused}</span>}
          </span>
          <span className="task-card-tools side-actions">
            <button className="quiet-link" onClick={p.onDiscard}>
              {text.timer.discard}
            </button>
            {timer.status === "running" ? (
              <button className="soft-button small" aria-label={text.timer.pause} title={text.timer.pause} onClick={p.onPause}>
                <PauseIcon />
              </button>
            ) : (
              <button className="soft-button small" aria-label={text.timer.resume} title={text.timer.resume} onClick={p.onResume}>
                <PlayIcon />
              </button>
            )}
            <button className="soft-button small" onClick={p.onStop}>
              <StopIcon /> {text.side.stop}
            </button>
          </span>
        </div>
        {timer.status !== "idle" && editingStart && (
          <StartEditor
            timer={timer}
            now={p.now}
            previousEnd={p.previousEnd}
            done={[]}
            onSave={(ms) => {
              p.onMoveStart(ms);
              setEditingStart(false);
            }}
            onClose={() => setEditingStart(false)}
          />
        )}
      </section>
    );
  }

  if (draft) {
    const start = () => {
      p.onStart(draft.name.trim(), draft.categoryId);
      setDraft(null);
    };
    return (
      <section className="side-tracker naming" aria-label={text.side.label}>
        <IntentionField
          value={draft.name}
          categoryId={draft.categoryId}
          categories={p.categories}
          past={p.past}
          now={p.now}
          label={text.side.label}
          placeholder={text.side.placeholder}
          chips={false}
          autoFocus
          doneOnBlur={false}
          onChange={(name) => setDraft({ ...draft, name })}
          onPick={(name, categoryId) => setDraft({ name, categoryId })}
          onDone={start}
          onCancel={() => setDraft(null)}
        />
        <div className="chips" role="group" aria-label={text.timer.category}>
          {p.categories.map((c) => (
            <button
              key={c.id}
              className="chip"
              aria-pressed={c.id === draft.categoryId}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setDraft({ ...draft, categoryId: c.id })}
            >
              <span className="dot" style={{ background: soft(c.color) }} />
              {c.name}
            </button>
          ))}
        </div>
        <div className="next-actions">
          <button className="soft-button" onMouseDown={(e) => e.preventDefault()} onClick={() => setDraft(null)}>
            {text.timer.cancel}
          </button>
          <button className="next-task-button" onMouseDown={(e) => e.preventDefault()} onClick={start}>
            <PlayIcon /> {text.side.start}
          </button>
        </div>
      </section>
    );
  }

  return (
    <button
      className="quiet-link side-add"
      title={text.side.addHint}
      onClick={() => setDraft({ name: "", categoryId: p.categories[0]?.id ?? null })}
    >
      <PlusIcon /> {text.side.label}
    </button>
  );
}
