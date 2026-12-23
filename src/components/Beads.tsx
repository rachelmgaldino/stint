import type { CSSProperties } from "react";

/** One string: its beads, as far apart as their time on the board, and the line that joins them. `full` is the minutes of a whole bead. */
export function Beads({ beads, full, color, dim }: { beads: number[]; full: number; color: string; dim: boolean }) {
  const paint = dim ? "cat dim" : "cat";
  const total = beads.reduce((a, m) => a + m, 0);
  /** From the end of the string to the middle of its first or last bead. */
  const middle = (m: number) => `${(m / 2 / total) * 100}%`;
  return (
    <span className="string" style={{ "--cat": color } as CSSProperties} aria-hidden="true">
      {beads.length > 1 && <span className={`join ${paint}`} style={{ left: middle(beads[0]), right: middle(beads[beads.length - 1]) }} />}
      {beads.map((m, i) => (
        <span key={i} className="bead-room" style={{ flexGrow: m || 1 }}>
          <span className={`bead ${paint}`} style={{ "--bead": Math.min(1, m / full) } as CSSProperties} />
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

/** A category's dot. `dim`: something else is lit up. */
export function Dot({ color, dim }: { color: string; dim?: boolean }) {
  return <span className={dim ? "dot cat dim" : "dot cat"} style={{ "--cat": color } as CSSProperties} aria-hidden="true" />;
}
