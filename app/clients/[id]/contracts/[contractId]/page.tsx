"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Pause, Pencil, Play, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, use, useState, type ReactNode } from "react";
import {
  CancelMilestoneModal,
  ContractModal,
  EndContractModal,
  MilestoneDeliveryModal,
  MilestoneModal,
  PauseContractModal,
  RateChangeModal,
  TimeEntryModal,
  TrialOutcomeModal,
} from "@/components/delivery/ClientModals";
import { EditEventModal, RecordEventModal, RefundCaseOwnerActions, RequestRefundModal, ResolveRefundModal } from "@/components/finance/FinanceModals";
import { DeletedRecord, OwnerDelete, OwnerOverrideNote } from "@/components/OwnerActions";
import { RequireCap } from "@/components/RequireCap";
import { Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay, money } from "@/lib/format";
import {
  CONTRACT_BILLING,
  CONTRACT_STATUS,
  ENGAGEMENT,
  EXPENSE_CATEGORY,
  FINANCE_KIND,
  FUNDING,
  MILESTONE_ACTIVITY,
  MILESTONE_STATUS,
  PROJECT_STAGE,
  READINESS,
  REFUND_STATUS,
  RELATIONSHIP,
  RELIABILITY,
  TRIAL_OUTCOME,
  WEEK_STATUS,
  contractStatusLabel,
} from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQueryOrGone, useIsOwner } from "@/lib/session";
import type { FunctionReturnType } from "convex/server";

type Detail = FunctionReturnType<typeof api.contracts.detail>;
type Milestone = Detail["milestones"][number];
type Week = Detail["weeks"][number];
type Tab = "overview" | "billing" | "finance" | "history";

const DAY = 86_400_000;
const hours = (m: number) => `${(m / 60).toFixed(2).replace(/\.00$/, "")} h`;
const mondayOf = (ms: number) => {
  const d = Math.floor(ms / DAY) * DAY;
  return d - ((new Date(d).getUTCDay() + 6) % 7) * DAY;
};
const weekdayName = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export default function ContractDetailsPage({ params }: { params: Promise<{ id: string; contractId: string }> }) {
  const { id, contractId } = use(params);
  return (
    <RequireCap cap="clients.read">
      <ContractDetails clientId={id} contractId={contractId as Id<"contracts">} />
    </RequireCap>
  );
}

function ContractDetails({ clientId, contractId }: { clientId: string; contractId: Id<"contracts"> }) {
  const d = useApiQueryOrGone(api.contracts.detail, { contractId });
  const resume = useApiMutation(api.contracts.resume);
  const reopen = useApiMutation(api.admin.reopenContract);
  const removeContract = useApiMutation(api.admin.deleteContract);
  const isOwner = useIsOwner();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [modal, setModal] = useState<null | "edit" | "pause" | "rate" | "end" | "trial">(null);
  const [error, setError] = useState<string | null>(null);

  if (d === null) return <DeletedRecord what="contract" backHref={`/clients/${clientId}`} backLabel="Back to the client" />;
  if (!d) return <Loading />;
  const k = d.contract;
  const open = k.status !== "ended";
  // The Owner can still change a closed contract (logged as an override).
  const editable = open || isOwner;
  const hourly = k.billing === "hourly";
  const items = hourly ? d.weeks.length : d.milestones.filter((m) => !m.cancelledAt).length;

  // What closing would do, shown in the Complete / End form.
  const cancellable = d.milestones.filter((m) => !m.cancelledAt && m.readiness !== "delivered" && !m.submittedAt && !m.approvedAt);
  const unsettled = [
    ...d.milestones
      .filter((m) => !m.cancelledAt && (m.submittedAt || m.approvedAt || m.readiness === "delivered") && m.money.remainingCents > 0)
      .map((m) => `${m.code}: ${money(m.money.remainingCents)} delivered but not yet released`),
    ...d.milestones.filter((m) => m.money.inEscrowCents > 0 && !m.submittedAt).map((m) => `${m.code}: ${money(m.money.inEscrowCents)} still in escrow`),
    ...d.weeks.filter((w) => w.state.status !== "available" && w.state.status !== "paid" && w.amountCents > 0).map((w) => `Week of ${formatDay(w.weekStart)}: ${WEEK_STATUS.label(w.state.status)}`),
    ...(d.money.pendingCents > 0 ? [`${money(d.money.pendingCents)} released but still in the security hold`] : []),
  ];

  const doResume = async () => {
    setError(null);
    try {
      await resume({ contractId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const doReopen = async () => {
    setError(null);
    try {
      await reopen({ contractId });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <>
      <Link href={`/clients/${d.client._id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft size={14} /> {d.client.name}
      </Link>
      <PageHeader
        title={k.title}
        subtitle={`${k.code} · ${CONTRACT_BILLING.label(k.billing)} · ${ENGAGEMENT.label(k.engagement)} · ${d.client.code}`}
        screenId="PAGE-CONTRACT-DETAIL-01"
        actions={
          d.can.write && (
            <>
              {editable && (
                <Button onClick={() => setModal("edit")}>
                  <Pencil size={14} /> Edit
                </Button>
              )}
              {hourly && editable && (
                <Button onClick={() => setModal("rate")}>Change rate</Button>
              )}
              {k.status === "active" && (
                <Button onClick={() => setModal("pause")}>
                  <Pause size={14} /> Pause
                </Button>
              )}
              {k.status === "paused" && (
                <Button onClick={doResume}>
                  <Play size={14} /> Resume
                </Button>
              )}
              {k.engagement !== "actual_contract" && editable && (
                <Button onClick={() => setModal("trial")}>Trial outcome</Button>
              )}
              {open && (
                <Button variant="primary" onClick={() => setModal("end")}>
                  Complete / end
                </Button>
              )}
              {!open && isOwner && (
                <>
                  <Button onClick={() => setModal("end")}>Edit closure</Button>
                  <Button onClick={doReopen} title="Owner: undo the closure">
                    <RotateCcw size={14} /> Reopen
                  </Button>
                </>
              )}
              <OwnerDelete
                what={`contract ${k.code}`}
                impact={{ kind: "contract", id: contractId }}
                onDelete={(why) => removeContract({ contractId, reason: why })}
                onDone={() => router.push(`/clients/${d.client._id}`)}
                variant="secondary"
                size="md"
              />
            </>
          )
        }
      />
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {k.status === "paused" && (
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Paused since {formatDay(k.pausedAt)}. No new hours can be logged, and work not yet submitted counts as at risk until it resumes.
        </p>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat
          label="Status"
          value={<Badge tone={CONTRACT_STATUS.tone(k.status)}>{contractStatusLabel(k)}</Badge>}
          hint={open ? `Since ${formatDay(k.startAt)}` : `Closed ${formatDay(k.endedAt)}`}
        />
        <Stat
          label={hourly ? "Current rate" : "Contract value"}
          value={hourly ? `${money(d.terms?.rateCents)}/h` : money(k.agreedValueCents)}
          hint={hourly ? (d.terms?.limitMinutes ? `Limit ${hours(d.terms.limitMinutes)}/week` : "No weekly limit") : `${items} milestone(s)`}
        />
        <Stat label="Released (verified)" value={money(d.money.releasedCents)} hint="Running total from the ledger" />
        <Stat label="Pending / available" value={`${money(d.money.pendingCents)} / ${money(d.money.clearedCents)}`} hint="Security hold / cleared" />
        <Stat
          label="Next expected payment"
          value={d.nextPayment ? money(d.nextPayment.amountCents) : "—"}
          hint={d.nextPayment ? `${d.nextPayment.actual ? "" : "Est. "}${formatDay(d.nextPayment.at)} · ${d.nextPayment.label}` : "Nothing scheduled"}
        />
      </div>

      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {(
          [
            ["overview", "Overview"],
            ["billing", hourly ? `Weekly timesheets (${d.weeks.length})` : `Milestones (${items})`],
            ["finance", "Financial activity"],
            ["history", "Feedback & history"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium",
              tab === key ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-700",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && <Overview d={d} />}
      {tab === "billing" && (hourly ? <Timesheets d={d} /> : <Milestones d={d} />)}
      {tab === "finance" && <Finance d={d} />}
      {tab === "history" && <History d={d} />}

      <p className="mt-6 text-xs text-slate-400">Internal record only. Nothing on this page changes the contract on Upwork.</p>

      {modal === "edit" && <ContractModal clientId={d.client._id} contract={k} hasBillingItems={items > 0} onClose={() => setModal(null)} />}
      {modal === "pause" && <PauseContractModal contract={k} onClose={() => setModal(null)} />}
      {modal === "rate" && <RateChangeModal contract={k} current={d.terms} onClose={() => setModal(null)} />}
      {modal === "trial" && <TrialOutcomeModal contract={k} onClose={() => setModal(null)} />}
      {modal === "end" && (
        <EndContractModal
          contract={k}
          preview={{
            cancelCount: cancellable.length,
            cancelCents: cancellable.reduce((s, m) => s + Math.max(0, m.amountCents - m.money.releasedCents), 0),
            unsettled,
            hasOpportunity: d.opportunityOpen,
          }}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-medium text-slate-800">{v ?? "—"}</dd>
    </div>
  );
}

// ── Overview ───────────────────────────────────────────────────────────────

function Overview({ d }: { d: Detail }) {
  const k = d.contract;
  const hourly = k.billing === "hourly";
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Contract">
        <dl className="divide-y divide-slate-100 px-4 py-2">
          <Row k="Billing type" v={CONTRACT_BILLING.label(k.billing)} />
          <Row k="Engagement" v={ENGAGEMENT.label(k.engagement)} />
          <Row k="Relationship" v={RELATIONSHIP.label(k.relationship)} />
          {k.engagement !== "actual_contract" && k.trialOutcome && (
            <Row k="Trial" v={<Badge tone={TRIAL_OUTCOME.tone(k.trialOutcome)}>{TRIAL_OUTCOME.label(k.trialOutcome)}</Badge>} />
          )}
          <Row k="Responsible" v={k.ownerName} />
          <Row k="Account PM" v={d.client.pmName ?? "Unassigned"} />
          <Row k="Seller (credit)" v={d.client.sellerName} />
          <Row k="Start" v={formatDay(k.startAt)} />
          <Row k={k.status === "ended" ? "Closed" : "Deadline"} v={k.status === "ended" ? formatDay(k.endedAt) : k.deadlineAt ? formatDay(k.deadlineAt) : "Open-ended"} />
          {hourly && <Row k="Weekly limit" v={d.terms?.limitMinutes ? hours(d.terms.limitMinutes) : "No limit"} />}
          <Row
            k="Upwork contract"
            v={
              k.upworkContractUrl ? (
                <a href={k.upworkContractUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                  Open <ExternalLink size={12} />
                </a>
              ) : undefined
            }
          />
          <Row k="Created by" v={k.createdByName} />
        </dl>
        {k.scope && <p className="whitespace-pre-wrap border-t border-slate-100 px-4 py-3 text-sm text-slate-700">{k.scope}</p>}
      </Card>

      <Card title="Money (verified ledger)">
        <MoneyList d={d} />
      </Card>

      <div className="space-y-4">
        <Card title="Forecast">
          <dl className="divide-y divide-slate-100 px-4 py-2">
            <Row k="Expected this month" v={money(d.forecast.expectedThisMonthCents)} />
            <Row k="At risk" v={<span className={d.forecast.atRiskCents > 0 ? "text-red-700" : ""}>{money(d.forecast.atRiskCents)}</span>} />
            <Row k="Stale estimates" v={d.forecast.staleCount} />
          </dl>
          <p className="px-4 pb-3 text-xs text-slate-500">A forecast, not earnings. Cancelled and unperformed work is excluded.</p>
        </Card>
        {hourly && d.rates.length > 0 && (
          <Card title="Rate history">
            <ul className="divide-y divide-slate-100 text-sm">
              {d.rates.map((r) => (
                <li key={r._id} className="px-4 py-2">
                  <div className="flex justify-between">
                    <span className="font-medium">
                      {money(r.rateCents)}/h{r.weeklyLimitMinutes ? ` · ${hours(r.weeklyLimitMinutes)}/wk` : ""}
                    </span>
                    <span className="text-xs text-slate-500">from {formatDay(r.effectiveFrom)}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {r.reason} · {r.setByName}
                  </div>
                </li>
              ))}
              <li className="px-4 py-2 text-xs text-slate-500">
                Before that: {money(k.hourlyRateCents)}/h{k.weeklyLimitMinutes ? ` · ${hours(k.weeklyLimitMinutes)}/wk` : ""} (contract terms)
              </li>
            </ul>
          </Card>
        )}
        <Card title={`Projects (${d.projects.length})`}>
          {d.projects.length === 0 ? (
            <EmptyState>No projects linked.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.projects.map((p) => (
                <li key={p._id} className="flex items-center justify-between gap-2 px-4 py-2">
                  <Link href={`/projects/${p._id}`} className="font-medium text-brand-800 hover:underline">
                    {p.title}
                  </Link>
                  <Badge tone={PROJECT_STAGE.tone(p.stage)}>{PROJECT_STAGE.label(p.stage)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function MoneyList({ d }: { d: Detail }) {
  const m = d.money;
  const rows: [string, number, string?][] = [
    ...(d.contract.billing === "fixed"
      ? ([
          ["Funded (escrow, total)", m.fundedCents],
          ["Still in escrow", m.inEscrowCents],
        ] as [string, number][])
      : ([["Hours billed (invoiced)", m.billedCents]] as [string, number][])),
    ["In client review", m.inReviewCents],
    ["Released (running total)", m.releasedCents],
    ["Pending (security hold)", m.pendingCents],
    ["Cleared to available", m.clearedCents],
    ["Still in the Upwork balance", m.availableCents],
    ["Paid out to bank", m.paidOutCents],
    ["Refunded", m.refundedCents, "text-red-700"],
    ["Upwork fees on this contract", m.feesCents, "text-slate-600"],
    ["Earnings (released − refunds)", m.earnedCents],
    ["Net after fees and refunds", m.netCents],
  ];
  return (
    <div className="space-y-2 px-4 py-4 text-sm">
      {rows.map(([label, v, cls]) => (
        <div key={label} className="flex justify-between">
          <span className="text-slate-500">{label}</span>
          <span className={cn("font-medium text-slate-800", v !== 0 && cls)}>{money(v)}</span>
        </div>
      ))}
      <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        From Finance-verified Upwork events only. Released is a running total; fees and refunds are shown separately and never hidden inside it.
      </p>
    </div>
  );
}

// ── Fixed price: milestones ─────────────────────────────────────────────────

type Delivery = "submitted" | "revision_requested" | "approved" | "work_completed";
type FinanceKind = "funded" | "submitted" | "released" | "cleared" | "refund";

function Milestones({ d }: { d: Detail }) {
  const k = d.contract;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [cancelling, setCancelling] = useState<Milestone | null>(null);
  const [delivery, setDelivery] = useState<{ m: Milestone; kind: Delivery } | null>(null);
  const [recording, setRecording] = useState<{ m: Milestone; kind: FinanceKind } | null>(null);
  const [expanded, setExpanded] = useState<Id<"milestones"> | null>(null);
  const live = d.milestones.filter((m) => !m.cancelledAt);
  const planned = live.reduce((s, m) => s + m.amountCents, 0);
  const isOwner = useIsOwner();
  const canPlan = d.can.plan && (k.status !== "ended" || isOwner);
  const restore = useApiMutation(api.admin.restoreMilestone);
  const removeMilestone = useApiMutation(api.admin.deleteMilestone);

  return (
    <>
      <Card
        title={`Milestones · planned ${money(planned)}${k.agreedValueCents ? ` of ${money(k.agreedValueCents)}` : ""}`}
        bodyClassName="overflow-x-auto"
        actions={
          canPlan && (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
              <Plus size={14} /> Add milestone
            </Button>
          )
        }
      >
        {d.milestones.length === 0 ? (
          <EmptyState>No milestones yet.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Milestone</th>
                <th>Dates</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
                <th>Delivery</th>
                <th className="text-right">Released</th>
                <th className="text-right">Pending / available</th>
                <th className="text-right">Remaining</th>
                <th>Expected</th>
              </tr>
            </thead>
            <tbody>
              {d.milestones.map((m) => {
                const s = m.money;
                const cancelled = Boolean(m.cancelledAt);
                const approved = Boolean(m.approvedAt);
                const show = expanded === m._id;
                return (
                  <Fragment key={m._id}>
                    <tr className={cn(cancelled && "bg-slate-50/60 text-slate-400")}>
                      <td>
                        <button type="button" onClick={() => setExpanded(show ? null : m._id)} className="text-left font-semibold text-brand-800 hover:underline">
                          {m.title}
                        </button>
                        <div className="text-[11px] text-slate-500">
                          {m.code}
                          {m.revisions > 0 && ` · ${m.revisions} revision(s)`}
                        </div>
                        {m.scope && <div className="max-w-xs truncate text-xs text-slate-500">{m.scope}</div>}
                      </td>
                      <td className="whitespace-nowrap text-xs text-slate-600">
                        {m.plannedStartAt ? formatDay(m.plannedStartAt) : "—"} →<br />
                        {m.pmTargetSubmitAt ? formatDay(m.pmTargetSubmitAt) : "no deadline"}
                      </td>
                      <td className="text-right font-medium">{money(m.amountCents)}</td>
                      <td>
                        {cancelled ? (
                          <Badge tone="gray">Cancelled</Badge>
                        ) : (
                          <>
                            <Badge tone={MILESTONE_STATUS.tone(s.status)}>{MILESTONE_STATUS.label(s.status)}</Badge>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {FUNDING.label(s.funding)}
                              {s.fundedCents > 0 && ` · ${money(s.fundedCents)}`}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="text-xs">
                        {!cancelled && (
                          <>
                            <Badge tone={READINESS.tone(m.readiness)}>{READINESS.label(m.readiness)}</Badge>
                            <div className="mt-0.5 text-slate-500">
                              {approved
                                ? `Approved ${formatDay(m.approvedAt)}`
                                : m.submittedAt
                                  ? `Submitted ${formatDay(m.submittedAt)}`
                                  : m.workCompletedAt
                                    ? `Completed ${formatDay(m.workCompletedAt)}`
                                    : ""}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="text-right">
                        {money(s.releasedCents)}
                        {s.release === "partial" && <div className="text-[11px] text-amber-700">partial</div>}
                        {s.refundedCents > 0 && <div className="text-[11px] text-red-700">−{money(s.refundedCents)} refunded</div>}
                      </td>
                      <td className="text-right text-xs">
                        {money(s.pendingCents)} / {money(s.availableCents)}
                        {s.paidCents > 0 && <div className="text-[11px] text-slate-500">{money(s.paidCents)} paid out</div>}
                      </td>
                      <td className="text-right font-medium">{cancelled ? "—" : money(s.remainingCents)}</td>
                      <td className="text-xs">
                        {!cancelled && (
                          <>
                            <Badge tone={RELIABILITY.tone(m.reliability)}>{RELIABILITY.label(m.reliability)}</Badge>
                            <div className="mt-0.5 text-slate-500">{m.expectedAvailableAt ? formatDay(m.expectedAvailableAt) : m.reason}</div>
                          </>
                        )}
                      </td>
                    </tr>
                    {(!cancelled || isOwner) && (d.can.plan || d.can.finance) && (
                      cancelled ? (
                      <tr className="border-t-0">
                        <td colSpan={9} className="pt-0">
                          <div className="flex flex-wrap gap-1">
                            <Button size="sm" variant="ghost" onClick={() => restore({ milestoneId: m._id })}>
                              <RotateCcw size={12} /> Restore
                            </Button>
                            <OwnerDelete
                              what={`milestone ${m.code}`}
                              impact={{ kind: "milestone", id: m._id }}
                              onDelete={(why) => removeMilestone({ milestoneId: m._id, reason: why })}
                            />
                          </div>
                        </td>
                      </tr>
                      ) : (
                      <tr className="border-t-0">
                        <td colSpan={9} className="pt-0">
                          <div className="flex flex-wrap gap-1">
                            {canPlan && (
                              <>
                                {!approved && (
                                  <Button size="sm" onClick={() => setDelivery({ m, kind: "submitted" })}>
                                    {m.revisions > 0 && m.submittedAt ? "Resubmit work" : "Submit work"}
                                  </Button>
                                )}
                                {m.submittedAt && !approved && (
                                  <>
                                    <Button size="sm" onClick={() => setDelivery({ m, kind: "revision_requested" })}>
                                      Log revision
                                    </Button>
                                    <Button size="sm" onClick={() => setDelivery({ m, kind: "approved" })}>
                                      Record approval
                                    </Button>
                                  </>
                                )}
                                {approved && isOwner && (
                                  <Button size="sm" onClick={() => setDelivery({ m, kind: "revision_requested" })} title="Owner: reopens an approved milestone">
                                    Log revision
                                  </Button>
                                )}
                                {!m.workCompletedAt && (
                                  <Button size="sm" onClick={() => setDelivery({ m, kind: "work_completed" })}>
                                    Mark work completed
                                  </Button>
                                )}
                                <Button size="sm" variant="ghost" onClick={() => setEditing(m)}>
                                  Edit
                                </Button>
                                {(isOwner || (s.fundedCents === 0 && s.releasedCents === 0)) && (
                                  <Button size="sm" variant="ghost" onClick={() => setCancelling(m)}>
                                    Cancel
                                  </Button>
                                )}
                              </>
                            )}
                            <OwnerDelete
                              what={`milestone ${m.code}`}
                              impact={{ kind: "milestone", id: m._id }}
                              description={<>This permanently removes {m.code} “{m.title}”, its delivery history and every ledger event linked to it. Contract totals and dashboards recalculate without it.</>}
                              onDelete={(why) => removeMilestone({ milestoneId: m._id, reason: why })}
                            />
                            {d.can.finance && (
                              <>
                                <span className="mx-1 self-center text-[11px] uppercase tracking-wide text-slate-400">Finance</span>
                                <Button size="sm" variant="ghost" onClick={() => setRecording({ m, kind: "funded" })}>
                                  Record funding
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setRecording({ m, kind: "released" })}>
                                  Record release
                                </Button>
                                {s.pendingCents > 0 && (
                                  <Button size="sm" variant="ghost" onClick={() => setRecording({ m, kind: "cleared" })}>
                                    Record available
                                  </Button>
                                )}
                                {s.releasedCents > 0 && (
                                  <Button size="sm" variant="ghost" onClick={() => setRecording({ m, kind: "refund" })}>
                                    Record refund
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      )
                    )}
                    {show && (
                      <tr>
                        <td colSpan={9} className="bg-slate-50/60">
                          <MilestoneTimeline m={m} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="px-4 py-2 text-[11px] text-slate-500">
          Delivery steps (submit, revision, approval) are recorded by the PM. Money stages come only from Finance-verified Upwork events. Click a milestone for its history.
        </p>
      </Card>

      {adding && <MilestoneModal contract={k} plannedOthersCents={planned} projects={d.projects} onClose={() => setAdding(false)} />}
      {editing && (
        <MilestoneModal
          contract={k}
          plannedOthersCents={planned - editing.amountCents}
          milestone={editing}
          projects={d.projects}
          onClose={() => setEditing(null)}
        />
      )}
      {cancelling && <CancelMilestoneModal milestone={cancelling} onClose={() => setCancelling(null)} />}
      {delivery && <MilestoneDeliveryModal milestone={delivery.m} kind={delivery.kind} onClose={() => setDelivery(null)} />}
      {recording && (
        <RecordEventModal
          defaultKind={recording.kind}
          defaultProfileId={d.client.profileId}
          link={{ clientId: d.client._id, contractId: k._id, milestoneId: recording.m._id }}
          onClose={() => setRecording(null)}
        />
      )}
    </>
  );
}

function MilestoneTimeline({ m }: { m: Milestone }) {
  const removeActivity = useApiMutation(api.admin.deleteMilestoneActivity);
  if (m.activity.length === 0 && !m.notes) return <p className="text-xs text-slate-500">No submissions or revisions recorded yet.</p>;
  return (
    <div className="space-y-1.5 text-xs">
      {m.notes && <p className="text-slate-600">Notes: {m.notes}</p>}
      <ul className="space-y-1">
        {m.activity.map((a) => (
          <li key={a._id} className="flex flex-wrap items-center gap-2">
            <span className="w-24 text-slate-500">{formatDay(a.at)}</span>
            <Badge tone={MILESTONE_ACTIVITY.tone(a.kind)}>{MILESTONE_ACTIVITY.label(a.kind)}</Badge>
            <span className="text-slate-700">{a.note}</span>
            <span className="text-slate-400">· {a.byName}</span>
            <OwnerDelete
              what="this delivery entry"
              label=""
              askReason={false}
              description={<>This removes the “{MILESTONE_ACTIVITY.label(a.kind)}” entry of {formatDay(a.at)}. The milestone&apos;s submitted / approved dates are rebuilt from the entries left.</>}
              onDelete={() => removeActivity({ activityId: a._id })}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Hourly: weekly timesheets ───────────────────────────────────────────────

function Timesheets({ d }: { d: Detail }) {
  const k = d.contract;
  const latest = d.weeks[0]?.weekStart;
  const thisMonday = mondayOf(Date.now());
  const [weekStart, setWeekStart] = useState(k.status === "ended" && latest ? latest : thisMonday);
  const [entry, setEntry] = useState<{ entry?: Week["entries"][number]; date?: number } | null>(null);
  const [recording, setRecording] = useState<{ w: Week; kind: "hourly_invoiced" | "released" | "cleared" | "refund" } | null>(null);
  const week = d.weeks.find((w) => w.weekStart === weekStart);
  const isOwner = useIsOwner();
  const removeWeek = useApiMutation(api.admin.deleteHourlyWeek);
  // The Owner logs on paused/closed contracts and corrects billed weeks (logged as an override).
  const canLog = d.can.plan && (k.status === "active" || isOwner);
  const days = Array.from({ length: 7 }, (_, i) => weekStart + i * DAY);
  const legacy = week && week.entries.length === 0 && week.minutes > 0;
  const editable = canLog && (isOwner || !(week && (week.state.billed || week.state.releasedCents > 0)));

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <Card
        className="lg:col-span-3"
        title={
          <span className="flex items-center gap-2">
            <button type="button" aria-label="Previous week" onClick={() => setWeekStart(weekStart - 7 * DAY)} className="rounded p-0.5 hover:bg-brand-100">
              <ChevronLeft size={16} />
            </button>
            Week of {formatDay(weekStart)}
            <button
              type="button"
              aria-label="Next week"
              disabled={weekStart >= thisMonday}
              onClick={() => setWeekStart(weekStart + 7 * DAY)}
              className="rounded p-0.5 hover:bg-brand-100 disabled:opacity-30"
            >
              <ChevronRight size={16} />
            </button>
          </span>
        }
        actions={week && <Badge tone={WEEK_STATUS.tone(week.state.status)}>{WEEK_STATUS.label(week.state.status)}</Badge>}
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>Day (UTC)</th>
              <th className="text-right">Hours</th>
              <th>Work done</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const list = week?.entries.filter((e) => e.workDate === day) ?? [];
              const future = day > Date.now();
              return list.length === 0 ? (
                <tr key={day} className={cn(future && "text-slate-400")}>
                  <td className="whitespace-nowrap">{weekdayName(day)}</td>
                  <td className="text-right text-slate-400">—</td>
                  <td />
                  <td className="text-right">
                    {editable && !legacy && !future && day >= k.startAt - DAY && (
                      <Button size="sm" variant="ghost" onClick={() => setEntry({ date: day })}>
                        <Plus size={12} /> Log
                      </Button>
                    )}
                  </td>
                </tr>
              ) : (
                list.map((e, i) => (
                  <tr key={e._id}>
                    <td className="whitespace-nowrap">{i === 0 ? weekdayName(day) : ""}</td>
                    <td className="text-right font-medium">{hours(e.minutes)}</td>
                    <td className="text-xs text-slate-600">
                      {e.description || "—"}
                      <div className="text-[11px] text-slate-400">{e.loggedByName}</div>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {editable && (
                        <Button size="sm" variant="ghost" onClick={() => setEntry({ entry: e })}>
                          Edit
                        </Button>
                      )}
                      {editable && i === list.length - 1 && (
                        <Button size="sm" variant="ghost" onClick={() => setEntry({ date: day })}>
                          <Plus size={12} />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm">
          <span>
            Total <b>{hours(week?.minutes ?? 0)}</b>
            {week && week.billableMinutes < week.minutes && (
              <span className="text-amber-700"> · billable {hours(week.billableMinutes)} (limit {hours(week.limitMinutes ?? 0)})</span>
            )}
          </span>
          <span>
            {week ? `${money(week.rateCents)}/h · ` : ""}
            <b>{money(week?.amountCents ?? 0)}</b>
          </span>
        </div>
        {legacy && (
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            This week was logged as a weekly total. Logging a day converts it into daily entries.
          </p>
        )}
        {week?.state.billed &&
          (isOwner ? (
            <div className="border-t border-slate-100 px-4 py-2">
              <OwnerOverrideNote>Billed on Upwork. Locked for everyone else; your edits re-price the week and are logged as an override. The ledger amount doesn&apos;t change by itself.</OwnerOverrideNote>
            </div>
          ) : (
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Billed on Upwork — locked. Corrections go through Finance as a reversal or refund.</p>
          ))}
        {k.status === "paused" && <p className="border-t border-slate-100 px-4 py-2 text-xs text-amber-800">Contract paused — resume it to log hours.</p>}
      </Card>

      <Card title="Week history" className="lg:col-span-2" bodyClassName="overflow-x-auto">
        {d.weeks.length === 0 ? (
          <EmptyState>No hours logged yet.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Week</th>
                <th className="text-right">Hours</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {d.weeks.map((w) => (
                <Fragment key={w._id}>
                  <tr className={cn(w.weekStart === weekStart && "bg-brand-50/60")}>
                    <td>
                      <button type="button" onClick={() => setWeekStart(w.weekStart)} className="font-medium text-brand-800 hover:underline">
                        {formatDay(w.weekStart)}
                      </button>
                    </td>
                    <td className="text-right">{hours(w.billableMinutes)}</td>
                    <td className="text-right">
                      {money(w.amountCents)}
                      <div className="text-[11px] text-slate-500">{money(w.rateCents)}/h</div>
                    </td>
                    <td className="text-xs">
                      <Badge tone={WEEK_STATUS.tone(w.state.status)}>{WEEK_STATUS.label(w.state.status)}</Badge>
                      <div className="mt-0.5 text-slate-500">
                        {w.state.status === "available" || w.state.status === "paid" ? `Cleared${w.state.paidCents ? ` · ${money(w.state.paidCents)} paid out` : ""}` : `${w.state.expectedIsActual ? "" : "Est. "}${formatDay(w.state.expectedAvailableAt)}`}
                      </div>
                      {w.state.refs.length > 0 && <div className="font-mono text-[10px] text-slate-400">{w.state.refs.join(", ")}</div>}
                      <OwnerDelete
                        what={`the week of ${formatDay(w.weekStart)}`}
                        description={<>This removes the week&apos;s hours and daily entries. Ledger events for it stay, linked to the contract.</>}
                        onDelete={(why) => removeWeek({ weekId: w._id, reason: why })}
                      />
                    </td>
                  </tr>
                  {d.can.finance && w.state.status !== "draft" && w.state.status !== "available" && w.state.status !== "paid" && (
                    <tr className="border-t-0">
                      <td colSpan={4} className="pt-0">
                        <div className="flex flex-wrap gap-1">
                          {!w.state.billed && (
                            <Button size="sm" variant="ghost" onClick={() => setRecording({ w, kind: "hourly_invoiced" })}>
                              Record invoice
                            </Button>
                          )}
                          {w.state.billed && w.state.releasedCents === 0 && (
                            <Button size="sm" variant="ghost" onClick={() => setRecording({ w, kind: "released" })}>
                              Record release
                            </Button>
                          )}
                          {w.state.releasedCents > w.state.clearedCents && (
                            <Button size="sm" variant="ghost" onClick={() => setRecording({ w, kind: "cleared" })}>
                              Record available
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        <p className="px-4 py-2 text-[11px] text-slate-500">Weeks run Monday–Sunday UTC. Billed weeks keep the rate they were billed at.</p>
      </Card>

      {entry && (
        <TimeEntryModal
          contract={k}
          entry={entry.entry}
          defaultDate={entry.date}
          rateCents={week?.rateCents ?? d.terms?.rateCents}
          onClose={() => setEntry(null)}
        />
      )}
      {recording && (
        <RecordEventModal
          defaultKind={recording.kind}
          defaultProfileId={d.client.profileId}
          link={{ clientId: d.client._id, contractId: k._id, weekId: recording.w._id }}
          onClose={() => setRecording(null)}
        />
      )}
    </div>
  );
}

// ── Financial activity ──────────────────────────────────────────────────────

function Finance({ d }: { d: Detail }) {
  const isOwner = useIsOwner();
  const [editingEvent, setEditingEvent] = useState<Id<"financialEvents"> | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [resolving, setResolving] = useState<{ _id: Id<"refundCases">; code: string; requestedCents: number } | null>(null);
  const openRefunds = d.refundCases.filter((r) => r.status === "requested").reduce((s, r) => s + r.requestedCents, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 self-start">
        <Card title="Totals">
          <MoneyList d={d} />
        </Card>
        <Card
          title="Refund cases"
          actions={
            (d.can.write || d.can.finance) && (
              <Button size="sm" onClick={() => setRequesting(true)}>
                Record request
              </Button>
            )
          }
        >
          {d.refundCases.length === 0 ? (
            <EmptyState>No refund requests.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.refundCases.map((r) => (
                <li key={r._id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {r.code} · {money(r.requestedCents)}
                    </span>
                    <Badge tone={REFUND_STATUS.tone(r.status)}>{REFUND_STATUS.label(r.status)}</Badge>
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDay(r.requestedAt)} · {r.reason}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {d.can.finance && r.status === "requested" && (
                      <Button size="sm" variant="ghost" onClick={() => setResolving(r)}>
                        Resolve
                      </Button>
                    )}
                    <RefundCaseOwnerActions refundCase={r} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {openRefunds > 0 && (
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-amber-800">
              {money(openRefunds)} requested — a risk only. It reduces earnings only when Upwork confirms the refund.
            </p>
          )}
        </Card>
      </div>

      <Card title="Verified Upwork events" className="lg:col-span-2" bodyClassName="overflow-x-auto">
        {!d.can.seesLedger ? (
          <EmptyState>Ledger detail is visible to Finance roles. Totals on the left come from it.</EmptyState>
        ) : d.ledger.length === 0 ? (
          <EmptyState>No verified events for this contract yet.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
                <th>Item</th>
                <th className="text-right">Amount</th>
                <th>Upwork ref</th>
                <th>By</th>
                {isOwner && <th />}
              </tr>
            </thead>
            <tbody>
              {d.ledger.map((e) => (
                <tr key={e._id} className={cn(e.reversedByCode && "text-slate-400 line-through")}>
                  <td>
                    {formatDay(e.effectiveAt)}
                    <div className="font-mono text-[11px] text-slate-500 no-underline">{e.code}</div>
                  </td>
                  <td>
                    <Badge tone={e.category ? EXPENSE_CATEGORY.tone(e.category) : FINANCE_KIND.tone(e.kind)}>
                      {e.category ? EXPENSE_CATEGORY.label(e.category) : FINANCE_KIND.label(e.kind)}
                    </Badge>
                    {e.reversesCode && <div className="text-[11px] text-red-600">Reverses {e.reversesCode}</div>}
                    {e.reversedByCode && <div className="text-[11px] text-slate-500">Reversed by {e.reversedByCode}</div>}
                  </td>
                  <td className="text-xs">{e.item ?? "Contract"}</td>
                  <td className={cn("text-right font-medium", (e.reversesCode || e.kind === "refund" || e.kind === "expense") && "text-red-600")}>
                    {e.reversesCode ? "−" : ""}
                    {money(e.amountCents)}
                  </td>
                  <td className="font-mono text-xs">{e.sourceRef ?? "—"}</td>
                  <td className="text-xs text-slate-500">{e.createdByName}</td>
                  {isOwner && (
                    <td className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => setEditingEvent(e._id)}>
                        <Pencil size={12} /> Edit
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {requesting && <RequestRefundModal clientId={d.client._id} contracts={[d.contract]} onClose={() => setRequesting(false)} />}
      {resolving && <ResolveRefundModal refundCase={resolving} onClose={() => setResolving(null)} />}
      {editingEvent && <EditEventModal eventId={editingEvent} onClose={() => setEditingEvent(null)} />}
    </div>
  );
}

// ── Feedback & history ──────────────────────────────────────────────────────

function History({ d }: { d: Detail }) {
  const k = d.contract;
  const c = k.closure;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Closure & feedback">
        {k.status !== "ended" ? (
          <EmptyState>The contract is still open. Closure details appear here once it is completed or ended.</EmptyState>
        ) : (
          <dl className="divide-y divide-slate-100 px-4 py-2">
            <Row k="Outcome" v={contractStatusLabel(k)} />
            <Row k="Closed on" v={formatDay(k.endedAt)} />
            <Row k="Reason" v={k.endReason} />
            {c && (
              <>
                <Row k="Client rating" v={c.clientRating ? <span className="text-amber-500">{"★".repeat(c.clientRating)}<span className="text-slate-300">{"★".repeat(5 - c.clientRating)}</span></span> : undefined} />
                <Row k="Opportunity" v={c.opportunity === "lost" ? "Lost" : c.opportunity === "at_risk" ? "At risk" : "Unchanged"} />
                <Row k="Recorded by" v={`${k.closureByName ?? "—"} · ${formatDay(c.recordedAt)}`} />
              </>
            )}
          </dl>
        )}
        {c && (
          <div className="space-y-3 border-t border-slate-100 px-4 py-3 text-sm">
            {(
              [
                ["Delivered scope", c.deliveredScope],
                ["Cancelled future scope", c.cancelledScope],
                ["Unsettled billing", c.unsettledNote],
                ["Client feedback", c.clientFeedback],
                ["Internal notes", c.internalNotes],
              ] as const
            )
              .filter(([, v]) => v)
              .map(([label, v]) => (
                <div key={label}>
                  <div className="text-xs font-medium text-slate-500">{label}</div>
                  <p className="whitespace-pre-wrap text-slate-800">{v}</p>
                </div>
              ))}
          </div>
        )}
      </Card>

      <Card title="History" className="lg:col-span-2">
        {d.history.length === 0 ? (
          <EmptyState>No history yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {d.history.map((e) => (
              <li key={e._id} className="px-4 py-2.5 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-800">{e.summary}</span>
                  <span className="whitespace-nowrap text-xs text-slate-400">{formatDateTime(e.at)}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {e.actorName}
                  {e.reason && ` · ${e.reason}`}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
