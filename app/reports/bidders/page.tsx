"use client";

import { Download, Target } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { TargetsModal } from "@/components/reports/TargetsModal";
import { FilterField, FilterPanel, RangePicker, Select, useProfiles, useTeam } from "@/components/sales/shared";
import { Avatar, Button, Card, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadCsv, money, percent, rangeFor, todayIso, dayToMs, type RangeKey } from "@/lib/format";
import { useApiQuery } from "@/lib/session";

export default function BiddersPage() {
  return (
    <RequireCap cap="reports.read">
      <BidderDashboard />
    </RequireCap>
  );
}

const pct = (r: number | undefined) => (r === undefined ? "—" : percent(r));

function BidderDashboard() {
  const profiles = useProfiles();
  const team = useTeam();
  const [range, setRange] = useState<RangeKey>("this_month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [bidderId, setBidderId] = useState("");
  const [targets, setTargets] = useState(false);
  const r = rangeFor(range, custom);
  const from = r.from ?? Date.UTC(2020, 0, 1);
  const to = r.to ?? dayToMs(todayIso())!;
  const data = useApiQuery(api.reports.bidders, {
    from,
    to,
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
    bidderId: (bidderId || undefined) as Id<"users"> | undefined,
  });

  const exportCsv = () =>
    data &&
    downloadCsv("bidder-performance.csv", [
      ["Bidder", "Profiles", "Bids (submitted)", "Net Connects", "Viewed", "Replies", "Interviews", "Hires", "Clients converted", "New-sale value (USD)", "Released (USD)", "Conversion %", "Hire %"],
      ...data.rows.map((b) => [
        b.name,
        b.profiles.join("; "),
        b.bids,
        b.connects,
        b.viewed,
        b.replied,
        b.interviews,
        b.hires,
        b.clientsConverted,
        b.salesValueCents / 100,
        b.releasedCents / 100,
        b.conversionRate !== undefined ? (b.conversionRate * 100).toFixed(1) : "",
        b.hireRate !== undefined ? (b.hireRate * 100).toFixed(1) : "",
      ]),
    ]);

  const maxBids = Math.max(1, ...(data?.rows.map((b) => b.bids) ?? [0]));
  const leaderboard = [...(data?.rows ?? [])].filter((b) => b.bids > 0).sort((a, b) => (b.conversionRate ?? 0) - (a.conversionRate ?? 0));

  return (
    <>
      <PageHeader
        title="Bidder performance"
        subtitle="Sales conversion, Connects and attributed earnings — credited to the original seller, not the current profile assignee."
        screenId="PAGE-BIDDER-DASHBOARD-01"
        actions={
          <>
            {data?.canSetTargets && (
              <Button onClick={() => setTargets(true)}>
                <Target size={14} /> Targets
              </Button>
            )}
            <Button onClick={exportCsv}>
              <Download size={14} /> Export
            </Button>
          </>
        }
      />

      <FilterPanel
        footer={
          <span>
            Date basis: bids, Connects and funnel by <strong>bid submitted date</strong> · clients by <strong>conversion date</strong> · earnings
            by <strong>Upwork release date</strong>.
          </span>
        }
      >
        <FilterField label="Period" wide>
          <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} placeholder="All profiles" options={profiles.map((p) => ({ value: p._id as string, label: p.name }))} />
        </FilterField>
        {data?.seesAll && (
          <FilterField label="Bidder">
            <Select
              value={bidderId}
              onChange={setBidderId}
              placeholder="All bidders"
              options={team.filter((u) => u.roles.includes("bidder")).map((u) => ({ value: u._id as string, label: u.name }))}
            />
          </FilterField>
        )}
      </FilterPanel>

      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Bids sent" value={data.totals.bids} />
            <Stat label="Net Connects used" value={data.totals.connects} />
            <Stat label="Proposals viewed" value={data.totals.viewed} hint={pct(data.totals.bids ? data.totals.viewed / data.totals.bids : undefined)} />
            <Stat label="Interviews" value={data.totals.interviews} />
            <Stat label="New clients" value={data.totals.clientsConverted} hint={`${data.totals.hires} hires`} />
            <Stat label="Attributed released" value={money(data.totals.releasedCents)} hint="Verified, first contracts" />
          </div>

          <Card title="Bidder performance overview" actions={<span className="text-xs text-slate-500">Click a bidder for their detail page</span>} className="mb-4">
            {data.rows.length === 0 ? (
              <EmptyState>No bidders yet.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Bidder</th>
                      <th>Profiles</th>
                      <th className="text-right">Bids</th>
                      <th className="text-right">Connects</th>
                      <th className="text-right">Viewed</th>
                      <th className="text-right">Interviews</th>
                      <th className="text-right">Hires</th>
                      <th className="text-right">Clients</th>
                      <th className="text-right">Released</th>
                      <th className="text-right">Conv. %</th>
                      <th className="text-right">Bid target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((b) => (
                      <tr key={b._id}>
                        <td>
                          <Link href={`/reports/bidders/${b._id}`} className="flex items-center gap-2 font-semibold text-brand-800 hover:underline">
                            <Avatar name={b.name} />
                            {b.name}
                          </Link>
                        </td>
                        <td className="text-xs">{b.profiles.join(", ") || <span className="text-slate-400">None now</span>}</td>
                        <td className="text-right font-medium">{b.bids}</td>
                        <td className="text-right">{b.connects}</td>
                        <td className="text-right">
                          {b.viewed} <span className="text-[11px] text-slate-400">{pct(b.viewRate)}</span>
                        </td>
                        <td className="text-right">{b.interviews}</td>
                        <td className="text-right">{b.hires}</td>
                        <td className="text-right">{b.clientsConverted}</td>
                        <td className="text-right font-semibold">{money(b.releasedCents)}</td>
                        <td className="text-right">{pct(b.conversionRate)}</td>
                        <td className="text-right text-xs">
                          {b.bidTarget !== undefined ? (
                            <span className={b.bids >= b.bidTarget ? "text-brand-700" : "text-amber-700"}>
                              {b.bids} / {b.bidTarget}
                            </span>
                          ) : (
                            <span className="text-slate-400">Not set</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Bid volume by bidder" className="lg:col-span-2">
              <div className="flex h-48 items-end gap-3 px-4 pb-2 pt-6">
                {data.rows.map((b) => (
                  <div key={b._id} className="group flex h-full flex-1 flex-col items-center justify-end" title={`${b.name}: ${b.bids} bids, ${b.connects} Connects`}>
                    <span className="mb-1 text-xs font-semibold text-slate-700">{b.bids}</span>
                    <div className="w-full max-w-12 rounded-t bg-brand-600 group-hover:bg-brand-700" style={{ height: `${(b.bids / maxBids) * 100}%`, minHeight: b.bids ? 2 : 0 }} />
                  </div>
                ))}
              </div>
              <div className="flex gap-3 border-t border-slate-200 px-4 py-1.5">
                {data.rows.map((b) => (
                  <div key={b._id} className="flex-1 truncate text-center text-xs text-slate-500">
                    {b.name}
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Conversion leaderboard">
              {leaderboard.length === 0 ? (
                <EmptyState>No bids in this period.</EmptyState>
              ) : (
                <ol className="divide-y divide-slate-100 text-sm">
                  {leaderboard.map((b, i) => (
                    <li key={b._id} className="flex items-center justify-between px-4 py-2">
                      <span>
                        {i + 1}. {b.name}
                      </span>
                      <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-800">{pct(b.conversionRate)}</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="px-4 py-2 text-[11px] text-slate-500">Conversion = clients converted ÷ bids sent in the period.</p>
            </Card>
          </div>
        </>
      )}
      {targets && <TargetsModal onClose={() => setTargets(false)} />}
    </>
  );
}
