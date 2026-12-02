"use client";

import { ArrowLeft, ExternalLink, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { use, useState, type ReactNode } from "react";
import {
  CancelMilestoneModal,
  ClientProfileModal,
  ContractModal,
  EndContractModal,
  HourlyWeekModal,
  MilestoneModal,
  TrialOutcomeModal,
  type ClientDetail,
  type ContractRow,
  type MilestoneRow,
} from "@/components/delivery/ClientModals";
import { ProjectFormModal } from "@/components/delivery/ProjectModals";
import { RequestRefundModal, ResolveRefundModal } from "@/components/finance/FinanceModals";
import { RequireCap } from "@/components/RequireCap";
import { useTiming } from "@/components/sales/shared";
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
  REFUND_STATUS,
  PROJECT_STAGE,
  READINESS,
  RELATIONSHIP,
  RELIABILITY,
  TRIAL_OUTCOME,
} from "@/lib/labels";
import { useApiQuery, useSession } from "@/lib/session";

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
  const detail = useApiQuery(api.clients.get, { clientId });
  const [tab, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);
  const [addingContract, setAddingContract] = useState(false);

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
        <Stat label="Released (verified)" value={money(detail.releasedCents)} hint="Gross, from the Upwork ledger" />
      </div>

      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ["overview", "Overview"],
            ["contracts", `Contracts & billing (${detail.contracts.length})`],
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

type ContractAction =
  | { kind: "edit" | "end" | "trial" | "milestone" | "week" | "project"; contract: ContractRow }
  | { kind: "editMilestone" | "cancelMilestone"; contract: ContractRow; milestone: MilestoneRow };

function Contracts({ detail }: { detail: ClientDetail }) {
  const timing = useTiming();
  const { can } = useSession();
  const [action, setAction] = useState<ContractAction | null>(null);
  const close = () => setAction(null);
  const canProjects = can("projects.write");

  if (detail.contracts.length === 0) return <EmptyState>No contracts.</EmptyState>;
  return (
    <div className="space-y-4">
      {detail.contracts.map((k) => {
        const ended = k.status === "ended";
        const isTrial = k.engagement !== "actual_contract";
        return (
          <Card
            key={k._id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {k.code} — {k.title}
                <Badge tone={CONTRACT_STATUS.tone(k.status)}>{CONTRACT_STATUS.label(k.status)}</Badge>
                {isTrial && k.trialOutcome && <Badge tone={TRIAL_OUTCOME.tone(k.trialOutcome)}>{TRIAL_OUTCOME.label(k.trialOutcome)}</Badge>}
              </span>
            }
            actions={
              !ended && (
                <>
                  {detail.canWrite && isTrial && k.trialOutcome === "pending" && (
                    <Button size="sm" onClick={() => setAction({ kind: "trial", contract: k })}>
                      Trial outcome
                    </Button>
                  )}
                  {detail.canWrite && (
                    <Button size="sm" onClick={() => setAction({ kind: "edit", contract: k })}>
                      Edit
                    </Button>
                  )}
                  {detail.canWrite && (
                    <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setAction({ kind: "end", contract: k })}>
                      End contract
                    </Button>
                  )}
                </>
              )
            }
          >
            <div className="grid gap-4 p-4 md:grid-cols-4">
              <div className="text-sm">
                <div className="text-xs text-slate-500">Type</div>
                <div className="font-medium">
                  {ENGAGEMENT.label(k.engagement)} · {CONTRACT_BILLING.label(k.billing)}
                </div>
                <div className="text-xs text-slate-500">{RELATIONSHIP.label(k.relationship)}</div>
              </div>
              <div className="text-sm">
                <div className="text-xs text-slate-500">{k.billing === "fixed" ? "Agreed value" : "Hourly rate"}</div>
                <div className="font-medium">{k.billing === "fixed" ? money(k.agreedValueCents) : `${money(k.hourlyRateCents)}/h`}</div>
                <div className="text-xs text-slate-500">
                  {formatDay(k.startAt)} → {k.deadlineAt ? formatDay(k.deadlineAt) : "open"}
                </div>
              </div>
              <div className="text-sm">
                <div className="text-xs text-slate-500">Expected this month</div>
                <div className="font-medium">{money(k.forecast.expectedThisMonthCents)}</div>
                <div className="text-xs text-slate-500">
                  {k.forecast.source === "manual" ? "Manual estimate — no plan yet" : k.forecast.source === "ended" ? "Contract ended" : k.forecast.source === "none" ? "Nothing planned" : "From the billing plan"}
                </div>
              </div>
              <div className="text-sm">
                <div className="text-xs text-slate-500">At risk</div>
                <div className={cn("font-medium", k.forecast.atRiskCents > 0 && "text-red-600")}>{money(k.forecast.atRiskCents)}</div>
                {k.upworkContractUrl && (
                  <a href={k.upworkContractUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline">
                    Upwork contract <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </div>

            {ended && (
              <p className="mx-4 mb-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Ended {formatDay(k.endedAt)} ({k.endKind}): {k.endReason}. Remaining plans were cancelled; earned money is unaffected.
              </p>
            )}
            {k.forecast.overPlanned && (
              <p className="mx-4 mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                Planned milestones ({money(k.forecast.plannedTotalCents)}) exceed the agreed value ({money(k.agreedValueCents)}).
              </p>
            )}
            {k.forecast.staleCount > 0 && (
              <p className="mx-4 mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                {k.forecast.staleCount} milestone forecast(s) haven't been updated in {timing.staleDays} days.
              </p>
            )}

            {k.billing === "fixed" ? (
              <MilestoneTable contract={k} detail={detail} onAction={setAction} />
            ) : (
              <WeekTable contract={k} detail={detail} onAction={setAction} />
            )}

            {!ended && canProjects && (
              <div className="border-t border-slate-100 px-4 py-2">
                <Button size="sm" variant="ghost" onClick={() => setAction({ kind: "project", contract: k })}>
                  <Plus size={13} /> New project under this contract
                </Button>
              </div>
            )}
          </Card>
        );
      })}

      {action?.kind === "edit" && <ContractModal clientId={detail.client._id} contract={action.contract} onClose={close} />}
      {action?.kind === "end" && <EndContractModal contract={action.contract} onClose={close} />}
      {action?.kind === "trial" && <TrialOutcomeModal contract={action.contract} onClose={close} />}
      {action?.kind === "milestone" && <MilestoneModal contract={action.contract} projects={detail.projects} onClose={close} />}
      {action?.kind === "editMilestone" && (
        <MilestoneModal contract={action.contract} milestone={action.milestone} projects={detail.projects} onClose={close} />
      )}
      {action?.kind === "cancelMilestone" && <CancelMilestoneModal milestone={action.milestone} onClose={close} />}
      {action?.kind === "week" && <HourlyWeekModal contract={action.contract} onClose={close} />}
      {action?.kind === "project" && <ProjectFormModal defaultContractId={action.contract._id} onClose={close} />}
    </div>
  );
}

function MilestoneTable({ contract, detail, onAction }: { contract: ContractRow; detail: ClientDetail; onAction: (a: ContractAction) => void }) {
  const ended = contract.status === "ended";
  return (
    <div className="border-t border-slate-100">
      <div className="flex items-center justify-between px-4 py-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Milestone plan</h3>
        {!ended && detail.canPlan && (
          <Button size="sm" onClick={() => onAction({ kind: "milestone", contract })}>
            <Plus size={13} /> Plan milestone
          </Button>
        )}
      </div>
      {contract.milestones.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-slate-500">No milestones planned yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Milestone</th>
              <th className="text-right">Amount</th>
              <th>Readiness</th>
              <th>PM submit date</th>
              <th>Expected available</th>
              <th>Reliability</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contract.milestones.map((m) => (
              <tr key={m._id} className={cn(!!m.cancelledAt && "opacity-60")}>
                <td>
                  <div className={cn("font-medium", !!m.cancelledAt && "line-through")}>{m.title}</div>
                  <div className="text-xs text-slate-500">
                    {m.code}
                    {m.cancelReason && ` · ${m.cancelReason}`}
                  </div>
                </td>
                <td className="text-right font-medium">{money(m.amountCents)}</td>
                <td>
                  <Badge tone={READINESS.tone(m.readiness)}>{READINESS.label(m.readiness)}</Badge>
                </td>
                <td>{formatDay(m.pmTargetSubmitAt)}</td>
                <td>{formatDay(m.expectedAvailableAt)}</td>
                <td>
                  <Badge tone={RELIABILITY.tone(m.reliability)}>{RELIABILITY.label(m.reliability)}</Badge>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {m.reason}
                    {m.stale && " · stale"}
                  </div>
                </td>
                <td className="whitespace-nowrap text-right">
                  {!ended && !m.cancelledAt && detail.canPlan && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => onAction({ kind: "editMilestone", contract, milestone: m })}>
                        Update
                      </Button>
                      <Button size="sm" variant="ghost" className="text-red-600" onClick={() => onAction({ kind: "cancelMilestone", contract, milestone: m })}>
                        Cancel
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function WeekTable({ contract, detail, onAction }: { contract: ContractRow; detail: ClientDetail; onAction: (a: ContractAction) => void }) {
  return (
    <div className="border-t border-slate-100">
      <div className="flex items-center justify-between px-4 py-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Hourly weeks (Mon–Sun UTC)</h3>
        {contract.status !== "ended" && detail.canPlan && (
          <Button size="sm" onClick={() => onAction({ kind: "week", contract })}>
            <Plus size={13} /> Log week
          </Button>
        )}
      </div>
      {contract.weeks.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-slate-500">No hours logged yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Week of</th>
              <th className="text-right">Hours</th>
              <th className="text-right">Amount</th>
              <th>Expected available</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {contract.weeks.map((w) => (
              <tr key={w._id}>
                <td>{formatDay(w.weekStart)}</td>
                <td className="text-right">{(w.minutes / 60).toFixed(2)}</td>
                <td className="text-right font-medium">{money(w.amountCents)}</td>
                <td>{formatDay(w.expectedAvailableAt)}</td>
                <td className="text-xs text-slate-500">{w.notes ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Activity({ detail }: { detail: ClientDetail }) {
  const fin = useApiQuery(api.finance.clientFinance, { clientId: detail.client._id });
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
                {fin.canResolveRefund && r.status === "requested" && (
                  <Button size="sm" variant="ghost" className="mt-1" onClick={() => setResolving(r)}>
                    Resolve
                  </Button>
                )}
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
