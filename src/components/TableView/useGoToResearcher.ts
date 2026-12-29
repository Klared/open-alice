import { useContext } from "react";
import { departWithHistory } from "../../lib/navHistory";
import { useAppState } from "../../state/AppState";
import { DetailContext } from "./DetailContext";

/**
 * Follows a link to another researcher: leaves the explorer modal (if open), switches to their
 * university and pins them. The table scrolls to their row, the map views highlight them.
 */
export function useGoToResearcher(): (id: string) => void {
  const { state, dispatch } = useAppState();
  const { peopleById } = useContext(DetailContext);
  return (id) => {
    const target = peopleById.get(id);
    if (!target) return;
    departWithHistory(state); // Back returns to this researcher, with the list as it is
    if (target.university !== state.scope) dispatch({ type: "SET_SCOPE", scope: target.university });
    // FOCUS_PERSON also closes the explorer modal and pins; the scatter map then zooms to the person
    dispatch({ type: "FOCUS_PERSON", id });
    if (state.mapMode === "list" || state.mapMode === "geo" || state.mapMode === "taxonomy") {
      dispatch({ type: "FOCUS_PERSON", id: null }); // no scatter map to consume the request
    }
  };
}
