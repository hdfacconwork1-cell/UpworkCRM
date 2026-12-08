"use client";

import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { centsToInput, dayToMs, money, msToDay, parseMoney, todayIso } from "@/lib/format";
import { CLIENT_STATUS, ENGAGEMENT, READINESS, RELATIONSHIP } from "@/lib/labels";
import { errorMessage, useApiMutation, useIsOwner } from "@/lib/session";
import { OwnerOverrideNote } from "../OwnerActions";
import { FormSection, Segmented, Select, useTeam, useTiming } from "../sales/shared";
import { Button, ErrorText, Field, Modal } from "../ui";

export type ClientDetail = FunctionReturnType<typeof api.clients.get>;
export type ContractRow = ClientDetail["contracts"][number];
export type MilestoneRow = ContractRow["milestones"][number];

type ClientStatus = (typeof CLIENT_STATUS.list)[number]["value"];
type Engagement = (typeof ENGAGEMENT.list)[number]["value"];
type Relationship = (typeof RELATIONSHIP.list)[number]["value"];
type Readiness = (typeof READINESS.list)[number]["value"];

function useSubmit() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, onDone: () => void) => {
    setError("");
    setBusy(true);
    try {
      await fn();
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return { error, setError, busy, run };
}

function Footer({ onClose, onSave, busy, label = "Save", danger }: { onClose: () => void; onSave: () => void; busy: boolean; label?: string; danger?: boolean }) {
  return (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant={danger ? "danger" : "primary"} onClick={onSave} disabled={busy}>
        {label}
      </Button>
    </>
  );
}

// ── Client profile & contact ───────────────────────────────────────────────

const CONTACT_FIELDS = [
  ["email", "Email"],
  ["phone", "Phone"],
  ["whatsapp", "WhatsApp"],
  ["timezone", "Time zone"],
  ["linkedin", "LinkedIn URL"],
  ["website", "Website"],
  ["youtube", "YouTube channel"],
  ["preferredChannel", "Preferred channel"],
] as const;

export function ClientProfileModal({ detail, onClose }: { detail: ClientDetail; onClose: () => void }) {
  const save = useApiMutation(api.clients.updateProfile);
  const team = useTeam();
  const c = detail.client;
  const [name, setName] = useState(c.name);
  const [company, setCompany] = useState(c.company ?? "");
  const [status, setStatus] = useState<ClientStatus>(c.status);
  const [pmId, setPmId] = useState<string>(c.pmId ?? "");
  const [contact, setContact] = useState<Record<string, string>>({ ...(c.contact ?? {}) });
  const [notes, setNotes] = useState(c.notes ?? "");
  const isOwner = useIsOwner();
  const [sellerId, setSellerId] = useState<string>(c.sellerId);
  const [firstAt, setFirstAt] = useState(msToDay(c.firstEngagementAt));
  const s = useSubmit();
  const pms = team.filter((u) => (u.status === "active" && u.roles.includes("pm")) || u._id === c.pmId);
  const sellers = team.filter((u) => u.roles.includes("bidder") || u.roles.includes("owner") || u.roles.includes("buh") || u._id === c.sellerId);

  return (
    <Modal
      open
      width="max-w-3xl"
      title={`Edit client — ${c.code}`}
      onClose={onClose}
      footer={
        <Footer
          onClose={onClose}
          busy={s.busy}
          onSave={() =>
            s.run(
              () =>
                save({
                  clientId: c._id,
                  name,
                  company,
                  status,
                  pmId: (pmId || undefined) as Id<"users"> | undefined,
                  contact,
                  notes,
                  ...(isOwner ? { sellerId: sellerId as Id<"users">, firstEngagementAt: dayToMs(firstAt) } : {}),
                }),
              onClose,
            )
          }
        />
      }
    >
      <FormSection title="Client">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Client name" required>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Company">
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} />
          </Field>
          <Field label="Status" hint="Ending a contract never changes this while another contract is running.">
            <Select value={status} onChange={setStatus} options={CLIENT_STATUS.list} />
          </Field>
          <Field label="Account PM">
            <Select value={pmId} onChange={setPmId} placeholder="Not assigned" options={pms.map((u) => ({ value: u._id as string, label: u.name }))} />
          </Field>
          {isOwner && (
            <>
              <Field label="Seller credit" hint="Owner only. Reports and targets follow it.">
                <Select value={sellerId} onChange={setSellerId} options={sellers.map((u) => ({ value: u._id as string, label: u.name }))} />
              </Field>
              <Field label="First engagement" hint="Owner only.">
                <input type="date" className="input" value={firstAt} onChange={(e) => setFirstAt(e.target.value)} />
              </Field>
            </>
          )}
        </div>
      </FormSection>
      <FormSection title="Contact & channels">
        <div className="grid gap-4 md:grid-cols-2">
          {CONTACT_FIELDS.map(([key, label]) => (
            <Field key={key} label={label}>
              <input className="input" value={contact[key] ?? ""} onChange={(e) => setContact({ ...contact, [key]: e.target.value })} />
            </Field>
          ))}
        </div>
      </FormSection>
      <Field label="Internal notes">
        <textarea className="input min-h-[60px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Contract add / edit ────────────────────────────────────────────────────


/** The contract fields the add/edit form needs (works for client and contract pages). */
export type ContractLike = {
  _id: Id<"contracts">;
  code: string;
  title: string;
  engagement: Engagement;
  billing: "fixed" | "hourly";
  relationship: Relationship;
  agreedValueCents?: number;
  hourlyRateCents?: number;
  expectedThisMonthCents?: number;
  startAt: number;
  deadlineAt?: number;
  scope?: string;
  upworkContractUrl?: string;
  ownerId?: Id<"users">;
  weeklyLimitMinutes?: number;
};

const hoursToMinutes = (s: string) => {
  if (!s.trim()) return undefined;
  const h = Number(s);
  return Number.isFinite(h) && h > 0 ? Math.round(h * 60) : null;
};

// Compact on purpose: milestones and timesheets are managed on Contract Details.
export function ContractModal({
  clientId,
  contract,
  hasBillingItems,
  onClose,
}: {
  clientId: Id<"clients">;
  contract?: ContractLike;
  hasBillingItems?: boolean; // hourly with hours logged: rate changes go through "Change rate"
  onClose: () => void;
}) {
  const add = useApiMutation(api.clients.addContract);
  const update = useApiMutation(api.clients.updateContract);
  const team = useTeam();
  const [billing, setBilling] = useState<"fixed" | "hourly">(contract?.billing ?? "fixed");
  const [title, setTitle] = useState(contract?.title ?? "");
  const [engagement, setEngagement] = useState<Engagement>(contract?.engagement ?? "actual_contract");
  const [relationship, setRelationship] = useState<Relationship>(contract?.relationship ?? "one_time");
  const [agreed, setAgreed] = useState(centsToInput(contract?.agreedValueCents));
  const [hourly, setHourly] = useState(centsToInput(contract?.hourlyRateCents));
  const [limit, setLimit] = useState(contract?.weeklyLimitMinutes ? String(contract.weeklyLimitMinutes / 60) : "");
  const [expected, setExpected] = useState(centsToInput(contract?.expectedThisMonthCents));
  const [start, setStart] = useState(contract ? msToDay(contract.startAt) : todayIso());
  const [deadline, setDeadline] = useState(msToDay(contract?.deadlineAt));
  const [scope, setScope] = useState(contract?.scope ?? "");
  const [url, setUrl] = useState(contract?.upworkContractUrl ?? "");
  const [ownerId, setOwnerId] = useState<string>(contract?.ownerId ?? "");
  const [reason, setReason] = useState("");
  const s = useSubmit();
  const free = engagement === "free_trial";
  const isOwner = useIsOwner();
  // The Owner edits the base rate directly; unbilled weeks are re-priced.
  const rateLocked = Boolean(contract && contract.billing === "hourly" && hasBillingItems) && !isOwner;

  const save = () => {
    const agreedValueCents = parseMoney(agreed);
    const hourlyRateCents = parseMoney(hourly);
    const expectedThisMonthCents = parseMoney(expected);
    const weeklyLimitMinutes = hoursToMinutes(limit);
    if (agreedValueCents === null || hourlyRateCents === null || expectedThisMonthCents === null) return s.setError("Check the dollar amounts.");
    if (weeklyLimitMinutes === null) return s.setError("Enter the weekly limit in hours, or leave it blank.");
    const startAt = dayToMs(start);
    if (!startAt) return s.setError("Enter the start date.");
    const fields = {
      title,
      engagement,
      billing,
      relationship,
      agreedValueCents: billing === "fixed" ? agreedValueCents : undefined,
      hourlyRateCents: billing === "hourly" ? hourlyRateCents : undefined,
      weeklyLimitMinutes: billing === "hourly" ? weeklyLimitMinutes : undefined,
      expectedThisMonthCents,
      startAt,
      deadlineAt: dayToMs(deadline),
      scope,
      upworkContractUrl: url,
      ownerId: (ownerId || undefined) as Id<"users"> | undefined,
    };
    s.run(() => (contract ? update({ contractId: contract._id, reason: reason || undefined, ...fields }) : add({ clientId, ...fields })), onClose);
  };

  const staff = team.filter((u) => u.status === "active" && u.roles.some((r) => r === "owner" || r === "buh" || r === "pm" || r === "bidder"));

  return (
    <Modal
      open
      width="max-w-2xl"
      title={contract ? `Edit contract — ${contract.code}` : "Add contract"}
      onClose={onClose}
      footer={<Footer onClose={onClose} onSave={save} busy={s.busy} label={contract ? "Save changes" : "Add contract"} />}
    >
      <FormSection title="Contract">
        <Field label="Upwork contract type" required hint={contract ? (isOwner ? "Owner: can change even with milestones or hours." : "Locked once milestones or hours exist.") : "Upwork has exactly two: fixed price or hourly."}>
          <Segmented
            value={billing}
            onChange={setBilling}
            options={[
              { value: "fixed", label: "Fixed price" },
              { value: "hourly", label: "Hourly" },
            ]}
          />
        </Field>
        <Field label="Contract title" required>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Engagement" required>
            <Segmented value={engagement} onChange={setEngagement} options={ENGAGEMENT.list} />
          </Field>
          <Field label="Relationship" hint="Describes the relationship, not the Upwork type.">
            <Segmented value={relationship} onChange={setRelationship} options={RELATIONSHIP.list} />
          </Field>
        </div>
      </FormSection>
      <FormSection title={billing === "fixed" ? "Fixed-price terms" : "Hourly terms"} hint={free ? "A free trial has no commercial value" : "Forecasts only — never earnings"}>
        <div className="grid gap-4 md:grid-cols-3">
          {billing === "fixed" ? (
            <Field label="Agreed value (USD)" required={!free} hint="Milestones are added on Contract Details.">
              <input className="input" disabled={free} value={free ? "0" : agreed} onChange={(e) => setAgreed(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label="Hourly rate (USD)" required={!free} hint={rateLocked ? "Hours exist: use “Change rate” with an effective date." : undefined}>
                <input className="input" disabled={free || rateLocked} value={free ? "0" : hourly} onChange={(e) => setHourly(e.target.value)} />
              </Field>
              <Field label="Weekly limit (hours)" hint="Optional cap; hours above it aren't billed.">
                <input className="input" disabled={rateLocked} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="e.g. 20" />
              </Field>
            </>
          )}
          <Field label="Start date" required>
            <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Expected completion">
            <input type="date" className="input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
          <Field label="Responsible" hint="Defaults to the account PM.">
            <Select value={ownerId} onChange={setOwnerId} placeholder="Account PM" options={staff.map((u) => ({ value: u._id as string, label: u.name }))} />
          </Field>
          <Field label="Manual estimate this month" hint="Only until milestones or hours exist.">
            <input className="input" disabled={free} value={free ? "0" : expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
        </div>
        <Field label="Upwork contract link">
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.upwork.com/…" />
        </Field>
        <Field label="Scope / description">
          <textarea className="input min-h-[60px]" value={scope} onChange={(e) => setScope(e.target.value)} />
        </Field>
      </FormSection>
      {contract && (
        <Field label="Reason for change" hint={isOwner ? "Optional for the Owner; recorded in the activity log." : "Required when the value, rate, type or dates change."}>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      {contract && isOwner && <OwnerOverrideNote>Owner: closed contracts, billing type and rates with logged hours can all be edited here. Edits past a lock are logged as an override.</OwnerOverrideNote>}
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Pause / resume ────────────────────────────────────────────────────────

export function PauseContractModal({ contract, onClose }: { contract: { _id: Id<"contracts">; code: string; status: string }; onClose: () => void }) {
  const pause = useApiMutation(api.contracts.pause);
  const resume = useApiMutation(api.contracts.resume);
  const resuming = contract.status === "paused";
  const [text, setText] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`${resuming ? "Resume" : "Pause"} contract — ${contract.code}`}
      onClose={onClose}
      footer={
        <Footer
          label={resuming ? "Resume" : "Pause"}
          onClose={onClose}
          busy={s.busy}
          onSave={() => s.run(() => (resuming ? resume({ contractId: contract._id, note: text }) : pause({ contractId: contract._id, reason: text })), onClose)}
        />
      }
    >
      <Field label={resuming ? "Note" : "Reason"} required={!resuming}>
        <textarea className="input min-h-[60px]" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        {resuming
          ? "Planned work is forecast again from today."
          : "While paused, unsubmitted milestones count as at risk and new hours can't be logged. Submitted work and logged weeks are still receivable."}{" "}
        This records the status in the CRM only; it doesn&apos;t change the contract on Upwork.
      </p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Hourly rate change ────────────────────────────────────────────────────

export function RateChangeModal({
  contract,
  current,
  onClose,
}: {
  contract: { _id: Id<"contracts">; code: string };
  current?: { rateCents: number; limitMinutes?: number };
  onClose: () => void;
}) {
  const change = useApiMutation(api.contracts.changeRate);
  const [rate, setRate] = useState(centsToInput(current?.rateCents));
  const [limit, setLimit] = useState(current?.limitMinutes ? String(current.limitMinutes / 60) : "");
  const [from, setFrom] = useState(todayIso());
  const [reason, setReason] = useState("");
  const s = useSubmit();
  const save = () => {
    const rateCents = parseMoney(rate);
    const weeklyLimitMinutes = hoursToMinutes(limit);
    const effectiveFrom = dayToMs(from);
    if (!rateCents) return s.setError("Enter the new hourly rate.");
    if (weeklyLimitMinutes === null) return s.setError("Enter the weekly limit in hours, or leave it blank.");
    if (!effectiveFrom) return s.setError("Choose when it starts.");
    s.run(() => change({ contractId: contract._id, rateCents, weeklyLimitMinutes, effectiveFrom, reason }), onClose);
  };
  return (
    <Modal open title={`Change rate — ${contract.code}`} onClose={onClose} footer={<Footer label="Save change" onClose={onClose} busy={s.busy} onSave={save} />}>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="New rate (USD/h)" required>
          <input className="input" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <Field label="Weekly limit (hours)">
          <input className="input" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="No limit" />
        </Field>
        <Field label="Effective from" required hint="Starts on that week's Monday.">
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
      </div>
      <Field label="Reason" required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="text-xs text-slate-500">Unbilled weeks from that date are re-priced. Weeks already billed on Upwork keep the rate they were billed at.</p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Complete / end contract ────────────────────────────────────────────────

export function EndContractModal({
  contract,
  preview,
  onClose,
}: {
  contract: { _id: Id<"contracts">; code: string; startAt: number };
  preview: { cancelCount: number; cancelCents: number; unsettled: string[]; hasOpportunity: boolean };
  onClose: () => void;
}) {
  const end = useApiMutation(api.clients.endContract);
  const [endKind, setEndKind] = useState<"completed" | "terminated">("completed");
  const [closedOn, setClosedOn] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [delivered, setDelivered] = useState("");
  const [cancelled, setCancelled] = useState("");
  const [unsettledNote, setUnsettledNote] = useState("");
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [internal, setInternal] = useState("");
  const [opportunity, setOpportunity] = useState<"unchanged" | "at_risk" | "lost">("unchanged");
  const [keepClientActive, setKeepClientActive] = useState(false);
  const s = useSubmit();
  const save = () => {
    const closedAt = dayToMs(closedOn);
    if (!closedAt) return s.setError("Enter the closure date.");
    s.run(
      () =>
        end({
          contractId: contract._id,
          endKind,
          reason,
          closedAt,
          deliveredScope: delivered,
          cancelledScope: cancelled,
          unsettledNote,
          clientRating: rating || undefined,
          clientFeedback: feedback,
          internalNotes: internal,
          opportunity,
          keepClientActive,
        }),
      onClose,
    );
  };
  return (
    <Modal
      open
      width="max-w-2xl"
      title={`Complete / end contract — ${contract.code}`}
      onClose={onClose}
      footer={<Footer danger={endKind === "terminated"} label={endKind === "completed" ? "Complete contract" : "End contract"} onClose={onClose} busy={s.busy} onSave={save} />}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Outcome">
          <Segmented
            value={endKind}
            onChange={setEndKind}
            options={[
              { value: "completed", label: "Completed" },
              { value: "terminated", label: "Ended early / cancelled" },
            ]}
          />
        </Field>
        <Field label="Closure date" required>
          <input type="date" className="input" min={msToDay(contract.startAt)} max={todayIso()} value={closedOn} onChange={(e) => setClosedOn(e.target.value)} />
        </Field>
      </div>
      <Field label="Reason" required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client paused their channel after 2 videos" />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Delivered / completed scope">
          <textarea className="input min-h-[60px]" value={delivered} onChange={(e) => setDelivered(e.target.value)} />
        </Field>
        <Field label="Cancelled future scope">
          <textarea className="input min-h-[60px]" value={cancelled} onChange={(e) => setCancelled(e.target.value)} />
        </Field>
      </div>
      <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        <p>
          {preview.cancelCount
            ? `${preview.cancelCount} unperformed milestone(s) worth ${money(preview.cancelCents)} stop being forecast. `
            : "No unperformed milestones to cancel. "}
          Submitted or approved work stays receivable; earned money and ledger events are never erased.
        </p>
        {preview.unsettled.length > 0 && (
          <ul className="mt-1.5 list-disc pl-4">
            {preview.unsettled.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        )}
      </div>
      <Field label="Unsettled billing note" hint="Anything Finance still has to confirm or refund.">
        <input className="input" value={unsettledNote} onChange={(e) => setUnsettledNote(e.target.value)} />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Client rating (optional)">
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`${n} star${n > 1 ? "s" : ""}`}
                onClick={() => setRating(rating === n ? 0 : n)}
                className={n <= rating ? "text-2xl text-amber-500" : "text-2xl text-slate-300 hover:text-slate-400"}
              >
                ★
              </button>
            ))}
          </div>
        </Field>
        {preview.hasOpportunity && (
          <Field label="Remaining client opportunity" hint="Potential only — never an accounting loss.">
            <Segmented
              value={opportunity}
              onChange={setOpportunity}
              options={[
                { value: "unchanged", label: "Unchanged" },
                { value: "at_risk", label: "At risk" },
                { value: "lost", label: "Lost" },
              ]}
            />
          </Field>
        )}
      </div>
      <Field label="Client feedback (optional)">
        <textarea className="input min-h-[50px]" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      </Field>
      <Field label="Internal notes">
        <textarea className="input min-h-[50px]" value={internal} onChange={(e) => setInternal(e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={keepClientActive} onChange={(e) => setKeepClientActive(e.target.checked)} />
        Keep the client active even if no other contract is open
      </label>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Trial outcome ──────────────────────────────────────────────────────────

export function TrialOutcomeModal({ contract, onClose }: { contract: { _id: Id<"contracts">; code: string }; onClose: () => void }) {
  const set = useApiMutation(api.clients.setTrialOutcome);
  const [outcome, setOutcome] = useState<"approved" | "rejected">("approved");
  const [note, setNote] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Trial outcome — ${contract.code}`}
      onClose={onClose}
      footer={
        <Footer
          onClose={onClose}
          busy={s.busy}
          danger={outcome === "rejected"}
          label="Record outcome"
          onSave={() => s.run(() => set({ contractId: contract._id, outcome, note }), onClose)}
        />
      }
    >
      <Field label="Outcome">
        <Segmented
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: "approved", label: "Approved" },
            { value: "rejected", label: "Rejected" },
          ]}
        />
      </Field>
      <Field label="Note">
        <textarea className="input min-h-[60px]" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        {outcome === "approved"
          ? "The client becomes active. Add the actual contract next with “Add contract”."
          : "The trial ends and the lead's post-trial opportunity is marked Lost Potential. That is not a financial loss."}
      </p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Milestones ─────────────────────────────────────────────────────────────

export type MilestoneLike = {
  _id: Id<"milestones">;
  code: string;
  title: string;
  amountCents: number;
  readiness: Readiness;
  pmTargetSubmitAt?: number;
  projectId?: Id<"projects">;
  notes?: string;
  scope?: string;
  plannedStartAt?: number;
};

export function MilestoneModal({
  contract,
  plannedOthersCents,
  milestone,
  projects,
  onClose,
}: {
  contract: { _id: Id<"contracts">; code: string; agreedValueCents?: number };
  plannedOthersCents: number; // other live milestones, for the over-plan warning
  milestone?: MilestoneLike;
  projects: { _id: Id<"projects">; code: string; title: string }[];
  onClose: () => void;
}) {
  const timing = useTiming();
  const add = useApiMutation(api.billing.addMilestone);
  const update = useApiMutation(api.billing.updateMilestone);
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [amount, setAmount] = useState(centsToInput(milestone?.amountCents));
  const [readiness, setReadiness] = useState<Readiness>(milestone?.readiness ?? "not_started");
  const [startOn, setStartOn] = useState(msToDay(milestone?.plannedStartAt));
  const [target, setTarget] = useState(msToDay(milestone?.pmTargetSubmitAt));
  const [projectId, setProjectId] = useState<string>(milestone?.projectId ?? "");
  const [scope, setScope] = useState(milestone?.scope ?? "");
  const [notes, setNotes] = useState(milestone?.notes ?? "");
  const s = useSubmit();

  const cents = parseMoney(amount) ?? 0;
  const over = contract.agreedValueCents !== undefined && plannedOthersCents + cents > contract.agreedValueCents;

  const save = () => {
    const amountCents = parseMoney(amount);
    if (amountCents === null || amountCents === undefined) return s.setError("Enter the milestone amount.");
    const fields = {
      title,
      amountCents,
      readiness,
      plannedStartAt: dayToMs(startOn),
      pmTargetSubmitAt: dayToMs(target),
      projectId: (projectId || undefined) as Id<"projects"> | undefined,
      scope,
      notes,
    };
    s.run(() => (milestone ? update({ milestoneId: milestone._id, ...fields }) : add({ contractId: contract._id, ...fields })), onClose);
  };

  return (
    <Modal
      open
      width="max-w-2xl"
      title={milestone ? `Edit milestone — ${milestone.code}` : `Add milestone — ${contract.code}`}
      onClose={onClose}
      footer={<Footer onClose={onClose} onSave={save} busy={s.busy} label={milestone ? "Save milestone" : "Add milestone"} />}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label="Milestone" required>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Videos 1–4" />
          </Field>
        </div>
        <Field label="Agreed amount (USD)" required>
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Project / work order">
          <Select value={projectId} onChange={setProjectId} placeholder="Whole contract" options={projects.map((p) => ({ value: p._id as string, label: `${p.code} ${p.title}` }))} />
        </Field>
        <Field label="Planned start">
          <input type="date" className="input" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
        </Field>
        <Field label="Planned deadline (submission)" hint={`Forecast available = this + ${timing.reviewDays} days review + ${timing.holdDays} days hold.`}>
          <input type="date" className="input" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="Production readiness" required>
          <Select value={readiness} onChange={setReadiness} options={READINESS.list} />
        </Field>
      </div>
      <Field label="Scope / deliverables">
        <textarea className="input min-h-[50px]" value={scope} onChange={(e) => setScope(e.target.value)} />
      </Field>
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {over && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          The plan ({money(plannedOthersCents + cents)}) will exceed the agreed value ({money(contract.agreedValueCents)}). You can still save — check it&apos;s intentional.
        </p>
      )}
      <p className="text-xs text-slate-500">A milestone is a billing unit. Funding, release and availability come only from Finance-verified Upwork records.</p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

export function CancelMilestoneModal({ milestone, onClose }: { milestone: { _id: Id<"milestones">; code: string }; onClose: () => void }) {
  const cancel = useApiMutation(api.billing.cancelMilestone);
  const [reason, setReason] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Cancel milestone — ${milestone.code}`}
      onClose={onClose}
      footer={<Footer danger label="Cancel milestone" onClose={onClose} busy={s.busy} onSave={() => s.run(() => cancel({ milestoneId: milestone._id, reason }), onClose)} />}
    >
      <Field label="Reason" required>
        <textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Milestone delivery log ────────────────────────────────────────────────

const DELIVERY_ACTIONS = {
  submitted: { title: "Submit work", hint: `Formal submission for payment starts the client review window.` },
  revision_requested: { title: "Log revision request", hint: "The client asked for changes. Set when you expect to resubmit." },
  approved: { title: "Record client approval", hint: "Approval only. Finance records the actual release from the Upwork transaction." },
  work_completed: { title: "Mark work completed", hint: "Production is finished; this doesn't release payment." },
} as const;

export function MilestoneDeliveryModal({
  milestone,
  kind,
  onClose,
}: {
  milestone: { _id: Id<"milestones">; code: string; title: string };
  kind: keyof typeof DELIVERY_ACTIONS;
  onClose: () => void;
}) {
  const log = useApiMutation(api.contracts.logMilestone);
  const [on, setOn] = useState(todayIso());
  const [note, setNote] = useState("");
  const [target, setTarget] = useState("");
  const s = useSubmit();
  const a = DELIVERY_ACTIONS[kind];
  const save = () => {
    const at = dayToMs(on);
    if (!at) return s.setError("Enter the date.");
    s.run(() => log({ milestoneId: milestone._id, kind, at, note, newTargetAt: kind === "revision_requested" ? dayToMs(target) : undefined }), onClose);
  };
  return (
    <Modal open title={`${a.title} — ${milestone.code}`} onClose={onClose} footer={<Footer label={a.title} onClose={onClose} busy={s.busy} onSave={save} />}>
      <p className="text-sm text-slate-600">{milestone.title}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Date" required>
          <input type="date" className="input" max={todayIso()} value={on} onChange={(e) => setOn(e.target.value)} />
        </Field>
        {kind === "revision_requested" && (
          <Field label="Expected resubmission">
            <input type="date" className="input" value={target} onChange={(e) => setTarget(e.target.value)} />
          </Field>
        )}
      </div>
      <Field label="Note">
        <textarea className="input min-h-[60px]" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{a.hint} Recorded here only; it doesn&apos;t change anything on Upwork.</p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Timesheet entry ───────────────────────────────────────────────────────

export function TimeEntryModal({
  contract,
  entry,
  defaultDate,
  rateCents,
  onClose,
}: {
  contract: { _id: Id<"contracts">; code: string };
  entry?: { _id: Id<"timeEntries">; workDate: number; minutes: number; description?: string };
  defaultDate?: number;
  rateCents?: number;
  onClose: () => void;
}) {
  const save = useApiMutation(api.contracts.saveEntry);
  const remove = useApiMutation(api.contracts.removeEntry);
  const [date, setDate] = useState(entry ? msToDay(entry.workDate) : defaultDate ? msToDay(defaultDate) : todayIso());
  const [hours, setHours] = useState(entry ? String(+(entry.minutes / 60).toFixed(2)) : "");
  const [description, setDescription] = useState(entry?.description ?? "");
  const s = useSubmit();
  const h = Number(hours);
  const valid = hours.trim() !== "" && Number.isFinite(h) && h > 0;
  const submit = () => {
    const workDate = dayToMs(date);
    if (!workDate || !valid) return s.setError("Enter the work date and the hours.");
    s.run(() => save({ contractId: contract._id, entryId: entry?._id, workDate, minutes: Math.round(h * 60), description }), onClose);
  };
  return (
    <Modal
      open
      title={`${entry ? "Edit" : "Log"} hours — ${contract.code}`}
      onClose={onClose}
      footer={
        <>
          {entry && (
            <Button variant="ghost" className="mr-auto text-red-600" disabled={s.busy} onClick={() => s.run(() => remove({ entryId: entry._id }), onClose)}>
              Remove
            </Button>
          )}
          <Footer label="Save hours" onClose={onClose} busy={s.busy} onSave={submit} />
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Work date" required hint="Weeks run Monday–Sunday (UTC).">
          <input type="date" className="input" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Hours" required hint={rateCents ? `${money(rateCents)}/h this week` : undefined}>
          <input className="input" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="e.g. 3.5" />
        </Field>
      </div>
      <Field label="Work description">
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Rough cut, episode 12" />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}
