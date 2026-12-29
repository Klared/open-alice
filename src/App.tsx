import { useEffect, useMemo, useRef } from "react";
import { AppStateProvider, useAppState } from "./state/AppState";
import { useDataset } from "./hooks/useDataset";
import { isGeoScope, peopleForScope, universityCountryMap } from "./lib/institutions";
import { filterByTimeWindow, paperCountsForWindow } from "./lib/people";
import Rail from "./components/Rail/Rail";
import Colophon from "./components/Colophon/Colophon";
import ScatterView from "./components/ScatterView/ScatterView";
import GeoView from "./components/GeoView/GeoView";
import TaxonomyView, { type FieldDisciplines } from "./components/TaxonomyView/TaxonomyView";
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
import { loadFieldPeople, useFieldPeople } from "./hooks/useFieldPeople";
import { fieldAxes, fieldTotals, paperCountsForSubfield, SHARD_LABELS } from "./lib/shards";
import { NAMED_FIELDS, fieldCutoff } from "./lib/fieldData";
import { inSubfield as isInNiche, toPerson } from "./lib/fieldPeople";
import { dominantDomainOf } from "./lib/ternary";
import ShardUnavailable from "./components/ShardUnavailable/ShardUnavailable";
import Explorer from "./components/PersonExplorer/Explorer";

const NO_PEOPLE: Person[] = [];
const NO_CO_PATENTS: ReturnType<typeof coPatentIndex> = new Map();

function AppInner() {
  const { dataset, paperCounts, patentLinks, collaborations, loading, error } = useDataset();
  const { state, dispatch, restoreSeq } = useAppState();
  const { manifest, error: manifestError } = useShardManifest();
  const shardField = manifest?.fields.find((f) => f.id === state.shard);

  // Photonics and Nanofabrication: the map and its panel always draw the published totals. The views of
  // single people need a file that is not in git, so a build may lack it; then the map is all there is.
  const totals = useMemo(() => fieldTotals(manifest, state.shard, state.timeWindow, state.niche), [manifest, state.shard, state.timeWindow, state.niche]);
  const { file, collaborations: fieldCollaborations, loading: fieldLoading } = useFieldPeople(state.shard, manifest, manifestError != null);
  const fieldLoaded = file != null;
  useEffect(() => {
    if (fieldLoaded) dispatch({ type: "FIELD_NAMED", shard: state.shard });
  }, [fieldLoaded, state.shard, dispatch]);
  const named = file && totals && state.namedFields.includes(state.shard) ? file : null;
  const field = useMemo(() => (named ? fieldAxes(manifest, named.field) : null), [named, manifest]);
  const cutoff = named ? fieldCutoff(state.timeWindow, named.current_year) : 0;
  const onlyTotals = totals != null && !named && isGeoScope(state.scope);
  const waiting = !named && (fieldLoading || fieldLoaded) && (!isGeoScope(state.scope) || state.mapMode === "list" || state.mapMode === "taxonomy");

  const fieldPeople = useMemo(() => named?.people.map((r) => toPerson(r, state.timeWindow)) ?? NO_PEOPLE, [named, state.timeWindow]);
  const fieldActive = useMemo(() => filterByTimeWindow(fieldPeople, state.timeWindow, named?.current_year), [fieldPeople, state.timeWindow, named]);
  const fieldInNiche = useMemo(
    () => (state.niche ? fieldActive.filter((p) => isInNiche(p, state.niche!, cutoff)) : fieldActive),
    [fieldActive, state.niche, cutoff],
  );
  const countries = totals?.countries;
  const inScope = (people: Person[]) => (countries ? peopleForScope(people, state.scope, countries) : NO_PEOPLE);
  const fieldListed = useMemo(() => inScope(fieldActive), [fieldActive, state.scope, countries]); // eslint-disable-line react-hooks/exhaustive-deps
  const fieldDrawn = useMemo(() => inScope(fieldInNiche), [fieldInNiche, state.scope, countries]); // eslint-disable-line react-hooks/exhaustive-deps

  const disciplines = useMemo<FieldDisciplines | null>(
    () =>
      named && field && totals
        ? { axes: field, file: named, people: fieldPeople, countries: totals.countries, cutoff, niche: state.niche, papers: totals.papers }
        : null,
    [named, field, totals, fieldPeople, cutoff, state.niche],
  );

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
  const fieldNicheIds = useMemo(() => (state.niche ? new Set(fieldInNiche.map((p) => p.id)) : null), [state.niche, fieldInNiche]);
  const pickedIds = named ? fieldNicheIds : subfieldIds;
  const latestIds = useRef(pickedIds);
  useEffect(() => {
    latestIds.current = pickedIds;
  }, [pickedIds]);
  useEffect(() => {
    if (askedFor && latestIds.current && !latestIds.current.has(askedFor)) dispatch({ type: "REVEAL_PERSON" });
  }, [askedFor, dispatch]);

  // The full set of person ids actually present in the loaded dataset —
  // used by Tooltip/PatentsDialog to decide whether a coauthor chip or
  // co-inventor link is a valid SET_PINNED target. collaborations.json and
  // patent_links.json can reference ids (other institutions, or ids absent
  // from people_viz.json entirely) that ScatterView/TaxonomyView can never
  // resolve a pin against, which otherwise makes the click silently no-op.
  const knownPersonIds = useMemo(() => new Set((named ?? dataset)?.people.map((p) => p.id) ?? []), [named, dataset]);
  const quantumById = useMemo(() => new Map((dataset?.people ?? []).map((p) => [p.id, p])), [dataset]);
  const fieldById = useMemo(() => new Map(fieldPeople.map((p) => [p.id, p])), [fieldPeople]);
  const shownCollaborations = named ? fieldCollaborations : collaborations;
  const detailData = useMemo(
    () => ({ collaborations: shownCollaborations, peopleById: named ? fieldById : quantumById, field, cutoff, quantumById }),
    [shownCollaborations, named, fieldById, quantumById, field, cutoff],
  );

  // A link to someone who is not in Quantum opens them in the first field that has them.
  const linkChecked = useRef(false);
  useEffect(() => {
    if (!dataset || !manifest || linkChecked.current) return;
    linkChecked.current = true;
    const id = state.explorerPersonId ?? state.pinnedPersonId;
    if (!id || state.shard !== "quantum" || quantumById.has(id)) return;
    const popup = state.explorerPersonId != null;
    void (async () => {
      for (const shard of NAMED_FIELDS) {
        const found = await loadFieldPeople(shard, manifest);
        if (!found?.people.some((p) => p.id === id)) continue;
        dispatch({ type: "OPEN_IN_FIELD", shard, id, scope: state.scope, window: state.timeWindow, popup });
        return;
      }
    })();
  }, [dataset, manifest, quantumById, state, dispatch]);

  const namedForFooter = useMemo(
    () => (named && countries ? { people: fieldPeople, countries, currentYear: named.current_year } : null),
    [named, countries, fieldPeople],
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

  const explored = state.explorerPersonId ? detailData.peopleById.get(state.explorerPersonId) : undefined;

  return (
    <CoPatentsContext.Provider value={named ? NO_CO_PATENTS : coPatents}>
    <DetailContext.Provider value={detailData}>
    <div className="app-root">
      {/* The views share one stage, which slides to recentre them as the scope
          panel folds or opens (ScopePanel times the slide to its own stages). */}
      <div className="view-stage">
      {waiting ? (
        <div className="boot-screen">
          <div className="boot-message">Loading the researchers of {SHARD_LABELS[state.shard]}…</div>
        </div>
      ) : state.shard !== "quantum" && !onlyTotals && !named ? (
        <ShardUnavailable shard={state.shard} field={shardField} totals={totals} error={manifestError} />
      ) : !onlyTotals && state.mapMode === "taxonomy" ? (
        <TaxonomyView
          key={state.shard}
          field={disciplines}
          subfieldIds={named ? fieldNicheIds : subfieldIds}
          paperCounts={windowedSubfieldCounts}
          collaborations={shownCollaborations}
          knownPersonIds={knownPersonIds}
        />
      ) : onlyTotals || state.mapMode === "geo" ? (
        <GeoView totals={totals} people={timeFilteredPeople} paperCounts={windowedPaperCounts} allPeople={dataset.people} allPaperCounts={paperCounts} />
      ) : state.mapMode === "list" ? (
        <TableView key={`${state.shard}:${restoreSeq}`} people={named ? fieldListed : visiblePeople} />
      ) : named ? (
        <ScatterView
          key={state.shard}
          field={field}
          dataset={{ meta: dataset.meta, people: fieldPeople }}
          people={fieldDrawn}
          collaborations={fieldCollaborations}
          knownPersonIds={knownPersonIds}
        />
      ) : (
        <ScatterView
          key="quantum"
          dataset={dataset}
          people={drawnVisible}
          collaborations={collaborations}
          knownPersonIds={knownPersonIds}
        />
      )}
      </div>

      {/* One panel for every graphical view; the List is its expanded form. */}
      {!waiting && (onlyTotals || ((named || state.shard === "quantum") && state.mapMode !== "list")) && (
        <ScopePanel
          people={named ? fieldInNiche : state.mapMode === "geo" ? timeFilteredPeople : drawnEverywhere}
          paperCounts={state.mapMode === "geo" ? windowedPaperCounts : windowedSubfieldCounts}
          universityCountries={totals?.countries ?? universityCountries}
          totals={totals}
          fieldCutoff={named ? cutoff : null}
        />
      )}

      {(named || state.shard === "quantum") && <Rail people={dataset.people} fieldCountries={named && totals ? totals.countries : null} />}
      <Colophon people={windowedPeople} paperCounts={subfieldPaperCounts} shardField={shardField} named={namedForFooter} />

      {explored && (
        <Explorer
          key={explored.id}
          person={explored}
          detail={<PersonDetail person={explored} />}
          onClose={() => dispatch({ type: "OPEN_EXPLORER", id: null })}
        />
      )}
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
