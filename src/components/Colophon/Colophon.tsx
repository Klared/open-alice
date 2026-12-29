import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAppState } from "../../state/AppState";
import type { Person, PaperCounts, TimeWindow } from "../../types";
import {
  COUNTRY_ORDER,
  NORDICS_SCOPE,
  countryOfScope,
  isGeoScope,
  labelForScope,
  peopleForScope,
  universityCountryMap,
} from "../../lib/institutions";
import { AnimatedNumber } from "../AnimatedNumber";
import { filterByTimeWindow, paperCountsForWindow, timeWindowCutoff } from "../../lib/people";
import { drawnPeople, isScatterMode } from "../../lib/representation";
import { coPatentSummary, isPatentHolder } from "../../lib/patents";
import { CoPatentsContext } from "../../state/CoPatentsContext";
import CountryFlag from "../GeoView/CountryFlag";
import { useScopeHover } from "../../state/scopeHoverContext";
import ResearchPath from "./ResearchPath";
import ScopeLabel from "./ScopeLabel";
import { shardCount, type ShardField } from "../../lib/shards";
import { dominantDomainOf } from "../../lib/ternary";
import "./Colophon.css";

interface ColophonProps {
  /** Everyone in the data, with the shares of the selected period. */
  people: Person[];
  /** Counts of the picked subfield, or of the whole field. */
  paperCounts: PaperCounts | null;
  shardField: ShardField | undefined;
  /** The researchers of the active field when it is not Quantum and has them. */
  named: { people: Person[]; countries: Map<string, string>; currentYear: number } | null;
}

export default function Colophon({ people, paperCounts, shardField, named }: ColophonProps) {
  const { state, dispatch } = useAppState();
  const [open, setOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [fieldOpen, setFieldOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const coPatents = useContext(CoPatentsContext);

  const uniCountry = useMemo(() => named?.countries ?? universityCountryMap(people), [named, people]);

  // The place picker, as in the sketch: from the New Nordics, any country;
  // from a country, up to the New Nordics or across to another country; from
  // a university, up to its country. Universities are reached in the views.
  const countries = useMemo(() => {
    const present = new Set(named ? named.people.map((p) => named.countries.get(p.university)) : uniCountry.values());
    return COUNTRY_ORDER.filter((cc) => present.has(cc)).sort((a, b) =>
      labelForScope("country:" + a).localeCompare(labelForScope("country:" + b), "en"),
    );
  }, [uniCountry, named]);
  const choices = useMemo((): { scope: string; up: boolean }[] => {
    if (state.scope === NORDICS_SCOPE) return countries.map((cc) => ({ scope: "country:" + cc, up: false }));
    if (state.scope.startsWith("country:")) {
      return [
        { scope: NORDICS_SCOPE, up: true },
        ...countries.filter((cc) => state.scope !== "country:" + cc).map((cc) => ({ scope: "country:" + cc, up: false })),
      ];
    }
    const cc = uniCountry.get(state.scope);
    return [{ scope: cc ? "country:" + cc : NORDICS_SCOPE, up: true }];
  }, [state.scope, countries, uniCountry]);
  // Pointing at a country in the list lights it in the view, as a panel row does.
  const { setHover } = useScopeHover();

  useEffect(() => {
    function onDocClick() {
      setOpen(false);
      setTimeOpen(false);
      setFieldOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDocClick();
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  function pick(scope: string) {
    setHover(null, "panel");
    dispatch({ type: "SET_SCOPE", scope });
    setOpen(false);
  }

  function openTimeMenu() {
    setOpen(false);
    setFieldOpen(false);
    setTimeOpen(true);
  }

  function pickTime(window: TimeWindow) {
    dispatch({ type: "SET_TIME_WINDOW", window });
    setTimeOpen(false);
  }

  // "All corpus" reads as "Since <oldest year>" — the earliest first_year
  // across the WHOLE dataset (people is unscoped, the full corpus App.tsx
  // passes in), not just the current scope, so the label doesn't shift as
  // you change university/country. last5/last10 reuse the exact cutoff
  // year filterByTimeWindow itself filters on, so the label never drifts
  // out of sync with what's actually included.
  const timeWindowLabels = useMemo<Record<TimeWindow, string>>(() => {
    let oldestYear: number | null = null;
    for (const p of named?.people ?? people) {
      if (p.first_year != null && (oldestYear == null || p.first_year < oldestYear)) oldestYear = p.first_year;
    }
    return {
      all: oldestYear != null ? `Since ${oldestYear}` : "All corpus",
      last5: `Since ${timeWindowCutoff("last5", named?.currentYear)}`,
      last10: `Since ${timeWindowCutoff("last10", named?.currentYear)}`,
    };
  }, [people, named]);

  const scopedPeople = useMemo(() => {
    const active = filterByTimeWindow(peopleForScope(people, state.scope, uniCountry), state.timeWindow);
    return state.subfield ? active.filter((p) => dominantDomainOf(p) === state.subfield) : active;
  }, [people, state.scope, uniCountry, state.timeWindow, state.subfield]);

  const paperCount = useMemo(() => {
    // the distinct counts have to follow the time window too, or the papers figure stays at the all-time value
    const counts = paperCountsForWindow(paperCounts, state.timeWindow);
    if (isGeoScope(state.scope) && counts) {
      if (state.scope === NORDICS_SCOPE) return counts.total;
      const cc = state.scope.slice("country:".length);
      const distinct = counts.by_country[cc];
      if (distinct != null) return distinct;
    }
    return scopedPeople.reduce((sum, p) => sum + (p.quantum_papers || 0), 0);
  }, [scopedPeople, paperCounts, state.scope, state.timeWindow]);

  // The footer counts what the view draws, like the panel: holders and their
  // co-patents with the patent filter on, and in Domains only people the
  // triangle can place. Those it cannot are named, so Axes and Domains
  // disagreeing by a few has a visible reason.
  const filtering = state.patentHolders && isScatterMode(state.mapMode);
  const drawn = useMemo(
    () => drawnPeople(scopedPeople, state.mapMode, state.patentHolders),
    [scopedPeople, state.mapMode, state.patentHolders],
  );
  const patents = useMemo(() => (filtering ? coPatentSummary(drawn, coPatents) : null), [filtering, drawn, coPatents]);
  const unplaced = useMemo(() => {
    if (state.mapMode !== "domains") return 0;
    const considered = filtering ? scopedPeople.filter(isPatentHolder) : scopedPeople;
    return considered.length - drawn.length;
  }, [state.mapMode, filtering, scopedPeople, drawn]);

  // A field without researcher data still knows its size, once their totals are exported.
  const country = state.scope.startsWith("country:") ? state.scope.slice("country:".length) : undefined;
  const place = { country, institution: isGeoScope(state.scope) ? undefined : state.scope };
  const fieldPapers = shardCount("works", shardField, state.timeWindow, place, state.niche);
  const fieldPeople = shardCount("profiles", shardField, state.timeWindow, place, state.niche);

  return (
    <div className="colophon" ref={rootRef}>
        <div className="brand">
          <ResearchPath
            field={shardField}
            open={fieldOpen}
            onOpen={(next) => {
              setOpen(false);
              setTimeOpen(false);
              setFieldOpen(next);
            }}
          />
          <div className="place-period">
            <span>/</span>
            <span
              className={"inst-pick" + (open ? " open" : "")}
              tabIndex={0}
              role="button"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-label={`${labelForScope(state.scope)}: change place`}
              onClick={(e) => {
                e.stopPropagation();
                setTimeOpen(false);
                setFieldOpen(false);
                setOpen(!open);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  setTimeOpen(false);
                  setOpen(!open);
                }
              }}
            >
              <ScopeLabel label={labelForScope(state.scope)} />
            </span>
            {open && (
              <div
                className="inst-menu glass-panel"
                role="listbox"
                aria-label="Change place"
                onClick={(e) => e.stopPropagation()}
                onMouseLeave={() => setHover(null, "panel")}
              >
                {choices.map(({ scope, up }) => {
                  const cc = countryOfScope(scope);
                  return (
                    <div
                      key={scope}
                      className={"inst-opt inst-up" + (up ? " is-up" : "")}
                      role="option"
                      aria-selected={false}
                      tabIndex={0}
                      onMouseEnter={() => cc && setHover(scope, "panel")}
                      onFocus={() => cc && setHover(scope, "panel")}
                      onBlur={() => setHover(null, "panel")}
                      onClick={() => pick(scope)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          pick(scope);
                        }
                      }}
                    >
                      {up && !cc ? (
                        <span className="inst-up-icon" aria-hidden="true">↑</span>
                      ) : (
                        cc && <CountryFlag country={cc} />
                      )}
                      {labelForScope(scope)}
                    </div>
                  );
                })}
              </div>
            )}
            <span>/</span>
            <span
              className={"inst-pick" + (timeOpen ? " open" : "")}
              tabIndex={0}
              role="button"
              aria-haspopup="listbox"
              aria-expanded={timeOpen}
              title="Change time window"
              onClick={(e) => {
                e.stopPropagation();
                if (timeOpen) setTimeOpen(false);
                else openTimeMenu();
              }}
            >
              <span>{timeWindowLabels[state.timeWindow]}</span>
            </span>
            {timeOpen && (
              <div className="inst-menu glass-panel" role="listbox" onClick={(e) => e.stopPropagation()}>
                {(["all", "last10", "last5"] as TimeWindow[]).map((w) => (
                  <div
                    key={w}
                    className={"inst-opt inst-all" + (state.timeWindow === w ? " active" : "")}
                    role="option"
                    aria-selected={state.timeWindow === w}
                    onClick={() => pickTime(w)}
                  >
                    <i className={"ph-light inst-check " + (state.timeWindow === w ? "ph-check-square" : "ph-square")} />
                    {timeWindowLabels[w]}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="nums">
          {state.shard !== "quantum" ? (
            fieldPapers == null || fieldPeople == null ? (
              <span>No data for this field yet</span>
            ) : (
              <>
                <span><AnimatedNumber value={fieldPeople} /> people</span> · <span><AnimatedNumber value={fieldPapers} /> papers</span>
              </>
            )
          ) : patents ? (
            <>
              <span><AnimatedNumber value={patents.holders} /> patent {patents.holders === 1 ? "holder" : "holders"}</span> ·{" "}
              <span>
                <AnimatedNumber value={patents.coPatents} /> {patents.coPatents === 1 ? "co-patent" : "co-patents"}
              </span>
              {state.timeWindow !== "all" && (
                <span className="nums-note" title="The period selects researchers active in it; their co-patents are counted from any year.">
                  {" "}
                  · any year
                </span>
              )}
            </>
          ) : (
            <>
              <span><AnimatedNumber value={drawn.length} /> people</span> · <span><AnimatedNumber value={paperCount} /> papers</span>
            </>
          )}
          {state.shard === "quantum" && unplaced > 0 && (
            <span
              className="nums-note"
              title={`${unplaced === 1 ? "This researcher has" : "These researchers have"} no domain mix in the data, so the triangle cannot place ${unplaced === 1 ? "them" : "them"}. Axes includes them.`}
            >
              {" "}
              · {unplaced} without domain data
            </span>
          )}
        </div>
    </div>
  );
}
