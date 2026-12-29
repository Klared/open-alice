import { useRef } from "react";
import { DOMAIN_LABELS } from "../../lib/geoAggregate";
import { SHARD_IDS, SHARD_LABELS, type ShardId } from "../../lib/shards";
import { useAppState } from "../../state/AppState";
import "./ResearchPath.css";

function Turn() {
  return (
    <svg className="research-turn" width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M2 1.5v5a2 2 0 0 0 2 2h8M8.5 5.1 12 8.5 8.5 12" />
    </svg>
  );
}

interface ResearchPathProps {
  open: boolean;
  onOpen: (open: boolean) => void;
}

/**
 * Where the reading stands: the field, and under it the subfield picked in a
 * view. At the top the name opens the list of fields; under a subfield it
 * leads back up. Subfields themselves are picked in the views' colour bars.
 */
export default function ResearchPath({ open, onOpen }: ResearchPathProps) {
  const { state, dispatch } = useAppState();
  const root = useRef<HTMLDivElement>(null);
  const rootName = useRef<HTMLButtonElement>(null);
  const { shard, subfield } = state;
  const label = SHARD_LABELS[shard];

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
              dispatch({ type: "SET_SUBFIELD", subfield: null });
            } else onOpen(!open);
          }}
        >
          {label}
        </button>
        {subfield && <Turn />}
      </span>
      {subfield && (
        <span className="path-subfield" aria-current="true">
          {DOMAIN_LABELS[subfield]}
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
