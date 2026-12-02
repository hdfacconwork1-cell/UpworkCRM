"use client";

import { ArrowLeft, Download, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { RangePicker } from "@/components/sales/shared";
import { Avatar, Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "@/convex/_generated/dataModel";
import { ROLE_LABELS } from "@/convex/lib/permissions";
import { dayToMs, downloadCsv, formatDay, money, percent, todayIso, type RangeKey, rangeFor } from "@/lib/format";
import { CLIENT_STATUS, LEAD_STAGE } from "@/lib/labels";
import { useApiQuery } from "@/lib/session";

type Detail = FunctionReturnType<typeof api.reports.bidder>;

// Validated pair (see dataviz check): bids = brand green, interviews = blue.
const BIDS = "#18884f";
const INTERVIEWS = "#257de0";

export default function BidderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequireCap cap="reports.read">
      <BidderDetail userId={id as Id<"users">} />
    </RequireCap>
  );
}

const pct = (r: number | undefined) => (r === undefined ? "—" : percent(r));

function BidderDetail({ userId }: { userId: Id<"users"> }) {
  const [range, setRange] = useState<RangeKey>("custom");
  const [custom, setCustom] = useState(() => {
    const t = dayToMs(todayIso())!;
    return { from: new Date(t - 29 * 86400000).toISOString().slice(0, 10), to: todayIso() };
  });
  const r = rangeFor(range, custom);
  const from = r.from ?? Date.UTC(2020, 0, 1);
  const to = r.to ?? dayToMs(todayIso())!;
  const data = useApiQuery(api.reports.bidder, { userId, from, to });
  const [grain, setGrain] = useState<"daily" | "weekly">("daily");

  if (!data) return <Loading />;
  const k = data.kpis;

  const exportCsv = () =>
    downloadCsv(`bidder-${data.user.name.toLowerCase().replace(/\s+/g, "-")}.csv`, [
      ["Date", "Bids", "Net Connects", "Viewed", "Replies", "Interviews", "Hires", "Clients converted"],
      ...data.series.map((d) => [formatDay(d.day), d.bids, d.connects, d.viewed, d.replied, d.interviews, d.hires, d.clients]),
    ]);

  return (
    <>
      <Link href="/reports/bidders" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft size={14} /> Bidder performance
      </Link>
      <PageHeader
        title="Individual bidder performance"
        subtitle="Bidding activity, results and outcomes for one seller. Past sales stay credited to them after any profile reassignment."
        screenId="PAGE-BIDDER-DETAIL-01"
        actions={
          <>
            <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
            <Button onClick={exportCsv}>
              <Download size={14} /> Export
            </Button>
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-6 p-4">
          <div className="flex items-center gap-3">
            <Avatar name={data.user.name} className="h-12 w-12 text-base" />
            <div>
              <div className="flex items-center gap-2 text-lg font-bold text-slate-800">
                {data.user.name}
                <Badge tone={data.user.status === "active" ? "green" : "gray"}>{data.user.status}</Badge>
              </div>
              <div className="text-xs text-slate-500">{data.user.title ?? data.user.roles.map((x) => ROLE_LABELS[x]).join(" · ")}</div>
            </div>
          </div>
          <div className="text-sm">
            <div className="text-xs text-slate-500">Assigned profiles now</div>
            <div className="font-medium">
              {data.assignments.length
                ? data.assignments.map((a) => `${a.name}${a.kind !== "bidder" ? ` (${a.kind})` : ""}`).join(", ")
                : "None"}
            </div>
          </div>
          <div className="text-sm">
            <div className="text-xs text-slate-500">Period</div>
            <div className="font-medium">
              {formatDay(from)} – {formatDay(to)}
            </div>
          </div>
        </div>
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Kpi label="Bids placed" value={k.bids} prev={data.previous.bids} />
        <Kpi label="Connects used" value={k.connects} prev={data.previous.connects} />
        <Kpi label="Viewed" value={k.viewed} hint={pct(k.bids ? k.viewed / k.bids : undefined)} />
        <Kpi label="Interviews" value={k.interviews} hint={pct(k.bids ? k.interviews / k.bids : undefined)} />
        <Kpi label="Hires" value={k.hires} />
        <Kpi label="Clients converted" value={k.clientsConverted} hint={pct(k.conversionRate)} />
        <Kpi label="Earnings so far" value={money(k.releasedCents)} hint="Verified releases" />
        <Kpi label="Response rate" value={pct(k.responseRate)} hint="Replies ÷ bids" />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card
          title="Bidding activity over time"
          className="lg:col-span-2"
          actions={
            <div className="flex gap-1">
              {(["daily", "weekly"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGrain(g)}
                  className={cn("rounded-md px-2.5 py-1 text-xs font-medium", grain === g ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100")}
                >
                  {g === "daily" ? "Daily" : "Weekly"}
                </button>
              ))}
            </div>
          }
        >
          <ActivityChart series={data.series} grain={grain} />
        </Card>
        <Card title="Targets & progress">
          <div className="space-y-4 p-4">
            {(
              [
                ["Bids sent", data.attainment.bids, false],
                ["New clients", data.attainment.new_clients, false],
                ["New-sale value", data.attainment.sales_value, true],
                ["Released earnings", data.attainment.released, true],
              ] as const
            ).map(([label, a, isMoney]) => {
              const share = a.target ? Math.min(1, a.actual / a.target) : undefined;
              return (
                <div key={label}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="text-slate-600">{label}</span>
                    <span className="font-semibold">
                      {isMoney ? money(a.actual) : a.actual}
                      <span className="font-normal text-slate-400"> / {a.target === undefined ? "no target" : isMoney ? money(a.target) : a.target}</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    {share !== undefined && <div className={cn("h-full rounded-full", share >= 1 ? "bg-brand-600" : "bg-brand-500")} style={{ width: `${share * 100}%` }} />}
                  </div>
                </div>
              );
            })}
            <p className="text-[11px] text-slate-500">Targets follow their effective dates across the selected period.</p>
          </div>
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card title="Assigned profiles & results" className="lg:col-span-2">
          {data.byProfile.length === 0 ? (
            <EmptyState>No activity on any profile in this period.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Upwork profile</th>
                  <th className="text-right">Bids</th>
                  <th className="text-right">Viewed</th>
                  <th className="text-right">Interviews</th>
                  <th className="text-right">Hires</th>
                  <th className="text-right">Converted</th>
                  <th className="text-right">Earnings</th>
                </tr>
              </thead>
              <tbody>
                {data.byProfile.map((p) => (
                  <tr key={p.profileId}>
                    <td>
                      {p.name} {p.role === "bidder" && <Badge tone="green">Primary</Badge>}
                      {p.role === "backup" && <Badge tone="amber">Backup</Badge>}
                      {!p.role && <Badge tone="gray">Past</Badge>}
                    </td>
                    <td className="text-right">{p.bids}</td>
                    <td className="text-right">{p.viewed}</td>
                    <td className="text-right">{p.interviews}</td>
                    <td className="text-right">{p.hires}</td>
                    <td className="text-right">{p.converted}</td>
                    <td className="text-right font-medium">{money(p.releasedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Client & lead outcomes">
          <div className="grid grid-cols-2 gap-3 p-4">
            {(
              [
                ["Clients converted", k.clientsConverted, "In this period"],
                ["Active leads", data.leadOutcomes.active, "In conversation"],
                ["Interviews open", data.leadOutcomes.interviewsOpen, "Awaiting next step"],
                ["Rejected / ghosted", data.leadOutcomes.lost, "All time"],
              ] as const
            ).map(([label, v, hint]) => (
              <div key={label} className="rounded-lg bg-slate-50 p-3">
                <div className="text-2xl font-bold text-brand-800">{v}</div>
                <div className="text-xs font-medium text-slate-700">{label}</div>
                <div className="text-[11px] text-slate-400">{hint}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Clients credited to this seller" className="lg:col-span-2">
          {data.clients.length === 0 ? (
            <EmptyState>No clients yet.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Profile</th>
                  <th>Converted</th>
                  <th>Status</th>
                  <th className="text-right">New-sale value</th>
                  <th className="text-right">Released (period)</th>
                </tr>
              </thead>
              <tbody>
                {data.clients.map((c) => (
                  <tr key={c._id}>
                    <td>
                      <Link href={`/clients/${c._id}`} className="font-medium text-brand-800 hover:underline">
                        {c.name}
                      </Link>
                      <div className="text-xs text-slate-500">{c.code}</div>
                    </td>
                    <td>{c.profileName}</td>
                    <td>{formatDay(c.convertedAt)}</td>
                    <td>
                      <Badge tone={CLIENT_STATUS.tone(c.status)}>{CLIENT_STATUS.label(c.status)}</Badge>
                    </td>
                    <td className="text-right">{money(c.salesValueCents)}</td>
                    <td className="text-right font-medium">{money(c.releasedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title={`Missed follow-ups (${data.missed.length})`}>
          {data.missed.length === 0 ? (
            <EmptyState>None — nicely done.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.missed.map((l) => (
                <li key={l._id} className="px-4 py-2">
                  <Link href={`/leads/${l._id}`} className="font-medium text-brand-800 hover:underline">
                    {l.clientName}
                  </Link>
                  <div className="text-xs text-red-600">
                    Due {formatDay(l.nextFollowUpAt)} · {LEAD_STAGE.label(l.stage)} · {l.code}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent activity" className="lg:col-span-3">
          {data.activity.length === 0 ? (
            <EmptyState>No activity in this period.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Activity</th>
                  <th>Record</th>
                </tr>
              </thead>
              <tbody>
                {data.activity.map((a, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap text-xs">{formatDateTime(a.at)}</td>
                    <td>{a.text}</td>
                    <td className="text-xs">
                      {a.leadId ? (
                        <Link href={`/leads/${a.leadId}`} className="text-brand-700 hover:underline">
                          {a.ref}
                        </Link>
                      ) : (
                        a.ref
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

function Kpi({ label, value, hint, prev }: { label: string; value: number | string; hint?: string; prev?: number }) {
  const change = prev !== undefined && typeof value === "number" && prev > 0 ? (value - prev) / prev : undefined;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 text-xl font-bold text-brand-800">{value}</div>
      {change !== undefined ? (
        <div className={cn("inline-flex items-center gap-1 text-[11px]", change >= 0 ? "text-brand-700" : "text-red-600")}>
          {change >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
          {(change * 100).toFixed(0)}% vs prior period
        </div>
      ) : (
        hint && <div className="text-[11px] text-slate-400">{hint}</div>
      )}
    </div>
  );
}

function ActivityChart({ series, grain }: { series: Detail["series"]; grain: "daily" | "weekly" }) {
  const [hover, setHover] = useState<number | null>(null);
  const points =
    grain === "daily"
      ? series.map((d) => ({ label: formatDay(d.day).slice(0, 6), bids: d.bids, interviews: d.interviews, connects: d.connects }))
      : series.reduce<{ label: string; bids: number; interviews: number; connects: number }[]>((acc, d, i) => {
          if (i % 7 === 0) acc.push({ label: `Wk of ${formatDay(d.day).slice(0, 6)}`, bids: 0, interviews: 0, connects: 0 });
          const w = acc[acc.length - 1]!;
          w.bids += d.bids;
          w.interviews += d.interviews;
          w.connects += d.connects;
          return acc;
        }, []);
  const max = Math.max(1, ...points.map((p) => p.bids));
  const step = Math.ceil(points.length / 8);
  return (
    <div className="p-4">
      <div className="mb-2 flex gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: BIDS }} /> Bids sent
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: INTERVIEWS }} /> Interviews
        </span>
      </div>
      <div className="relative flex h-44 items-end gap-[2px] border-b border-slate-200">
        {points.map((p, i) => (
          <div key={i} className="relative flex h-full flex-1 items-end justify-center gap-[2px]" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            {hover === i && <div className="absolute inset-0 bg-slate-100/70" />}
            <div className="relative w-1/2 max-w-4 rounded-t" style={{ height: `${(p.bids / max) * 100}%`, minHeight: p.bids ? 2 : 0, background: BIDS }} />
            <div className="relative w-1/2 max-w-4 rounded-t" style={{ height: `${(p.interviews / max) * 100}%`, minHeight: p.interviews ? 2 : 0, background: INTERVIEWS }} />
            {hover === i && (
              <div className="absolute bottom-full z-10 mb-1 w-36 rounded-lg border border-slate-200 bg-white p-2 text-xs shadow-lg">
                <div className="font-semibold">{p.label}</div>
                <div>Bids: {p.bids}</div>
                <div>Interviews: {p.interviews}</div>
                <div>Connects: {p.connects}</div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px]">
        {points.map((p, i) => (
          <div key={i} className="flex-1 truncate text-center text-[10px] text-slate-400">
            {i % step === 0 ? p.label : ""}
          </div>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-slate-500">Show daily grid</summary>
        <div className="max-h-64 overflow-y-auto">
          <table className="data-table mt-2">
            <thead>
              <tr>
                <th>Date</th>
                <th className="text-right">Bids</th>
                <th className="text-right">Connects</th>
                <th className="text-right">Viewed</th>
                <th className="text-right">Interviews</th>
                <th className="text-right">Hires</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((d) => (
                <tr key={d.day}>
                  <td>{formatDay(d.day)}</td>
                  <td className="text-right">{d.bids}</td>
                  <td className="text-right">{d.connects}</td>
                  <td className="text-right">{d.viewed}</td>
                  <td className="text-right">{d.interviews}</td>
                  <td className="text-right">{d.hires}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
