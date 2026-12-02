"use client";

import { Download, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, RangePicker, Select, useProfiles } from "@/components/sales/shared";
import { Badge, Button, Card, cn, EmptyState, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, downloadCsv, money, rangeFor, todayIso, type RangeKey } from "@/lib/format";
import { PROJECT_STAGE } from "@/lib/labels";
import { useApiQuery, useSession } from "@/lib/session";

export default function OverviewPage() {
  return (
    <RequireCap cap="reports.read">
      <AgencyOverview />
    </RequireCap>
  );
}

function Tile({ label, value, hint, href, warn }: { label: string; value: string | number; hint: string; href?: string; warn?: boolean }) {
  const body = (
    <div className={cn("h-full rounded-xl border bg-white p-4 shadow-sm transition", href && "hover:border-brand-200 hover:shadow", warn ? "border-amber-200" : "border-slate-200")}>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn("mt-1 text-2xl font-bold", warn ? "text-amber-700" : "text-brand-800")}>{value}</div>
      <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function Bar({ label, done, total, unit }: { label: string; done: number; total: number; unit: string }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="text-xs text-slate-500">
          {done} of {total} {unit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
        <div className={cn("h-full rounded-full", share >= 1 ? "bg-brand-600" : "bg-brand-500")} style={{ width: `${total ? share * 100 : 0}%` }} />
      </div>
    </div>
  );
}

function AgencyOverview() {
  const profiles = useProfiles();
  const { can } = useSession();
  const [range, setRange] = useState<RangeKey>("this_month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [search, setSearch] = useState("");
  const r = rangeFor(range, custom);
  const data = useApiQuery(api.reports.overview, {
    from: r.from ?? Date.UTC(2020, 0, 1),
    to: r.to ?? dayToMs(todayIso())!,
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
  });

  const q = search.trim().toLowerCase();
  const attention = (data?.attention ?? []).filter((a) => !q || [a.title, a.blocker, a.owner ?? ""].some((x) => x.toLowerCase().includes(q)));

  const exportSummary = () =>
    data &&
    downloadCsv("agency-overview.csv", [
      ["Section", "Item", "Value"],
      ["KPI", "New leads (lead date)", data.kpis.newLeads],
      ["KPI", "Interviews (bid submitted date)", data.kpis.interviews],
      ["KPI", "Active clients", data.kpis.activeClients ?? ""],
      ["KPI", "Open projects", data.kpis.openProjects ?? ""],
      ["KPI", "Follow-ups overdue", data.kpis.overdueFollowUps],
      ["KPI", "Projects at risk", data.kpis.atRiskProjects],
      ["KPI", "Overdue deliverables", data.kpis.overdueWork],
      ["KPI", "Available now (USD)", data.kpis.availableCents !== undefined ? data.kpis.availableCents / 100 : ""],
      ...data.pipeline.map((p) => ["Pipeline", p.name, `${p.bids} bids · ${p.leads} leads · ${p.interviews} interviews · ${p.hires} hires`]),
      ...data.attention.map((a) => ["Attention", a.title, `${a.priority}: ${a.blocker} (${a.owner ?? "—"})`]),
    ]);

  return (
    <>
      <PageHeader
        title="Agency overview"
        subtitle="Operations and exceptions across profiles. Money figures here are read from the verified ledger, never typed in."
        screenId="PAGE-AGENCY-OVERVIEW-01"
        actions={
          <>
            {can("finance.read") && (
              <Link href="/finance" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                <LayoutDashboard size={14} /> Finance dashboard
              </Link>
            )}
            <Button onClick={exportSummary}>
              <Download size={14} /> Export summary
            </Button>
          </>
        }
      />

      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="New leads / period" value={data.kpis.newLeads} hint={`${data.kpis.interviews} interviews from bids`} href="/leads" />
            {data.kpis.activeClients !== undefined && <Tile label="Active clients" value={data.kpis.activeClients} hint="Active or on trial" href="/clients" />}
            {data.kpis.openProjects !== undefined && <Tile label="Open projects" value={data.kpis.openProjects} hint={`${data.kpis.overdueWork} deliverable(s) overdue`} href="/projects" />}
            <Tile label="Follow-ups overdue" value={data.kpis.overdueFollowUps} hint="Across open leads" href="/leads" warn={data.kpis.overdueFollowUps > 0} />
            <Tile label="Production at risk" value={data.kpis.atRiskProjects} hint={data.kpis.atRiskBillingCents !== undefined ? `${money(data.kpis.atRiskBillingCents)} billing at risk` : "Blocked, waiting or late"} href="/projects" warn={data.kpis.atRiskProjects > 0} />
            {data.kpis.availableCents !== undefined && <Tile label="Available now" value={money(data.kpis.availableCents)} hint="Verified Upwork balance" href="/finance" />}
          </div>

          <FilterPanel>
            <FilterField label="Search" wide>
              <input className="input" placeholder="Find client, project, owner…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </FilterField>
            <FilterField label="Date range" wide>
              <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
            </FilterField>
            <FilterField label="Upwork profile">
              <Select value={profileId} onChange={setProfileId} placeholder="All profiles" options={profiles.map((p) => ({ value: p._id as string, label: p.name }))} />
            </FilterField>
          </FilterPanel>

          <div className="mb-4 grid gap-4 lg:grid-cols-3">
            <Card title={`Operations requiring attention (${attention.length})`} className="lg:col-span-2">
              {attention.length === 0 ? (
                <EmptyState>Nothing needs attention.</EmptyState>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Priority</th>
                      <th>Client / item</th>
                      <th>Blocker</th>
                      <th>Owner</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {attention.map((a, i) => (
                      <tr key={i}>
                        <td>
                          <Badge tone={a.priority === "high" ? "red" : "amber"}>{a.priority === "high" ? "High" : "Medium"}</Badge>
                        </td>
                        <td className="font-medium">{a.title}</td>
                        <td className="text-sm text-slate-600">{a.blocker}</td>
                        <td>{a.owner ?? "—"}</td>
                        <td className="text-right">
                          <Link href={a.href} className="whitespace-nowrap rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            {a.action}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Today's agency pulse">
              <div className="space-y-4 p-4">
                <Bar label="Bidder daily bid target" done={data.pulse.bidsToday} total={data.pulse.bidTargetToday} unit="bids" />
                {data.canSeeProjects && <Bar label="Deliveries due today" done={data.pulse.deliveriesDone} total={data.pulse.deliveriesDue} unit="completed" />}
                <Bar label="Lead follow-up completion" done={data.pulse.followUpsLogged} total={data.pulse.followUpsDue} unit="due" />
                <p className="rounded-lg bg-brand-50 p-3 text-xs text-brand-900">
                  This page is an operations overview, not a second finance dashboard. Revenue figures link back to the verified ledger.
                </p>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Sales pipeline by profile">
              {data.pipeline.length === 0 ? (
                <EmptyState>No profiles in scope.</EmptyState>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Profile</th>
                      <th className="text-right">Bids</th>
                      <th className="text-right">Leads</th>
                      <th className="text-right">Interviews</th>
                      <th className="text-right">Hires</th>
                      <th>Bidder now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pipeline.map((p) => (
                      <tr key={p.profileId}>
                        <td className="font-medium">{p.name}</td>
                        <td className="text-right">
                          {p.bids}
                          {p.bidTarget !== undefined && <span className="text-[11px] text-slate-400"> / {p.bidTarget}</span>}
                        </td>
                        <td className="text-right">{p.leads}</td>
                        <td className="text-right">{p.interviews}</td>
                        <td className="text-right">{p.hires}</td>
                        <td>{p.owner ?? <span className="text-slate-400">Unassigned</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            {data.canSeeProjects && (
              <Card title="Project delivery snapshot">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th className="text-right">Active work orders</th>
                      <th>Needs action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.delivery.map((d) => (
                      <tr key={d.stage}>
                        <td>
                          <Link href="/projects" className="hover:underline">
                            {PROJECT_STAGE.label(d.stage as never)}
                          </Link>
                        </td>
                        <td className="text-right font-medium">{d.count}</td>
                        <td className="text-xs text-slate-600">
                          {[d.overdue && `${d.overdue} overdue`, d.waiting && `${d.waiting} waiting on footage`, d.high && `${d.high} high priority`].filter(Boolean).join(" · ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
          <p className="mt-4 text-center text-[11px] text-slate-400">
            Date basis: leads by lead date · bids and interviews by bid submitted date · balances as of now.
          </p>
        </>
      )}
    </>
  );
}
