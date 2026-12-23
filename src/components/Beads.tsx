import type { CSSProperties } from "react";
import { categoryLook } from "../analytics";
import { beadsOf, type DayString } from "../beads";
import type { Category } from "../store";

/** One string: its beads, as far apart as their time on the board, and the line that joins them. `full` is the minutes of a whole bead. */
export function Beads({ beads, full, color, dim }: { beads: number[]; full: number; color: string; dim: boolean }) {
  const paint = dim ? "cat dim" : "cat";
  const total = beads.reduce((a, m) => a + m, 0);
  /** From the end of the string to the middle of its first or last bead. */
  const middle = (m: number) => `${(m / 2 / total) * 100}%`;
  return (
    <span className="string" style={{ "--cat": color } as CSSProperties} aria-hidden="true">
      {beads.length > 1 && <span className={`join ${paint}`} style={{ insetInlineStart: middle(beads[0]), insetInlineEnd: middle(beads[beads.length - 1]) }} />}
      {beads.map((m, i) => (
        <span key={i} className="bead-room" style={{ flexGrow: m || 1 }}>
          <span className={`bead ${paint}`} style={{ "--bead": Math.min(1, m / full) } as CSSProperties} />
        </span>
      ))}
    </span>
  );
}

/** A day's focus on one line `slots` whole beads wide: a string per category, and a dot for each free bead. `ring` frames what is lit. */
export function DayLine({ strings, full, slots, byId, ring }: { strings: DayString[]; full: number; slots: number; byId: Map<number, Category>; ring: boolean }) {
  const end = Math.max(0, ...strings.map((x) => x.start + x.min));
  /** How far along the line some minutes are, in %. */
  const along = (min: number) => `${(min / full / slots) * 100}%`;
  return (
    <span className="day-line">
      {/* A string may reach a little into a free bead: its dot still fits. */}
      {Array.from({ length: slots }, (_, i) => i).filter((i) => (i + 0.13) * full > end).map((i) => (
        <span key={i} className="empty-slot" style={{ left: along((i + 0.5) * full) }} />
      ))}
      {strings.map((x) => (
        <span key={`${x.category} ${x.lit}`} className="day-string" style={{ left: along(x.start), width: along(x.min) }}>
          {ring && x.lit && <span className="pick-ring" />}
          <Beads beads={beadsOf(x.min, full)} full={full} color={categoryLook(x.category, byId).color} dim={!x.lit} />
        </span>
      ))}
    </span>
  );
}

/** The label over something on a board, on hover or keyboard focus. */
export function BoardTip({ name, detail }: { name: string; detail: string }) {
  return (
    <span className="board-tip">
      <strong>{name}</strong>
      <span>{detail}</span>
    </span>
  );
}

/** Marks what is still running, in the colour of the line for now. */
export function LiveDot() {
  return <span className="live-dot" aria-hidden="true" />;
}

/** A category's dot. `dim`: something else is lit up. */
export function Dot({ color, dim }: { color: string; dim?: boolean }) {
  return <span className={dim ? "dot cat dim" : "dot cat"} style={{ "--cat": color } as CSSProperties} aria-hidden="true" />;
}
