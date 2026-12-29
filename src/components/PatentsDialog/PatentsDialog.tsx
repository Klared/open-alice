import { useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { useAppState } from "../../state/AppState";
import { CoPatentsContext } from "../../state/CoPatentsContext";
import type { Person } from "../../types";
import "./PatentsDialog.css";

interface PatentsDialogProps {
  person: Person;
  onClose: () => void;
  knownPersonIds?: Set<string>;
  /** The view's own jump to a person (scope change, zoom, title swap), the same
   * one the card's collaborator chips use. Without it the dialog only pins. */
  onPinPerson?: (id: string) => void;
}

/** Dedupes a list of {id, name} entries by name (case-sensitive exact
 * match), keeping the first occurrence — the same real person sometimes
 * has two different OpenAlex ids in the source data, which otherwise shows
 * up as visually duplicate co-inventor entries even though the (unique)
 * ids keep React happy. */
function dedupeByName<T extends { name: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.name)) continue;
    seen.add(item.name);
    out.push(item);
  }
  return out;
}

/** Modal listing the patents a person co-authored with other tracked
 * researchers. Opened from the "Co-patents" button in Tooltip.
 * Portaled to document.body (same reasoning as Rail's Popout: a nested
 * backdrop-filter under an ancestor that already has one samples the
 * ancestor's blurred output instead of the real page). */
export default function PatentsDialog({ person, onClose, knownPersonIds, onPinPerson }: PatentsDialogProps) {
  const { dispatch } = useAppState();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const coPatents = useContext(CoPatentsContext).get(person.id) ?? [];

  function goToPerson(id: string) {
    onClose();
    if (onPinPerson) onPinPerson(id);
    else dispatch({ type: "SET_PINNED", id });
  }

  return createPortal(
    <div
      className="patents-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="patents-dialog glass-panel" role="dialog" aria-modal="true" aria-labelledby="patents-dialog-title">
        <div className="patents-dialog-head">
          <h3 id="patents-dialog-title">{person.name} · co-patents</h3>
          <button className="tip-close" type="button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="patents-dialog-list">
          {coPatents.length ? (
            coPatents.map((p) => {
              const coInventors = dedupeByName(
                p.inventors.filter(
                  (other) => other.id !== person.id && other.name !== person.name,
                ),
              );
              return (
                <div className="patent-row" key={p.epo_id}>
                  {p.link ? (
                    <a href={p.link} target="_blank" rel="noopener noreferrer">
                      {p.title || p.epo_id}
                    </a>
                  ) : (
                    <span className="patent-unlinked">{p.title || `${p.epo_id} (no title in this export)`}</span>
                  )}
                  {/* Without a title the number is already the heading. */}
                  {(p.title || p.link) && (
                    <div className="patent-meta">
                      {p.epo_id}
                      {p.year ? ` · ${p.year}` : ""}
                    </div>
                  )}
                  {coInventors.length > 0 && (
                    <div className="patent-meta patent-co-inventors">
                      Also invented by:{" "}
                      {coInventors.map((other, i) => (
                        <span key={other.id}>
                          {!knownPersonIds || knownPersonIds.has(other.id) ? (
                            <button
                              type="button"
                              className="patent-co-inventor-btn"
                              onClick={() => goToPerson(other.id)}
                            >
                              {other.name}
                            </button>
                          ) : (
                            <span className="patent-co-inventor-plain">{other.name}</span>
                          )}
                          {i < coInventors.length - 1 ? ", " : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="patent-empty">No co-authored patents for this person.</div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
