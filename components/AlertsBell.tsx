"use client";

import { AlertTriangle, Bell, Info, OctagonAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/convex/_generated/api";
import { useApiQuery } from "@/lib/session";
import { cn } from "./ui";

// Live alerts (SRS §7.3). Severity always pairs an icon and a word with color.
const SEVERITY = {
  critical: { icon: OctagonAlert, label: "Critical", cls: "text-red-600" },
  warning: { icon: AlertTriangle, label: "Warning", cls: "text-amber-600" },
  info: { icon: Info, label: "Info", cls: "text-sky-600" },
} as const;

export function AlertsBell() {
  const alerts = useApiQuery(api.alerts.mine, {}) ?? [];
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const urgent = alerts.filter((a) => a.severity !== "info").length;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100"
        aria-label={`Alerts (${alerts.length})`}
      >
        <Bell size={18} />
        {alerts.length > 0 && (
          <span
            className={cn(
              "absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white",
              urgent ? "bg-red-600" : "bg-slate-500",
            )}
          >
            {alerts.length}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-96 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 bg-brand-50/70 px-4 py-2.5 text-sm font-semibold text-brand-900">Needs your attention</div>
          {alerts.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">All clear.</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
              {alerts.map((a) => {
                const s = SEVERITY[a.severity];
                const Icon = s.icon;
                return (
                  <li key={a.id}>
                    <Link href={a.href} onClick={() => setOpen(false)} className="flex gap-3 px-4 py-2.5 hover:bg-slate-50">
                      <Icon size={16} className={cn("mt-0.5 shrink-0", s.cls)} aria-label={s.label} />
                      <span className="min-w-0">
                        <span className="block text-sm text-slate-800">{a.title}</span>
                        <span className="block truncate text-xs text-slate-500">
                          {a.area} · {s.label}
                          {a.detail && ` · ${a.detail}`}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
