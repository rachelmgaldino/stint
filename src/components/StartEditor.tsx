import { useState } from "react";
import * as T from "../timer";
import { atTime, clockTime, inputTime, startOfDay } from "../dates";
import { t } from "../i18n";
import { moveSessionStart, type DoneTask } from "../tasks";

type Props = {
  timer: Exclude<T.Timer, { status: "idle" }>;
  now: number;
  /** When the last saved session today ended, to warn about an overlap. */
  previousEnd: number | null;
  /** Tasks finished earlier in the session with Next task: the start can't use up the first one's time. */
  done: DoneTask[];
  onSave(startedAt: number): void;
  onClose(): void;
};

const earlier = [5, 10, 15, 30];
const MIN = 60_000;
// Far enough back for a forgotten timer, near enough to stay on the same stretch of work.
const MAX_BACK = 12 * 60 * MIN;

/**
 * "When did you start?" for a timer that's already running: for the times
 * the timer gets started a while after the work did.
 */
export function StartEditor({ timer, now, previousEnd, done, onSave, onClose }: Props) {
  const text = t().timer;
  const [picked, setPicked] = useState(timer.startedAt);
  const [field, setField] = useState(inputTime(timer.startedAt));

  const pick = (ms: number) => {
    setPicked(ms);
    setField(inputTime(ms));
  };

  const typed = (value: string) => {
    setField(value);
    let ms = atTime(startOfDay(now), value);
    if (ms === null) return;
    // A time later than now means last night, for a session that crossed midnight.
    if (ms > now) ms -= 86_400_000;
    // Typing the same minute back keeps the exact start, seconds and all.
    setPicked(value === inputTime(timer.startedAt) ? timer.startedAt : ms);
  };

  const valid = atTime(0, field) !== null;
  const error = !valid ? text.startBadTime : picked < now - MAX_BACK ? text.startTooEarly : "";
  const moved = moveSessionStart(timer, done, picked, now).timer;
  const left = T.remaining(moved, now);
  const preview =
    moved.status !== "running" || T.isFlow(moved)
      ? text.startPreviewPaused(T.formatDuration(T.elapsed(moved, now)))
      : left > 0
        ? text.startPreview(clockTime(moved.startedAt), clockTime(moved.endsAt))
        : text.startPreviewOver(clockTime(moved.endsAt));
  const overlaps = previousEnd !== null && picked < previousEnd;
  const stops = done.length > 0 && moved.status !== "idle" && moved.startedAt < picked;

  return (
    <div
      className="confirm-overlay"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <form
        className="confirm-card start-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!error) onSave(picked);
        }}
      >
        <h3 id="start-title">{timer.kind === "focus" ? text.startTitle : text.startTitleBreak}</h3>
        <p>{T.isFlow(timer) ? text.startBodyFlow : text.startBody}</p>
        <div className="start-chips" role="group" aria-label={text.earlierBy}>
          <span>{text.earlierBy}</span>
          <div className="segmented round">
            {earlier.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={picked === timer.startedAt - m * MIN}
                onClick={() => pick(timer.startedAt - m * MIN)}
              >
                {text.minutes(m)}
              </button>
            ))}
          </div>
        </div>
        <label className="field start-field">
          <span>{text.startedAtLabel}</span>
          <input type="time" value={field} autoFocus onChange={(e) => typed(e.target.value)} required />
        </label>
        <p className={error ? "start-preview error" : "start-preview"} aria-live="polite">
          {error || preview}
        </p>
        {!error && overlaps && <p className="start-note">{text.startOverlaps(clockTime(previousEnd))}</p>}
        {!error && stops && <p className="start-note">{text.startStops(clockTime(moved.startedAt))}</p>}
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={onClose}>
            {text.cancel}
          </button>
          <button type="submit" className="primary" disabled={!!error}>
            {text.save}
          </button>
        </div>
      </form>
    </div>
  );
}
