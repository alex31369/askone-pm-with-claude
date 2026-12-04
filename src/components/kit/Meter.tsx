import type { CSSProperties, ReactNode } from "react";
import { Label } from "./primitives";

/** `.meter` — a counted fact: label, numeral, optional track. */
export function Meter({
  label,
  value,
  foot,
  fill,
  alert,
}: {
  label: string;
  value: ReactNode;
  foot?: string;
  /** 0–1; draws the track. */
  fill?: number;
  alert?: boolean;
}) {
  return (
    <div className={alert ? "meter meter--alert" : "meter"}>
      <Label>{label}</Label>
      <b className="meter__value">{value}</b>
      {fill !== undefined && (
        <div className="meter__track">
          <i className="meter__fill" style={{ width: `${(fill * 100).toFixed(1)}%` }} />
        </div>
      )}
      {foot && <Label>{foot}</Label>}
    </div>
  );
}

export function Meters({ cols, quiet, children }: { cols?: number; quiet?: boolean; children: ReactNode }) {
  return (
    <div
      className={quiet ? "meters meters--quiet" : "meters"}
      style={cols ? ({ "--meter-cols": cols } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}
