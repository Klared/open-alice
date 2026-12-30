import { useEffect, useRef, useState } from "react";
import type { CubeMode } from "../PaperCube/PaperCube";
import "./ExplorerControls.css";

interface ExplorerControlsProps {
  mode: CubeMode;
  onMode: (m: CubeMode) => void;
  /** Tint the papers by domain or subfield (on) or show them in plain grey (off). */
  colourByDomain: boolean;
  onColourByDomain: (on: boolean) => void;
  /** What the colours stand for in this Shard. */
  colourName: "domain" | "subfield";
}

/**
 * The explorer's settings: a preferences button that opens a small panel with two checkboxes, "Colour by
 * domain" (or subfield) and "Show trajectory". It closes on a click elsewhere, on Escape and on resize.
 */
export default function ExplorerControls({ mode, onMode, colourByDomain, onColourByDomain, colourName }: ExplorerControlsProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  useEffect(() => {
    const closeOnResize = () => {
      if (root.current?.contains(document.activeElement) && document.activeElement !== button.current) {
        button.current?.focus({ preventScroll: true });
      }
      setOpen(false);
    };
    window.addEventListener("resize", closeOnResize);
    return () => window.removeEventListener("resize", closeOnResize);
  }, []);

  return (
    <div
      className="pe-settings"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation(); // closes the panel, not the whole explorer
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="pe-settings-button rail-btn"
        aria-label="View settings"
        title="View settings"
        aria-expanded={open}
        aria-controls="pe-settings-panel"
        onClick={() => setOpen(!open)}
      >
        <i className="ph-light ph-sliders-horizontal" aria-hidden="true" />
      </button>
      <div id="pe-settings-panel" className={"pe-settings-panel" + (open ? " is-open" : "")} inert={!open}>
        <label className="pe-settings-check">
          <input
            type="checkbox"
            aria-describedby={colourByDomain ? "pe-domain-legend" : undefined}
            checked={colourByDomain}
            onChange={(e) => onColourByDomain(e.target.checked)}
          />
          Colour by {colourName}
        </label>
        <label className="pe-settings-check">
          <input
            type="checkbox"
            aria-describedby="pe-view-description"
            checked={mode === "trajectory"}
            onChange={(e) => onMode(e.target.checked ? "trajectory" : "papers")}
          />
          Show trajectory
        </label>
      </div>
    </div>
  );
}
