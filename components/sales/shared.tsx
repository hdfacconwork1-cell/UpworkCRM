"use client";

import type { ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { DEFAULT_TIMING } from "@/convex/lib/timing";
import { RANGE_LABELS, type RangeKey } from "@/lib/format";
import { useApiQuery, useMe } from "@/lib/session";
import { cn } from "../ui";

export function useProfiles() {
  return useApiQuery(api.profiles.list, {}) ?? [];
}

export function useTeam() {
  return useApiQuery(api.team.list, {}) ?? [];
}

/** Owner / BUH / Admin may record bids and leads on behalf of a bidder. */
export function useCanActForOthers() {
  const me = useMe();
  return me.roles.some((r) => r === "owner" || r === "buh" || r === "admin");
}

export function FormSection({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-slate-200", className)}>
      <header className="flex items-center justify-between gap-2 rounded-t-xl border-b border-slate-100 bg-brand-50/70 px-4 py-2.5">
        <h3 className="text-sm font-semibold text-brand-900">{title}</h3>
        {hint && <span className="text-right text-[11px] text-slate-500">{hint}</span>}
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

export function Select<K extends string>({
  value,
  onChange,
  options,
  placeholder,
  className,
  disabled,
}: {
  value: K | "";
  onChange: (v: K) => void;
  options: readonly { value: K; label: string }[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <select
      className={cn("input", className)}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as K)}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Segmented<K extends string>({
  value,
  onChange,
  options,
  disabled,
}: {
  value: K;
  onChange: (v: K) => void;
  options: readonly { value: K; label: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-60",
            value === o.value
              ? "border-brand-600 bg-brand-50 text-brand-800"
              : "border-slate-200 text-slate-600 hover:bg-slate-50",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function RangePicker({
  range,
  custom,
  onRange,
  onCustom,
}: {
  range: RangeKey;
  custom: { from: string; to: string };
  onRange: (r: RangeKey) => void;
  onCustom: (c: { from: string; to: string }) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <select className="input w-auto" value={range} onChange={(e) => onRange(e.target.value as RangeKey)}>
        {(Object.keys(RANGE_LABELS) as RangeKey[]).map((k) => (
          <option key={k} value={k}>
            {RANGE_LABELS[k]}
          </option>
        ))}
      </select>
      {range === "custom" && (
        <>
          <input
            type="date"
            className="input w-auto"
            value={custom.from}
            onChange={(e) => onCustom({ ...custom, from: e.target.value })}
          />
          <input
            type="date"
            className="input w-auto"
            value={custom.to}
            onChange={(e) => onCustom({ ...custom, to: e.target.value })}
          />
        </>
      )}
    </div>
  );
}

export function FilterPanel({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">{children}</div>
      {footer && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">{footer}</div>}
    </div>
  );
}

export function FilterField({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={cn("block", wide && "lg:col-span-2")}>
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

/** Upwork timing rules in force now (Settings), for forecast hints. */
export function useTiming() {
  return useApiQuery(api.settings.timing, {}) ?? DEFAULT_TIMING;
}
