import { createContext } from "react";

/** The explorer's shared year window; YearlyChart edits it when a provider is present. */
export interface YearWindow {
  /** Full extent of the person's papers. */
  min: number;
  max: number;
  /** Current window (equals [min, max] when unfiltered). */
  lo: number;
  hi: number;
  filtered: boolean;
  /** The last year whose papers have appeared so far, while they come in. */
  revealYear?: number | null;
  /** False until the papers have all appeared: the slider waits for them. */
  ready?: boolean;
  /** Where the lower handle is drawn during the opening demonstration; the filter stays on whole years. */
  demoHandleYear?: number | null;
  onHoverYear?: (year: number | null) => void;
  onChange: (range: [number, number]) => void;
  onReset: () => void;
}

export const YearWindowContext = createContext<YearWindow | null>(null);
