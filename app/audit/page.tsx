"use client";

import { Download, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, Select, useTeam } from "@/components/sales/shared";
import { Badge, Button, Card, EmptyState, formatDateTime, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, downloadCsv } from "@/lib/format";
import { useApiQuery, useSession } from "@/lib/session";

const ENTITY_TYPES = [
  { value: "user", label: "Users & sign-in" },
  { value: "access", label: "Refused access" },
  { value: "upworkProfile", label: "Upwork profiles" },
  { value: "target", label: "Targets" },
  { value: "bid", label: "Bids" },
  { value: "lead", label: "Leads" },
  { value: "client", label: "Clients" },
  { value: "contract", label: "Contracts" },
  { value: "milestone", label: "Milestones" },
  { value: "project", label: "Projects" },
  { value: "financialEvent", label: "Financial events" },
  { value: "refundCase", label: "Refunds" },
  { value: "importBatch", label: "CSV imports" },
  { value: "system", label: "Settings & system" },
];

const ACTIONS = [
  { value: "auth.", label: "Sign-in" },
  { value: "security.denied", label: "Refused actions" },
  { value: "account.", label: "Account & sessions" },
  { value: "user.", label: "User changes" },
  { value: "settings.", label: "Settings changes" },
  { value: "backup.", label: "Backups" },
  { value: "profile.", label: "Profile changes" },
  { value: "finance.", label: "Finance postings" },
  { value: "refund.", label: "Refunds" },
];

function toneFor(action: string) {
  if (action.endsWith("deleted")) return "red" as const;
  if (action.includes("failed") || action.includes("locked") || action.includes("suspended") || action.includes("denied") || action.includes("reversed"))
    return "red" as const;
  if (action.startsWith("auth.") || action.startsWith("account.")) return "gray" as const;
  if (action.startsWith("settings.") || action.startsWith("backup.")) return "purple" as const;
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
  const team = useTeam();
  const { can } = useSession();
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");
  const [actorId, setActorId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [overridesOnly, setOverridesOnly] = useState(false);

  // Deep links such as /audit?action=security.denied from alerts.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("action")) setAction(p.get("action")!);
    if (p.get("type")) setEntityType(p.get("type")!);
    if (p.get("overrides")) setOverridesOnly(true);
  }, []);

  const result = useApiQuery(api.auditLog.recent, {
    entityType: entityType || undefined,
    action: action || undefined,
    actorId: (actorId || undefined) as Id<"users"> | undefined,
    from: dayToMs(from),
    to: dayToMs(to),
    search: search.trim() || undefined,
    overridesOnly: overridesOnly || undefined,
  });
  const summary = useApiQuery(api.auditLog.securitySummary, {});
  const events = result?.rows;

  const exportCsv = () =>
    events &&
    downloadCsv("audit-trail.csv", [
      ["Time (UTC)", "Actor", "Action", "Owner override", "Record type", "Record", "Summary", "Reason", "Before", "After"],
      ...events.map((e) => [
        new Date(e.at).toISOString(),
        e.actorName,
        e.action,
        e.override ? "yes" : "",
        e.entityType,
        e.entityCode ?? e.entityId,
        e.summary,
        e.reason ?? "",
        e.before === undefined ? "" : JSON.stringify(e.before),
        e.after === undefined ? "" : JSON.stringify(e.after),
      ]),
    ]);

  const clear = () => {
    setEntityType("");
    setAction("");
    setActorId("");
    setFrom("");
    setTo("");
    setSearch("");
    setOverridesOnly(false);
  };

  return (
    <>
      <PageHeader
        title="Audit, Imports & Reconciliation"
        subtitle="Append-only record of every change: who, what, when, and before → after. Owner overrides (edits past a lock, deletions) are flagged. Nothing here can be edited or deleted from the app."
        screenId="PAGE-SECURITY-AUDIT-01"
        actions={
          <>
            {can("finance.read") && (
              <Link href="/finance/transactions" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                <Upload size={14} /> CSV imports & reconciliation
              </Link>
            )}
            <Button onClick={exportCsv} disabled={!events?.length}>
              <Download size={14} /> Export
            </Button>
          </>
        }
      />

      {summary && (
        <div className="mb-4 grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <Stat label="Sign-ins (7 days)" value={summary.signIns} />
          <Stat label="Wrong PINs" value={summary.failedPins} />
          <Stat label="Lockouts" value={summary.lockouts} />
          <Stat label="Refused actions" value={summary.denied} hint="Role checks that blocked a request" />
          <Stat label="Settings changes" value={summary.settingsChanges} />
          <Stat label="Data exports" value={summary.exports} />
          <Stat label="Owner overrides" value={summary.ownerOverrides} hint="Edits past a lock and deletions" />
        </div>
      )}

      <FilterPanel
        footer={
          <span className="flex flex-wrap items-center gap-3">
            Search also looks inside before/after values.
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={overridesOnly} onChange={(e) => setOverridesOnly(e.target.checked)} />
              Owner overrides only
            </label>
            <button type="button" onClick={clear} className="font-medium text-brand-700 hover:underline">
              Clear filters
            </button>
          </span>
        }
      >
        <FilterField label="Search" wide>
          <input className="input" placeholder="Actor, record ID, value…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
        <FilterField label="Actor">
          <Select value={actorId} onChange={setActorId} placeholder="Anyone" options={team.map((u) => ({ value: u._id as string, label: u.name }))} />
        </FilterField>
        <FilterField label="Record type">
          <Select value={entityType} onChange={setEntityType} placeholder="All records" options={ENTITY_TYPES} />
        </FilterField>
        <FilterField label="Action">
          <Select value={action} onChange={setAction} placeholder="All actions" options={ACTIONS.some((a) => a.value === action) || !action ? ACTIONS : [...ACTIONS, { value: action, label: action }]} />
        </FilterField>
        <FilterField label="From">
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </FilterField>
        <FilterField label="To">
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </FilterField>
      </FilterPanel>

      <Card
        title={result ? `Activity (${result.total > result.rows.length ? `first ${result.rows.length} of ${result.total}` : result.total})` : "Activity"}
        actions={result?.truncated ? <span className="text-xs text-amber-700">Older events beyond the scan window — narrow the dates</span> : undefined}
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
                    <div className="flex flex-col items-start gap-1">
                      <Badge tone={toneFor(e.action)}>{e.action}</Badge>
                      {e.override && <Badge tone="amber">Owner override</Badge>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap font-mono text-xs text-slate-500">{e.entityCode ?? "—"}</td>
                  <td>
                    <div className="text-slate-700">{e.summary}</div>
                    {e.reason && <div className="text-xs text-slate-500">Reason: {e.reason}</div>}
                    {(e.before !== undefined || e.after !== undefined) && (
                      <details className="mt-1 text-xs text-slate-500">
                        <summary className="cursor-pointer select-none">Before → after</summary>
                        <pre className="mt-1 max-w-xl overflow-x-auto rounded bg-slate-50 p-2">{JSON.stringify({ before: e.before, after: e.after }, null, 2)}</pre>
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
