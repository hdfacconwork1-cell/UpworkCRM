"use client";

import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import {
  Badge,
  Card,
  EmptyState,
  formatDateTime,
  Loading,
  PageHeader,
} from "@/components/ui";
import { api } from "@/convex/_generated/api";
import { useApiQuery } from "@/lib/session";

const ENTITY_TYPES = [
  { value: "", label: "All records" },
  { value: "user", label: "Users & sign-in" },
  { value: "upworkProfile", label: "Upwork profiles" },
  { value: "system", label: "System" },
];

function toneFor(action: string) {
  if (action.includes("failed") || action.includes("locked") || action.includes("suspended"))
    return "red" as const;
  if (action.startsWith("auth.")) return "gray" as const;
  if (action.includes("created")) return "green" as const;
  return "blue" as const;
}

export default function AuditPage() {
  return (
    <RequireCap cap="audit.read">
      <AuditTrail />
    </RequireCap>
  );
}

function AuditTrail() {
  const [entityType, setEntityType] = useState("");
  const [search, setSearch] = useState("");
  const events = useApiQuery(api.auditLog.recent, {
    entityType: entityType || undefined,
    search: search || undefined,
  });

  return (
    <>
      <PageHeader
        title="Audit, Imports & Reconciliation"
        subtitle="Append-only record of every change: who, what, when, and before → after."
        screenId="PAGE-SECURITY-AUDIT-01"
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          className="input max-w-sm"
          placeholder="Search actor, record ID or action…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="input max-w-[200px]"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
        >
          {ENTITY_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      <Card
        title="Immutable user & system activity"
        actions={
          <span className="text-xs text-slate-500">
            CSV imports & reconciliation arrive in Phase 4
          </span>
        }
        bodyClassName="overflow-x-auto"
      >
        {events === undefined ? (
          <Loading />
        ) : events.length === 0 ? (
          <EmptyState>No matching events.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Event</th>
                <th>Record</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e._id}>
                  <td className="whitespace-nowrap text-slate-500">{formatDateTime(e.at)}</td>
                  <td className="whitespace-nowrap">{e.actorName}</td>
                  <td>
                    <Badge tone={toneFor(e.action)}>{e.action}</Badge>
                  </td>
                  <td className="whitespace-nowrap font-mono text-xs text-slate-500">
                    {e.entityCode ?? "—"}
                  </td>
                  <td>
                    <div className="text-slate-700">{e.summary}</div>
                    {e.reason && (
                      <div className="text-xs text-slate-500">Reason: {e.reason}</div>
                    )}
                    {(e.before !== undefined || e.after !== undefined) && (
                      <details className="mt-1 text-xs text-slate-500">
                        <summary className="cursor-pointer select-none">Before → after</summary>
                        <pre className="mt-1 max-w-xl overflow-x-auto rounded bg-slate-50 p-2">
                          {JSON.stringify({ before: e.before, after: e.after }, null, 2)}
                        </pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
