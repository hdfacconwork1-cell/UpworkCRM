"use client";

import { Hammer } from "lucide-react";
import { usePathname } from "next/navigation";
import { ALL_NAV_ITEMS } from "@/lib/nav";
import { RequireCap } from "./RequireCap";
import { PageHeader } from "./ui";

const PHASES: Record<number, string> = {
  2: "Phase 2 · Sales CRM",
  3: "Phase 3 · Delivery & contracts",
  4: "Phase 4 · Financial ledger",
  5: "Phase 5 · Management reporting",
  6: "Phase 6 · Platform hardening",
};

export function ComingSoon() {
  const pathname = usePathname();
  const item = ALL_NAV_ITEMS.find((i) => i.href === pathname);
  if (!item) return null;
  return (
    <RequireCap cap={item.cap}>
      <PageHeader title={item.label} screenId={item.screenId} />
      <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
        <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 text-brand-700">
          <Hammer size={22} />
        </span>
        <h2 className="font-semibold text-slate-800">Not built yet</h2>
        <p className="mt-1 max-w-sm text-sm text-slate-500">
          This screen arrives in {PHASES[item.phase] ?? `phase ${item.phase}`}.
        </p>
      </div>
    </RequireCap>
  );
}
