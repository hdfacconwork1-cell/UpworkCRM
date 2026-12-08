"use client";

import { Download, FileUp, Pencil, Plus, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  BatchReviewModal,
  EditEventModal,
  ImportModal,
  RecordEventModal,
  RefundCaseOwnerActions,
  ResolveRefundModal,
  ReverseModal,
} from "@/components/finance/FinanceModals";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, RangePicker, Select, useProfiles } from "@/components/sales/shared";
import { Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadCsv, formatDay, money, rangeFor, type RangeKey } from "@/lib/format";
import { EXPENSE_CATEGORY, FINANCE_KIND, MONEY_STAGE, REFUND_STATUS } from "@/lib/labels";
import { useApiQuery, useIsOwner } from "@/lib/session";

type Tab = "transactions" | "expenses" | "imports" | "refunds";
type Kind = (typeof FINANCE_KIND.list)[number]["value"];
type Category = (typeof EXPENSE_CATEGORY.list)[number]["value"];

export default function TransactionsPage() {
  return (
    <RequireCap cap="finance.read">
      <Transactions />
    </RequireCap>
  );
}

function Figure({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className={cn("rounded-xl border p-3", strong ? "border-brand-200 bg-brand-50" : "border-slate-200 bg-white")}>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn("mt-0.5 font-bold", strong ? "text-2xl text-brand-800" : "text-lg text-slate-800")}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

function Transactions() {
  const profiles = useProfiles();
  const [tab, setTab] = useState<Tab>("transactions");
  const [range, setRange] = useState<RangeKey>("this_month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [category, setCategory] = useState<Category | "">("");
  const [search, setSearch] = useState("");
  const [recording, setRecording] = useState<"released" | "expense" | null>(null);
  const [importing, setImporting] = useState(false);
  const [reviewBatch, setReviewBatch] = useState<Id<"importBatches"> | null>(null);
  const [reversing, setReversing] = useState<{ _id: Id<"financialEvents">; code: string; amountCents: number } | null>(null);
  const [editing, setEditing] = useState<Id<"financialEvents"> | null>(null);
  const isOwner = useIsOwner();

  const dataTab = tab === "expenses" ? "expenses" : "transactions";
  const data = useApiQuery(api.finance.transactions, {
    ...rangeFor(range, custom),
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
    tab: dataTab,
    kind: kind || undefined,
    category: category || undefined,
    search: search || undefined,
  });

  const exportCsv = () =>
    data &&
    downloadCsv(`upwork-${dataTab}.csv`, [
      ["Code", "Date", "Kind", "Category", "Profile", "Client", "Contract", "Milestone", "From", "To", "Amount USD", "Currency", "Original", "FX", "Upwork ref", "Import", "Evidence", "Reverses", "Reversed by"],
      ...data.rows.map((r) => [
        r.code,
        formatDay(r.effectiveAt),
        FINANCE_KIND.label(r.kind),
        r.category ? EXPENSE_CATEGORY.label(r.category) : "",
        r.profileName,
        r.clientName,
        r.contractCode,
        r.milestoneCode,
        r.fromStage,
        r.toStage,
        ((r.reversesId ? -1 : 1) * r.amountCents) / 100,
        r.currency,
        r.originalAmount !== undefined ? r.originalAmount / 100 : "",
        r.fxRate,
        r.sourceRef,
        r.importCode,
        r.evidence,
        r.reversesCode,
        r.reversedByCode,
      ]),
    ]);

  const p = data?.position;
  return (
    <>
      <PageHeader
        title="Transactions & expenses"
        subtitle="The verified Upwork ledger: payment movements, releases, fees, withdrawals and Upwork-related expenses."
        screenId="PAGE-FINANCE-TRANSACTIONS-01"
        actions={
          <>
            <Button onClick={exportCsv}>
              <Download size={14} /> Export
            </Button>
            {data?.canWrite && (
              <>
                <Button onClick={() => setImporting(true)}>
                  <FileUp size={14} /> Import CSV
                </Button>
                <Button onClick={() => setRecording("expense")}>
                  <Plus size={14} /> Add expense
                </Button>
                <Button variant="primary" onClick={() => setRecording("released")}>
                  <Plus size={14} /> Record Upwork event
                </Button>
              </>
            )}
          </>
        }
      />

      <FilterPanel>
        <FilterField label="Period" wide>
          <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} placeholder="All profiles" options={profiles.map((x) => ({ value: x._id as string, label: x.name }))} />
        </FilterField>
        {tab === "expenses" ? (
          <FilterField label="Category">
            <Select value={category} onChange={setCategory} placeholder="All categories" options={EXPENSE_CATEGORY.list} />
          </FilterField>
        ) : (
          <FilterField label="Event">
            <Select value={kind} onChange={setKind} placeholder="All events" options={FINANCE_KIND.list.filter((k) => k.value !== "expense")} />
          </FilterField>
        )}
        <FilterField label="Search" wide>
          <input className="input" placeholder="Code, Upwork ref, client, contract" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
      </FilterPanel>

      {!data || !p ? (
        <Loading />
      ) : (
        <>
          <h2 className="mb-2 text-sm font-semibold text-brand-900">
            Financial position <span className="font-normal text-slate-500">· balances as of {formatDay(p.asOf)}; flows for the selected period</span>
          </h2>
          <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Figure strong label="Available to withdraw — now" value={money(p.pools.available)} hint="As-of balance, not a period sum" />
            <Figure label="Gross released — lifetime" value={money(p.releasedLifetimeCents)} hint="After refunds of earned money" />
            <Figure label="Newly available — period" value={money(data.period.newlyAvailableCents)} hint="Cleared the hold in this period" />
            <Figure label="Bank cash flow — period" value={money(data.period.withdrawnCents - data.period.expenseTotalCents)} hint="Withdrawals − Upwork charges" />
          </div>
          <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Figure label="Funded escrow" value={money(p.pools.escrow)} />
            <Figure label="In client review" value={money(p.pools.review)} />
            <Figure label="Pending / security hold" value={money(p.pools.pending)} />
            <Figure label="Available now" value={money(p.pools.available)} />
            <Figure label="Withdrawn — period" value={money(data.period.withdrawnCents)} />
            <Figure label="Withdrawn — lifetime" value={money(p.withdrawnLifetimeCents)} />
          </div>
        </>
      )}

      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ["transactions", "Upwork transactions"],
            ["expenses", "Upwork expenses"],
            ["imports", `Imports & reconciliation${data?.reconciliation.unreconciledRows ? ` (${data.reconciliation.unreconciledRows})` : ""}`],
            ["refunds", "Refund cases"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium",
              tab === key ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-700",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {(tab === "transactions" || tab === "expenses") && (
        <Card
          title={tab === "expenses" ? "Upwork expense ledger" : "Recorded Upwork events"}
          actions={
            data && tab === "expenses" ? (
              <span className="text-xs text-slate-500">
                Period total {money(data.period.expenseTotalCents)} · Connects bought {data.period.connectsPurchased}
              </span>
            ) : undefined
          }
        >
          {!data ? (
            <Loading />
          ) : data.rows.length === 0 ? (
            <EmptyState>
              No {tab === "expenses" ? "expenses" : "events"} in this period.{" "}
              {data.canWrite && "Record one, or import an Upwork CSV."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date / code</th>
                    <th>{tab === "expenses" ? "Category" : "Movement"}</th>
                    <th>Profile / client</th>
                    <th>Contract / billing</th>
                    <th className="text-right">Amount</th>
                    <th>Source</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => {
                    const reversal = Boolean(r.reversesId);
                    return (
                      <tr key={r._id} className={cn((reversal || r.reversedByCode) && "bg-slate-50/70")}>
                        <td>
                          <div>{formatDay(r.effectiveAt)}</div>
                          <div className="font-mono text-[11px] text-slate-500">{r.code}</div>
                        </td>
                        <td>
                          {r.category ? (
                            <Badge tone={EXPENSE_CATEGORY.tone(r.category)}>{EXPENSE_CATEGORY.label(r.category)}</Badge>
                          ) : (
                            <Badge tone={FINANCE_KIND.tone(r.kind)}>{FINANCE_KIND.label(r.kind)}</Badge>
                          )}
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {r.fromStage ? MONEY_STAGE.label(r.fromStage) : "Outside"} → {r.toStage ? MONEY_STAGE.label(r.toStage) : "Outside"}
                            {r.connectsQty ? ` · ${r.connectsQty} Connects` : ""}
                          </div>
                          {reversal && <div className="text-[11px] font-medium text-red-600">Reverses {r.reversesCode}: {r.reason}</div>}
                          {r.reversedByCode && <div className="text-[11px] font-medium text-slate-500">Reversed by {r.reversedByCode}</div>}
                        </td>
                        <td>
                          <div>{r.profileName}</div>
                          {r.clientId ? (
                            <Link href={`/clients/${r.clientId}`} className="text-xs text-brand-700 hover:underline">
                              {r.clientName}
                            </Link>
                          ) : (
                            <div className="text-xs text-slate-400">Agency-level</div>
                          )}
                        </td>
                        <td className="text-xs">{[r.contractCode, r.milestoneCode].filter(Boolean).join(" · ") || "—"}</td>
                        <td className={cn("text-right font-semibold", reversal && "text-red-600")}>
                          {reversal ? "−" : ""}
                          {money(r.amountCents)}
                          {r.currency !== "USD" && r.originalAmount !== undefined && (
                            <div className="text-[11px] font-normal text-slate-500">
                              {(r.originalAmount / 100).toFixed(2)} {r.currency} @ {r.fxRate}
                            </div>
                          )}
                        </td>
                        <td className="text-xs">
                          {r.sourceRef ? <div className="font-mono">{r.sourceRef}</div> : <div className="text-slate-400">No Upwork ref</div>}
                          <div className="text-slate-500">
                            {r.importCode ? `Import ${r.importCode}` : "Manual"} · {r.createdByName}
                          </div>
                          <div className="text-slate-400" title="Posted">
                            {formatDateTime(r.postedAt)}
                          </div>
                        </td>
                        <td className="whitespace-nowrap text-right">
                          {isOwner && (
                            <Button size="sm" variant="ghost" onClick={() => setEditing(r._id)} title="Owner: edit or delete this event">
                              <Pencil size={13} /> Edit
                            </Button>
                          )}
                          {data.canWrite && !reversal && !r.reversedByCode && (
                            <Button size="sm" variant="ghost" onClick={() => setReversing(r)} title="Post a reversing event">
                              <Undo2 size={13} /> Reverse
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            {tab === "expenses"
              ? "Upwork-related charges only. Bid Connects usage is an allocation of Connects already bought — never a second expense. Payroll and general tools are outside v1."
              : isOwner
                ? "Corrections are normally a reversing event that keeps the original visible. As Owner you can also edit or delete an event directly; that is recorded in the activity log."
                : "Append-only: events are never edited or deleted. A correction is a reversing event that keeps the original visible."}
          </p>
        </Card>
      )}

      {tab === "imports" && <Imports onReview={setReviewBatch} onImport={() => setImporting(true)} canWrite={Boolean(data?.canWrite)} reconciliation={data?.reconciliation} />}
      {tab === "refunds" && <RefundCases canWrite={Boolean(data?.canWrite)} />}

      {recording && <RecordEventModal defaultKind={recording} defaultProfileId={(profileId || undefined) as Id<"upworkProfiles"> | undefined} onClose={() => setRecording(null)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} onImported={(id) => setReviewBatch(id)} />}
      {reviewBatch && <BatchReviewModal batchId={reviewBatch} onClose={() => setReviewBatch(null)} />}
      {reversing && <ReverseModal event={reversing} onClose={() => setReversing(null)} />}
      {editing && <EditEventModal eventId={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function Imports({
  onReview,
  onImport,
  canWrite,
  reconciliation,
}: {
  onReview: (id: Id<"importBatches">) => void;
  onImport: () => void;
  canWrite: boolean;
  reconciliation?: { unreconciledRows: number; unreconciledCents: number; lastImportAt?: number; lastImportCode?: string };
}) {
  const batches = useApiQuery(api.imports.batches, {});
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure label="Last import" value={reconciliation?.lastImportAt ? formatDay(reconciliation.lastImportAt) : "Never"} hint={reconciliation?.lastImportCode} />
        <Figure label="Unreconciled rows" value={String(reconciliation?.unreconciledRows ?? "…")} hint="Staged, not in balances" />
        <Figure label="Unreconciled amount" value={money(reconciliation?.unreconciledCents ?? 0)} hint="Can't change available balance until approved" />
      </div>
      <Card
        title="Import batches"
        actions={
          canWrite && (
            <Button size="sm" onClick={onImport}>
              <FileUp size={13} /> Import CSV
            </Button>
          )
        }
      >
        {!batches ? (
          <Loading />
        ) : batches.length === 0 ? (
          <EmptyState>No imports yet. Import a transaction-history CSV exported from Upwork.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Batch</th>
                <th>Profile</th>
                <th>Imported</th>
                <th>Rows</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => {
                const open = b.counts.matched + b.counts.unmatched;
                return (
                  <tr key={b._id}>
                    <td>
                      <div className="font-medium">{b.code}</div>
                      <div className="text-xs text-slate-500">{b.fileName}</div>
                      {b.duplicateFile && <div className="text-[11px] text-amber-700">Same file as an earlier import</div>}
                    </td>
                    <td>{b.profileName}</td>
                    <td>
                      {formatDateTime(b.importedAt)}
                      <div className="text-xs text-slate-500">{b.importedByName}</div>
                    </td>
                    <td className="text-xs">
                      {b.rowCount} · {b.counts.approved} posted · {b.counts.duplicate} duplicate · {b.counts.invalid} invalid · {b.counts.rejected} rejected
                    </td>
                    <td>{open ? <Badge tone="amber">{open} to reconcile</Badge> : <Badge tone="green">Reconciled</Badge>}</td>
                    <td className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => onReview(b._id)}>
                        Review
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function RefundCases({ canWrite }: { canWrite: boolean }) {
  const cases = useApiQuery(api.finance.refundCases, {});
  const [resolving, setResolving] = useState<{ _id: Id<"refundCases">; code: string; requestedCents: number } | null>(null);
  return (
    <Card title="Refund cases">
      {!cases ? (
        <Loading />
      ) : cases.length === 0 ? (
        <EmptyState>No refund requests. They're recorded from the client's Finance & activity tab.</EmptyState>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Case</th>
              <th>Client</th>
              <th className="text-right">Requested</th>
              <th>Reason</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cases.map((r) => (
              <tr key={r._id}>
                <td>
                  <div className="font-medium">{r.code}</div>
                  <div className="text-xs text-slate-500">{formatDay(r.requestedAt)}</div>
                </td>
                <td>
                  <Link href={`/clients/${r.clientId}`} className="text-brand-700 hover:underline">
                    {r.clientName}
                  </Link>
                </td>
                <td className="text-right font-medium">{money(r.requestedCents)}</td>
                <td className="max-w-xs text-xs text-slate-600">{r.reason}</td>
                <td>
                  <Badge tone={REFUND_STATUS.tone(r.status)}>{REFUND_STATUS.label(r.status)}</Badge>
                  {r.resolution && <div className="text-[11px] text-slate-500">{r.resolution}</div>}
                </td>
                <td className="whitespace-nowrap text-right">
                  {canWrite && r.status === "requested" && (
                    <Button size="sm" variant="ghost" onClick={() => setResolving(r)}>
                      Resolve
                    </Button>
                  )}
                  <RefundCaseOwnerActions refundCase={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {resolving && <ResolveRefundModal refundCase={resolving} onClose={() => setResolving(null)} />}
    </Card>
  );
}
