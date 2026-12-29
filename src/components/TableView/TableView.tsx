import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useAppState, type PersonSort, type PlaceSort } from "../../state/AppState";
import { isGeoScope } from "../../lib/institutions";
import type { Person } from "../../types";
import { fmtInt } from "../../lib/format";
import { DOMAIN_LABELS, DOMAIN_ORDER } from "../../lib/geoAggregate";
import { matchesPersonSearch } from "../../lib/people";
import { studyInstitutionName } from "../../lib/studyInstitutionName";
import { DOMAIN_COLORS_VIVID, dominantDomainOf, type DomainKey } from "../../lib/ternary";
import YearlyChart from "../YearlyChart/YearlyChart";
import MetricHelp from "./MetricHelp";
import { registerUiState, takePendingUi } from "../../lib/navHistory";
import { takePanelRect } from "../ScopePanel/panelBridge";
import "./TableView.css";
import { RichTitle } from "../RichTitle/RichTitle";
import { DetailContext } from "./DetailContext";
import { PaperFocusContext } from "../PersonExplorer/PaperFocusContext";
import { fetchPersonPapers, type PersonPaper } from "../../lib/personPapers";
import { citationsSince, papersSince, sortFieldPeople, type FieldSortKey } from "../../lib/fieldData";
import { inSubfield } from "../../lib/fieldPeople";
import type { FieldAxes } from "../../types/fieldPeople";
import Explorer from "../PersonExplorer/Explorer";
import FieldPersonDetail from "../PersonExplorer/FieldPersonDetail";
import Unknown from "../Unknown";
import { useGoToResearcher } from "./useGoToResearcher";

interface TableViewProps {
  people: Person[]; // pre-filtered by App to the current scope (Nordics/country/university) and period
}

type SortKey =
  | "name"
  | "institution"
  | "country"
  | "topic"
  | "quantum_h_index"
  | "global_h_index"
  | "quantum_papers"
  | "total_papers"
  | "first_year"
  | "last_year"
  | FieldSortKey;

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "institution", label: "Institution" },
  { key: "quantum_h_index", label: "Corpus h-index" },
  { key: "quantum_papers", label: "Papers in corpus" },
];

/** The list of a field other than Quantum. Its figures follow the period, except the h-index. */
const fieldColumns = (field: FieldAxes): { key: FieldSortKey | null; label: string; title?: string }[] => [
  { key: "name", label: "Name" },
  { key: "university", label: "University" },
  { key: "papers", label: `${field.name} papers` },
  { key: "citations", label: "Citations" },
  { key: "h_index", label: `${field.name} h-index` },
  { key: "last_year", label: "Last year", title: "Year of their last paper of the field that names this university" },
  { key: null, label: "Subfields" },
];

const PAGE_SIZE = 100;

// The List carries the scope panel's order over, and hands a matching column
// sort back. Three panel orders have a column: A–Z is Name, Papers is Papers
// in corpus, Citations is Corpus h-index (the panel's all-period citation
// measure). Places sorted by People have no person column, so the List keeps
// its own default.
type ListSort = { key: SortKey; dir: "asc" | "desc" };
function listSortFor(sort: PersonSort | PlaceSort, field: boolean): ListSort | null {
  if (sort === "name") return { key: "name", dir: "asc" };
  if (field) return sort === "people" ? null : { key: sort, dir: "desc" };
  if (sort === "papers") return { key: "quantum_papers", dir: "desc" };
  if (sort === "citations") return { key: "quantum_h_index", dir: "desc" };
  return null;
}
function panelSortFor({ key, dir }: ListSort): "name" | "papers" | "citations" | null {
  if (key === "name" && dir === "asc") return "name";
  if (key === "quantum_papers" && dir === "desc") return "papers";
  if (key === "quantum_h_index" && dir === "desc") return "citations";
  if ((key === "papers" || key === "citations") && dir === "desc") return key;
  return null;
}

function shareOf(p: Person, k: DomainKey): number {
  return (k === "sensing" ? p.sensing_share : k === "communication" ? p.communication_share : p.computing_share) ?? 0;
}

type CorpusTab = "works" | "recent" | "collaborators" | "topics";
const CORPUS_TABS: { key: CorpusTab; label: string }[] = [
  { key: "works", label: "Most cited works" },
  { key: "recent", label: "Most recent works" },
  { key: "collaborators", label: "Top collaborators" },
  { key: "topics", label: "Top topics" },
];
/** How each list is ranked, shown when hovering the selector. */
const CORPUS_TAB_HELP: Record<CorpusTab, string> = {
  works: "Ranked using OpenAlex records: citation counts, then newer years.",
  recent: "Ranked using OpenAlex records: publication year, then citation counts.",
  collaborators:
    "Researchers in Alice ranked by shared papers in the quantum corpus. This is not the researcher’s complete collaboration network.",
  topics: "Top topics from the OpenAlex author profile, in the order supplied by the dataset.",
};
const LIST_SIZE = 5;
// Remembered across people: the panel remounts per person, and hopping collaborator to collaborator should keep
// the Top collaborators tab open.
let lastCorpusTab: CorpusTab = "works";

/** Small switchable list under "Example corpus works": most cited works, top collaborators, top OpenAlex topics. */
function CorpusList({ person }: { person: Person }) {
  const { collaborations, peopleById } = useContext(DetailContext);
  const goToResearcher = useGoToResearcher();
  const focus = useContext(PaperFocusContext);
  const [tab, setTabState] = useState<CorpusTab>(() => (takePendingUi("corpusTab") as CorpusTab | undefined) ?? lastCorpusTab);
  useEffect(() => registerUiState(() => ({ corpusTab: tab })), [tab]);
  const setTab = (t: CorpusTab) => {
    lastCorpusTab = t;
    setTabState(t);
  };
  const [papers, setPapers] = useState<PersonPaper[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if ((tab !== "works" && tab !== "recent") || papers || failed) return;
    let alive = true;
    fetchPersonPapers(person.id)
      .then((p) => alive && setPapers(p))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [tab, papers, failed, person.id]);

  // never leave a paper lit in the 3D view when the list goes away or changes
  useEffect(() => () => focus.hover(null), [focus, tab, person.id]);

  const topWorks = useMemo(() => {
    if (!papers) return null;
    const byCitations = (a: PersonPaper, b: PersonPaper) => b.citations - a.citations;
    const sorted = [...papers].sort(tab === "recent" ? (a, b) => b.year - a.year || byCitations(a, b) : byCitations);
    return sorted.slice(0, LIST_SIZE);
  }, [papers, tab]);
  const coauthors = useMemo(
    () =>
      (collaborations?.[person.id]?.top_coauthors ?? [])
        .filter((c) => c.id !== person.id && c.name !== person.name)
        .slice(0, LIST_SIZE),
    [collaborations, person.id, person.name],
  );
  const topics = (person.topics ?? (person.topic ? [person.topic] : [])).slice(0, LIST_SIZE);

  function goTo(id: string) {
    lastCorpusTab = "collaborators"; // the next person's panel opens on collaborators
    goToResearcher(id);
  }

  let body;
  if (tab === "works" || tab === "recent") {
    if (failed) body = <div className="detail-empty">Could not load works</div>;
    else if (!topWorks) body = <div className="detail-empty">Loading…</div>;
    else if (!topWorks.length) body = <div className="detail-empty">No works available</div>;
    else
      body = (
        <ul className="detail-works-list">
          {topWorks.map((w) => (
            <li key={w.wid} onMouseEnter={() => focus.hover(w.wid)} onMouseLeave={() => focus.hover(null)}>
              <button type="button" className="detail-work-link detail-link-btn" onClick={() => focus.select(w.wid)}>
                <RichTitle text={w.title} />
              </button>
              <span className="detail-work-meta">
                {w.year} · {w.citations.toLocaleString()} {w.citations === 1 ? "citation" : "citations"}
              </span>
            </li>
          ))}
        </ul>
      );
  } else if (tab === "collaborators") {
    body = coauthors.length ? (
      <ul className="detail-works-list">
        {coauthors.map((c) => (
          <li key={c.id}>
            {peopleById.has(c.id) ? (
              <button type="button" className="detail-work-link detail-link-btn" onClick={() => goTo(c.id)}>
                {c.name}
              </button>
            ) : (
              c.name
            )}
            <span className="detail-work-meta">{c.papers} shared papers</span>
          </li>
        ))}
      </ul>
    ) : (
      <div className="detail-empty">No collaborators available</div>
    );
  } else {
    body = topics.length ? (
      <ul className="detail-works-list">
        {topics.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    ) : (
      <div className="detail-empty">No topics available</div>
    );
  }

  return (
    <>
      <select
        className="detail-select"
        value={tab}
        onChange={(e) => setTab(e.target.value as CorpusTab)}
        aria-label="What to list for this researcher"
        title={CORPUS_TAB_HELP[tab]}
      >
        {CORPUS_TABS.map((t) => (
          <option key={t.key} value={t.key}>
            {t.label}
          </option>
        ))}
      </select>
      {body}
    </>
  );
}

export function PersonDetail({ person, onExplore }: { person: Person; onExplore?: () => void }) {
  const { field } = useContext(DetailContext);
  if (field && person.fieldRecord) return <FieldPersonDetail person={person} record={person.fieldRecord} field={field} />;
  const dom = dominantDomainOf(person);
  const hasYearly = person.yearly && Object.keys(person.yearly).length >= 2;
  return (
    <div className="detail-panel">
      <div className="detail-col">
        <div className="detail-section-label">
          Metrics from OpenAlex
          {person.id && (
            <a className="detail-ext-link" href={person.id} target="_blank" rel="noopener noreferrer">
              ↗
            </a>
          )}
        </div>
        <div className="detail-line">
          <span>Global h-index</span>
          <b>{person.global_h_index ?? "Not available"}</b>
        </div>
        <div className="detail-line">
          <span>Total works</span>
          <b>{person.total_papers}</b>
        </div>
        {person.current_institution && (
          <div className="detail-line">
            <span>Current institution</span>
            <b>
              {person.current_institution.name}
              {person.current_institution.country ? ` · ${person.current_institution.country}` : ""}
            </b>
          </div>
        )}
        <div className="detail-line">
          <span>Active years</span>
          <b>
            {person.first_year ?? "?"}–{person.last_year ?? "?"}
          </b>
        </div>

        {onExplore && (
          <button type="button" className="detail-explore-btn" onClick={onExplore}>
            See details
          </button>
        )}

        <div className="detail-section-label">Alice’s interpretation</div>
        {person.topic && <div className="detail-topic">{person.topic}</div>}
        <div className="detail-line">
          <MetricHelp
            label="Corpus h-index"
            explanation="The largest number h for which h of this researcher’s corpus papers have at least h citations each, using OpenAlex citation counts."
          />
          <b>{person.quantum_h_index ?? person.h_index ?? "?"}</b>
        </div>
        <div className="detail-line">
          <MetricHelp
            label="Works in corpus"
            explanation="The number of this researcher’s works included in Alice’s quantum corpus, based on Alice’s quantum classification."
          />
          <b>{person.quantum_papers}</b>
        </div>
        <div className="detail-line">
          <MetricHelp
            label="Domain profile"
            explanation="The strongest domain in Alice’s modelled profile. We average paper-level domain scores, exclude ‘Other’, and rescale Sensing, Communication and Computing to total 100%."
          />
          <b>{dom ? `${DOMAIN_LABELS[dom]} ${Math.round(shareOf(person, dom) * 100)}%` : "—"}</b>
        </div>
        {hasYearly && (
          <YearlyChart yearly={person.yearly!} />
        )}
      </div>
      <div className="detail-col">
        <CorpusList person={person} />
      </div>
    </div>
  );
}

function valueOf(p: Person, key: SortKey): string | number {
  switch (key) {
    case "quantum_h_index":
      return p.quantum_h_index ?? p.h_index ?? -1;
    case "global_h_index":
      return p.global_h_index ?? -1;
    case "quantum_papers":
      return p.quantum_papers ?? 0;
    case "total_papers":
      return p.total_papers ?? 0;
    case "first_year":
      return p.first_year ?? -1;
    case "last_year":
      return p.last_year ?? -1;
    case "topic":
      return p.topic ?? "";
    case "name":
    case "institution":
    case "country":
      return p[key] ?? "";
    default:
      return ""; // the other keys are of fieldColumns, sorted by sortFieldPeople
  }
}

/** One row of a field other than Quantum. */
function FieldCells({ person: p, field, cutoff }: { person: Person; field: FieldAxes; cutoff: number }) {
  const own = field.subfields.filter((s) => inSubfield(p, s.id, cutoff));
  return (
    <>
      <td>{p.name}</td>
      <td>{studyInstitutionName(p.university)}</td>
      <td>{fmtInt(papersSince(p, cutoff))}</td>
      <td>{fmtInt(citationsSince(p, cutoff))}</td>
      <td>{p.quantum_h_index ?? <Unknown />}</td>
      <td>{p.last_year ?? <Unknown />}</td>
      <td className="table-subfields">
        {own.map((s) => (
          <span key={s.id} title={s.name}>
            <i style={{ background: s.colour }} aria-hidden="true" />
            {s.name.split(" ")[0]}
          </span>
        ))}
        {!own.length && (p.fieldMix || !p.fieldRecord?.mix.all ? "no paper in a subfield" : "none in this period")}
      </td>
    </>
  );
}

export default function TableView({ people }: TableViewProps) {
  const { state, dispatch } = useAppState();
  const { field, cutoff } = useContext(DetailContext);
  const columns: { key: SortKey | null; label: string; title?: string }[] = field ? fieldColumns(field) : COLUMNS;
  // The list is the scope panel opened out: arriving from a view, it grows from
  // where the panel stood (a clip, so nothing inside is stretched).
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const from = takePanelRect();
    const el = panelRef.current;
    if (!from || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = el.getBoundingClientRect();
    const inset = (r: DOMRect) =>
      `inset(${Math.max(0, r.top - to.top)}px ${Math.max(0, to.right - r.right)}px ${Math.max(0, to.bottom - r.bottom)}px ${Math.max(0, r.left - to.left)}px round 12px)`;
    el.animate([{ clipPath: inset(from) }, { clipPath: "inset(0px 0px 0px 0px round 14px)" }], {
      duration: 560,
      easing: "cubic-bezier(0.22, 0.7, 0.25, 1)",
    });
  }, []);
  // Put back by the browser's Back/Forward: start from the list as it was left.
  const [restored] = useState(() => takePendingUi("list"));
  const [search, setSearch] = useState(restored?.search ?? "");
  // Shared with the other views, so a subfield picked in one is still picked here.
  const domain = state.subfield;
  // Back/Forward restores the list as it was left; otherwise it opens in the panel's order.
  const personLevel = !isGeoScope(state.scope);
  const [initialSort] = useState<ListSort>(() =>
    restored?.sortKey
      ? { key: restored.sortKey as SortKey, dir: (restored.sortDir as "asc" | "desc" | undefined) ?? "desc" }
      : (listSortFor(personLevel ? state.personSort : state.placeSort, field != null) ?? { key: field ? "papers" : "quantum_papers", dir: "desc" }),
  );
  const [sortKey, setSortKey] = useState<SortKey>(initialSort.key);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialSort.dir);
  const [page, setPage] = useState(restored?.page ?? 0);
  useEffect(
    () =>
      registerUiState(() => ({
        list: { search, sortKey, sortDir, page, scrollTop: document.querySelector<HTMLElement>(".table-scroll")?.scrollTop ?? 0 },
      })),
    [search, sortKey, sortDir, page],
  );
  // The exact scroll position comes back too, once the opened row has settled.
  const keepScroll = useRef(restored != null);
  useLayoutEffect(() => {
    if (!restored) return;
    const apply = () => {
      const box = document.querySelector<HTMLElement>(".table-scroll");
      if (box) box.scrollTop = restored.scrollTop;
    };
    apply();
    const timer = window.setTimeout(apply, 320);
    return () => window.clearTimeout(timer);
  }, [restored]);

  const niche = field ? state.niche : null;
  const isFound = useCallback(
    (person: Person, needle: string) =>
      matchesPersonSearch(person, needle) || (field != null && studyInstitutionName(person.university).toLowerCase().includes(needle)),
    [field],
  );
  const isInPicked = useCallback(
    (person: Person) => (niche ? inSubfield(person, niche, cutoff) : !domain || dominantDomainOf(person) === domain),
    [niche, cutoff, domain],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = people.filter((person) => (!needle || isFound(person, needle)) && isInPicked(person));
    if (field) return sortFieldPeople(rows, sortKey as FieldSortKey, sortDir, cutoff);
    const sorted = [...rows].sort((a, b) => {
      const va = valueOf(a, sortKey);
      const vb = valueOf(b, sortKey);
      if (typeof va === "number" && typeof vb === "number") return va - vb;
      return String(va).localeCompare(String(vb));
    });
    if (sortDir === "desc") sorted.reverse();
    return sorted;
  }, [people, search, isFound, isInPicked, field, cutoff, sortKey, sortDir]);

  // The strip under the toolbar: one segment per primary domain, as wide as its share of the whole list
  // (before the search). A chosen domain takes the full width: the others stay, with no width, so the strip
  // can ease from one to the other. The widths always total 100, which keeps that motion even.
  // In the other fields people can be in several subfields, or in none: the widths only compare the
  // subfields with each other, so no percentage is given.
  const domainStrip = useMemo(() => {
    const picked = field ? niche : domain;
    const counts: Record<DomainKey, number> = { computing: 0, communication: 0, sensing: 0 };
    if (!field) {
      for (const p of people) {
        const d = dominantDomainOf(p);
        if (d) counts[d]++;
      }
    }
    const segments = field
      ? field.subfields.map((s) => ({ key: s.id, label: s.name, colour: s.colour, count: people.filter((p) => inSubfield(p, s.id, cutoff)).length }))
      : DOMAIN_ORDER.map((k) => ({ key: k as string, label: DOMAIN_LABELS[k], colour: DOMAIN_COLORS_VIVID[k], count: counts[k] }));
    const total = segments.reduce((sum, s) => sum + s.count, 0);
    if (!total && !picked) return [];
    let before = 0;
    return segments.map((s) => {
      const share = total ? s.count / total : 0;
      const width = picked ? (s.key === picked ? 100 : 0) : share * 100;
      const centre = before + width / 2;
      before += width;
      return { ...s, share, width, centre, pressed: s.key === picked };
    });
  }, [people, domain, niche, field, cutoff]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(clampedPage * PAGE_SIZE, clampedPage * PAGE_SIZE + PAGE_SIZE);
  const rangeStart = filtered.length === 0 ? 0 : clampedPage * PAGE_SIZE + 1;
  const rangeEnd = Math.min(filtered.length, clampedPage * PAGE_SIZE + PAGE_SIZE);

  // Opening someone the list isn't showing, because the search or the domain filter hides them or they are
  // on another page, reveals them first: a search or domain that excludes them is cleared (one that matches
  // them is kept) and the list moves to their page. A filter chosen while their row is open is left alone.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    const id = state.pinnedPersonId;
    if (!id) {
      revealed.current = null;
      return;
    }
    if (revealed.current === id) return;
    if (keepScroll.current) {
      revealed.current = id; // put back by Back/Forward: the list is already as it was
      return;
    }
    const index = filtered.findIndex((p) => p.id === id);
    if (index === -1) {
      // clear what hides them, and this runs again with the list that shows them
      const person = people.find((p) => p.id === id);
      const needle = search.trim().toLowerCase();
      if (!person) revealed.current = id; // not in this list at all
      else {
        if (needle && !isFound(person, needle)) setSearch("");
        if (!isInPicked(person)) dispatch({ type: "REVEAL_PERSON" });
      }
      return;
    }
    revealed.current = id;
    setPage(Math.floor(index / PAGE_SIZE));
  }, [state.pinnedPersonId, people, filtered, search, isFound, isInPicked, dispatch]);

  // Bring a freshly opened row to the top of the table, just under the sticky header, so the whole view is on
  // screen. The previously opened row collapses over ~0.28s and shifts everything below it, so the scroll is
  // aligned again once that has finished. It also runs when the row first appears after being revealed.
  const pinnedVisible = pageRows.some((p) => p.id === state.pinnedPersonId);
  useEffect(() => {
    if (!state.pinnedPersonId || !pinnedVisible) return;
    if (keepScroll.current) {
      keepScroll.current = false; // the page was put back as it was; leave the scroll where it came back to
      return;
    }
    const id = state.pinnedPersonId;
    const align = () => {
      const row = document.querySelector<HTMLElement>(`[data-person-row="${CSS.escape(id)}"]`);
      const box = row?.closest<HTMLElement>(".table-scroll");
      if (!row || !box) return;
      const head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - head;
      box.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    };
    align();
    const t = window.setTimeout(align, 320);
    return () => window.clearTimeout(t);
  }, [state.pinnedPersonId, pinnedVisible]);

  function toggleSort(key: SortKey) {
    // A new column starts the way the panel reads it (names A–Z, figures highest first).
    const next: ListSort =
      key === sortKey ? { key, dir: sortDir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" };
    setSortKey(next.key);
    setSortDir(next.dir);
    setPage(0);
    const panelSort = panelSortFor(next);
    if (panelSort) {
      if (personLevel) dispatch({ type: "SET_PERSON_SORT", sort: panelSort });
      else dispatch({ type: "SET_PLACE_SORT", sort: panelSort });
    }
  }

  return (
    <div className="table-overlay">
      <div className="table-panel glass-panel" ref={panelRef}>
        <div className={"table-toolbar" + (domainStrip.length ? " with-domains" : "")}>
          <input
            type="text"
            placeholder="Search name, institution, topic…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
          <span className="table-count">{filtered.length.toLocaleString()} {field && filtered.length === 1 ? "person" : "people"}</span>
          {field && <span className="table-note">Provisional subfields: someone can be in several, or in none</span>}
          <div className="table-pager">
            <button type="button" disabled={clampedPage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
              ‹
            </button>
            <span className="page-label">
              {rangeStart}–{rangeEnd} of {filtered.length} · page {clampedPage + 1} of {pageCount}
            </span>
            <button
              type="button"
              disabled={clampedPage >= pageCount - 1}
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            >
              ›
            </button>
          </div>
          {domainStrip.length > 0 && (
            <div className="domain-strip" role="group" aria-label={field ? "Filter by subfield" : "Filter by primary domain"}>
              {domainStrip.map(({ key, label, colour, count, share, width, centre, pressed }) => (
                <button
                  key={key}
                  type="button"
                  inert={!width}
                  aria-hidden={!width || undefined}
                  aria-pressed={pressed}
                  aria-label={`${label}, ${fmtInt(count)} ${count === 1 ? "person" : "people"}${field ? "" : ` (${Math.round(share * 100)}%)`}`}
                  style={{ color: colour, flexGrow: width }}
                  onClick={() => {
                    if (field) dispatch({ type: "SET_NICHE", niche: pressed ? null : key });
                    else dispatch({ type: "SET_SUBFIELD", subfield: pressed ? null : (key as DomainKey) });
                    setPage(0);
                  }}
                >
                  <span
                    className="domain-strip-name"
                    style={{ "--centre": `${centre}%`, "--half": `${label.length / 2}ch` } as CSSProperties}
                  >
                    {label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="table-scroll">
          <table className={"people-table" + (field ? " field-table" : "")}>
            <thead>
              <tr>
                {columns.map(({ key, label, title }) => (
                  <th key={label} title={title} className={key ? undefined : "unsorted"} onClick={key ? () => toggleSort(key) : undefined}>
                    {label}
                    {sortKey === key && <span className="sort-arrow">{sortDir === "asc" ? " ▲" : " ▼"}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((p) => {
                const expanded = p.id === state.pinnedPersonId;
                return (
                  <Fragment key={p.id}>
                    <tr
                      className={expanded ? "pinned-row" : ""}
                      data-person-row={p.id}
                      onClick={() => dispatch({ type: "SET_PINNED", id: expanded ? null : p.id })}
                    >
                      {field ? (
                        <FieldCells person={p} field={field} cutoff={cutoff} />
                      ) : (
                        <>
                          <td>{p.name}</td>
                          <td>{studyInstitutionName(p.institution)}</td>
                          <td>{p.quantum_h_index ?? p.h_index ?? "—"}</td>
                          <td>{p.quantum_papers}</td>
                        </>
                      )}
                    </tr>
                    <tr className="detail-row">
                      <td colSpan={columns.length}>
                        <div className={"detail-collapse" + (expanded ? " expanded" : "")}>
                          <div className="detail-collapse-inner">
                            {expanded && (
                              <Explorer
                                key={p.id}
                                embedded
                                person={p}
                                detail={<PersonDetail person={p} />}
                                onClose={() => dispatch({ type: "SET_PINNED", id: null })}
                                fallback={<div className="detail-empty">Loading…</div>}
                              />
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
              {field && !filtered.length && (
                <tr className="table-none">
                  <td colSpan={columns.length} role="status">
                    {search.trim() ? `No researcher here matches “${search.trim()}”.` : "No researchers in this place, period and subfield."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
