import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ScaleLinear } from "d3-scale";
import type { BoxOrient } from "../../types";
import { boxGeom, boxTurn, type BoxBin, type BoxGeom } from "../../lib/boxplot";

const TURN_MS = 1300;
// Rows become columns in three stages, as shares of the turn: the whiskers fold
// into their boxes, the boxes swing round a quarter turn, and the new whiskers
// come out. Turning back plays the same stages in reverse.
const FOLDED = 0.24;
const UNFOLDING = 0.76;

const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** One box. `extend` runs from 0 (whiskers folded into the box, no outliers) to 1 (drawn in full). */
function BoxGlyph({ g, k, extend }: { g: BoxGeom; k: number; extend: number }) {
  // Whiskers grow out of the box, each carrying its cap; the outliers follow once they are nearly out.
  const loX = (g.whiskerLoX2 - g.whiskerLoX1) * (1 - extend);
  const loY = (g.whiskerLoY2 - g.whiskerLoY1) * (1 - extend);
  const hiX = (g.whiskerHiX1 - g.whiskerHiX2) * (1 - extend);
  const hiY = (g.whiskerHiY1 - g.whiskerHiY2) * (1 - extend);
  const outliers = Math.max(0, (extend - 0.6) / 0.4);
  return (
    <>
      {extend > 0 && (
        <>
          <line className="box-whisker" x1={g.whiskerLoX1 + loX} y1={g.whiskerLoY1 + loY} x2={g.whiskerLoX2} y2={g.whiskerLoY2} strokeWidth={1 / k} />
          <line className="box-whisker" x1={g.whiskerHiX1} y1={g.whiskerHiY1} x2={g.whiskerHiX2 + hiX} y2={g.whiskerHiY2 + hiY} strokeWidth={1 / k} />
          <line className="box-whisker" x1={g.capLoX1 + loX} y1={g.capLoY1 + loY} x2={g.capLoX2 + loX} y2={g.capLoY2 + loY} strokeWidth={1 / k} />
          <line className="box-whisker" x1={g.capHiX1 + hiX} y1={g.capHiY1 + hiY} x2={g.capHiX2 + hiX} y2={g.capHiY2 + hiY} strokeWidth={1 / k} />
        </>
      )}
      <rect className="box-rect" x={g.rectX} y={g.rectY} width={g.rectW} height={g.rectH} rx={3} strokeWidth={1 / k} />
      <line className="box-median" x1={g.medianX1} y1={g.medianY1} x2={g.medianX2} y2={g.medianY2} strokeWidth={2 / k} />
      {outliers > 0 && (
        <g opacity={outliers}>
          {g.outliers.map((o, i) => (
            <circle key={i} className="box-outlier" cx={o.x} cy={o.y} r={2.2 / k} />
          ))}
        </g>
      )}
    </>
  );
}

interface BoxPlotLayerProps {
  rows: (BoxBin | null)[];
  columns: (BoxBin | null)[];
  orient: BoxOrient;
  xScale: ScaleLinear<number, number>;
  yScale: ScaleLinear<number, number>;
  /** Current zoom, so strokes and the control keep their size on screen. */
  zoom: number;
  /** `at` is the event's own time. */
  onRotate: (at: number) => void;
}

/** Axes over a whole region: box plots in rows or columns, each with a control that turns them the other way. */
export default function BoxPlotLayer({ rows, columns, orient, xScale, yScale, zoom: k, onRotate }: BoxPlotLayerProps) {
  const layerRef = useRef<SVGGElement>(null);
  const target = orient === "h" ? 0 : 1;
  // Where the turn stands: 0 is rows, 1 is columns. It follows `orient`.
  const [turn, setTurn] = useState(target);
  const turnRef = useRef(turn);
  useEffect(() => {
    const from = turnRef.current;
    if (from === target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reduced ? 0 : TURN_MS * Math.abs(target - from);
    let start: number | null = null;
    let raf = requestAnimationFrame(function frame(now) {
      start ??= now;
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      turnRef.current = t < 1 ? lerp(from, target, t) : target;
      setTurn(turnRef.current);
      if (t < 1) raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [target]);

  const rowGeoms = useMemo(
    () => rows.map((bin) => bin && { index: bin.index, g: boxGeom(bin, true, xScale, yScale) }).filter((b) => b != null),
    [rows, xScale, yScale],
  );
  const columnGeoms = useMemo(
    () => columns.map((bin) => bin && { index: bin.index, g: boxGeom(bin, false, xScale, yScale) }).filter((b) => b != null),
    [columns, xScale, yScale],
  );

  // The controls are away while the boxes turn, so a turn made from the keyboard
  // hands the focus back to the one in the same place once they have settled.
  const settled = turn === target;
  const refocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!settled || refocus.current == null) return;
    const controls = layerRef.current?.querySelectorAll<SVGGElement>(".box-flip");
    if (controls?.length) controls[Math.min(refocus.current, controls.length - 1)].focus();
    refocus.current = null;
  }, [settled]);

  if (turn > FOLDED && turn < UNFOLDING) {
    const t = ease((turn - FOLDED) / (UNFOLDING - FOLDED));
    // The middle of the plot, where the two axes cross.
    const cx = xScale(0);
    const cy = yScale(0);
    return (
      <g className="agg-boxplot" data-turning ref={layerRef} transform={`rotate(${90 * t},${cx},${cy})`}>
        {boxTurn(rowGeoms.map((b) => b.g), columnGeoms.map((b) => b.g), cx, cy, t).map((b, i) => (
          <g key={i}>
            <rect className="box-rect" x={b.x} y={b.y} width={b.w} height={b.h} rx={3} strokeWidth={1 / k} />
            <line className="box-median" x1={b.median} x2={b.median} y1={b.y} y2={b.y + b.h} strokeWidth={2 / k} />
          </g>
        ))}
      </g>
    );
  }

  const horiz = turn <= FOLDED;
  const extend = ease(horiz ? 1 - turn / FOLDED : (turn - UNFOLDING) / (1 - UNFOLDING));
  const label = horiz ? "Rotate box plot to vertical" : "Rotate box plot to horizontal";
  return (
    <g className="agg-boxplot" ref={layerRef}>
      {(horiz ? rowGeoms : columnGeoms).map(({ index, g }, i) => {
        // In the top right corner, or centred on a box too small to hold it.
        const controlX = g.rectX + Math.max(g.rectW - 26 / k, (g.rectW - 24 / k) / 2);
        const controlY = g.rectY + Math.min(2 / k, (g.rectH - 24 / k) / 2);
        return (
          <g key={`${horiz ? "h" : "v"}-${index}`} className="box" role="group" aria-label={`Box ${index + 1}`}>
            <BoxGlyph g={g} k={k} extend={extend} />
            {settled && (
              <g
                className="box-flip"
                role="button"
                tabIndex={0}
                aria-label={label}
                transform={`translate(${controlX},${controlY}) scale(${1 / k})`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRotate(e.timeStamp);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.stopPropagation();
                  refocus.current = i;
                  onRotate(e.timeStamp);
                }}
              >
                <title>{label}</title>
                <rect className="box-flip-plate" width="24" height="24" rx="4" />
                {/* The arrow runs the way the boxes will turn: clockwise into columns, and back again into rows. */}
                <path
                  d={horiz ? "M18.5 4v4.5H14M18.5 8.5a7.4 7.4 0 1 0 0 7" : "M5.5 4v4.5H10M5.5 8.5a7.4 7.4 0 1 1 0 7"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}
