import { useEffect, useMemo, useState } from "react";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import { cell, segments, summits } from "./terrain";
import { terrainBitmap } from "./terrainBitmap";
import type { HeatNode } from "./universityHeat";

const neutral = "#94a4ac";
const colours: Record<string, string> = DOMAIN_COLORS_VIVID;

// A single density field sets every isoline. The pattern changes its ink
// without moving peaks, displacing campuses or stacking three heat scales.
export function TerrainPaint({ id, nodes, order }: {
  id:string; nodes:HeatNode[]; order:string[];
}) {
  const cells = useMemo(() => {
    const peaks = summits(nodes);
    return peaks.map(site => ({ ...site, bounds:cell(site,peaks), parts:segments(site.mix,order) }));
  },[nodes,order]);
  const ink = useMemo(() => terrainBitmap(cells, colours, neutral), [cells]);
  // When the data changes, keep showing the previous ink until the new one is decoded, so it never blinks out.
  const [shown, setShown] = useState(ink);
  useEffect(() => {
    let alive = true;
    const image = new Image();
    image.src = ink;
    const show = () => alive && setShown(ink);
    image.decode().then(show, show);
    return () => {
      alive = false;
    };
  }, [ink]);
  return <defs>
    <pattern id={id} patternUnits="userSpaceOnUse" width="1000" height="700">
      <image href={shown} width="1000" height="700" preserveAspectRatio="none" />
    </pattern>
  </defs>;
}
