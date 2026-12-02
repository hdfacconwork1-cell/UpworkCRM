"use client";

import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { centsToInput, dayToMs, money, msToDay, parseMoney, todayIso } from "@/lib/format";
import { CLIENT_STATUS, ENGAGEMENT, READINESS, RELATIONSHIP } from "@/lib/labels";
import { errorMessage, useApiMutation } from "@/lib/session";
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
  const s = useSubmit();
  const pms = team.filter((u) => u.status === "active" && u.roles.includes("pm"));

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

export function ContractModal({
  clientId,
  contract,
  onClose,
}: {
  clientId: Id<"clients">;
  contract?: ContractRow;
  onClose: () => void;
}) {
  const add = useApiMutation(api.clients.addContract);
  const update = useApiMutation(api.clients.updateContract);
  const [title, setTitle] = useState(contract?.title ?? "");
  const [engagement, setEngagement] = useState<Engagement>(contract?.engagement ?? "actual_contract");
  const [billing, setBilling] = useState<"fixed" | "hourly">(contract?.billing ?? "fixed");
  const [relationship, setRelationship] = useState<Relationship>(contract?.relationship ?? "one_time");
  const [status, setStatus] = useState<"initial_planning" | "active" | "paused">(
    contract && contract.status !== "ended" ? contract.status : "initial_planning",
  );
  const [agreed, setAgreed] = useState(centsToInput(contract?.agreedValueCents));
  const [hourly, setHourly] = useState(centsToInput(contract?.hourlyRateCents));
  const [expected, setExpected] = useState(centsToInput(contract?.expectedThisMonthCents));
  const [start, setStart] = useState(contract ? msToDay(contract.startAt) : todayIso());
  const [deadline, setDeadline] = useState(msToDay(contract?.deadlineAt));
  const [scope, setScope] = useState(contract?.scope ?? "");
  const [url, setUrl] = useState(contract?.upworkContractUrl ?? "");
  const s = useSubmit();
  const free = engagement === "free_trial";

  const save = () => {
    const agreedValueCents = parseMoney(agreed);
    const hourlyRateCents = parseMoney(hourly);
    const expectedThisMonthCents = parseMoney(expected);
    if (agreedValueCents === null || hourlyRateCents === null || expectedThisMonthCents === null)
      return s.setError("Check the dollar amounts.");
    const startAt = dayToMs(start);
    if (!startAt) return s.setError("Enter the start date.");
    const fields = {
      title,
      engagement,
      billing,
      relationship,
      agreedValueCents: billing === "fixed" ? agreedValueCents : undefined,
      hourlyRateCents: billing === "hourly" ? hourlyRateCents : undefined,
      expectedThisMonthCents,
      startAt,
      deadlineAt: dayToMs(deadline),
      scope,
      upworkContractUrl: url,
    };
    s.run(() => (contract ? update({ contractId: contract._id, status, ...fields }) : add({ clientId, ...fields })), onClose);
  };

  return (
    <Modal
      open
      width="max-w-3xl"
      title={contract ? `Edit contract — ${contract.code}` : "Add contract"}
      onClose={onClose}
      footer={<Footer onClose={onClose} onSave={save} busy={s.busy} label={contract ? "Save changes" : "Add contract"} />}
    >
      <FormSection title="Contract">
        <Field label="Contract title" required>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Engagement type" required>
            <Segmented value={engagement} onChange={setEngagement} options={ENGAGEMENT.list} />
          </Field>
          <Field label="Upwork contract type" required hint={contract ? "Locked once milestones or hours exist." : undefined}>
            <Segmented
              value={billing}
              onChange={setBilling}
              options={[
                { value: "fixed", label: "Fixed price" },
                { value: "hourly", label: "Hourly" },
              ]}
            />
          </Field>
          <Field label="Relationship">
            <Segmented value={relationship} onChange={setRelationship} options={RELATIONSHIP.list} />
          </Field>
          {contract && (
            <Field label="Status" hint="Use End contract to complete or terminate.">
              <Segmented
                value={status}
                onChange={setStatus}
                options={[
                  { value: "initial_planning", label: "Planning" },
                  { value: "active", label: "Active" },
                  { value: "paused", label: "Paused" },
                ]}
              />
            </Field>
          )}
        </div>
      </FormSection>
      <FormSection title="Commercial details" hint={free ? "A free trial has no commercial value" : "Forecasts only — never earnings"}>
        <div className="grid gap-4 md:grid-cols-3">
          {billing === "fixed" ? (
            <Field label="Agreed value (USD)" required={!free}>
              <input className="input" disabled={free} value={free ? "0" : agreed} onChange={(e) => setAgreed(e.target.value)} />
            </Field>
          ) : (
            <Field label="Hourly rate (USD)" required={!free}>
              <input className="input" disabled={free} value={free ? "0" : hourly} onChange={(e) => setHourly(e.target.value)} />
            </Field>
          )}
          <Field label="Start date" required>
            <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Deadline">
            <input type="date" className="input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
          <Field label="Manual estimate this month" hint="Used only until milestones or hours are planned.">
            <input className="input" disabled={free} value={free ? "0" : expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Upwork contract link">
              <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.upwork.com/…" />
            </Field>
          </div>
        </div>
        <Field label="Scope">
          <textarea className="input min-h-[60px]" value={scope} onChange={(e) => setScope(e.target.value)} />
        </Field>
      </FormSection>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── End contract ───────────────────────────────────────────────────────────

export function EndContractModal({ contract, onClose }: { contract: ContractRow; onClose: () => void }) {
  const end = useApiMutation(api.clients.endContract);
  const [endKind, setEndKind] = useState<"completed" | "terminated">("completed");
  const [reason, setReason] = useState("");
  const s = useSubmit();
  const open = contract.milestones.filter((m) => !m.cancelledAt && m.readiness !== "delivered");
  return (
    <Modal
      open
      title={`End contract — ${contract.code}`}
      onClose={onClose}
      footer={
        <Footer
          danger
          label="End contract"
          onClose={onClose}
          busy={s.busy}
          onSave={() => s.run(() => end({ contractId: contract._id, endKind, reason }), onClose)}
        />
      }
    >
      <Field label="How did it end?">
        <Segmented
          value={endKind}
          onChange={setEndKind}
          options={[
            { value: "completed", label: "Completed" },
            { value: "terminated", label: "Terminated early" },
          ]}
        />
      </Field>
      <Field label="Reason" required>
        <textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        {open.length
          ? `${open.length} undelivered milestone(s) totalling ${money(open.reduce((t, m) => t + m.amountCents, 0))} will be cancelled and removed from forecasts.`
          : "No undelivered milestones to cancel."}{" "}
        Money already earned or in Upwork review is not touched — Finance tracks it in the ledger.
      </p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Trial outcome ──────────────────────────────────────────────────────────

export function TrialOutcomeModal({ contract, onClose }: { contract: ContractRow; onClose: () => void }) {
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

export function MilestoneModal({
  contract,
  milestone,
  projects,
  onClose,
}: {
  contract: ContractRow;
  milestone?: MilestoneRow;
  projects: { _id: Id<"projects">; code: string; title: string; contractId: Id<"contracts"> }[];
  onClose: () => void;
}) {
  const timing = useTiming();
  const add = useApiMutation(api.billing.addMilestone);
  const update = useApiMutation(api.billing.updateMilestone);
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [amount, setAmount] = useState(centsToInput(milestone?.amountCents));
  const [readiness, setReadiness] = useState<Readiness>(milestone?.readiness ?? "not_started");
  const [target, setTarget] = useState(msToDay(milestone?.pmTargetSubmitAt));
  const [projectId, setProjectId] = useState<string>(milestone?.projectId ?? "");
  const [notes, setNotes] = useState(milestone?.notes ?? "");
  const s = useSubmit();

  const planned = contract.milestones
    .filter((m) => !m.cancelledAt && m._id !== milestone?._id)
    .reduce((t, m) => t + m.amountCents, 0);
  const cents = parseMoney(amount) ?? 0;
  const over = contract.agreedValueCents !== undefined && planned + cents > contract.agreedValueCents;

  const save = () => {
    const amountCents = parseMoney(amount);
    if (amountCents === null || amountCents === undefined) return s.setError("Enter the milestone amount.");
    const fields = {
      title,
      amountCents,
      readiness,
      pmTargetSubmitAt: dayToMs(target),
      projectId: (projectId || undefined) as Id<"projects"> | undefined,
      notes,
    };
    s.run(() => (milestone ? update({ milestoneId: milestone._id, ...fields }) : add({ contractId: contract._id, ...fields })), onClose);
  };

  return (
    <Modal
      open
      width="max-w-2xl"
      title={milestone ? `Update milestone — ${milestone.code}` : `Plan milestone — ${contract.code}`}
      onClose={onClose}
      footer={<Footer onClose={onClose} onSave={save} busy={s.busy} label={milestone ? "Save forecast" : "Add milestone"} />}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label="Milestone" required>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Videos 1–4" />
          </Field>
        </div>
        <Field label="Amount (USD)" required>
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Project / work order">
          <Select
            value={projectId}
            onChange={setProjectId}
            placeholder="Whole contract"
            options={projects.filter((p) => p.contractId === contract._id).map((p) => ({ value: p._id as string, label: `${p.code} ${p.title}` }))}
          />
        </Field>
        <Field label="Production readiness" required>
          <Select value={readiness} onChange={setReadiness} options={READINESS.list} />
        </Field>
        <Field label="PM target submission date" hint={`Expected availability = this + ${timing.reviewDays} days review + ${timing.holdDays} days hold.`}>
          <input type="date" className="input" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
      </div>
      <Field label="Notes">
        <textarea className="input min-h-[50px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {over && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          The plan ({money(planned + cents)}) will exceed the agreed value ({money(contract.agreedValueCents)}). You can still save — check it's intentional.
        </p>
      )}
      <p className="text-xs text-slate-500">
        This is a forecast. Funded, released and available amounts come only from Finance-verified Upwork records.
      </p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

export function CancelMilestoneModal({ milestone, onClose }: { milestone: MilestoneRow; onClose: () => void }) {
  const cancel = useApiMutation(api.billing.cancelMilestone);
  const [reason, setReason] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Cancel milestone — ${milestone.code}`}
      onClose={onClose}
      footer={
        <Footer danger label="Cancel milestone" onClose={onClose} busy={s.busy} onSave={() => s.run(() => cancel({ milestoneId: milestone._id, reason }), onClose)} />
      }
    >
      <Field label="Reason" required>
        <textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Hourly weeks ───────────────────────────────────────────────────────────

export function HourlyWeekModal({ contract, onClose }: { contract: ContractRow; onClose: () => void }) {
  const log = useApiMutation(api.billing.logHourlyWeek);
  const [week, setWeek] = useState(todayIso());
  const [hours, setHours] = useState("");
  const [notes, setNotes] = useState("");
  const s = useSubmit();
  const h = Number(hours);
  const valid = hours.trim() !== "" && Number.isFinite(h) && h >= 0;
  return (
    <Modal
      open
      title={`Log hourly week — ${contract.code}`}
      onClose={onClose}
      footer={
        <Footer
          label="Save week"
          onClose={onClose}
          busy={s.busy}
          onSave={() => {
            const weekOf = dayToMs(week);
            if (!weekOf || !valid) return s.setError("Enter a date in the week and the hours worked.");
            s.run(() => log({ contractId: contract._id, weekOf, minutes: Math.round(h * 60), notes }), onClose);
          }}
        />
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Any day in the week" hint="Weeks run Monday–Sunday (UTC).">
          <input type="date" className="input" value={week} onChange={(e) => setWeek(e.target.value)} />
        </Field>
        <Field label="Hours worked" hint={`Rate ${money(contract.hourlyRateCents)}/h`}>
          <input className="input" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="e.g. 12.5" />
        </Field>
      </div>
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {valid && (
        <p className="text-sm text-slate-600">
          Billable this week: <strong>{money(Math.round(h * (contract.hourlyRateCents ?? 0)))}</strong>. Logging the same week again
          corrects it.
        </p>
      )}
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}
