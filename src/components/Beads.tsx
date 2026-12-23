import type { CSSProperties } from "react";

/** A category's dot. `dim`: something else is lit up. */
export function Dot({ color, dim }: { color: string; dim?: boolean }) {
  return <span className={dim ? "dot cat dim" : "dot cat"} style={{ "--cat": color } as CSSProperties} aria-hidden="true" />;
}
