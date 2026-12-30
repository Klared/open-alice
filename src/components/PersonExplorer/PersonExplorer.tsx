import { studyInstitutionName } from "../../lib/studyInstitutionName";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Person } from "../../types";
import type { FieldAxes } from "../../types/fieldPeople";
import { doiUrl, fetchPapers, hasUmap, openAlexWorkUrl, type CorpusPaper, type FieldPaper, type PersonPaper } from "../../lib/personPapers";
import { pickHighlights } from "../../lib/highlights";
import { topicFrame } from "../../lib/topicLayout";
import { DOMAIN_COLORS_VIVID } from "../../lib/ternary";
import { domainTint, NO_SUBFIELD_COLOUR, subfieldTint } from "../../lib/paperTint";
import { DetailContext } from "../TableView/DetailContext";
import ExplorerControls from "./ExplorerControls";
import PaperCard, { CardPresence } from "./PaperCard";
import { useYearRangeDemo } from "./useYearRangeDemo";
import PaperCube, { type BranchSelection, type CubeMode, type PaperAnchor } from "../PaperCube/PaperCube";
import "../PaperCube/PaperCube.css";
import "./PersonExplorer.css";
import { RichTitle } from "../RichTitle/RichTitle";
import { YearWindowContext, type YearWindow } from "../YearlyChart/YearWindowContext";
import { PaperFocusContext, type PaperFocus } from "./PaperFocusContext";

interface PersonExplorerProps {
  person: Person;
  /** Left-hand pane: the same detail panel the table row expands to. */
  detail: ReactNode;
  onClose: () => void;
  /** Rendered inline (inside the expanded table row) instead of as a full-screen modal: no backdrop, no close
   * button, a fixed-height region. Esc still calls `onClose`. */
  embedded?: boolean;
}

const INITIAL_VIEW = { n: 0 };
/** A row of the List takes this long to open (.detail-collapse); its papers wait for it. */
const ROW_OPENS_MS = 300;
const DOMAINS = [
  ["sensing", "Sensing"],
  ["communication", "Communication"],
  ["computing", "Computing"],
] as const;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Which subfields a paper is in. They are independent of each other, so there are no percentages. */
function SubfieldsOf({ paper, field }: { paper: FieldPaper; field: FieldAxes }) {
  if (!paper.subfields.length) {
    return <p className="pe-card-none">{paper.hasAbstract ? "In none of the subfields." : "Only its title is known, so it was not assigned to a subfield."}</p>;
  }
  return (
    <ul className="pe-card-domains">
      {paper.subfields.map((i) => <li key={i}><i style={{ background: field.subfields[i].colour }} />{field.subfields[i].name}</li>)}
    </ul>
  );
}

export default function PersonExplorer({ person, detail, onClose, embedded = false }: PersonExplorerProps) {
  const { field } = useContext(DetailContext); // null in Quantum
  const fieldId = field?.id ?? null;
  const tintOf = useMemo(() => (field ? subfieldTint(field) : domainTint), [field]);
  const legend = field
    ? [...field.subfields.map((s) => [s.colour, s.name]), [NO_SUBFIELD_COLOUR, "No subfield"]]
    : DOMAINS.map(([k, label]) => [DOMAIN_COLORS_VIVID[k], label]);
  const modalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (embedded) return;
    const prior = document.activeElement as HTMLElement | null;
    modalRef.current?.querySelector<HTMLButtonElement>(".pe-close")?.focus({preventScroll:true});
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const nodes = [...(modalRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,select,[tabindex="0"]') ?? [])]
        .filter(node => !node.closest('[inert]') && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
      const first=nodes[0], last=nodes[nodes.length-1];
      if (!first) return;
      if (event.shiftKey && (document.activeElement===first || !modalRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement===last || !modalRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown",trap);
    return () => { document.removeEventListener("keydown",trap); if(prior?.isConnected) prior.focus({preventScroll:true}); };
  },[embedded]);
  // In the List the papers wait until the row has opened, so their arrival is seen.
  const [introAllowed, setIntroAllowed] = useState(!embedded);
  useEffect(() => {
    if (introAllowed) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setIntroAllowed(true), reduced ? 0 : ROW_OPENS_MS);
    return () => clearTimeout(timer);
  }, [introAllowed]);
  const [papers, setPapers] = useState<CorpusPaper[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<CubeMode>("papers");
  const ghost = true;
  const [colourByDomain, setColourByDomain] = useState(false);
  const [colourSettled, setColourSettled] = useState(false);
  const onColourSettled = useCallback(() => setColourSettled(true), []);
  const [anchor, setAnchor] = useState<PaperAnchor | null>(null);
  const [revealYear, setRevealYear] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);
  const [hoveredPaper, setHoveredPaper] = useState<number | null>(null);
  const paperFocus = useMemo<PaperFocus>(
    () => ({ hover: setHoveredPaper, select: (wid) => { setBranch(null); setSelected(wid); } }),
    [],
  );
  const onReveal = useCallback((year: number, done: boolean) => { setRevealYear(year); setReady(done); }, []);
  const onAnchor = useCallback((next: PaperAnchor | null) => setAnchor(old => old && next && Math.abs(old.x-next.x) < 0.5 && Math.abs(old.y-next.y) < 0.5 && Math.abs(old.radius-next.radius) < 0.5 && old.width === next.width && old.height === next.height ? old : next), []);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [branch, setBranch] = useState<BranchSelection | null>(null);
  const changeMode = (m: CubeMode) => {
    setBranch(null);
    setMode(m);
    setSelected(null);
  };

  useEffect(() => {
    let alive = true;
    fetchPapers(fieldId, person.id)
      .then((p) => alive && setPapers(p))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [fieldId, person.id]); // remounted per person (key in App), so state starts fresh

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selected !== null) setSelected(null);
      else if (branch) setBranch(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, selected, branch]);

  const bounds = useMemo<[number, number] | null>(() => {
    const ys = (papers ?? []).map((p) => p.year).filter((y) => y > 0);
    return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
  }, [papers]);

  const { handleYear: demoHandleYear, rotation: demoRotation, complete: introComplete } = useYearRangeDemo(ready, bounds, setRange);
  const [lo, hi] = range ?? bounds ?? [0, 0];
  const filtered = !!bounds && (lo !== bounds[0] || hi !== bounds[1]);
  const umapAvailable = useMemo(() => (papers ?? []).some(hasUmap), [papers]);
  // Keep the first year's centre as the origin, independently of the visible year window.
  const frame = useMemo(() => topicFrame(papers ?? []), [papers]);
  // In the Topics space only papers with a UMAP position can be placed.
  const visible = useMemo(
    () => (papers ?? []).filter((p) => p.year >= lo && p.year <= hi && hasUmap(p)),
    [papers, lo, hi],
  );
  const highlights = useMemo(() => pickHighlights(visible), [visible]);
  const setWindow = (r: [number, number]) => {
    setBranch(null);
    setRange(bounds && r[0] === bounds[0] && r[1] === bounds[1] ? null : r);
  };
  const yearWindow: YearWindow | null = bounds
    ? { min: bounds[0], max: bounds[1], lo, hi, filtered, revealYear, ready: ready || !umapAvailable, demoHandleYear, onHoverYear: setHoveredYear, onChange: setWindow, onReset: () => setWindow(bounds) }
    : null;
  const sel = selected == null ? null : (visible.find((p) => p.wid === selected) ?? null);

  return (
    <div className={embedded ? "pe-embedded" : "person-explorer"} onMouseDown={(e) => !embedded && e.target === e.currentTarget && onClose()} onClickCapture={e => {
      const target = e.target as Element;
      // Canvas picking handles blank space, the same paper, and switching papers.
      if (!target.closest(".pe-card, .pe-stage canvas")) { setSelected(null); setBranch(null); }
    }}>
      <div className={"pe-modal" + (embedded ? " embedded" : "")} ref={modalRef} role={embedded ? "region" : "dialog"} aria-modal={embedded ? undefined : true} aria-label={`Details for ${person.name}`}>
        {!embedded && <button type="button" className="pe-close rail-btn glass-panel" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <i className="ph-light ph-x" />
        </button>}
        <div className="pe-left">
          <div className="pe-head">
            <div className="pe-name">{person.name}</div>
            <div className="pe-inst">{studyInstitutionName(person.institution)}</div>
          </div>
          <YearWindowContext.Provider value={yearWindow}>
            <PaperFocusContext.Provider value={paperFocus}>{detail}</PaperFocusContext.Provider>
          </YearWindowContext.Provider>
        </div>

        <div className="pe-right">
          <div className="pe-stage">
            {introAllowed && umapAvailable && <PaperCube
              wheelZoom={!embedded}
              papers={visible}
              yearMin={lo}
              yearMax={hi}
              sizeBy="constant"
              selectedWid={selected}
              onSelect={wid => { setBranch(null); setSelected(current => current === wid ? null : wid); }}
              selectedBranch={branch}
              onSelectBranch={next => {
                setSelected(null);
                setBranch(old => old && next && old.from.wid === next.from.wid && old.to.wid === next.to.wid ? null : next);
              }}
              mode={mode}
              space="umap"
              frame={frame}
              ghost={ghost}
              colourByDomain={colourByDomain}
              tintOf={tintOf}
              onAnchor={onAnchor}
              onReveal={onReveal}
              onColourSettled={onColourSettled}
              highlights={highlights}
              view={INITIAL_VIEW}
              demoRotation={demoRotation}
              hoveredYear={hoveredYear}
              hoveredWid={hoveredPaper}
            />}
            <ExplorerControls
              mode={mode}
              onMode={changeMode}
              colourName={field ? "subfield" : "domain"}
              colourByDomain={colourByDomain}
              onColourByDomain={value => { setColourSettled(false); setColourByDomain(value); }}
            />
            {!papers && !error && <div className="pe-msg">Loading papers…</div>}
            {error && <div className="pe-msg">Couldn't load papers ({error})</div>}
            {papers && papers.length > 0 && !umapAvailable && <div className="pe-msg">Topic positions are not yet available for these papers.</div>}
            {papers && papers.length === 0 && <div className="pe-msg">No papers in the corpus for this person.</div>}
            <div className="pe-metadata">
            {introComplete && <div key={mode} id="pe-view-description" className="pe-context-help">
              <p>{mode === "trajectory" ? "Connects each year’s most-cited paper in time order. The line marks annual highlights, not citation links."
                : "Each leaf is a paper. Height shows year; horizontal proximity suggests topic similarity."}</p>
            </div>}
            {colourByDomain && colourSettled && ready && (
              <div id="pe-domain-legend" className={"pe-domain-key" + (field ? " is-subfields" : "")} aria-label={field ? "Subfield colours" : "Domain colours"}>
                <div>{legend.map(([colour, label]) => <span key={label}><i style={{ background: colour }} />{label}</span>)}</div>
                <small>Alice’s interpretation · {field ? "blended colours show a paper in several subfields" : "blended colours show domain shares"}</small>
              </div>
            )}
            </div>
            <CardPresence>{branch && anchor && (
              <PaperCard key={`${branch.from.wid}-${branch.to.wid}`} anchor={anchor} label="Yearly path segment" variant="branch">
                <strong>{branch.from.year} → {branch.to.year}</strong>
                <p>Connects the most-cited paper from {branch.from.year} ({plural(branch.from.citations, "citation")}) to the most-cited paper from {branch.to.year} ({plural(branch.to.citations, "citation")}).</p>
                <p>One paper per publication year, joined in time order. Ties use a stable work-ID order; a year with no citations still contributes one paper.</p>
              </PaperCard>
            )}</CardPresence>
            <CardPresence>{sel && anchor && (
              <PaperCard key={sel.wid} anchor={anchor}>
                <div className="pe-card-title">{sel.title ? <RichTitle text={sel.title} /> : "(untitled)"}</div>
                <div className="pe-card-meta">
                  {sel.year} · {plural(sel.citations, "citation")} · {plural(sel.authors, "author")}
                </div>
                {mode === "trajectory" && !highlights.some(p => p.wid === sel.wid) && <p className="pe-card-meta">Not selected as this year’s most-cited paper.</p>}
                <section className="pe-card-interpretation" aria-label="Alice’s interpretation">
                  <div className="pe-card-section-label">Alice’s interpretation</div>
                  {field ? <SubfieldsOf paper={sel as CorpusPaper as FieldPaper} field={field} /> : (
                    <dl className="pe-card-domains">
                      {DOMAINS.map(([k, label]) => <div key={k}><dt><i style={{ background: DOMAIN_COLORS_VIVID[k] }} />{label}</dt><dd>{pct((sel as CorpusPaper as PersonPaper)[k])}</dd></div>)}
                    </dl>
                  )}
                </section>
                <div className="pe-card-links">
                  {sel.doi && (
                    <a href={doiUrl(sel.doi)} target="_blank" rel="noopener noreferrer">
                      DOI ↗
                    </a>
                  )}
                  <a href={openAlexWorkUrl(sel.wid)} target="_blank" rel="noopener noreferrer">
                    OpenAlex ↗
                  </a>
                </div>
              </PaperCard>
            )}</CardPresence>
          </div>
        </div>
      </div>
    </div>
  );
}
