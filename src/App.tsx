import { Suspense, lazy, useEffect, useMemo, useRef } from "react";
import { AppStateProvider, useAppState } from "./state/AppState";
import { useDataset } from "./hooks/useDataset";
import { isGeoScope, peopleForScope, universityCountryMap } from "./lib/institutions";
import { filterByTimeWindow, paperCountsForWindow } from "./lib/people";
import Rail from "./components/Rail/Rail";
import Colophon from "./components/Colophon/Colophon";
import ScatterView from "./components/ScatterView/ScatterView";
import GeoView from "./components/GeoView/GeoView";
import TaxonomyView from "./components/TaxonomyView/TaxonomyView";
import TableView, { PersonDetail } from "./components/TableView/TableView";
import { DetailContext } from "./components/TableView/DetailContext";
import ScopePanel from "./components/ScopePanel/ScopePanel";
import { PanelSlotProvider } from "./components/ScopePanel/PanelSlot";
import { ScopeHoverProvider } from "./state/ScopeHover";
import "./App.css";
import { useWindowedShares } from "./hooks/useWindowedShares";
import type { Person } from "./types";
import { coPatentIndex } from "./lib/patents";
import { CoPatentsContext } from "./state/CoPatentsContext";
import { useShardManifest } from "./hooks/useShardManifest";
import { fieldTotals, paperCountsForSubfield } from "./lib/shards";
import { dominantDomainOf } from "./lib/ternary";
import ShardUnavailable from "./components/ShardUnavailable/ShardUnavailable";

// three.js is heavy; only fetch it when someone opens a person's details.
const PersonExplorer = lazy(() => import("./components/PersonExplorer/PersonExplorer"));

const NO_PEOPLE: Person[] = [];

function AppInner() {
  const { dataset, paperCounts, patentLinks, collaborations, loading, error } = useDataset();
  const { state, dispatch, restoreSeq } = useAppState();
  const { manifest, error: manifestError } = useShardManifest();
  const shardField = manifest?.fields.find((f) => f.id === state.shard);

  // Photonics and Nanofabrication publish totals only: enough for the map, not for the views that draw single people.
  const totals = useMemo(() => fieldTotals(manifest, state.shard, state.timeWindow, state.niche), [manifest, state.shard, state.timeWindow, state.niche]);
  const onlyTotals = totals != null && isGeoScope(state.scope);

  const universityCountries = useMemo(() => (dataset ? universityCountryMap(dataset.people) : new Map<string, string>()), [dataset]);

  // everyone, with domain shares recomputed for the active time window
  const windowedPeople = useWindowedShares(dataset?.people ?? NO_PEOPLE, state.timeWindow);

  const scopedPeople = useMemo(() => {
    if (!dataset) return [];
    return peopleForScope(windowedPeople, state.scope, universityCountries);
  }, [dataset, windowedPeople, state.scope, universityCountries]);

  const visiblePeople = useMemo(() => filterByTimeWindow(scopedPeople, state.timeWindow), [scopedPeople, state.timeWindow]);

  const timeFilteredPeople = useMemo(
    () => (dataset ? filterByTimeWindow(windowedPeople, state.timeWindow) : []),
    [dataset, windowedPeople, state.timeWindow],
  );

  const windowedPaperCounts = useMemo(
    () => paperCountsForWindow(paperCounts, state.timeWindow),
    [paperCounts, state.timeWindow],
  );

  // A Quantum subfield narrows people to those whose strongest share it is, the
  // same count its colour bar shows. Geo and the list keep everyone and apply it
  // themselves, since their bars need the other subfields too.
  const subfieldIds = useMemo(
    () => (state.subfield ? new Set(windowedPeople.filter((p) => dominantDomainOf(p) === state.subfield).map((p) => p.id)) : null),
    [windowedPeople, state.subfield],
  );
  const inSubfield = useMemo(
    () => (list: Person[]) => (subfieldIds ? list.filter((p) => subfieldIds.has(p.id)) : list),
    [subfieldIds],
  );
  const drawnVisible = useMemo(() => inSubfield(visiblePeople), [inSubfield, visiblePeople]);
  const drawnEverywhere = useMemo(() => inSubfield(timeFilteredPeople), [inSubfield, timeFilteredPeople]);
  const subfieldPaperCounts = useMemo(() => paperCountsForSubfield(paperCounts, state.subfield), [paperCounts, state.subfield]);
  const windowedSubfieldCounts = useMemo(
    () => paperCountsForWindow(subfieldPaperCounts, state.timeWindow),
    [subfieldPaperCounts, state.timeWindow],
  );

  // Following a link to a researcher outside the picked subfield shows them, in the whole field.
  const askedFor = state.focusPersonId ?? state.pinnedPersonId;
  const latestIds = useRef(subfieldIds);
  useEffect(() => {
    latestIds.current = subfieldIds;
  }, [subfieldIds]);
  useEffect(() => {
    if (askedFor && latestIds.current && !latestIds.current.has(askedFor)) dispatch({ type: "REVEAL_PERSON" });
  }, [askedFor, dispatch]);

  // The full set of person ids actually present in the loaded dataset —
  // used by Tooltip/PatentsDialog to decide whether a coauthor chip or
  // co-inventor link is a valid SET_PINNED target. collaborations.json and
  // patent_links.json can reference ids (other institutions, or ids absent
  // from people_viz.json entirely) that ScatterView/TaxonomyView can never
  // resolve a pin against, which otherwise makes the click silently no-op.
  const knownPersonIds = useMemo(() => new Set(dataset?.people.map((p) => p.id) ?? []), [dataset]);
  const detailData = useMemo(
    () => ({ collaborations, peopleById: new Map((dataset?.people ?? []).map((p) => [p.id, p])) }),
    [collaborations, dataset],
  );

  const coPatents = useMemo(() => coPatentIndex(dataset?.people ?? [], patentLinks), [dataset, patentLinks]);

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-message">Loading Nordic quantum researchers…</div>
      </div>
    );
  }

  if (error || !dataset) {
    return (
      <div className="boot-screen">
        <div className="boot-message error">Failed to load dataset: {error ?? "unknown error"}</div>
      </div>
    );
  }

  return (
    <CoPatentsContext.Provider value={coPatents}>
    <DetailContext.Provider value={detailData}>
    <div className="app-root">
      {/* The views share one stage, which slides to recentre them as the scope
          panel folds or opens (ScopePanel times the slide to its own stages). */}
      <div className="view-stage">
      {state.shard !== "quantum" && !onlyTotals ? (
        <ShardUnavailable shard={state.shard} field={shardField} totals={totals} error={manifestError} />
      ) : !onlyTotals && state.mapMode === "taxonomy" ? (
        <TaxonomyView
          subfieldIds={subfieldIds}
          paperCounts={windowedSubfieldCounts}
          collaborations={collaborations}
          knownPersonIds={knownPersonIds}
        />
      ) : onlyTotals || state.mapMode === "geo" ? (
        <GeoView totals={totals} people={timeFilteredPeople} paperCounts={windowedPaperCounts} allPeople={dataset.people} allPaperCounts={paperCounts} />
      ) : state.mapMode === "list" ? (
        <TableView key={restoreSeq} people={visiblePeople} />
      ) : (
        <ScatterView
          dataset={dataset}
          people={drawnVisible}
          collaborations={collaborations}
          knownPersonIds={knownPersonIds}
        />
      )}
      </div>

      {/* One panel for every graphical view; the List is its expanded form. */}
      {(onlyTotals || (state.shard === "quantum" && state.mapMode !== "list")) && (
        <ScopePanel
          people={state.mapMode === "geo" ? timeFilteredPeople : drawnEverywhere}
          paperCounts={state.mapMode === "geo" ? windowedPaperCounts : windowedSubfieldCounts}
          universityCountries={totals?.countries ?? universityCountries}
          totals={totals}
        />
      )}

      {state.shard === "quantum" && <Rail people={dataset.people} />}
      <Colophon people={windowedPeople} paperCounts={subfieldPaperCounts} shardField={shardField} />

      {state.explorerPersonId &&
        (() => {
          const person = dataset.people.find((p) => p.id === state.explorerPersonId);
          return person ? (
            <Suspense fallback={null}>
              <PersonExplorer
                key={person.id}
                person={person}
                detail={<PersonDetail person={person} />}
                onClose={() => dispatch({ type: "OPEN_EXPLORER", id: null })}
              />
            </Suspense>
          ) : null;
        })()}
    </div>
    </DetailContext.Provider>
    </CoPatentsContext.Provider>
  );
}

export default function App() {
  return (
    <AppStateProvider>
      <ScopeHoverProvider>
        <PanelSlotProvider>
          <AppInner />
        </PanelSlotProvider>
      </ScopeHoverProvider>
    </AppStateProvider>
  );
}
