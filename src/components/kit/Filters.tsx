import type { ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Icon } from "./Icon";
/** Compact native disclosure: secondary search stays reachable without pushing
 * the document list down on a phone. Fields use the same kit input primitives. */
export function FilterDisclosure({ label, active, children }: { label: string; active?: boolean; children: ReactNode }) {
  return <details className="filters"><summary className="filters__summary" aria-label={label}><Icon glyph={Search} />{label}{active && <span> · Filtered</span>}<Icon glyph={ChevronDown} /></summary><div className="filters__body">{children}</div></details>;
}
export function FieldColumns({ children }: { children: ReactNode }) { return <div className="field__columns">{children}</div>; }
