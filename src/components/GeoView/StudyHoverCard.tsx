import { useLayoutEffect, useRef, type ReactNode } from "react";
import { placeMapCard, type CardSide, type Obstacle } from "../../lib/cardPlacement";
import { scopePanelRef, setPanelObscured } from "../ScopePanel/panelBridge";

const LEGIBLE = 8; // px: smaller than this a count on the map is a smudge
const LANE_SAMPLES = 12;

const shown = (el: Element) => getComputedStyle(el).visibility !== "hidden";
const overlap = (a: DOMRect, b: { left: number; top: number; right: number; bottom: number }) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * The card of a university on the map. It takes the free place nearest to
 * `anchor` that keeps clear of the panel, the controls, the logos, the lanes
 * and their counts. When there is none, what it has to cover gives way: the
 * panel softens, and counts under the card or the panel are put out. The card
 * lists those pairs. It never takes the pointer, so it cannot end its own hover.
 */
export function StudyHoverCard({ id, anchor, preferred, children }: {
  id?: string;
  anchor: SVGGraphicsElement;
  preferred: CardSide;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // After every render, as a period or a domain changes both the counts and the card. It is written straight to
  // the card: the same map gives the same place, so nothing moves while the same university stays pointed at.
  useLayoutEffect(() => {
    const card = ref.current!;
    const svg = anchor.ownerSVGElement;
    const counts = () => [...(svg?.querySelectorAll<SVGTextElement>(".geo-road-count") ?? [])];
    const place = () => {
      const panel = scopePanelRef.current?.getBoundingClientRect();
      const box = anchor.getBoundingClientRect();
      const numbers = counts().map((el) => {
        el.style.visibility = "";
        return { el, box: el.getBoundingClientRect() };
      });
      const obstacles: Obstacle[] = [];
      const avoid = ({ left, top, right, bottom }: DOMRect, weight: number) => {
        if (right > left && bottom > top) obstacles.push({ left, top, right, bottom, weight });
      };
      if (panel) avoid(panel, 6000);
      document.querySelectorAll(".panel-rail, .panel-return-eye, .colophon").forEach((el) => shown(el) && avoid(el.getBoundingClientRect(), 15000));
      // What the panel already hides, as on a phone, is not worth keeping clear of.
      const inSight = (b: DOMRect) => !panel || !overlap(panel, b);
      if (inSight(box)) avoid(box, 30000);
      for (const n of numbers) if (inSight(n.box)) avoid(n.box, 1500);
      const logos = svg?.querySelectorAll(".geo-scene:not(.geo-scene-out) .institution-logo") ?? [];
      logos.forEach((el) => !el.contains(anchor) && inSight(el.getBoundingClientRect()) && avoid(el.getBoundingClientRect(), 1200));
      svg?.querySelectorAll(".geo-scene:not(.geo-scene-out) .geo-road-stop .dot").forEach((el) => inSight(el.getBoundingClientRect()) && avoid(el.getBoundingClientRect(), 150));
      const points: { x: number; y: number; weight: number }[] = [];
      svg?.querySelectorAll<SVGPathElement>(".geo-roads-lanes path").forEach((path) => {
        const matrix = path.getScreenCTM();
        // The path's own points, as asking the browser for points along the curve is slow. They hug the line.
        const xy = path.getAttribute("d")?.match(/-?[\d.]+/g)?.map(Number) ?? [];
        const pairs = xy.length >> 1;
        if (!matrix || !pairs) return;
        for (let i = 0; i <= LANE_SAMPLES; i++) {
          const at = 2 * Math.round(((pairs - 1) * i) / LANE_SAMPLES);
          const { x, y } = new DOMPoint(xy[at], xy[at + 1]).matrixTransform(matrix);
          if (inSight(new DOMRect(x, y))) points.push({ x, y, weight: 40 });
        }
      });

      const [w, h] = [card.offsetWidth, card.offsetHeight];
      const spot = placeMapCard({ anchor: box, preferred, width: w, height: h, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, obstacles, points });
      const covers = { left: spot.x, top: spot.y, right: spot.x + w, bottom: spot.y + h };
      const sideways = spot.side === "left" || spot.side === "right";
      const arrow = Math.max(16, Math.min(sideways ? (box.top + box.bottom) / 2 - spot.y : (box.left + box.right) / 2 - spot.x, (sideways ? h : w) - 16));
      card.style.left = `${spot.x}px`;
      card.style.top = `${spot.y}px`;
      card.style.setProperty("--card-arrow", `${arrow}px`);
      card.style.transformOrigin = { right: `0 ${arrow}px`, left: `100% ${arrow}px`, bottom: `${arrow}px 0`, top: `${arrow}px 100%`, none: "50% 50%" }[spot.side ?? "none"];
      card.dataset.side = spot.side ?? "none";
      card.dataset.ready = "true";

      setPanelObscured(!!panel && overlap(panel, covers));
      const scale = svg?.getScreenCTM()?.a ?? 1;
      for (const n of numbers) {
        const lost = 11 * scale < LEGIBLE || overlap(n.box, covers) || (!!panel && overlap(n.box, panel));
        if (lost) n.el.style.visibility = "hidden";
      }
    };
    place();
    let first = true; // it reports the size it starts with, which has just been used
    const observer = new ResizeObserver(() => {
      if (!first) place();
      first = false;
    });
    if (scopePanelRef.current) observer.observe(scopePanelRef.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      setPanelObscured(false);
      counts().forEach((el) => (el.style.visibility = ""));
    };
  });
  return (
    <div ref={ref} id={id} role="tooltip" className="geo-hover-card glass-panel study-hover-card">
      <span className="study-card-arrow" aria-hidden="true" />
      {children}
    </div>
  );
}
