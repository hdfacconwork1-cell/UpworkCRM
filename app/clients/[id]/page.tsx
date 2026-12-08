"use client";

const DAY_MS = 86_400_000;

import { ArrowLeft, ChevronDown, ChevronRight, ExternalLink, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { use, useState, type ReactNode } from "react";
import { ClientProfileModal, ContractModal, MilestoneModal, type ClientDetail, type ContractRow } from "@/components/delivery/ClientModals";
import { EditEventModal, RefundCaseOwnerActions, RequestRefundModal, ResolveRefundModal } from "@/components/finance/FinanceModals";
import { DeletedRecord, OwnerDelete } from "@/components/OwnerActions";
import { RequireCap } from "@/components/RequireCap";
import { Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay, money } from "@/lib/format";
import {
  CLIENT_STATUS,
  CONTRACT_BILLING,
  CONTRACT_STATUS,
  ENGAGEMENT,
  EXPENSE_CATEGORY,
  FINANCE_KIND,
  MILESTONE_STATUS,
  RELIABILITY,
  WEEK_STATUS,
  REFUND_STATUS,
  PROJECT_STAGE,
  contractStatusLabel,
} from "@/lib/labels";
import { useApiMutation, useApiQuery, useApiQueryOrGone, useIsOwner } from "@/lib/session";
import { useRouter } from "next/navigation";

type Tab = "overview" | "contracts" | "activity";

export default function ClientDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequireCap cap="clients.read">
      <ClientDetails clientId={id as Id<"clients">} />
    </RequireCap>
  );
}

function ClientDetails({ clientId }: { clientId: Id<"clients"> }) {
  const detail = useApiQueryOrGone(api.clients.get, { clientId });
  const removeClient = useApiMutation(api.admin.deleteClient);
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);
  const [addingContract, setAddingContract] = useState(false);

  if (detail === null) return <DeletedRecord what="client" backHref="/clients" backLabel="Back to all clients" />;
  if (!detail) return <Loading />;
  const c = detail.client;

  return (
    <>
      <Link href="/clients" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft size={14} /> Clients
      </Link>
      <PageHeader
        title={c.name}
        subtitle={`${c.code}${c.company ? ` · ${c.company}` : ""} · ${detail.profileName} · since ${formatDay(c.firstEngagementAt)}`}
        screenId="PAGE-CLIENT-DETAIL-01"
        actions={
          detail.canWrite && (
            <>
              <OwnerDelete
                what={`client ${c.code} (${c.name})`}
                impact={{ kind: "client", id: clientId }}
                description={
                  <>
                    This permanently removes {c.name} with all of its contracts, milestones, timesheets, projects, refund cases and ledger events. Earnings, balances and
                    every dashboard are recalculated without them. The lead goes back to Won.
                  </>
                }
                onDelete={(why) => removeClient({ clientId, reason: why })}
                onDone={() => router.push("/clients")}
                variant="secondary"
                size="md"
              />
              <Button onClick={() => setEditing(true)}>
                <Pencil size={14} /> Edit client
              </Button>
              <Button variant="primary" onClick={() => setAddingContract(true)}>
                <Plus size={15} /> Add contract
              </Button>
            </>
          )
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Status" value={<Badge tone={CLIENT_STATUS.tone(c.status)}>{CLIENT_STATUS.label(c.status)}</Badge>} />
        <Stat label="Expected this month" value={money(detail.totals.expectedThisMonthCents)} hint="Forecast, not earnings" />
        <Stat label="At risk" value={money(detail.totals.atRiskCents)} hint="Excluded from expected" />
        <Stat label="Lifetime earnings" value={money(detail.summary.earnedCents)} hint="All contracts, from the verified ledger" />
      </div>

      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ["overview", "Overview"],
            ["contracts", `Contracts & payments (${detail.contracts.length})`],
            ["activity", "Finance & activity"],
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

      {tab === "overview" && <Overview detail={detail} />}
      {tab === "contracts" && <Contracts detail={detail} />}
      {tab === "activity" && <Activity detail={detail} />}

      {editing && <ClientProfileModal detail={detail} onClose={() => setEditing(false)} />}
      {addingContract && <ContractModal clientId={clientId} onClose={() => setAddingContract(false)} />}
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

function LinkOrDash({ href }: { href?: string }) {
  if (!href) return <>—</>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
      Open <ExternalLink size={12} />
    </a>
  );
}

function Overview({ detail }: { detail: ClientDetail }) {
  const c = detail.client;
  const contact = c.contact ?? {};
  const opp = detail.lead?.opportunity;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Account">
        <dl className="divide-y divide-slate-100 px-4 py-2">
          <Row k="Seller (credit)" v={detail.sellerName} />
          <Row k="Account PM" v={detail.pmName ?? "Unassigned"} />
          <Row k="Upwork profile" v={detail.profileName} />
          <Row
            k="Source lead"
            v={
              detail.lead ? (
                <Link href={`/leads/${detail.lead._id}`} className="text-brand-700 hover:underline">
                  {detail.lead.code}
                </Link>
              ) : (
                "—"
              )
            }
          />
          <Row k="First engagement" v={formatDay(c.firstEngagementAt)} />
        </dl>
      </Card>
      <Card title="Contact & channels">
        <dl className="divide-y divide-slate-100 px-4 py-2">
          <Row k="Email" v={contact.email} />
          <Row k="Phone" v={contact.phone} />
          <Row k="WhatsApp" v={contact.whatsapp} />
          <Row k="Time zone" v={contact.timezone} />
          <Row k="Preferred channel" v={contact.preferredChannel} />
          <Row k="LinkedIn" v={<LinkOrDash href={contact.linkedin} />} />
          <Row k="Website" v={<LinkOrDash href={contact.website} />} />
          <Row k="YouTube" v={<LinkOrDash href={contact.youtube} />} />
        </dl>
      </Card>
      <Card title="Opportunity (potential)">
        <div className="space-y-2 px-4 py-3 text-sm">
          {opp ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Status</span>
                <Badge tone={opp.status === "lost" ? "red" : "blue"}>{opp.status === "lost" ? "Lost potential" : "Open"}</Badge>
              </div>
              {opp.lostReason && <p className="text-xs text-slate-500">Reason: {opp.lostReason}</p>}
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                Opportunity is potential from the sales stage. It's never booked as revenue — only contracts and verified Upwork
                records are.
              </p>
            </>
          ) : (
            <p className="text-slate-500">No opportunity recorded on the lead.</p>
          )}
          {c.notes && <p className="whitespace-pre-wrap border-t border-slate-100 pt-2 text-slate-700">{c.notes}</p>}
        </div>
      </Card>

      <Card title="Projects / work orders" className="lg:col-span-3">
        {detail.projects.length === 0 ? (
          <EmptyState>No projects yet. Add one from the Contracts tab or the Projects board.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Stage</th>
                <th>PM</th>
                <th>Lead editor</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {detail.projects.map((p) => (
                <tr key={p._id}>
                  <td>
                    <Link href={`/projects/${p._id}`} className="font-semibold text-brand-800 hover:underline">
                      {p.title}
                    </Link>
                    <div className="text-xs text-slate-500">{p.code}</div>
                  </td>
                  <td>
                    <Badge tone={PROJECT_STAGE.tone(p.stage)}>{PROJECT_STAGE.label(p.stage)}</Badge>
                  </td>
                  <td>{p.pmName ?? "—"}</td>
                  <td>{p.leadEditorName ?? "—"}</td>
                  <td>{formatDay(p.dueAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

// Every contract this client has had, newest first, Upwork-style: fixed-price
// contracts show milestones, hourly contracts show weekly billing. Expanding a
// contract shows its full payment history without leaving the client page.
// All figures are derived from the one verified ledger, so the summary is the
// sum of the contracts and matches the Finance dashboard.
function Contracts({ detail }: { detail: ClientDetail }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(detail.contracts.filter((k) => k.status !== "ended").slice(0, 1).map((k) => k._id)));
  const [addingTo, setAddingTo] = useState<ContractRow | null>(null);
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  if (detail.contracts.length === 0) return <EmptyState>No contracts yet.</EmptyState>;
  const sum = detail.summary;
  const counts = {
    fixed: detail.contracts.filter((k) => k.billing === "fixed").length,
    hourly: detail.contracts.filter((k) => k.billing === "hourly").length,
  };

  return (
    <div className="space-y-4">
      <Card title="Financial summary — all contracts">
        <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCell label="Lifetime earnings" value={sum.earnedCents} strong hint={`Fixed ${money(sum.fixedEarnedCents)} · Hourly ${money(sum.hourlyEarnedCents)}`} />
          <SummaryCell label="Pending" value={sum.pendingCents} hint="Released, in Upwork's security hold" />
          <SummaryCell label="In review / escrow" value={sum.inReviewCents + sum.inEscrowCents} hint={`Review ${money(sum.inReviewCents)} · Escrow ${money(sum.inEscrowCents)}`} />
          <SummaryCell label="Outstanding" value={sum.outstandingCents} hint="Agreed or logged, not yet released" />
          <SummaryCell label="Available on Upwork" value={sum.availableCents} hint="Cleared, not yet withdrawn" />
          <SummaryCell label="Paid out" value={sum.paidOutCents} hint="Withdrawn to bank (oldest first)" />
          <SummaryCell label="Refunded" value={sum.refundedCents} tone={sum.refundedCents > 0 ? "text-red-700" : undefined} hint="Confirmed refunds only" />
          <SummaryCell label="Upwork fees" value={sum.feesCents} hint="Shown separately, not deducted above" />
        </div>
        <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          {detail.contracts.length} contract(s): {counts.fixed} fixed-price, {counts.hourly} hourly. Lifetime earnings = released − refunds of released money, the same figure
          the Finance dashboard and reports use. Each amount is counted once, from Finance-verified Upwork transactions.
        </p>
      </Card>

      {detail.contracts.map((k) => (
        <ContractPanel
          key={k._id}
          k={k}
          clientId={detail.client._id}
          expanded={open.has(k._id)}
          onToggle={() => toggle(k._id)}
          canPlan={detail.canPlan}
          seesLedger={detail.seesLedger}
          onAddMilestone={() => setAddingTo(k)}
        />
      ))}

      {addingTo && (
        <MilestoneModal
          contract={addingTo}
          plannedOthersCents={addingTo.milestones.filter((m) => !m.cancelledAt).reduce((s, m) => s + m.amountCents, 0)}
          projects={detail.projects.filter((p) => p.contractId === addingTo._id)}
          onClose={() => setAddingTo(null)}
        />
      )}
    </div>
  );
}

function SummaryCell({ label, value, hint, strong, tone }: { label: string; value: number; hint?: string; strong?: boolean; tone?: string }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn("mt-0.5 font-bold", strong ? "text-2xl text-brand-700" : "text-lg text-slate-800", tone)}>{money(value)}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

function ContractPanel({
  k,
  clientId,
  expanded,
  onToggle,
  canPlan,
  seesLedger,
  onAddMilestone,
}: {
  k: ContractRow;
  clientId: Id<"clients">;
  expanded: boolean;
  onToggle: () => void;
  canPlan: boolean;
  seesLedger: boolean;
  onAddMilestone: () => void;
}) {
  const href = `/clients/${clientId}/contracts/${k._id}`;
  const fixed = k.billing === "fixed";
  const m = k.money;
  const isOwner = useIsOwner();
  return (
    <section className={cn("overflow-hidden rounded-xl border bg-white shadow-sm", expanded ? "border-brand-200" : "border-slate-200")}>
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-left hover:bg-slate-50">
        <span className="flex min-w-[14rem] flex-1 items-start gap-2">
          {expanded ? <ChevronDown size={16} className="mt-0.5 shrink-0 text-slate-400" /> : <ChevronRight size={16} className="mt-0.5 shrink-0 text-slate-400" />}
          <span>
            <span className="block font-semibold text-brand-900">{k.title}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              <Badge tone={CONTRACT_BILLING.tone(k.billing)}>{fixed ? "Fixed-price" : "Hourly"}</Badge>
              <Badge tone={CONTRACT_STATUS.tone(k.status)}>{contractStatusLabel(k)}</Badge>
              {k.engagement !== "actual_contract" && <span>{ENGAGEMENT.label(k.engagement)}</span>}
              <span>
                {k.code} · started {formatDay(k.startAt)}
                {k.status === "ended" && ` · ended ${formatDay(k.endedAt)}`}
              </span>
            </span>
          </span>
        </span>
        <HeadFigure label={fixed ? "Contract value" : "Rate"} value={fixed ? money(m.valueCents) : `${money(k.currentRateCents ?? k.hourlyRateCents)}/h`} />
        <HeadFigure label="Total earnings" value={money(m.earnedCents)} strong />
        <HeadFigure label="Pending" value={money(m.pendingCents + m.inReviewCents)} />
        <HeadFigure label="Outstanding" value={money(m.outstandingCents)} />
      </button>

      {expanded && (
        <div className="border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 px-4 py-2 text-xs text-slate-600">
            <span>
              Responsible: <b className="text-slate-800">{k.ownerName ?? "—"}</b>
              {fixed ? (
                <>
                  {" "}· Paid <b className="text-slate-800">{money(m.earnedCents)}</b> of {money(m.valueCents)} · In escrow {money(m.inEscrowCents)}
                </>
              ) : (
                <>
                  {" "}· Weekly billing, Mon–Sun UTC{k.currentLimitMinutes ? ` · limit ${k.currentLimitMinutes / 60} h/week` : ""} · Billed {money(m.valueCents)}
                </>
              )}
              {m.refundedCents > 0 && <span className="text-red-700"> · Refunded {money(m.refundedCents)}</span>}
            </span>
            <span className="flex gap-2">
              {fixed && canPlan && (k.status !== "ended" || isOwner) && (
                <Button size="sm" onClick={onAddMilestone}>
                  <Plus size={12} /> Add milestone
                </Button>
              )}
              <Link href={href} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50">
                {fixed ? "Manage milestones" : "Timesheets & actions"} →
              </Link>
            </span>
          </div>
          {fixed ? <MilestoneHistory k={k} /> : <WeeklyHistory k={k} />}
          {seesLedger && <TransactionHistory k={k} />}
        </div>
      )}
    </section>
  );
}

function HeadFigure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span className="min-w-[6.5rem] text-right">
      <span className="block text-[11px] text-slate-500">{label}</span>
      <span className={cn("block font-semibold", strong ? "text-brand-700" : "text-slate-800")}>{value}</span>
    </span>
  );
}

function MilestoneHistory({ k }: { k: ContractRow }) {
  if (k.milestones.length === 0) return <EmptyState>No milestones yet.</EmptyState>;
  const live = k.milestones.filter((x) => !x.cancelledAt);
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            <th>Milestone</th>
            <th>Due</th>
            <th className="text-right">Amount</th>
            <th>Status</th>
            <th className="text-right">Paid</th>
            <th className="text-right">Pending</th>
            <th className="text-right">Outstanding</th>
            <th>Expected</th>
          </tr>
        </thead>
        <tbody>
          {k.milestones.map((x) => {
            const s = x.money;
            const cancelled = Boolean(x.cancelledAt);
            return (
              <tr key={x._id} className={cn(cancelled && "text-slate-400")}>
                <td>
                  <div className="font-medium">{x.title}</div>
                  <div className="text-[11px] text-slate-500">{x.code}</div>
                </td>
                <td className="whitespace-nowrap text-xs">{x.pmTargetSubmitAt ? formatDay(x.pmTargetSubmitAt) : "—"}</td>
                <td className="text-right font-medium">{money(x.amountCents)}</td>
                <td>
                  <Badge tone={MILESTONE_STATUS.tone(s.status)}>{MILESTONE_STATUS.label(s.status)}</Badge>
                  {!cancelled && s.funding === "partial" && <div className="mt-0.5 text-[11px] text-amber-700">{money(s.fundedCents)} funded</div>}
                  {s.release === "partial" && <div className="mt-0.5 text-[11px] text-amber-700">partly released</div>}
                </td>
                <td className="text-right">
                  {money(s.releasedCents - s.refundedCents)}
                  {s.refundedCents > 0 && <div className="text-[11px] text-red-700">−{money(s.refundedCents)} refunded</div>}
                  {s.paidCents > 0 && <div className="text-[11px] text-slate-500">{money(s.paidCents)} paid out</div>}
                </td>
                <td className="text-right">{money(s.pendingCents + s.inReviewCents)}</td>
                <td className="text-right font-medium">{cancelled ? "—" : money(s.remainingCents)}</td>
                <td className="whitespace-nowrap text-xs text-slate-500">
                  {cancelled || s.remainingCents + s.pendingCents === 0
                    ? "—"
                    : x.expectedAvailableAt
                      ? formatDay(x.expectedAvailableAt)
                      : RELIABILITY.label(x.reliability)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-200 font-semibold">
            <td colSpan={2}>Total ({live.length} active)</td>
            <td className="text-right">{money(live.reduce((t, x) => t + x.amountCents, 0))}</td>
            <td />
            <td className="text-right">{money(live.reduce((t, x) => t + x.money.releasedCents - x.money.refundedCents, 0))}</td>
            <td className="text-right">{money(live.reduce((t, x) => t + x.money.pendingCents + x.money.inReviewCents, 0))}</td>
            <td className="text-right">{money(live.reduce((t, x) => t + x.money.remainingCents, 0))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function WeeklyHistory({ k }: { k: ContractRow }) {
  if (k.weeks.length === 0) return <EmptyState>No hours logged yet.</EmptyState>;
  const hrs = (min: number) => `${(min / 60).toFixed(2).replace(/\.00$/, "")} h`;
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            <th>Week (Mon–Sun)</th>
            <th className="text-right">Hours</th>
            <th className="text-right">Rate</th>
            <th className="text-right">Earnings</th>
            <th>Payment status</th>
            <th>Available</th>
            <th>Upwork ref</th>
          </tr>
        </thead>
        <tbody>
          {k.weeks.map((w) => (
            <tr key={w._id}>
              <td className="whitespace-nowrap">
                {formatDay(w.weekStart)} – {formatDay(w.weekStart + 6 * DAY_MS)}
              </td>
              <td className="text-right">
                {hrs(w.billableMinutes)}
                {w.billableMinutes < w.minutes && <div className="text-[11px] text-amber-700">{hrs(w.minutes)} logged</div>}
              </td>
              <td className="text-right text-xs">{money(w.rateCents)}/h</td>
              <td className="text-right font-medium">{money(w.amountCents)}</td>
              <td>
                <Badge tone={WEEK_STATUS.tone(w.state.status)}>{WEEK_STATUS.label(w.state.status)}</Badge>
              </td>
              <td className="whitespace-nowrap text-xs text-slate-500">
                {w.state.status === "paid" || w.state.status === "available"
                  ? "Cleared"
                  : `${w.state.expectedIsActual ? "" : "Est. "}${formatDay(w.state.expectedAvailableAt)}`}
              </td>
              <td className="font-mono text-[11px] text-slate-500">{w.state.refs.join(", ") || "—"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-200 font-semibold">
            <td>{k.weeks.length} week(s)</td>
            <td className="text-right">{hrs(k.weeks.reduce((t, w) => t + w.billableMinutes, 0))}</td>
            <td />
            <td className="text-right">{money(k.weeks.reduce((t, w) => t + w.amountCents, 0))}</td>
            <td colSpan={3} className="text-xs font-normal text-slate-500">
              Released {money(k.money.releasedCents)} · Pending {money(k.money.pendingCents)} · Not yet released {money(k.money.outstandingCents)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function TransactionHistory({ k }: { k: ContractRow }) {
  return (
    <div className="border-t border-slate-100">
      <div className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Transaction history (verified Upwork events)</div>
      {k.transactions.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-slate-500">No transactions recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <tbody>
              {k.transactions.map((e) => (
                <tr key={e._id}>
                  <td className="whitespace-nowrap text-xs">{formatDay(e.effectiveAt)}</td>
                  <td>
                    <Badge tone={e.category ? EXPENSE_CATEGORY.tone(e.category) : FINANCE_KIND.tone(e.kind)}>
                      {e.category ? EXPENSE_CATEGORY.label(e.category) : FINANCE_KIND.label(e.kind)}
                    </Badge>
                    {e.reversal && <span className="ml-1 text-[11px] text-red-600">reversal</span>}
                  </td>
                  <td className="text-xs text-slate-600">{e.item ?? "Contract"}</td>
                  <td className={cn("text-right font-medium", (e.reversal || e.kind === "refund" || e.kind === "expense") && "text-red-600")}>
                    {e.reversal || e.kind === "refund" || e.kind === "expense" ? "−" : ""}
                    {money(e.amountCents)}
                  </td>
                  <td className="font-mono text-[11px] text-slate-500">
                    {e.sourceRef ?? "—"} · {e.code}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Activity({ detail }: { detail: ClientDetail }) {
  const fin = useApiQuery(api.finance.clientFinance, { clientId: detail.client._id });
  const isOwner = useIsOwner();
  const [editingEvent, setEditingEvent] = useState<Id<"financialEvents"> | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [resolving, setResolving] = useState<{ _id: Id<"refundCases">; code: string; requestedCents: number } | null>(null);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 self-start">
      <Card title="Verified finance">
        {!fin ? (
          <Loading />
        ) : (
          <div className="space-y-2 px-4 py-4 text-sm">
            {(
              [
                ["Funded / in escrow", fin.summary.escrowCents],
                ["In client review", fin.summary.inReviewCents],
                ["Pending (security hold)", fin.summary.pendingCents],
                ["Cleared to available", fin.summary.clearedCents],
                ["Released (gross, after refunds)", fin.summary.releasedCents],
                ["Confirmed refunds", fin.summary.refundedCents],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <span className="text-slate-500">{k}</span>
                <span className="font-medium text-slate-800">{money(v)}</span>
              </div>
            ))}
            <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              From Finance-verified Upwork events only{fin.summary.lastEventAt ? `, last updated ${formatDateTime(fin.summary.lastEventAt)}` : ""}.
              Withdrawals are pooled per Upwork profile, so they show on the Finance pages.
            </p>
          </div>
        )}
      </Card>
      <Card
        title="Refund cases"
        actions={
          fin?.canRequestRefund && (
            <Button size="sm" onClick={() => setRequesting(true)}>
              Record request
            </Button>
          )
        }
      >
        {!fin ? (
          <Loading />
        ) : fin.refundCases.length === 0 ? (
          <EmptyState>No refund requests.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {fin.refundCases.map((r) => (
              <li key={r._id} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.code} · {money(r.requestedCents)}
                  </span>
                  <Badge tone={REFUND_STATUS.tone(r.status)}>{REFUND_STATUS.label(r.status)}</Badge>
                </div>
                <div className="text-xs text-slate-500">{r.reason}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {fin.canResolveRefund && r.status === "requested" && (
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
        {fin && fin.openRefundCents > 0 && (
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-amber-800">
            {money(fin.openRefundCents)} requested — a risk only until Upwork confirms a refund.
          </p>
        )}
      </Card>
      </div>
      {fin?.seesLedger && fin.events.length > 0 && (
        <Card title="Verified Upwork events" className="lg:col-span-2">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
                <th>Contract / milestone</th>
                <th className="text-right">Amount</th>
                <th>Upwork ref</th>
                {isOwner && <th />}
              </tr>
            </thead>
            <tbody>
              {fin.events.map((e) => (
                <tr key={e._id}>
                  <td>
                    {formatDay(e.effectiveAt)}
                    <div className="font-mono text-[11px] text-slate-500">{e.code}</div>
                  </td>
                  <td>
                    <Badge tone={e.category ? EXPENSE_CATEGORY.tone(e.category) : FINANCE_KIND.tone(e.kind)}>
                      {e.category ? EXPENSE_CATEGORY.label(e.category) : FINANCE_KIND.label(e.kind)}
                    </Badge>
                    {e.reversesCode && <div className="text-[11px] text-red-600">Reverses {e.reversesCode}</div>}
                  </td>
                  <td className="text-xs">{[e.contractCode, e.milestoneCode].filter(Boolean).join(" · ") || "—"}</td>
                  <td className={cn("text-right font-medium", e.reversesId && "text-red-600")}>
                    {e.reversesId ? "−" : ""}
                    {money(e.amountCents)}
                  </td>
                  <td className="font-mono text-xs">{e.sourceRef ?? "—"}</td>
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
        </Card>
      )}
      {requesting && (
        <RequestRefundModal clientId={detail.client._id} contracts={detail.contracts} onClose={() => setRequesting(false)} />
      )}
      {resolving && <ResolveRefundModal refundCase={resolving} onClose={() => setResolving(null)} />}
      {editingEvent && <EditEventModal eventId={editingEvent} onClose={() => setEditingEvent(null)} />}
      <Card title="Activity" className="lg:col-span-2">
        {detail.activity.length === 0 ? (
          <EmptyState>No activity yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {detail.activity.map((e) => (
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
