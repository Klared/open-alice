import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ScaleLinear } from "d3-scale";
import type { BoxOrient } from "../../types";
import { boxGeom, boxTurnAt, pairBoxTurns, type BoxBin, type BoxGeom } from "../../lib/boxplot";

// The boxes turn one after another. Each eases out of its place and into the
// new one, and the run as a whole does the same: the first and last boxes set
// off further apart than those in the middle.
const BOX_MS = 320;
const GAP_ENDS_MS = 240; // between two starts, towards either end of the run
const GAP_DIP_MS = 130; // how much closer they are in the middle

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);

/** When each of `count` boxes sets off, in ms from the start of the turn. */
function startTimes(count: number): number[] {
  const starts = [0];
  for (let i = 0; i < count - 1; i++) {
    starts.push(starts[i] + GAP_ENDS_MS - GAP_DIP_MS * Math.sin((Math.PI * (i + 0.5)) / (count - 1)));
  }
  return starts;
}

function Outliers({ points, k, opacity }: { points: BoxGeom["outliers"]; k: number; opacity?: number }) {
  if (opacity === 0) return null;
  return (
    <g opacity={opacity}>
      {points.map((o, i) => (
        <circle key={i} className="box-outlier" cx={o.x} cy={o.y} r={2.2 / k} />
      ))}
    </g>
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
  const rowGeoms = useMemo(
    () => rows.map((bin) => bin && { index: bin.index, g: boxGeom(bin, true, xScale, yScale) }).filter((b) => b != null),
    [rows, xScale, yScale],
  );
  const columnGeoms = useMemo(
    () => columns.map((bin) => bin && { index: bin.index, g: boxGeom(bin, false, xScale, yScale) }).filter((b) => b != null),
    [columns, xScale, yScale],
  );

  // Where the turn stands: 0 is rows, 1 is columns. It follows `orient`.
  const [turn, setTurn] = useState(target);
  const turnRef = useRef(turn);
  const turns = useMemo(() => pairBoxTurns(rowGeoms.map((b) => b.g), columnGeoms.map((b) => b.g)), [rowGeoms, columnGeoms]);
  const starts = useMemo(() => startTimes(turns.length), [turns.length]);
  const turnMs = starts[starts.length - 1] + BOX_MS;
  useEffect(() => {
    const from = turnRef.current;
    if (from === target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reduced ? 0 : turnMs * Math.abs(target - from);
    let start: number | null = null;
    let raf = requestAnimationFrame(function frame(now) {
      start ??= now;
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      turnRef.current = t < 1 ? from + (target - from) * t : target;
      setTurn(turnRef.current);
      if (t < 1) raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [target, turnMs]);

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

  if (!settled) {
    const progress = turns.map((_, i) => ease(Math.min(1, Math.max(0, (turn * turnMs - starts[i]) / BOX_MS))));
    const moving = turns.map((box, i) => ({ i, box, t: progress[i] }));
    // Those on their way pass over those at rest.
    moving.sort((a, b) => Number(a.t > 0 && a.t < 1) - Number(b.t > 0 && b.t < 1));
    return (
      <g className="agg-boxplot" data-turning ref={layerRef}>
        {/* Outliers stay where they are: a row's go as its box leaves, a column's come as its box lands. */}
        {turns.map((box, i) => {
          const t = progress[i];
          return (
            <Fragment key={i}>
              {!box.spare && <Outliers points={box.rowOutliers} k={k} opacity={Math.max(0, 1 - 2 * t)} />}
              <Outliers points={box.columnOutliers} k={k} opacity={Math.max(0, 2 * t - 1)} />
            </Fragment>
          );
        })}
        {moving.map(({ i, box, t }) => {
          if (t === 0 && box.spare) return null;
          const p = boxTurnAt(box, t);
          const cap = p.thick / 4;
          return (
            <g key={i} transform={`translate(${p.x},${p.y}) rotate(${p.angle})`}>
              <line className="box-whisker" x1={p.whiskerLo} x2={-p.length / 2} strokeWidth={1 / k} />
              <line className="box-whisker" x1={p.length / 2} x2={p.whiskerHi} strokeWidth={1 / k} />
              <line className="box-whisker" x1={p.whiskerLo} x2={p.whiskerLo} y1={-cap} y2={cap} strokeWidth={1 / k} />
              <line className="box-whisker" x1={p.whiskerHi} x2={p.whiskerHi} y1={-cap} y2={cap} strokeWidth={1 / k} />
              <rect className="box-rect" x={-p.length / 2} y={-p.thick / 2} width={p.length} height={p.thick} rx={3} strokeWidth={1 / k} />
              <line className="box-median" x1={p.median} x2={p.median} y1={-p.thick / 2} y2={p.thick / 2} strokeWidth={2 / k} />
            </g>
          );
        })}
      </g>
    );
  }

  const horiz = orient === "h";
  const label = horiz ? "Rotate box plot to vertical" : "Rotate box plot to horizontal";
  return (
    <g className="agg-boxplot" ref={layerRef}>
      {(horiz ? rowGeoms : columnGeoms).map(({ index, g }, i) => {
        // In the top right corner, or centred on a box too small to hold it.
        const controlX = g.rectX + Math.max(g.rectW - 26 / k, (g.rectW - 24 / k) / 2);
        const controlY = g.rectY + Math.min(2 / k, (g.rectH - 24 / k) / 2);
        return (
          <g key={`${horiz ? "h" : "v"}-${index}`} className="box" role="group" aria-label={`Box ${index + 1}`}>
            <line className="box-whisker" x1={g.whiskerLoX1} y1={g.whiskerLoY1} x2={g.whiskerLoX2} y2={g.whiskerLoY2} strokeWidth={1 / k} />
            <line className="box-whisker" x1={g.whiskerHiX1} y1={g.whiskerHiY1} x2={g.whiskerHiX2} y2={g.whiskerHiY2} strokeWidth={1 / k} />
            <line className="box-whisker" x1={g.capLoX1} y1={g.capLoY1} x2={g.capLoX2} y2={g.capLoY2} strokeWidth={1 / k} />
            <line className="box-whisker" x1={g.capHiX1} y1={g.capHiY1} x2={g.capHiX2} y2={g.capHiY2} strokeWidth={1 / k} />
            <rect className="box-rect" x={g.rectX} y={g.rectY} width={g.rectW} height={g.rectH} rx={3} strokeWidth={1 / k} />
            <line className="box-median" x1={g.medianX1} y1={g.medianY1} x2={g.medianX2} y2={g.medianY2} strokeWidth={2 / k} />
            <Outliers points={g.outliers} k={k} />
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
              {/* The arrows run the way the boxes will turn. */}
              <path
                d={
                  horiz
                    ? "M6 9a6.5 6.5 0 0 1 11-2M6 4v5h5M18 15a6.5 6.5 0 0 1-11 2M18 20v-5h-5"
                    : "M18 9a6.5 6.5 0 0 0-11-2M18 4v5h-5M6 15a6.5 6.5 0 0 0 11 2M6 20v-5h5"
                }
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          </g>
        );
      })}
    </g>
  );
}
