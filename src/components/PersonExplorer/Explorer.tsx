import { Suspense, lazy, useContext, type ReactNode } from "react";
import type { Person } from "../../types";
import { DetailContext } from "../TableView/DetailContext";

// three.js is heavy; only fetch it when someone opens a Quantum profile.
const PersonExplorer = lazy(() => import("./PersonExplorer"));
const FieldExplorer = lazy(() => import("./FieldExplorer"));

interface ExplorerProps {
  person: Person;
  detail: ReactNode;
  onClose: () => void;
  embedded?: boolean;
  fallback?: ReactNode;
}

/** The full view of one researcher, in the form their field has data for. */
export default function Explorer({ fallback = null, ...props }: ExplorerProps) {
  const { field } = useContext(DetailContext);
  return (
    <Suspense fallback={fallback}>
      {field && props.person.fieldRecord ? <FieldExplorer field={field} {...props} /> : <PersonExplorer {...props} />}
    </Suspense>
  );
}
