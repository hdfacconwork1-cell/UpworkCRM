"use client";

import { ArrowRight, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, Select, useProfiles } from "@/components/sales/shared";
import { Badge, Card, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadCsv, formatDay, money } from "@/lib/format";
import { CLIENT_STATUS, ENGAGEMENT, RELATIONSHIP } from "@/lib/labels";
import { useApiQuery } from "@/lib/session";

type Status = (typeof CLIENT_STATUS.list)[number]["value"];

export default function ClientsPage() {
  return (
    <RequireCap cap="clients.read">
      <ClientList />
    </RequireCap>
  );
}

function ClientList() {
  const profiles = useProfiles();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [profileId, setProfileId] = useState("");
  const data = useApiQuery(api.clients.list, {
    search: search || undefined,
    status: status || undefined,
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
  });

  const exportCsv = () =>
    data &&
    downloadCsv("clients.csv", [
      ["Client ID", "Name", "Company", "Status", "Profile", "Seller", "PM", "Contracts", "Expected this month (USD)", "At risk (USD)", "Released (USD)"],
      ...data.rows.map((r) => [
        r.code,
        r.name,
        r.company,
        CLIENT_STATUS.label(r.status),
        r.profileName,
        r.sellerName,
        r.pmName,
        r.contractCount,
        r.expectedThisMonthCents / 100,
        r.atRiskCents / 100,
        r.releasedCents / 100,
      ]),
    ]);

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle="Every client converted from a won lead, with contracts and this month's forecast."
        screenId="PAGE-CLIENT-LIST-01"
        actions={
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Download size={15} /> Export CSV
          </button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Clients" value={data?.kpis.total ?? "…"} />
        <Stat label="Active" value={data?.kpis.active ?? "…"} />
        <Stat label="On trial" value={data?.kpis.trial ?? "…"} />
        <Stat label="Expected this month" value={data ? money(data.kpis.expectedThisMonthCents) : "…"} hint="Forecast from PM plans" />
        <Stat label="At risk" value={data ? money(data.kpis.atRiskCents) : "…"} hint="Not counted as expected" />
      </div>

      <FilterPanel
        footer={
          <span>
            Released, in-review and pending come only from the Finance-verified Upwork ledger. Expected and at-risk are PM
            forecasts, never earnings.
          </span>
        }
      >
        <FilterField label="Search" wide>
          <input className="input" placeholder="Client ID, name, company, seller" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
        <FilterField label="Status">
          <Select value={status} onChange={setStatus} placeholder="All" options={CLIENT_STATUS.list} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} placeholder="All" options={profiles.map((p) => ({ value: p._id as string, label: p.name }))} />
        </FilterField>
      </FilterPanel>

      <Card>
        {!data ? (
          <Loading />
        ) : data.rows.length === 0 ? (
          <EmptyState>No clients yet. Convert a won lead from Lead Details to add one.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Status</th>
                  <th>Profile / seller</th>
                  <th>PM</th>
                  <th>Contracts</th>
                  <th className="text-right">Expected this month</th>
                  <th className="text-right">At risk</th>
                  <th>Released (verified)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r._id}>
                    <td>
                      <Link href={`/clients/${r._id}`} className="font-semibold text-brand-800 hover:underline">
                        {r.name}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {r.code}
                        {r.company && ` · ${r.company}`} · since {formatDay(r.firstEngagementAt)}
                      </div>
                    </td>
                    <td>
                      <Badge tone={CLIENT_STATUS.tone(r.status)}>{CLIENT_STATUS.label(r.status)}</Badge>
                    </td>
                    <td>
                      <div>{r.profileName}</div>
                      <div className="text-xs text-slate-500">{r.sellerName}</div>
                    </td>
                    <td>{r.pmName ?? <span className="text-slate-400">Unassigned</span>}</td>
                    <td>
                      <div>
                        {r.openContractCount} open / {r.contractCount}
                      </div>
                      {r.engagement && r.relationship && (
                        <div className="text-xs text-slate-500">
                          {ENGAGEMENT.label(r.engagement)} · {RELATIONSHIP.label(r.relationship)}
                        </div>
                      )}
                    </td>
                    <td className="text-right font-medium">
                      {money(r.expectedThisMonthCents)}
                      {r.hasManualForecast && <div className="text-[11px] font-normal text-slate-400">manual estimate</div>}
                    </td>
                    <td className="text-right">{r.atRiskCents ? <span className="font-medium text-red-600">{money(r.atRiskCents)}</span> : "—"}</td>
                    <td>
                      <div className="font-medium">{money(r.releasedCents)}</div>
                      {(r.inReviewCents > 0 || r.pendingCents > 0) && (
                        <div className="text-[11px] text-slate-500">
                          {r.inReviewCents > 0 && `${money(r.inReviewCents)} in review`}
                          {r.inReviewCents > 0 && r.pendingCents > 0 && " · "}
                          {r.pendingCents > 0 && `${money(r.pendingCents)} pending`}
                        </div>
                      )}
                    </td>
                    <td>
                      <Link href={`/clients/${r._id}`} className="text-slate-400 hover:text-brand-700" aria-label="Open client">
                        <ArrowRight size={16} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
