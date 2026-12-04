import type { ComponentProps, CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Icon } from "./Icon";
import { Label } from "./primitives";

/** `.table` — the room list. Columns are set per table with `--cols`. */
export function Table({ cols, rooms, children }: { cols: string; rooms?: boolean; children: ReactNode }) {
  return (
    <div className={rooms ? "table table--rooms" : "table"} style={{ "--cols": cols } as CSSProperties}>
      {children}
    </div>
  );
}

export function TableHead({ columns }: { columns: string[] }) {
  return (
    <div className="table__head">
      {columns.map((c, i) => (
        <Label key={i}>{c}</Label>
      ))}
      <span />
    </div>
  );
}

/** Navigation and actions are siblings. Only More's trigger occupies the
 * row grid; its top-layer popover cannot resize or be clipped by the row. */
export function TableRow({
  children,
  href,
  actions,
  ...rest
}: ComponentProps<"button"> & { href?: string; actions?: ReactNode }) {
  if (href && actions) {
    return (
      <div className="table__row table__row--actions">
        <Link className="table__link" href={href}>{children}</Link>
        <div className="table__actions">{actions}</div>
      </div>
    );
  }
  const inside = (
    <>
      {children}
      <span className="table__chev">
        <Icon glyph={ChevronRight} size={15} />
      </span>
    </>
  );
  if (href) {
    return (
      <Link className="table__row" {...(rest as unknown as ComponentProps<typeof Link>)} href={href}>
        {inside}
      </Link>
    );
  }
  return (
    <button className="table__row" {...rest}>
      {inside}
    </button>
  );
}

export const TableName = ({ children }: { children: ReactNode }) => (
  <span className="table__name">{children}</span>
);
export const TableCode = ({ children }: { children: ReactNode }) => (
  <span className="table__code">{children}</span>
);
export const TableNum = ({ children }: { children: ReactNode }) => (
  <span className="table__num">{children}</span>
);
export const TableMeta = ({ children }: { children: ReactNode }) => (
  <span className="table__meta">{children}</span>
);

/** Named statistic columns keep the label adjacent when the row wraps. */
export function TableStat({ label, children, waiting }: { label: string; children: ReactNode; waiting?: boolean }) {
  return <span className={waiting ? "table__stat table__stat--waiting" : "table__stat"}>
    <span className="table__stat-value">{children}</span><span className="visually-hidden"> {label}</span>
    <span className="table__stat-label" aria-hidden="true">{label}</span>
  </span>;
}

export function InvoiceTable({ children }: { children: ReactNode }) {
  return <div className="table table--invoices" role="table" aria-label="Invoice documents">
    <div className="table__head" role="row">{["Date", "Document", "Amount", "Actions"].map(label => <span className="label" role="columnheader" key={label}>{label}</span>)}</div>
    {children}
  </div>;
}
export function InvoiceRow({ correction, date, document, amount, actions }: { correction?: boolean; date: ReactNode; document: ReactNode; amount: ReactNode; actions: ReactNode }) {
  return <div className={correction ? "table__row table__row--correction" : "table__row"} role="row">
    <span className="table__invoice-date" role="cell">{date}</span>
    <div className="table__invoice-document" role="cell">{document}</div>
    <span className="table__invoice-amount" role="cell">{amount}</span>
    <div className="table__invoice-actions" role="cell">{actions}</div>
  </div>;
}
