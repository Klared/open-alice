import { Suspense, lazy, type ReactNode } from "react";
import type { Person } from "../../types";

// three.js is heavy; only fetch it when someone opens a profile.
const PersonExplorer = lazy(() => import("./PersonExplorer"));

interface ExplorerProps {
  person: Person;
  detail: ReactNode;
  onClose: () => void;
  embedded?: boolean;
  fallback?: ReactNode;
}

/** The full view of one researcher, the same in every Shard. */
export default function Explorer({ fallback = null, ...props }: ExplorerProps) {
  return (
    <Suspense fallback={fallback}>
      <PersonExplorer {...props} />
    </Suspense>
  );
}
