"use client";

import { ArrowLeft, CheckCircle2, Pencil, Plus, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import { use, useState, type ReactNode } from "react";
import { RequireCap } from "@/components/RequireCap";
import { ConvertClientModal } from "@/components/sales/ConvertClientModal";
import { LeadFormModal } from "@/components/sales/LeadFormModal";
import { LogActivityModal, MarkLostModal, OpportunityModal } from "@/components/sales/LeadModals";
import { Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay, money } from "@/lib/format";
import {
  ACTIVITY_TYPE,
  BILLING_TYPE,
  CALL_STATUS,
  EVIDENCE,
  FOLLOW_UP_TARGET,
  JOB_AVAILABILITY,
  LEAD_OUTCOME,
  LEAD_SOURCE,
  LEAD_STAGE,
  OPPORTUNITY_KIND,
  PROPOSAL_STATUS,
  STAGE_ORDER,
} from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQueryOrGone, useIsOwner, useSession } from "@/lib/session";
import { DeletedRecord, OwnerDelete } from "@/components/OwnerActions";

export default function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequireCap cap="leads.read">
      <LeadDetail leadId={id as Id<"leads">} />
    </RequireCap>
  );
}

const DAY = 24 * 60 * 60 * 1000;

function LeadDetail({ leadId }: { leadId: Id<"leads"> }) {
  const { can } = useSession();
  const write = can("leads.write");
  const lead = useApiQueryOrGone(api.leads.get, { leadId });
  const reopen = useApiMutation(api.leads.setOpportunityStatus);
  const isOwner = useIsOwner();
  const removeLead = useApiMutation(api.admin.deleteLead);
  const removeActivity = useApiMutation(api.admin.deleteLeadActivity);

  const [modal, setModal] = useState<"edit" | "log" | "opportunity" | "lost" | "convert" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  if (lead === undefined) return <Loading />;
  if (lead === null) return <DeletedRecord what="lead" backHref="/leads" backLabel="Back to all leads" />;

  const converted = lead.outcome === "converted";
  const stageIndex = STAGE_ORDER.indexOf(lead.stage);
  const daysOpen = Math.max(0, Math.floor((Date.now() - lead.leadDate) / DAY));
  const followUps = Object.values(lead.stageFollowUps).reduce((a, b) => a + b, 0);
  const opp = lead.opportunity;
  const value = lead.opportunityValue;

  return (
    <>
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft size={14} /> All leads
      </Link>
      <PageHeader
        title={lead.company ?? lead.clientName}
        subtitle={`${lead.company ? `${lead.clientName} · ` : ""}${lead.profileName} · seller ${lead.ownerName}`}
        screenId={`${lead.code} · PAGE-LEAD-DETAIL-01`}
        actions={
          <>
            <Badge tone={LEAD_OUTCOME.tone(lead.outcome)}>{LEAD_OUTCOME.label(lead.outcome)}</Badge>
            {lead.client ? (
              <Link href={`/clients/${lead.client._id}`}>
                <Badge tone="green">Client {lead.client.code} →</Badge>
              </Link>
            ) : (
              write && (
                <Button
                  onClick={() => setModal("convert")}
                  disabled={lead.outcome !== "won" && !isOwner}
                  title={lead.outcome !== "won" ? (isOwner ? "Owner: converting before Won is logged as an override" : "Set the outcome to Won once the client hires you") : undefined}
                >
                  Convert to client
                </Button>
              )
            )}
            <OwnerDelete
              what={`lead ${lead.code}`}
              impact={{ kind: "lead", id: leadId }}
              onDelete={(why) => removeLead({ leadId, reason: why })}
              variant="secondary"
              size="md"
            />
            {write && (
              <Button variant="primary" onClick={() => setModal("edit")}>
                <Pencil size={14} /> Edit lead
              </Button>
            )}
          </>
        }
      />
      {notice && <p className="mb-4 rounded-lg bg-brand-50 px-4 py-3 text-sm text-brand-900">{notice}</p>}
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Summary label="Lead date" value={formatDay(lead.leadDate)} hint={LEAD_SOURCE.label(lead.source)} />
        <Summary label="Days open" value={`${daysOpen} days`} />
        <Summary label="Conversation stage" value={LEAD_STAGE.label(lead.stage)} hint={`Stage ${stageIndex + 1} of 6`} />
        <Summary label="Follow-ups logged" value={followUps} hint="Across all stages" />
        <Summary label="Next follow-up" value={formatDay(lead.nextFollowUpAt)} hint={lead.nextFollowUpAt ? undefined : "Not planned"} />
        <Summary label="Call" value={CALL_STATUS.label(lead.callStatus)} />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <Card title="Lead & requirement details" className="xl:col-span-2">
          <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-3">
            <Item k="Lead / client name" v={lead.clientName} />
            <Item k="Company" v={lead.company} />
            <Item k="Upwork profile" v={lead.profileName} />
            <Item k="Lead source" v={lead.bid ? `From bid ${lead.bid.code}` : LEAD_SOURCE.label(lead.source)} />
            <Item k="Billing type" v={BILLING_TYPE.label(lead.billingType)} />
            <Item k="Estimated budget" v={money(lead.estimatedBudgetCents)} />
            <Item k="Job title" v={lead.jobTitle} wide />
            <Item k="Job status" v={JOB_AVAILABILITY.label(lead.jobStatus)} />
            <Item k="Upwork job" v={lead.jobUrl ? <ExtLink href={lead.jobUrl}>Open job</ExtLink> : undefined} />
            <Item k="LinkedIn" v={lead.linkedin ? <ExtLink href={lead.linkedin}>Profile</ExtLink> : undefined} />
            <Item k="Website" v={lead.website ? <ExtLink href={lead.website}>Website</ExtLink> : undefined} />
          </dl>
          {lead.notes && <p className="mx-4 mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{lead.notes}</p>}
        </Card>
        <Card title="About the client (Upwork)">
          <dl className="space-y-2 p-4 text-sm">
            <Row k="Location" v={lead.stats.location ?? "—"} />
            <Row k="Hire rate" v={lead.stats.hireRate !== undefined ? `${lead.stats.hireRate}%` : "—"} />
            <Row k="Total spending" v={money(lead.stats.totalSpentCents)} />
            <Row k="Jobs posted" v={lead.stats.jobsPosted ?? "—"} />
            <Row k="Average spending" v={money(lead.stats.avgSpendCents)} />
          </dl>
          <div className="mx-4 mb-4 rounded-lg bg-brand-50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-brand-900">Net Connects spent</span>
              <span className="text-xl font-bold text-brand-800">{lead.bid ? lead.bid.netConnects : "Unknown"}</span>
            </div>
            {lead.bid && (
              <p className="mt-1 text-[11px] text-slate-500">
                {lead.bid.baseConnects} base + {lead.bid.boostedConnects} boost − {lead.bid.refundedConnects} refund − {lead.bid.creditedConnects} credit ·{" "}
                {PROPOSAL_STATUS.label(lead.bid.proposalStatus)}
              </p>
            )}
          </div>
        </Card>
      </div>

      <Card
        title="Commercial opportunity & trial potential"
        className="mb-6"
        actions={
          write && (
            <>
              {opp?.status === "lost" ? (
                <Button
                  size="sm"
                  onClick={() => reopen({ leadId, status: "open" }).catch((e) => setError(errorMessage(e)))}
                >
                  <RotateCcw size={13} /> Reopen
                </Button>
              ) : (
                opp && (
                  <Button size="sm" onClick={() => setModal("lost")}>
                    <XCircle size={13} /> Mark lost
                  </Button>
                )
              )}
              <Button size="sm" variant="primary" onClick={() => setModal("opportunity")}>
                {opp ? <Pencil size={13} /> : <Plus size={13} />} {opp ? "Edit opportunity" : "Add opportunity"}
              </Button>
            </>
          )
        }
      >
        {!opp ? (
          <EmptyState>
            No opportunity recorded yet. Capture the expected post-trial work — price, volume and duration — as potential.
          </EmptyState>
        ) : (
          <div className="grid gap-4 p-4 lg:grid-cols-3">
            <div className="space-y-3 lg:col-span-2">
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={opp.status === "lost" ? "red" : opp.status === "converted" ? "green" : "amber"}>
                  {opp.status === "lost" ? "Lost potential" : opp.status === "converted" ? "Converted" : "Open — not contracted"}
                </Badge>
                <Badge tone={OPPORTUNITY_KIND.tone(opp.kind)}>{OPPORTUNITY_KIND.label(opp.kind)}</Badge>
                <Badge tone={EVIDENCE.tone(opp.evidence)}>Evidence: {EVIDENCE.label(opp.evidence)}</Badge>
                <Badge>v{opp.version}</Badge>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                {opp.kind === "one_time" ? (
                  <Item k="One-time value" v={money(opp.oneTimeValueCents)} />
                ) : (
                  <Item k={opp.kind === "bulk" ? "Price per deliverable" : "Price per video"} v={money(opp.unitPriceCents)} />
                )}
                {opp.kind === "monthly" && <Item k="Volume" v={`${opp.quantityPerMonth} / month`} />}
                {opp.kind === "monthly" && <Item k="Expected months" v={opp.months ? `${opp.months} months` : "Unknown"} />}
                {opp.kind === "bulk" && <Item k="Intended quantity" v={opp.bulkQuantity} />}
                <Item k="Expected start" v={formatDay(opp.expectedStartAt)} />
              </dl>
              {opp.lostReason && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">Lost: {opp.lostReason}</p>}
              {opp.notes && <p className="text-sm text-slate-600">{opp.notes}</p>}
              <p className="text-xs text-slate-500">
                Last updated {formatDateTime(opp.updatedAt)} by {lead.opportunityUpdatedBy ?? "—"}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-amber-800">Potential — not revenue</div>
              <div className="mt-2 text-2xl font-bold text-amber-900">
                {value?.horizonPotentialCents !== undefined ? money(value.horizonPotentialCents) : "Unknown"}
              </div>
              {value?.monthlyPotentialCents !== undefined && (
                <div className="text-sm text-amber-900">{money(value.monthlyPotentialCents)} potential / month</div>
              )}
              <p className="mt-2 text-xs text-amber-800">
                Never reported as earned, contracted backlog or cash. If the trial fails it's frozen as Lost Potential.
              </p>
            </div>
          </div>
        )}
        {lead.versions.length > 0 && (
          <details className="border-t border-slate-100 px-4 py-3 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-slate-500">Version history ({lead.versions.length})</summary>
            <table className="data-table mt-2">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Why</th>
                  <th>Monthly</th>
                  <th>Total</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {lead.versions.map((v) => (
                  <tr key={v._id}>
                    <td>v{v.version}</td>
                    <td>{v.reason.replace("_", " ")}</td>
                    <td>{money(v.monthlyPotentialCents)}</td>
                    <td>{money(v.horizonPotentialCents)}</td>
                    <td className="text-slate-500">{formatDateTime(v.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </Card>

      <Card title="Conversation timeline — six stages" className="mb-6">
        <div className="overflow-x-auto p-4">
          <ol className="flex min-w-[640px] items-start">
            {LEAD_STAGE.list.map((s, i) => {
              const count = lead.stageFollowUps[s.value] ?? 0;
              const done = i < stageIndex || (s.value === "closed" && lead.stage === "closed");
              const current = i === stageIndex && s.value !== "closed";
              return (
                <li key={s.value} className="relative flex flex-1 flex-col items-center text-center">
                  {i > 0 && (
                    <span className={cn("absolute left-0 right-1/2 top-3 h-0.5", i <= stageIndex ? "bg-brand-600" : "bg-slate-200")} />
                  )}
                  {i < LEAD_STAGE.list.length - 1 && (
                    <span className={cn("absolute left-1/2 right-0 top-3 h-0.5", i < stageIndex ? "bg-brand-600" : "bg-slate-200")} />
                  )}
                  <span
                    className={cn(
                      "relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 bg-white",
                      done && "border-brand-600 bg-brand-600 text-white",
                      current && "border-brand-600 ring-4 ring-brand-100",
                      !done && !current && "border-slate-300",
                    )}
                  >
                    {done && <CheckCircle2 size={14} />}
                  </span>
                  <span className={cn("mt-2 text-xs font-medium", current ? "text-brand-800" : "text-slate-600")}>{s.label}</span>
                  <span
                    className={cn(
                      "mt-1 rounded-full px-2 text-[11px]",
                      count >= FOLLOW_UP_TARGET ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-500",
                    )}
                  >
                    {count}/{FOLLOW_UP_TARGET}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="mt-4 text-xs text-slate-500">
            The {FOLLOW_UP_TARGET} per stage is a follow-up target, not a limit. Outcome ({LEAD_OUTCOME.label(lead.outcome)}) is tracked separately from the stage.
          </p>
        </div>
      </Card>

      <Card
        title="Lead activity & follow-ups"
        actions={
          write &&
          !converted && (
            <Button size="sm" variant="primary" onClick={() => setModal("log")}>
              <Plus size={13} /> Log activity
            </Button>
          )
        }
      >
        {lead.activities.length === 0 ? (
          <EmptyState>No activity yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lead.activities.map((a) => (
              <li key={a._id} className="flex gap-4 px-4 py-3">
                <div className="w-28 shrink-0 text-xs text-slate-500">{formatDateTime(a.at)}</div>
                <div className="w-32 shrink-0">
                  <Badge tone={LEAD_STAGE.tone(a.stage)}>{LEAD_STAGE.label(a.stage)}</Badge>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-slate-800">
                    <span className={cn("mr-2 text-xs font-semibold", a.type === "system" ? "text-slate-400" : "text-brand-700")}>
                      {ACTIVITY_TYPE.label(a.type)}
                    </span>
                    {a.summary}
                  </div>
                  {a.details && <p className="mt-0.5 text-sm text-slate-500">{a.details}</p>}
                </div>
                <div className="shrink-0 text-xs text-slate-500">{a.byName}</div>
                {isOwner && (
                  <OwnerDelete
                    what="this activity"
                    label=""
                    askReason={false}
                    description={<>This removes “{a.summary}” from the lead&apos;s timeline.</>}
                    onDelete={() => removeActivity({ activityId: a._id })}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {modal === "edit" && <LeadFormModal leadId={leadId} onClose={() => setModal(null)} onConvert={() => setModal("convert")} />}
      {modal === "log" && (
        <LogActivityModal leadId={leadId} currentStage={lead.stage} currentNext={lead.nextFollowUpAt} onClose={() => setModal(null)} />
      )}
      {modal === "opportunity" && <OpportunityModal leadId={leadId} current={opp} onClose={() => setModal(null)} />}
      {modal === "lost" && <MarkLostModal leadId={leadId} onClose={() => setModal(null)} />}
      {modal === "convert" && (
        <ConvertClientModal
          leadId={leadId}
          onClose={() => setModal(null)}
          onDone={(r) => setNotice(`Converted: client ${r.clientCode} with contract ${r.contractCode}. Open it from Clients.`)}
        />
      )}
    </>
  );
}

function Summary({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-0.5 font-semibold text-brand-800">{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

function Item({ k, v, wide }: { k: string; v: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs text-slate-500">{k}</dt>
      <dd className="font-medium text-slate-800">{v === undefined || v === null || v === "" ? "—" : v}</dd>
    </div>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-slate-500">{k}</dt>
      <dd className="font-medium text-slate-800">{v}</dd>
    </div>
  );
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
      {children}
    </a>
  );
}

