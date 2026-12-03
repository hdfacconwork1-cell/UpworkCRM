"use client";

import { AlertTriangle, ArrowRight, Download, FileWarning, TrendingDown, TrendingUp, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, RangePicker, Select, useProfiles, useTeam, useTiming } from "@/components/sales/shared";
import { Card, cn, EmptyState, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "@/convex/_generated/dataModel";
import { CONTRACT_BILLING, CONTRACT_STATUS } from "@/lib/labels";
import { downloadCsv, formatDay, money, rangeFor, type RangeKey } from "@/lib/format";
import { useApiQuery } from "@/lib/session";

type Dash = FunctionReturnType<typeof api.finance.dashboard>;

// Validated categorical pair (brand green / blue): see the dataviz palette check.
const EARNED = "#18884f";
const EXPENSE = "#257de0";

export default function FinanceDashboardPage() {
  return (
    <RequireCap cap="finance.read">
      <FinanceDashboard />
    </RequireCap>
  );
}

function FinanceDashboard() {
  const profiles = useProfiles();
  const [range, setRange] = useState<RangeKey>("this_month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [billing, setBilling] = useState("");
  const [contractStatus, setContractStatus] = useState("");
  const [pmId, setPmId] = useState("");
  const [sellerId, setSellerId] = useState("");
  const team = useTeam();
  const r = rangeFor(range, custom);
  const from = r.from ?? 0;
  const to = r.to ?? Date.UTC(2100, 0, 1);
  const data = useApiQuery(api.finance.dashboard, {
    from,
    to,
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
    billing: (billing || undefined) as "fixed" | "hourly" | undefined,
    contractStatus: (contractStatus || undefined) as "initial_planning" | "active" | "paused" | "ended" | undefined,
    pmId: (pmId || undefined) as Id<"users"> | undefined,
    sellerId: (sellerId || undefined) as Id<"users"> | undefined,
  });

  const exportCsv = () =>
    data &&
    downloadCsv("finance-by-profile.csv", [
      ["Profile", "Earned (USD)", "Expected 30 days (USD)", "Opportunity (USD)", "Expenses (USD)", "Net (USD)", "Active clients"],
      ...data.byProfile.map((p) => [p.name, p.earnedCents / 100, p.expected30Cents / 100, p.opportunityCents / 100, p.expensesCents / 100, p.netCents / 100, p.clients]),
    ]);

  return (
    <>
      <PageHeader
        title="Financial dashboard"
        subtitle="Verified cash, earnings and expenses, with forecasts and client potential kept separate."
        screenId="PAGE-FINANCE-DASHBOARD-01"
        actions={
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Download size={15} /> Export
          </button>
        }
      />
      <FilterPanel
        footer={
          data && (
            <span>
              Balances as of {formatDay(data.asOf)} · earnings, expenses and cash flow for the selected period.
              {data.contractFiltered && (
                <strong className="ml-1 text-amber-800">
                  Contract filters on: only money linked to matching contracts is shown — agency expenses and withdrawals (profile-level) are excluded.
                </strong>
              )}
            </span>
          )
        }
      >
        <FilterField label="Period" wide>
          <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} placeholder="All profiles" options={profiles.map((p) => ({ value: p._id as string, label: p.name }))} />
        </FilterField>
        <FilterField label="Contract type">
          <Select value={billing} onChange={setBilling} placeholder="Fixed & hourly" options={CONTRACT_BILLING.list} />
        </FilterField>
        <FilterField label="Contract status">
          <Select value={contractStatus} onChange={setContractStatus} placeholder="Any status" options={CONTRACT_STATUS.list} />
        </FilterField>
        <FilterField label="Account PM">
          <Select value={pmId} onChange={setPmId} placeholder="All PMs" options={team.filter((u) => u.roles.includes("pm")).map((u) => ({ value: u._id as string, label: u.name }))} />
        </FilterField>
        <FilterField label="Seller / bidder">
          <Select value={sellerId} onChange={setSellerId} placeholder="All sellers" options={team.filter((u) => u.roles.includes("bidder")).map((u) => ({ value: u._id as string, label: u.name }))} />
        </FilterField>
      </FilterPanel>

      {!data ? <Loading /> : <Body data={data} />}
    </>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn("mt-1 text-2xl font-bold", tone === "bad" ? "text-red-700" : "text-brand-800")}>{value}</div>
      <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>
    </div>
  );
}

function Body({ data }: { data: Dash }) {
  const timing = useTiming();
  const k = data.kpis;
  return (
    <div className="space-y-4">
      {!data.hasData && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          No verified Upwork events yet. Earned, available and expenses fill in once Finance records events or approves an import on{" "}
          <Link href="/finance/transactions" className="font-medium underline">
            Transactions & expenses
          </Link>
          . Forecasts and potential below come from PM plans and lead opportunities.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Kpi
          label="Total earned"
          value={money(k.earnedCents)}
          hint={
            k.earnedChange === undefined ? (
              "Released, after refunds"
            ) : (
              <span className={cn("inline-flex items-center gap-1", k.earnedChange >= 0 ? "text-brand-700" : "text-red-600")}>
                {k.earnedChange >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {(k.earnedChange * 100).toFixed(0)}% vs previous period
              </span>
            )
          }
        />
        <Kpi label="Available to withdraw" value={money(k.availableCents)} hint="Upwork balance as of today" />
        <Kpi label="Expected (next 30 days)" value={money(k.expected30Cents)} hint="Confirmed pending + PM plans" />
        <Kpi label="Total opportunity" value={money(k.opportunityCents)} hint="Potential, not contracted" />
        <Kpi label="Total expenses" value={money(k.expensesCents)} hint="Upwork fees, Connects, plans" tone={k.expensesCents > 0 ? "bad" : undefined} />
        <Kpi label="Net cash flow" value={money(k.netCashFlowCents)} hint="Bank receipts − Upwork charges" tone={k.netCashFlowCents < 0 ? "bad" : undefined} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Earned vs expenses — last 6 months" className="lg:col-span-2">
          <TrendChart trend={data.trend} />
        </Card>
        <Card title="Cash flow forecast">
          <ForecastBars forecast={data.forecast} />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Upwork payment pipeline">
          <div className="grid grid-cols-2 gap-3 p-4">
            {[
              ["Escrow (funded)", data.pools.escrow, "Not earned yet"],
              ["In client review", data.pools.review, "Submitted work"],
              ["Pending hold", data.pools.pending, `Released, ~${timing.holdDays} days`],
              ["Available", data.pools.available, "Ready to withdraw"],
            ].map(([label, v, hint]) => (
              <div key={label as string} className="rounded-lg bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{label}</div>
                <div className="text-lg font-bold text-slate-800">{money(v as number)}</div>
                <div className="text-[11px] text-slate-400">{hint}</div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Client opportunities">
          <div className="grid grid-cols-3 gap-3 p-4">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Total potential</div>
              <div className="text-lg font-bold text-slate-800">{money(data.opportunities.totalCents)}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Recurring / mo</div>
              <div className="text-lg font-bold text-slate-800">{money(data.opportunities.recurringMonthlyCents)}</div>
            </div>
            <div className="rounded-lg bg-red-50 p-3">
              <div className="text-xs text-red-700">At risk</div>
              <div className="text-lg font-bold text-red-700">{money(data.opportunities.atRiskCents)}</div>
            </div>
          </div>
          <p className="px-4 pb-3 text-[11px] text-slate-500">Open lead opportunities are potential only. At risk is planned delivery money waiting on assets or dates.</p>
        </Card>
        <Card title="Upwork expenses — period">
          <div className="space-y-1.5 p-4 text-sm">
            {[
              ["Connects purchased", data.period.expenses.connects_purchase, `${data.connects.purchased} Connects`],
              ["Subscriptions", data.period.expenses.subscription, ""],
              ["Service fees", data.period.expenses.service_fee, ""],
              ["Withdrawal fees", data.period.expenses.withdrawal_fee, ""],
              ["VAT / tax", data.period.expenses.vat, ""],
              ["Refunded earnings", data.period.refundedAfterReleaseCents, "Confirmed refunds"],
            ].map(([label, v, hint]) => (
              <div key={label as string} className="flex justify-between gap-2">
                <span className="text-slate-600">
                  {label} {hint && <span className="text-[11px] text-slate-400">· {hint}</span>}
                </span>
                <span className="font-medium">{money(v as number)}</span>
              </div>
            ))}
            <div className="mt-2 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
              Connects used on bids: <strong>{data.connects.used}</strong>
              {data.connects.allocatedCostCents !== undefined && <> ≈ {money(data.connects.allocatedCostCents)} allocated</>}. Allocation of
              Connects already bought — not a second expense.
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Performance by Upwork profile" className="lg:col-span-2">
          {data.byProfile.length === 0 ? (
            <EmptyState>No profiles.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Profile</th>
                  <th className="text-right">Earned</th>
                  <th className="text-right">Expected 30d</th>
                  <th className="text-right">Opportunity</th>
                  <th className="text-right">Expenses</th>
                  <th className="text-right">Net</th>
                  <th className="text-right">Clients</th>
                </tr>
              </thead>
              <tbody>
                {data.byProfile.map((p) => (
                  <tr key={p._id}>
                    <td className="font-medium">{p.name}</td>
                    <td className="text-right">{money(p.earnedCents)}</td>
                    <td className="text-right">{money(p.expected30Cents)}</td>
                    <td className="text-right">{money(p.opportunityCents)}</td>
                    <td className="text-right">{money(p.expensesCents)}</td>
                    <td className={cn("text-right font-semibold", p.netCents < 0 && "text-red-600")}>{money(p.netCents)}</td>
                    <td className="text-right">{p.clients}</td>
                  </tr>
                ))}
                {data.byProfile.length > 1 && (
                  <tr className="bg-brand-50/60 font-semibold">
                    <td>Total</td>
                    {(["earnedCents", "expected30Cents", "opportunityCents", "expensesCents", "netCents"] as const).map((key) => (
                      <td key={key} className="text-right">
                        {money(data.byProfile.reduce((s, p) => s + p[key], 0))}
                      </td>
                    ))}
                    <td className="text-right">{data.byProfile.reduce((s, p) => s + p.clients, 0)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Key insights">
          <ul className="divide-y divide-slate-100 text-sm">
            <Insight
              icon={<AlertTriangle size={15} className="text-red-500" />}
              text={`${data.insights.clientsAtRisk} client(s) with at-risk delivery money (${money(data.forecast.atRiskCents)})`}
              href="/projects"
            />
            <Insight
              icon={<FileWarning size={15} className="text-amber-600" />}
              text={`${data.insights.unreconciledRows} unreconciled import row(s) — not in balances`}
              href="/finance/transactions"
            />
            <Insight
              icon={<Undo2 size={15} className="text-amber-600" />}
              text={`${data.insights.openRefundCount} open refund request(s) · ${money(data.insights.openRefundCents)} at risk`}
              href="/finance/transactions"
            />
            <Insight
              icon={<TrendingUp size={15} className="text-brand-700" />}
              text={`Net earnings this period: ${money(k.netEarningsCents)} (released − fees − VAT − refunds)`}
            />
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Insight({ icon, text, href }: { icon: ReactNode; text: string; href?: string }) {
  const body = (
    <span className="flex items-start gap-2 px-4 py-2.5">
      <span className="mt-0.5">{icon}</span>
      <span className="flex-1 text-slate-700">{text}</span>
      {href && <ArrowRight size={14} className="mt-0.5 text-slate-400" />}
    </span>
  );
  return <li>{href ? <Link href={href} className="block hover:bg-slate-50">{body}</Link> : body}</li>;
}

function TrendChart({ trend }: { trend: Dash["trend"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...trend.flatMap((t) => [t.earnedCents, t.expensesCents]));
  const H = 160;
  return (
    <div className="p-4">
      <div className="mb-3 flex gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: EARNED }} /> Earned (released)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: EXPENSE }} /> Upwork expenses
        </span>
      </div>
      <div className="relative flex items-end gap-4 border-b border-slate-200" style={{ height: H }}>
        {trend.map((t, i) => (
          <div
            key={t.month}
            className="relative flex h-full flex-1 items-end justify-center gap-[2px]"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {hover === i && <div className="absolute inset-0 rounded bg-slate-100/70" />}
            {[
              [t.earnedCents, EARNED],
              [t.expensesCents, EXPENSE],
            ].map(([v, color], j) => (
              <div
                key={j}
                className="relative w-1/3 max-w-6 rounded-t"
                style={{ height: `${Math.max((v as number) > 0 ? 2 : 0, ((v as number) / max) * (H - 8))}px`, background: color as string }}
              />
            ))}
            {hover === i && (
              <div className="absolute bottom-full z-10 mb-1 w-40 rounded-lg border border-slate-200 bg-white p-2 text-xs shadow-lg">
                <div className="mb-1 font-semibold text-slate-800">{t.month}</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Earned</span>
                  <span>{money(t.earnedCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Expenses</span>
                  <span>{money(t.expensesCents)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-1">
                  <span className="text-slate-500">Net earnings</span>
                  <span>{money(t.netCents)}</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-4">
        {trend.map((t) => (
          <div key={t.month} className="flex-1 text-center text-xs text-slate-500">
            {t.month}
          </div>
        ))}
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-slate-500">Show as table</summary>
        <table className="data-table mt-2">
          <thead>
            <tr>
              <th>Month</th>
              <th className="text-right">Earned</th>
              <th className="text-right">Expenses</th>
              <th className="text-right">Net earnings</th>
            </tr>
          </thead>
          <tbody>
            {trend.map((t) => (
              <tr key={t.month}>
                <td>{t.month}</td>
                <td className="text-right">{money(t.earnedCents)}</td>
                <td className="text-right">{money(t.expensesCents)}</td>
                <td className="text-right">{money(t.netCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function ForecastBars({ forecast }: { forecast: Dash["forecast"] }) {
  const rows = [
    ["This week", "thisWeek"],
    ["Next week", "nextWeek"],
    ["This month", "thisMonth"],
    ["Next month", "nextMonth"],
  ] as const;
  const max = Math.max(1, ...rows.map(([, key]) => forecast.confirmed[key] + forecast.planned[key]));
  return (
    <div className="space-y-3 p-4">
      <div className="flex gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-brand-700" /> Confirmed pending
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-brand-200" /> PM plans
        </span>
      </div>
      {rows.map(([label, key]) => {
        const c = forecast.confirmed[key];
        const p = forecast.planned[key];
        return (
          <div key={key} title={`${label}: confirmed ${money(c)} + planned ${money(p)}`}>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-slate-600">{label}</span>
              <span className="font-semibold text-slate-800">{money(c + p)}</span>
            </div>
            <div className="flex h-3 gap-[2px] overflow-hidden rounded bg-slate-100">
              {c > 0 && <div className="rounded-l bg-brand-700" style={{ width: `${(c / max) * 100}%` }} />}
              {p > 0 && <div className="rounded-r bg-brand-200" style={{ width: `${(p / max) * 100}%` }} />}
            </div>
          </div>
        );
      })}
      <p className="rounded-lg bg-red-50 p-2 text-xs text-red-800">
        At risk, not counted above: <strong>{money(forecast.atRiskCents)}</strong>
      </p>
      <p className="text-[11px] text-slate-500">Expected availability dates. Confirmed = released on Upwork, clearing the 5-day hold.</p>
    </div>
  );
}
