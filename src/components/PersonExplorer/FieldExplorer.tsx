import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Person } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";
import { fmtInt } from "../../lib/format";
import { doiUrl, fetchFieldPapers, isPicked, openAlexWorkUrl, type FieldPaper, type PaperPick } from "../../lib/personPapers";
import { studyInstitutionName } from "../../lib/studyInstitutionName";
import { RichTitle } from "../RichTitle/RichTitle";
import { YearWindowContext, type YearWindow } from "../YearlyChart/YearWindowContext";
import "./PersonExplorer.css";
import "./FieldExplorer.css";

interface FieldExplorerProps {
  person: Person;
  field: FieldAxes;
  /** Left-hand pane: the profile. */
  detail: ReactNode;
  onClose: () => void;
  /** Inside the opened list row instead of as a window. */
  embedded?: boolean;
}

const plural = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;

/**
 * A researcher of Photonics or Nanofabrication: the profile, and their papers
 * by year with the subfields each one is in. Quantum's 3D view is not used:
 * its triangle has no place for four subfields, or for a paper in none.
 */
export default function FieldExplorer({ person, field, detail, onClose, embedded = false }: FieldExplorerProps) {
  const [papers, setPapers] = useState<FieldPaper[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [pick, setPick] = useState<PaperPick | null>(null);

  useEffect(() => {
    let alive = true;
    fetchFieldPapers(field.id, person.id)
      .then((p) => alive && setPapers(p))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [field.id, person.id]); // remounted per person, so state starts fresh

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const bounds = useMemo<[number, number] | null>(() => {
    const years = (papers ?? []).map((p) => p.year).filter((y) => y > 0);
    return years.length ? [Math.min(...years), Math.max(...years)] : null;
  }, [papers]);
  const [lo, hi] = range ?? bounds ?? [0, 0];
  const yearWindow: YearWindow | null = bounds && {
    min: bounds[0],
    max: bounds[1],
    lo,
    hi,
    filtered: range != null,
    onChange: (r) => setRange(r[0] === bounds[0] && r[1] === bounds[1] ? null : r),
    onReset: () => setRange(null),
  };

  // The bar chart's years narrow the list; the counts on the filters follow them.
  const inYears = useMemo(() => (papers ?? []).filter((p) => !range || (p.year >= range[0] && p.year <= range[1])), [papers, range]);
  const shown = useMemo(() => (pick == null ? inYears : inYears.filter((p) => isPicked(p, pick))), [inYears, pick]);
  const byYear = useMemo(() => {
    const groups = new Map<number, FieldPaper[]>();
    for (const p of shown) groups.set(p.year, [...(groups.get(p.year) ?? []), p]);
    return [...groups];
  }, [shown]);
  const filters: { key: PaperPick; name: string; colour: string | null }[] = [
    ...field.subfields.map((s, i) => ({ key: i, name: s.name, colour: s.colour })),
    { key: "none", name: "In no subfield", colour: null },
  ];

  return (
    <div className={embedded ? "pe-embedded" : "person-explorer"} onMouseDown={embedded ? undefined : (e) => e.target === e.currentTarget && onClose()}>
      <div
        className={"pe-modal" + (embedded ? " embedded" : "")}
        role={embedded ? "region" : "dialog"}
        aria-modal={embedded ? undefined : true}
        aria-label={`Details for ${person.name}`}
      >
        {!embedded && (
          <button type="button" className="pe-close rail-btn glass-panel" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <i className="ph-light ph-x" />
          </button>
        )}
        <div className="pe-left">
          <div className="pe-head">
            <div className="pe-name">{person.name}</div>
            <div className="pe-inst">{studyInstitutionName(person.institution)}</div>
          </div>
          <YearWindowContext.Provider value={yearWindow}>{detail}</YearWindowContext.Provider>
        </div>

        <section className="pe-right field-papers" aria-label={`${field.name} papers of ${person.name}`}>
          <div className="field-papers-head">
            <h2>
              {papers ? plural(shown.length, `${field.name.toLowerCase()} paper`) : `${field.name} papers`}
              {range && ` · ${lo}–${hi}`}
            </h2>
            <div className="field-filters" role="group" aria-label="Show the papers of one subfield">
              {filters.map(({ key, name, colour }) => (
                <button key={key} type="button" aria-pressed={pick === key} onClick={() => setPick(pick === key ? null : key)}>
                  <i className={colour ? undefined : "is-none"} style={{ background: colour ?? undefined }} aria-hidden="true" />
                  {name} <b>{fmtInt(inYears.filter((p) => isPicked(p, key)).length)}</b>
                </button>
              ))}
            </div>
            <p className="field-remark">Provisional subfields. A paper can be in several, so these numbers overlap.</p>
          </div>
          <div className="field-papers-list">
            {error ? (
              <p className="detail-empty">The papers could not be loaded ({error}).</p>
            ) : !papers ? (
              <p className="detail-empty">Loading papers…</p>
            ) : !shown.length ? (
              <p className="detail-empty">{papers.length ? "No papers match these filters." : "No papers are listed for this researcher."}</p>
            ) : (
              byYear.map(([year, list]) => (
                <section key={year} aria-label={year > 0 ? String(year) : "Year unknown"}>
                  <h3>{year > 0 ? year : "Year unknown"}</h3>
                  <ul>
                    {list.map((p) => (
                      <li key={p.wid}>
                        <div className="field-paper-title">{p.title ? <RichTitle text={p.title} /> : "(untitled)"}</div>
                        <div className="field-paper-tags">
                          {p.subfields.map((i) => (
                            <span key={i}>
                              <i style={{ background: field.subfields[i].colour }} aria-hidden="true" />
                              {field.subfields[i].name}
                            </span>
                          ))}
                          {!p.subfields.length && (
                            <span>
                              <i className="is-none" aria-hidden="true" />
                              {p.hasAbstract ? "In no subfield" : "In no subfield: only its title is available"}
                            </span>
                          )}
                        </div>
                        <div className="field-paper-meta">
                          {plural(p.citations, "citation")} · {plural(p.authors, "author")}
                          {p.doi && (
                            <a href={doiUrl(p.doi)} target="_blank" rel="noopener noreferrer">
                              DOI ↗
                            </a>
                          )}
                          <a href={openAlexWorkUrl(p.wid)} target="_blank" rel="noopener noreferrer">
                            OpenAlex ↗
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
