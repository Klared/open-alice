import type { MapMode } from "../../types";

/**
 * The view icons of the Deep Ontology design: a ringed wheel, a scatter on its
 * axes and three cells are drawn here, on the same 24-unit grid and with the
 * same stroke; the map and the list come from the icon font.
 */
export default function ViewIcon({ mode }: { mode: MapMode }) {
  if (mode === "geo" || mode === "list") {
    return <i className={"ph-light " + (mode === "geo" ? "ph-map-trifold" : "ph-list")} aria-hidden="true" />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {mode === "taxonomy" && (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <circle cx="12" cy="12" r="5" />
          <path d="M12 2.5V7M16.33 14.5l3.9 2.25M8.46 15.54l-3.18 3.18M7 12H2.5M15.54 8.46l3.18-3.18" />
        </>
      )}
      {mode === "cartesian" && (
        <>
          <path d="M2 12h20M12 2v20" />
          <g fill="currentColor" stroke="none">
            <circle cx="6" cy="7.5" r="1.4" />
            <circle cx="17" cy="5" r="1.4" />
            <circle cx="20" cy="8.5" r="1.4" />
            <circle cx="8" cy="18.5" r="1.4" />
            <circle cx="17.5" cy="16" r="1.4" />
          </g>
        </>
      )}
      {mode === "domains" && (
        <path d="M12 2.25l5 2.88v5.77l5 2.89v5.77l-5 2.89-5-2.89-5 2.89-5-2.89v-5.77l5-2.89V5.13zM7 10.9l5 2.89 5-2.89M12 13.79v5.77" />
      )}
    </svg>
  );
}
