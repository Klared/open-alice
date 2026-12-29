import { useLayoutEffect, useRef } from "react";
import { DOMAIN_LABELS, DOMAIN_ORDER } from "../../lib/geoAggregate";
import { SHARD_IDS, SHARD_LABELS, type ShardId, type ShardField } from "../../lib/shards";
import { useAppState } from "../../state/AppState";
import ScopeLabel from "./ScopeLabel";
import "./ResearchPath.css";

function Turn() {
  return (
    <svg className="research-turn" width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M2 1.5v5a2 2 0 0 0 2 2h8" />
      <path d="M12 8.5 8.5 5.1M12 8.5 8.5 12" />
    </svg>
  );
}

/**
 * One step down, ported from the OpenAlice lab's Deep Ontology sketch (MIT).
 * The subfield takes the exact place the field's name had: the field rises and
 * then slides out of the way, the turn is drawn, and the new name comes in.
 * Returns what stops it, so a quick second choice never plays over the first.
 */
function animateDescent(path: HTMLElement): (() => void) | undefined {
  const row = path.querySelector<HTMLElement>(".path-shard");
  const parent = row?.querySelector<HTMLElement>(".path-name");
  const label = path.querySelector<HTMLElement>(".path-subfield");
  const suffix = path.parentElement?.querySelector<HTMLElement>(".place-period");
  if (!row || !parent || !label || !suffix) return;
  // Keeps the field's name visible until it has settled; then the stylesheet may put it away.
  path.dataset.descending = "";
  const from = parent.getBoundingClientRect();
  const to = label.getBoundingClientRect();
  const x = to.left - from.left;
  const y = to.top - from.top;
  const ease = "cubic-bezier(.36,0,.2,1)";
  const rise = row.animate(
    [
      { transform: `translate(${x}px, ${y}px)`, easing: ease },
      { transform: `translate(${x}px, 0)`, offset: 0.54, easing: ease },
      { transform: "translate(0, 0)" },
    ],
    { duration: 460 },
  );
  const endRise = () => delete path.dataset.descending;
  rise.onfinish = endRise;
  const animations = [
    rise,
    suffix.animate([{ transform: `translateX(${from.width - to.width}px)` }, { transform: "translateX(0)" }], {
      delay: 200,
      duration: 380,
      easing: ease,
      fill: "backwards",
    }),
    label.animate([{ opacity: 0, transform: "translateX(-4px)" }, { opacity: 1, transform: "translateX(0)" }], {
      delay: 610,
      duration: 220,
      easing: "cubic-bezier(.22,.7,.25,1)",
      fill: "backwards",
    }),
  ];
  // The bend first, then both sides of the arrowhead from its tip.
  row.querySelectorAll<SVGPathElement>(".research-turn path").forEach((line, i) => {
    const dash = Math.ceil(line.getTotalLength()) + 1 + "px";
    animations.push(
      line.animate(
        [
          { strokeDasharray: dash, strokeDashoffset: dash, opacity: 0 },
          { opacity: 1, offset: 0.12 },
          { strokeDasharray: dash, strokeDashoffset: "0px", opacity: 1 },
        ],
        { delay: i ? 605 : 460, duration: i ? 90 : 160, easing: "ease-out", fill: "backwards" },
      ),
    );
  });
  return () => {
    rise.onfinish = null;
    endRise();
    animations.forEach((animation) => animation.cancel());
  };
}

interface ResearchPathProps {
  /** The shard manifest entry of the field, which names the subfields of all but Quantum. */
  field: ShardField | undefined;
  open: boolean;
  onOpen: (open: boolean) => void;
}

/**
 * Where the reading stands: the field, and under it the subfield picked in a
 * view. At the top the name opens the list of fields; under a subfield it
 * leads back up. Subfields themselves are picked in the views' colour bars.
 */
export default function ResearchPath({ field, open, onOpen }: ResearchPathProps) {
  const { state, dispatch } = useAppState();
  const root = useRef<HTMLDivElement>(null);
  const rootName = useRef<HTMLButtonElement>(null);
  const { shard } = state;
  // The step below the field: a Quantum domain, or a subfield the manifest names.
  const options = shard === "quantum" ? DOMAIN_ORDER.map((id) => ({ id: id as string, name: DOMAIN_LABELS[id] })) : (field?.subfields ?? []);
  const position = options.findIndex((o) => o.id === (shard === "quantum" ? state.subfield : state.niche));
  const subfield = position < 0 ? null : options[position].id;
  const label = SHARD_LABELS[shard];

  // Only a step down plays. Going back up is immediate, as in the sketch, and
  // so is a page put back by the browser or opened with a subfield.
  const previous = useRef(subfield);
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = subfield;
    if (last || !subfield || !root.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    return animateDescent(root.current);
  }, [subfield]);

  function pick(next: ShardId) {
    onOpen(false);
    dispatch({ type: "SET_SHARD", shard: next });
    rootName.current?.focus({ preventScroll: true });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>(".research-menu button") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length].focus();
  }

  return (
    <div className="research-path" ref={root} data-depth={subfield ? 2 : 1} onKeyDown={onKeyDown}>
      <span className="path-shard">
        <button
          ref={rootName}
          type="button"
          className={"path-name" + (open ? " open" : "")}
          aria-expanded={subfield ? undefined : open}
          aria-label={subfield ? `Show all ${label}` : `${label}: change field`}
          title={subfield ? `Show all ${label}` : undefined}
          onClick={(e) => {
            e.stopPropagation();
            if (subfield) {
              onOpen(false);
              dispatch(shard === "quantum" ? { type: "SET_SUBFIELD", subfield: null } : { type: "SET_NICHE", niche: null });
            } else onOpen(!open);
          }}
        >
          {label}
        </button>
        {subfield && <Turn />}
      </span>
      {subfield && (
        <span className="path-subfield" aria-current="true">
          <ScopeLabel label={options[position].name} position={position} />
        </span>
      )}
      {open && !subfield && (
        <div className="inst-menu glass-panel research-menu" role="group" aria-label="Change field" onClick={(e) => e.stopPropagation()}>
          {SHARD_IDS.filter((id) => id !== shard).map((id) => (
            <button key={id} type="button" className="inst-opt" onClick={() => pick(id)}>
              {SHARD_LABELS[id]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
