import { useContext } from "react";
import type { Person } from "../../types";
import type { FieldAxes, FieldPerson } from "../../types/fieldPeople";
import { fmtInt } from "../../lib/format";
import { citationsSince, papersSince } from "../../lib/fieldData";
import { filterByTimeWindow } from "../../lib/people";
import { departWithHistory } from "../../lib/navHistory";
import { useAppState } from "../../state/AppState";
import { DetailContext } from "../TableView/DetailContext";
import MetricHelp from "../TableView/MetricHelp";
import { useGoToResearcher } from "../TableView/useGoToResearcher";
import YearlyChart from "../YearlyChart/YearlyChart";
import Unknown from "../Unknown";
import "./FieldExplorer.css";

const LIST_SIZE = 5;

/** The profile of a researcher of Photonics or Nanofabrication. Quantum's is PersonDetail. */
export default function FieldPersonDetail({ person, record, field }: { person: Person; record: FieldPerson; field: FieldAxes }) {
  const { state, dispatch } = useAppState();
  const { collaborations, peopleById, quantumById, cutoff } = useContext(DetailContext);
  const goTo = useGoToResearcher();
  const name = field.name.toLowerCase();
  const links = collaborations?.[person.id];
  const coauthors = (links?.top_coauthors ?? []).filter((c) => c.id !== person.id).slice(0, LIST_SIZE);
  const institutions = (links?.top_institutions ?? []).slice(0, LIST_SIZE);
  const inQuantum = quantumById.get(person.id);
  // The chart runs over years, so papers without one cannot be on it.
  const yearly = Object.fromEntries(Object.entries(record.yearly).filter(([year]) => Number(year) > 0));
  // Not record.last_year: that one only counts papers naming their university, as the periods do.
  const years = Object.keys(yearly).map(Number);
  const since = cutoff ? ` since ${cutoff}` : "";

  function openInQuantum(target: Person) {
    departWithHistory(state); // Back returns to this field
    dispatch({
      type: "OPEN_IN_FIELD",
      shard: "quantum",
      id: target.id,
      scope: target.university,
      window: filterByTimeWindow([target], state.timeWindow).length ? state.timeWindow : "all",
    });
  }

  return (
    <div className="detail-panel field-detail">
      <div className="detail-col">
        <div className="detail-section-label">Metrics from OpenAlex</div>
        <div className="field-links">
          <a href={record.id} target="_blank" rel="noopener noreferrer">
            OpenAlex ↗
          </a>
          {record.orcid && (
            <a href={`https://orcid.org/${record.orcid.replace(/^https?:\/\/orcid\.org\//, "")}`} target="_blank" rel="noopener noreferrer">
              ORCID ↗
            </a>
          )}
        </div>
        <div className="detail-line">
          <span>Global h-index</span>
          <b>{record.global_h_index ?? "Unknown"}</b>
        </div>
        <div className="detail-line">
          <span>Total works</span>
          <b>{record.total_papers == null ? "Unknown" : fmtInt(record.total_papers)}</b>
        </div>
        <div className="detail-line">
          <span>Current institution</span>
          <b>
            {record.current_institution
              ? record.current_institution.name + (record.current_institution.country ? ` · ${record.current_institution.country}` : "")
              : "Unknown"}
          </b>
        </div>

        <div className="detail-section-label">Alice’s interpretation</div>
        <div className="detail-line">
          <MetricHelp
            label={`${field.name} papers${since}`}
            explanation={`Distinct papers of this researcher that Alice counts as ${name}${cutoff ? ", published in the selected period" : ""}.`}
          />
          <b>{fmtInt(papersSince(person, cutoff))}</b>
        </div>
        <div className="detail-line">
          <span>Citations of those papers</span>
          <b>{fmtInt(citationsSince(person, cutoff))}</b>
        </div>
        <div className="detail-line">
          <MetricHelp
            label={`${field.name} h-index`}
            explanation={`The largest number h for which h of this researcher’s ${name} papers, of any year, have at least h citations each.`}
          />
          <b>{record.field_h_index}</b>
        </div>
        <div className="detail-line">
          <span>Years with {name} papers</span>
          <b>
            {years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "Unknown"}
          </b>
        </div>
        <div className="detail-line">
          <span>Also in Quantum</span>
          {inQuantum ? (
            <button type="button" className="detail-link-btn" onClick={() => openInQuantum(inQuantum)}>
              Open their Quantum profile
            </button>
          ) : (
            <b>{record.in_quantum ? "Yes" : "No"}</b>
          )}
        </div>
        {Object.keys(yearly).length >= 2 && <YearlyChart yearly={yearly} corpus={`${name} papers`} />}
      </div>

      <div className="detail-col">
        <div className="detail-section-label">Subfields · provisional</div>
        <table className="field-subfields">
          <thead>
            <tr>
              <th scope="col">Subfield</th>
              <th scope="col">Papers{since}</th>
              <th scope="col">Similarity</th>
            </tr>
          </thead>
          <tbody>
            {field.subfields.map((s) => {
              const own = record.subfields[s.id];
              return (
                <tr key={s.id}>
                  <th scope="row">
                    <i style={{ background: s.colour }} aria-hidden="true" />
                    {s.name}
                  </th>
                  <td>{fmtInt(own.papers[state.timeWindow])}</td>
                  <td>{own.affinity == null ? <Unknown /> : own.affinity.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!record.mix.all && <p className="field-remark">No paper in a subfield: those with an abstract are all below the cutoffs.</p>}
        <p className="field-remark">
          A paper can be in several subfields, or in none. Similarity is how close the abstracts of all their scored papers are, on
          average, to the description of a subfield (1 is identical). It is not a probability or a share.
        </p>

        <div className="detail-section-label">Top co-authors</div>
        {coauthors.length ? (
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
                <span className="detail-work-meta">
                  {c.papers} shared {name} {c.papers === 1 ? "paper" : "papers"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="detail-empty">No co-authors available</div>
        )}

        <div className="detail-section-label">Top institutions they write with</div>
        {institutions.length ? (
          <ul className="detail-works-list">
            {institutions.map((i) => (
              <li key={i.name}>
                {i.name}
                <span className="detail-work-meta">
                  {i.papers} shared {name} {i.papers === 1 ? "paper" : "papers"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="detail-empty">No institutions available</div>
        )}

        {record.topics.length > 0 && (
          <>
            <div className="detail-section-label">Top topics on OpenAlex</div>
            <ul className="detail-works-list">
              {record.topics.slice(0, LIST_SIZE).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
