"use client";

import type { FunctionReturnType } from "convex/server";
import { Download, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CSV_TEMPLATE, mapUpworkCsv, sha256Hex, type ParsedRow } from "@/lib/csv";
import { centsToInput, dayToMs, formatDay, money, msToDay, parseCount, parseMoney, todayIso } from "@/lib/format";
import { EXPENSE_CATEGORY, FINANCE_KIND, IMPORT_ROW_STATUS, MONEY_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery, useApiQueryOrGone, useIsOwner } from "@/lib/session";
import { OwnerDelete, OwnerOverrideNote } from "../OwnerActions";
import { FormSection, Select, useTiming } from "../sales/shared";
import { Badge, Button, ErrorText, Field, Loading, Modal } from "../ui";

type Kind = (typeof FINANCE_KIND.list)[number]["value"];
type Category = (typeof EXPENSE_CATEGORY.list)[number]["value"];
type Stage = (typeof MONEY_STAGE.list)[number]["value"];

const KIND_HELP: Record<Kind, string> = {
  funded: "The client deposited money into escrow for a fixed-price milestone. Not earned yet.",
  submitted: "Work was formally submitted on Upwork; the client review window started.",
  hourly_invoiced: "Upwork invoiced a closed Monday–Sunday hourly week; client review runs to Friday.",
  released: "Upwork released payment. It enters the security hold (pending) — these are earnings.",
  cleared: "Pending money cleared the hold and is now available to withdraw.",
  refund: "A refund Upwork actually confirmed. Requests alone go in Refund cases.",
  withdrawal: "Money moved from the Upwork available balance to the bank.",
  expense: "An Upwork-related charge: fees, Connects, membership, VAT.",
  opening_balance: "The reconciled balance on Upwork when you start using the ledger.",
};

function useSubmit() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: () => void) => {
    setError("");
    setBusy(true);
    try {
      await fn();
      done();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return { error, setError, busy, run };
}

// ── Record a verified Upwork event ─────────────────────────────────────────

export function RecordEventModal({
  defaultKind = "released",
  defaultProfileId,
  link,
  onClose,
}: {
  defaultKind?: Kind;
  defaultProfileId?: Id<"upworkProfiles">;
  /** Pre-selects the billing item when opened from Contract Details. */
  link?: { clientId: Id<"clients">; contractId: Id<"contracts">; milestoneId?: Id<"milestones">; weekId?: Id<"hourlyWeeks"> };
  onClose: () => void;
}) {
  const timing = useTiming();
  const record = useApiMutation(api.finance.record);
  const [profileId, setProfileId] = useState<string>(defaultProfileId ?? "");
  const options = useApiQuery(api.finance.formOptions, { profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined });
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [category, setCategory] = useState<Category>("connects_purchase");
  const [clientId, setClientId] = useState<string>(link?.clientId ?? "");
  const [contractId, setContractId] = useState<string>(link?.contractId ?? "");
  const [milestoneId, setMilestoneId] = useState<string>(link?.milestoneId ?? "");
  const [weekId, setWeekId] = useState<string>(link?.weekId ?? "");
  const [releaseId, setReleaseId] = useState("");
  const [stage, setStage] = useState<Stage | "">(defaultKind === "expense" ? "available" : "");
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [connects, setConnects] = useState("");
  const [date, setDate] = useState(todayIso());
  const [ref, setRef] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [original, setOriginal] = useState("");
  const [fx, setFx] = useState("");
  const [evidence, setEvidence] = useState("");
  const [notes, setNotes] = useState("");
  const s = useSubmit();

  const client = options?.clients.find((c) => c._id === clientId);
  const contract = client?.contracts.find((k) => k._id === contractId);
  const milestone = contract?.milestones.find((m) => m._id === milestoneId);
  const needsClient = ["funded", "submitted", "hourly_invoiced", "released", "refund"].includes(kind);
  const needsMilestone = kind === "funded" || kind === "submitted" || (kind === "released" && contract?.billing === "fixed");
  const stageChoices: { value: Stage | ""; label: string }[] =
    kind === "released"
      ? [
          { value: "review", label: "From review (normal)" },
          { value: "escrow", label: "Straight from escrow" },
          { value: "", label: "Directly (escrow not recorded)" },
        ]
      : kind === "refund"
        ? MONEY_STAGE.list.filter((x) => x.value !== "bank")
        : kind === "expense"
          ? [
              { value: "available", label: "Upwork available balance" },
              { value: "pending", label: "Upwork pending balance" },
              { value: "", label: "Paid by card / outside Upwork" },
            ]
          : kind === "opening_balance"
            ? MONEY_STAGE.list.filter((x) => x.value !== "bank")
            : [];

  const changeKind = (k: Kind) => {
    setKind(k);
    setStage(k === "released" ? "review" : k === "expense" || k === "refund" || k === "opening_balance" ? "available" : "");
  };

  const save = () => {
    if (!profileId) return s.setError("Choose the Upwork profile.");
    const amountCents = parseMoney(amount);
    if (!amountCents) return s.setError("Enter the USD amount.");
    const feeCents = parseMoney(fee);
    if (feeCents === null) return s.setError("Check the service fee.");
    const connectsQty = parseCount(connects);
    if (connectsQty === null) return s.setError("Connects must be a whole number.");
    const effectiveAt = dayToMs(date);
    if (!effectiveAt) return s.setError("Enter the date on Upwork.");
    const foreign = currency.trim().toUpperCase() !== "USD";
    const originalAmount = foreign ? parseMoney(original) : undefined;
    const fxRate = foreign && fx ? Number(fx) : undefined;
    if (foreign && (!originalAmount || !fxRate || !Number.isFinite(fxRate))) return s.setError("Enter the original amount and the rate used.");
    s.run(
      () =>
        record({
          kind,
          category: kind === "expense" ? category : undefined,
          profileId: profileId as Id<"upworkProfiles">,
          clientId: (clientId || undefined) as Id<"clients"> | undefined,
          contractId: (contractId || undefined) as Id<"contracts"> | undefined,
          milestoneId: (milestoneId || undefined) as Id<"milestones"> | undefined,
          hourlyWeekId: (weekId || undefined) as Id<"hourlyWeeks"> | undefined,
          relatedEventId: (releaseId || undefined) as Id<"financialEvents"> | undefined,
          stage: stage || undefined,
          amountCents,
          feeCents: kind === "released" ? feeCents : undefined,
          connectsQty: kind === "expense" && category === "connects_purchase" ? connectsQty : undefined,
          currency,
          originalAmount: originalAmount ?? undefined,
          fxRate,
          effectiveAt,
          sourceRef: ref,
          evidence,
          notes,
        }),
      onClose,
    );
  };

  return (
    <Modal
      open
      width="max-w-3xl"
      title="Record verified Upwork event"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-slate-500">Posted events are permanent. Mistakes are fixed with a reversal.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={s.busy}>
            Post to ledger
          </Button>
        </>
      }
    >
      <FormSection title="What happened on Upwork">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Upwork profile" required>
            <Select
              value={profileId}
              onChange={(v) => {
                setProfileId(v);
                setClientId("");
                setContractId("");
                setMilestoneId("");
                setReleaseId("");
              }}
              placeholder="Choose…"
              options={(options?.profiles ?? []).map((p) => ({ value: p._id as string, label: p.name }))}
            />
          </Field>
          <Field label="Event" required>
            <Select value={kind} onChange={changeKind} options={FINANCE_KIND.list} />
          </Field>
        </div>
        <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{KIND_HELP[kind]}</p>
        {kind === "expense" && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Category" required>
              <Select value={category} onChange={setCategory} options={EXPENSE_CATEGORY.list} />
            </Field>
            {category === "connects_purchase" && (
              <Field label="Connects bought" hint="Bid usage is allocation, not another purchase.">
                <input className="input" value={connects} onChange={(e) => setConnects(e.target.value)} />
              </Field>
            )}
          </div>
        )}
        {stageChoices.length > 0 && (
          <Field label={kind === "expense" ? "Paid from" : kind === "refund" ? "Refunded out of" : kind === "opening_balance" ? "Balance stage" : "Released from"}>
            <Select value={stage} onChange={setStage} options={stageChoices} />
          </Field>
        )}
      </FormSection>

      {profileId && needsClient && (
        <FormSection title="Client & billing link">
          {!options ? (
            <Loading />
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Client" required>
                <Select
                  value={clientId}
                  onChange={(v) => {
                    setClientId(v);
                    setContractId("");
                    setMilestoneId("");
                  }}
                  placeholder="Choose…"
                  options={options.clients.map((c) => ({ value: c._id as string, label: `${c.name} (${c.code})` }))}
                />
              </Field>
              <Field label="Contract" required={kind !== "refund"}>
                <Select
                  value={contractId}
                  onChange={(v) => {
                    setContractId(v);
                    setMilestoneId("");
                    setWeekId("");
                  }}
                  placeholder="Choose…"
                  options={(client?.contracts ?? [])
                    .filter((k) => (kind === "hourly_invoiced" ? k.billing === "hourly" : kind === "funded" || kind === "submitted" ? k.billing === "fixed" : true))
                    .map((k) => ({ value: k._id as string, label: `${k.code} ${k.title}${k.status === "ended" ? " (ended)" : ""}` }))}
                />
              </Field>
              {contract?.billing === "fixed" && (
                <Field label="Milestone" required={needsMilestone && stage !== ""}>
                  <Select
                    value={milestoneId}
                    onChange={setMilestoneId}
                    placeholder="—"
                    options={contract.milestones.map((m) => ({ value: m._id as string, label: `${m.code} ${m.title} (${money(m.amountCents)})` }))}
                  />
                </Field>
              )}
              {contract?.billing === "hourly" && (kind === "hourly_invoiced" || kind === "released") && (
                <Field label="Hourly week">
                  <Select
                    value={weekId}
                    onChange={setWeekId}
                    placeholder="—"
                    options={contract.weeks.map((w) => ({ value: w._id as string, label: `Week of ${formatDay(w.weekStart)} (${money(w.amountCents)})` }))}
                  />
                </Field>
              )}
            </div>
          )}
          {milestone && (
            <p className="text-xs text-slate-500">
              {milestone.code}: value {money(milestone.amountCents)} · funded {money(milestone.fundedCents)} · in escrow {money(milestone.inEscrowCents)} · in
              review {money(milestone.inReviewCents)} · released {money(milestone.releasedCents)}
            </p>
          )}
        </FormSection>
      )}

      {profileId && kind === "cleared" && options && (
        <Field label="Release that cleared" hint={`Its projected clear date is the release date + ${timing.holdDays} days.`}>
          <Select
            value={releaseId}
            onChange={(v) => {
              setReleaseId(v);
              const r = options.releases.find((x) => x._id === v);
              if (r) setAmount(centsToInput(r.pendingCents));
            }}
            placeholder={options.releases.length ? "Choose…" : "Nothing pending"}
            options={options.releases.map((r) => ({ value: r._id as string, label: `${r.code} · ${formatDay(r.effectiveAt)} · ${money(r.pendingCents)} pending` }))}
          />
        </Field>
      )}

      <FormSection title="Amount & evidence">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={kind === "released" ? "Gross released (USD)" : "Amount (USD)"} required>
            <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          {kind === "released" && (
            <Field label="Upwork service fee (USD)" hint="Posted as a linked expense.">
              <input className="input" value={fee} onChange={(e) => setFee(e.target.value)} />
            </Field>
          )}
          <Field label="Date on Upwork" required>
            <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Upwork reference ID" hint="Prevents recording the same transaction twice.">
            <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
          </Field>
          <Field label="Original currency">
            <input className="input" value={currency} onChange={(e) => setCurrency(e.target.value)} />
          </Field>
          {currency.trim().toUpperCase() !== "USD" && (
            <>
              <Field label={`Original amount (${currency.toUpperCase()})`}>
                <input className="input" value={original} onChange={(e) => setOriginal(e.target.value)} />
              </Field>
              <Field label="Rate to USD at the time">
                <input className="input" value={fx} onChange={(e) => setFx(e.target.value)} />
              </Field>
            </>
          )}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Evidence" hint="Statement line, screenshot link…">
            <input className="input" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
          </Field>
          <Field label="Notes">
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </FormSection>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Reverse ────────────────────────────────────────────────────────────────

export function ReverseModal({ event, onClose }: { event: { _id: Id<"financialEvents">; code: string; amountCents: number }; onClose: () => void }) {
  const reverse = useApiMutation(api.finance.reverse);
  const [reason, setReason] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Reverse ${event.code}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={s.busy} onClick={() => s.run(() => reverse({ eventId: event._id, reason }), onClose)}>
            Post reversal
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        This posts a new event moving {money(event.amountCents)} back. The original stays in the ledger, so the history is complete.
      </p>
      <Field label="Reason" required>
        <textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Owner: edit or delete a ledger event ─────────────────────────────────

/** Stage choices for kinds where Finance picks one (mirrors RecordEventModal). */
function stageChoicesFor(kind: Kind): { value: Stage | ""; label: string }[] {
  if (kind === "released")
    return [
      { value: "review", label: "From review (normal)" },
      { value: "escrow", label: "Straight from escrow" },
      { value: "", label: "Directly (escrow not recorded)" },
    ];
  if (kind === "refund" || kind === "opening_balance") return MONEY_STAGE.list.filter((x) => x.value !== "bank");
  if (kind === "expense")
    return [
      { value: "available", label: "Upwork available balance" },
      { value: "pending", label: "Upwork pending balance" },
      { value: "", label: "Paid by card / outside Upwork" },
    ];
  return [];
}

export function EditEventModal({ eventId, onClose }: { eventId: Id<"financialEvents">; onClose: () => void }) {
  const e = useApiQueryOrGone(api.admin.financialEvent, { eventId });
  const options = useApiQuery(api.finance.formOptions, e ? { profileId: e.profileId } : "skip");
  const update = useApiMutation(api.admin.updateFinancialEvent);
  const remove = useApiMutation(api.admin.deleteFinancialEvent);
  const s = useSubmit();
  const [f, setF] = useState<null | {
    amount: string;
    date: string;
    stage: Stage | "";
    category: Category;
    connects: string;
    clientId: string;
    contractId: string;
    milestoneId: string;
    currency: string;
    ref: string;
    evidence: string;
    notes: string;
    reason: string;
  }>(null);

  useEffect(() => {
    if (e === null) onClose();
    if (!e || f) return;
    setF({
      amount: centsToInput(e.amountCents),
      date: msToDay(e.effectiveAt),
      stage: (e.kind === "opening_balance" ? e.toStage : e.fromStage) ?? "",
      category: e.category ?? "other_upwork",
      connects: e.connectsQty?.toString() ?? "",
      clientId: e.clientId ?? "",
      contractId: e.contractId ?? "",
      milestoneId: e.milestoneId ?? "",
      currency: e.currency,
      ref: e.sourceRef ?? "",
      evidence: e.evidence ?? "",
      notes: e.notes ?? "",
      reason: "",
    });
  }, [e, f, onClose]);

  if (!e || !f) {
    return (
      <Modal open title="Edit ledger event" onClose={onClose}>
        <Loading />
      </Modal>
    );
  }
  const set = <K extends keyof NonNullable<typeof f>>(k: K, v: NonNullable<typeof f>[K]) => setF({ ...f, [k]: v });
  const isReversal = Boolean(e.reversesId);
  const choices = stageChoicesFor(e.kind);
  const client = options?.clients.find((c) => c._id === f.clientId);
  const contract = client?.contracts.find((k) => k._id === f.contractId);

  const save = () => {
    const amountCents = parseMoney(f.amount);
    if (!amountCents) return s.setError("Enter the USD amount.");
    const effectiveAt = dayToMs(f.date);
    if (!effectiveAt) return s.setError("Enter the date on Upwork.");
    const connectsQty = parseCount(f.connects);
    if (connectsQty === null) return s.setError("Connects must be a whole number.");
    s.run(
      () =>
        update({
          eventId,
          amountCents,
          effectiveAt,
          stage: f.stage || undefined,
          category: e.kind === "expense" ? f.category : undefined,
          connectsQty: e.kind === "expense" && f.category === "connects_purchase" ? connectsQty : undefined,
          clientId: (f.clientId || undefined) as Id<"clients"> | undefined,
          contractId: (f.contractId || undefined) as Id<"contracts"> | undefined,
          milestoneId: (f.milestoneId || undefined) as Id<"milestones"> | undefined,
          currency: f.currency,
          sourceRef: f.ref,
          evidence: f.evidence,
          notes: f.notes,
          reason: f.reason || undefined,
        }),
      onClose,
    );
  };

  return (
    <Modal
      open
      width="max-w-3xl"
      title={`Edit ${e.code} — ${e.category ? EXPENSE_CATEGORY.label(e.category) : FINANCE_KIND.label(e.kind)}`}
      onClose={onClose}
      footer={
        <>
          <OwnerDelete
            what={e.code}
            impact={{ kind: "financialEvent", id: eventId }}
            description={<>This permanently removes {e.code} ({money(e.amountCents)}) from the ledger. Balances, earnings and every dashboard are recalculated without it.</>}
            onDelete={(why) => remove({ eventId, reason: why })}
            onDone={onClose}
            variant="secondary"
            size="md"
          />
          <span className="mr-auto" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={s.busy}>
            Save changes
          </Button>
        </>
      }
    >
      <OwnerOverrideNote>
        Owner override: this edits the posted event in place instead of adding a reversal. Balances, earnings and dashboards recalculate from the new values, and the
        change is recorded in the activity log.
      </OwnerOverrideNote>
      {isReversal ? (
        <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          This is the reversal of {e.reversesCode}. Its amount and stages follow the original — edit {e.reversesCode} to change them, or delete this reversal to undo it.
        </p>
      ) : (
        e.reversedByCode && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Reversed by {e.reversedByCode}; that reversal follows any change to the amount.</p>
      )}
      <FormSection title="Amount & date">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Amount (USD)" required>
            <input className="input" disabled={isReversal} value={f.amount} onChange={(x) => set("amount", x.target.value)} />
          </Field>
          <Field label="Date on Upwork" required>
            <input type="date" className="input" value={f.date} onChange={(x) => set("date", x.target.value)} />
          </Field>
          {!isReversal && choices.length > 0 && (
            <Field label={e.kind === "expense" ? "Paid from" : e.kind === "refund" ? "Refunded out of" : e.kind === "opening_balance" ? "Balance stage" : "Released from"}>
              <Select value={f.stage} onChange={(v) => set("stage", v)} options={choices} />
            </Field>
          )}
          {!isReversal && e.kind === "expense" && (
            <>
              <Field label="Category" required>
                <Select value={f.category} onChange={(v) => set("category", v)} options={EXPENSE_CATEGORY.list} />
              </Field>
              {f.category === "connects_purchase" && (
                <Field label="Connects bought">
                  <input className="input" value={f.connects} onChange={(x) => set("connects", x.target.value)} />
                </Field>
              )}
            </>
          )}
        </div>
      </FormSection>
      {!isReversal && options && (
        <FormSection title="Client & billing link">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Client">
              <Select
                value={f.clientId}
                onChange={(v) => setF({ ...f, clientId: v, contractId: "", milestoneId: "" })}
                placeholder="None"
                options={options.clients.map((c) => ({ value: c._id as string, label: `${c.name} (${c.code})` }))}
              />
            </Field>
            <Field label="Contract">
              <Select
                value={f.contractId}
                onChange={(v) => setF({ ...f, contractId: v, milestoneId: "" })}
                placeholder="None"
                options={(client?.contracts ?? []).map((k) => ({ value: k._id as string, label: `${k.code} ${k.title}` }))}
              />
            </Field>
            {contract?.billing === "fixed" && (
              <Field label="Milestone">
                <Select
                  value={f.milestoneId}
                  onChange={(v) => set("milestoneId", v)}
                  placeholder="None"
                  options={contract.milestones.map((m) => ({ value: m._id as string, label: `${m.code} ${m.title}` }))}
                />
              </Field>
            )}
          </div>
        </FormSection>
      )}
      <FormSection title="Reference & notes">
        <div className="grid gap-4 md:grid-cols-3">
          {!isReversal && (
            <>
              <Field label="Upwork reference ID">
                <input className="input" value={f.ref} onChange={(x) => set("ref", x.target.value)} />
              </Field>
              <Field label="Original currency">
                <input className="input" value={f.currency} onChange={(x) => set("currency", x.target.value)} />
              </Field>
              <Field label="Evidence">
                <input className="input" value={f.evidence} onChange={(x) => set("evidence", x.target.value)} />
              </Field>
            </>
          )}
          <div className="md:col-span-3">
            <Field label="Notes">
              <input className="input" value={f.notes} onChange={(x) => set("notes", x.target.value)} />
            </Field>
          </div>
          <div className="md:col-span-3">
            <Field label="Reason for the change (activity log)">
              <input className="input" value={f.reason} onChange={(x) => set("reason", x.target.value)} placeholder="Optional, e.g. amount corrected from the Upwork statement" />
            </Field>
          </div>
        </div>
      </FormSection>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Owner: refund case edit / reopen / delete ─────────────────────────────

type RefundCaseLite = { _id: Id<"refundCases">; code: string; requestedCents: number; reason: string; status: string; resolution?: string; contractId?: Id<"contracts"> };

export function RefundCaseOwnerActions({ refundCase }: { refundCase: RefundCaseLite }) {
  const isOwner = useIsOwner();
  const reopen = useApiMutation(api.admin.reopenRefundCase);
  const remove = useApiMutation(api.admin.deleteRefundCase);
  const [editing, setEditing] = useState(false);
  const [reopening, setReopening] = useState(false);
  if (!isOwner) return null;
  const settled = refundCase.status === "settled";
  return (
    <span className="inline-flex flex-wrap justify-end gap-1">
      <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
        Edit
      </Button>
      {refundCase.status !== "requested" && (
        <Button size="sm" variant="ghost" onClick={() => setReopening(true)}>
          Reopen
        </Button>
      )}
      <OwnerDelete
        what={`refund case ${refundCase.code}`}
        description={
          settled ? (
            <>This removes the case. The confirmed refund it settled stays in the ledger — delete that event separately if it was wrong.</>
          ) : (
            <>This removes the refund request. It was a risk indicator only, so balances don&apos;t change.</>
          )
        }
        onDelete={(why) => remove({ refundCaseId: refundCase._id, reason: why })}
      />
      {editing && <EditRefundModal refundCase={refundCase} onClose={() => setEditing(false)} />}
      {reopening && (
        <Modal
          open
          title={`Reopen ${refundCase.code}?`}
          onClose={() => setReopening(false)}
          footer={
            <>
              <Button onClick={() => setReopening(false)}>Cancel</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await reopen({ refundCaseId: refundCase._id });
                  setReopening(false);
                }}
              >
                Reopen
              </Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            The case goes back to “requested”.
            {settled ? " The confirmed refund event it posted is deleted, so earnings and balances return to what they were before the refund." : ""}
          </p>
        </Modal>
      )}
    </span>
  );
}

function EditRefundModal({ refundCase, onClose }: { refundCase: RefundCaseLite; onClose: () => void }) {
  const update = useApiMutation(api.admin.updateRefundCase);
  const [amount, setAmount] = useState(centsToInput(refundCase.requestedCents));
  const [reason, setReason] = useState(refundCase.reason);
  const [resolution, setResolution] = useState(refundCase.resolution ?? "");
  const s = useSubmit();
  const save = () => {
    const requestedCents = parseMoney(amount);
    if (!requestedCents) return s.setError("Enter the amount the client asked for.");
    s.run(() => update({ refundCaseId: refundCase._id, requestedCents, reason, resolution, contractId: refundCase.contractId }), onClose);
  };
  return (
    <Modal
      open
      title={`Edit ${refundCase.code}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={s.busy}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Requested (USD)" required>
        <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Reason" required>
        <textarea className="input min-h-[60px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {refundCase.status !== "requested" && (
        <Field label="Resolution note">
          <input className="input" value={resolution} onChange={(e) => setResolution(e.target.value)} />
        </Field>
      )}
      <p className="text-xs text-slate-500">To change a confirmed refund&apos;s amount, edit its ledger event.</p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── CSV import ─────────────────────────────────────────────────────────────

export function ImportModal({ onClose, onImported }: { onClose: () => void; onImported: (batchId: Id<"importBatches">) => void }) {
  const options = useApiQuery(api.finance.formOptions, {});
  const create = useApiMutation(api.imports.createBatch);
  const [profileId, setProfileId] = useState("");
  const [file, setFile] = useState<{ name: string; hash: string; rows: ParsedRow[]; missing: string[] } | null>(null);
  const s = useSubmit();

  const pick = async (f: File | undefined) => {
    s.setError("");
    if (!f) return setFile(null);
    if (f.size > 2_000_000) return s.setError("That file is too large (2 MB max).");
    const text = await f.text();
    const parsed = mapUpworkCsv(text);
    setFile({ name: f.name, hash: await sha256Hex(text), ...parsed });
  };
  const readable = file?.rows.filter((r) => !r.problem).length ?? 0;

  return (
    <Modal
      open
      width="max-w-3xl"
      title="Import Upwork transaction CSV"
      onClose={onClose}
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto"
            onClick={() => {
              const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: "text/csv" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "upwork-import-template.csv";
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={14} /> Template
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={s.busy || !file || !profileId || file.missing.length > 0}
            onClick={() =>
              s.run(async () => {
                const r = await create({
                  profileId: profileId as Id<"upworkProfiles">,
                  fileName: file!.name,
                  fileHash: file!.hash,
                  rows: file!.rows,
                });
                onImported(r.batchId);
              }, onClose)
            }
          >
            <Upload size={14} /> Stage rows for review
          </Button>
        </>
      }
    >
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
        <li>On Upwork, open Reports → Transaction history for the profile and download the CSV.</li>
        <li>Choose the profile and the file here. Rows are staged — balances don't change yet.</li>
        <li>Review the batch: match clients/contracts, then approve. Duplicate references are skipped automatically.</li>
      </ol>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Upwork profile" required>
          <Select
            value={profileId}
            onChange={setProfileId}
            placeholder="Choose…"
            options={(options?.profiles ?? []).map((p) => ({ value: p._id as string, label: p.name }))}
          />
        </Field>
        <Field label="CSV file" required>
          <input type="file" accept=".csv,text/csv" className="input" onChange={(e) => pick(e.target.files?.[0])} />
        </Field>
      </div>
      {file && (
        <div className="rounded-lg border border-slate-200 p-3 text-sm">
          {file.missing.length > 0 ? (
            <p className="text-red-700">Couldn't find the {file.missing.join(" and ")} column(s). Check the file or use the template.</p>
          ) : (
            <>
              <p>
                <strong>{file.rows.length}</strong> rows read · <strong>{readable}</strong> readable · {file.rows.length - readable} with problems
              </p>
              <div className="mt-2 max-h-56 overflow-y-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Date</th>
                      <th>Ref</th>
                      <th>Type</th>
                      <th className="text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {file.rows.slice(0, 50).map((r) => (
                      <tr key={r.line}>
                        <td>{r.line}</td>
                        <td>{r.problem ? <span className="text-red-600">{r.problem}</span> : formatDay(r.date)}</td>
                        <td className="font-mono text-xs">{r.sourceRef ?? "—"}</td>
                        <td>{r.upworkType ?? "—"}</td>
                        <td className="text-right">{money(r.amountCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Batch review / reconciliation ──────────────────────────────────────────

type BatchDetail = FunctionReturnType<typeof api.imports.batch>;
type Row = BatchDetail["rows"][number];

export function BatchReviewModal({ batchId, onClose }: { batchId: Id<"importBatches">; onClose: () => void }) {
  const detail = useApiQueryOrGone(api.imports.batch, { batchId });
  const approveMatched = useApiMutation(api.imports.approveMatched);
  const isOwner = useIsOwner();
  const reopenRow = useApiMutation(api.admin.reopenImportRow);
  const deleteBatch = useApiMutation(api.admin.deleteImportBatch);
  const [editingEvent, setEditingEvent] = useState<Id<"financialEvents"> | null>(null);
  useEffect(() => {
    if (detail === null) onClose();
  }, [detail, onClose]);
  const [editing, setEditing] = useState<Row | null>(null);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [notice, setNotice] = useState("");
  const s = useSubmit();
  const approveRow = useApiMutation(api.imports.approveRow);

  const open = detail?.rows.filter((r) => r.status === "matched").length ?? 0;
  return (
    <Modal
      open
      width="max-w-6xl"
      title={detail ? `Reconcile ${detail.batch.code} — ${detail.batch.fileName}` : "Reconcile import"}
      onClose={onClose}
      footer={
        <>
          {detail && (
            <OwnerDelete
              what={`import ${detail.batch.code}`}
              description={<>This removes the import and its staged rows. Events already approved from it stay in the ledger (delete those individually if needed).</>}
              onDelete={() => deleteBatch({ batchId })}
              onDone={onClose}
              askReason={false}
              variant="secondary"
              size="md"
            />
          )}
          {notice && <span className="mr-auto self-center text-sm text-slate-600">{notice}</span>}
          {!notice && <span className="mr-auto" />}
          <Button onClick={onClose}>Close</Button>
          {detail?.canWrite && (
            <Button
              variant="primary"
              disabled={s.busy || open === 0}
              onClick={() =>
                s.run(async () => {
                  const r = await approveMatched({ batchId });
                  setNotice(`${r.approved} posted${r.failed ? `, ${r.failed} need attention` : ""}.`);
                }, () => s.setError(""))
              }
            >
              Approve {open} matched
            </Button>
          )}
        </>
      }
    >
      {!detail ? (
        <Loading />
      ) : (
        <>
          <p className="text-xs text-slate-500">
            {detail.batch.profileName} · imported {formatDay(detail.batch.importedAt)} · fingerprint {detail.batch.fileHash.slice(0, 12)}…
            {detail.batch.duplicateFile && <strong className="ml-1 text-amber-700">This exact file was imported before.</strong>}
          </p>
          <div className="max-h-[55vh] overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Date / ref</th>
                  <th>Upwork type & description</th>
                  <th className="text-right">Amount</th>
                  <th>Will post as</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {detail.rows.map((r) => (
                  <tr key={r._id}>
                    <td>{r.line}</td>
                    <td>
                      {formatDay(r.date)}
                      <div className="font-mono text-[11px] text-slate-500">{r.sourceRef ?? "no ref"}</div>
                    </td>
                    <td className="max-w-xs">
                      <div className="font-medium">{r.upworkType ?? "—"}</div>
                      <div className="truncate text-xs text-slate-500">{r.description}</div>
                    </td>
                    <td className={`text-right font-medium ${(r.amountCents ?? 0) < 0 ? "text-red-600" : ""}`}>{money(r.amountCents)}</td>
                    <td className="text-xs">
                      {r.kind ? (
                        <>
                          <div>{r.kind === "expense" && r.category ? EXPENSE_CATEGORY.label(r.category) : FINANCE_KIND.label(r.kind)}</div>
                          <div className="text-slate-500">{[r.clientName, r.contractCode, r.milestoneCode].filter(Boolean).join(" · ")}</div>
                        </>
                      ) : (
                        "—"
                      )}
                      {r.eventCode && <div className="text-brand-700">{r.eventCode}</div>}
                    </td>
                    <td>
                      <Badge tone={IMPORT_ROW_STATUS.tone(r.status)}>{IMPORT_ROW_STATUS.label(r.status)}</Badge>
                      {(r.problem || r.rejectReason) && <div className="mt-0.5 max-w-[14rem] text-[11px] text-slate-500">{r.problem ?? r.rejectReason}</div>}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {detail.canWrite && (r.status === "matched" || r.status === "unmatched") && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                            Match
                          </Button>
                          {r.status === "matched" && (
                            <Button size="sm" variant="ghost" onClick={() => s.run(() => approveRow({ rowId: r._id }), () => s.setError(""))}>
                              Approve
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setRejecting(r)}>
                            Reject
                          </Button>
                        </>
                      )}
                      {isOwner && r.status === "rejected" && (
                        <Button size="sm" variant="ghost" onClick={() => s.run(() => reopenRow({ rowId: r._id }), () => s.setError(""))}>
                          Reopen
                        </Button>
                      )}
                      {isOwner && r.status === "approved" && r.eventId && (
                        <Button size="sm" variant="ghost" onClick={() => setEditingEvent(r.eventId!)}>
                          Edit event
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErrorText>{s.error}</ErrorText>
        </>
      )}
      {editing && detail && <MatchRowModal row={editing} profileId={detail.batch.profileId} onClose={() => setEditing(null)} />}
      {rejecting && <RejectRowModal row={rejecting} onClose={() => setRejecting(null)} />}
      {editingEvent && <EditEventModal eventId={editingEvent} onClose={() => setEditingEvent(null)} />}
    </Modal>
  );
}

function MatchRowModal({ row, profileId, onClose }: { row: Row; profileId: Id<"upworkProfiles">; onClose: () => void }) {
  const options = useApiQuery(api.finance.formOptions, { profileId });
  const update = useApiMutation(api.imports.updateRow);
  const [kind, setKind] = useState<Kind | "">(row.kind ?? "");
  const [category, setCategory] = useState<Category | "">(row.category ?? "");
  const [stage, setStage] = useState<Stage | "">(row.fromStage ?? "");
  const [clientId, setClientId] = useState<string>(row.clientId ?? "");
  const [contractId, setContractId] = useState<string>(row.contractId ?? "");
  const [milestoneId, setMilestoneId] = useState<string>(row.milestoneId ?? "");
  const s = useSubmit();
  const client = options?.clients.find((c) => c._id === clientId);
  const contract = client?.contracts.find((k) => k._id === contractId);
  const kinds = useMemo(() => FINANCE_KIND.list.filter((k) => k.value !== "opening_balance"), []);

  return (
    <Modal
      open
      width="max-w-2xl"
      title={`Match line ${row.line}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={s.busy}
            onClick={() =>
              s.run(
                () =>
                  update({
                    rowId: row._id,
                    kind: kind || undefined,
                    category: category || undefined,
                    fromStage: stage || undefined,
                    clientId: (clientId || undefined) as Id<"clients"> | undefined,
                    contractId: (contractId || undefined) as Id<"contracts"> | undefined,
                    milestoneId: (milestoneId || undefined) as Id<"milestones"> | undefined,
                  }),
                onClose,
              )
            }
          >
            Save match
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        {row.upworkType} · {row.description} · <strong>{money(row.amountCents)}</strong>
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Post as">
          <Select value={kind} onChange={setKind} placeholder="Choose…" options={kinds} />
        </Field>
        {kind === "expense" && (
          <Field label="Category">
            <Select value={category} onChange={setCategory} placeholder="Choose…" options={EXPENSE_CATEGORY.list} />
          </Field>
        )}
        {(kind === "released" || kind === "refund" || kind === "expense") && (
          <Field label={kind === "released" ? "Released from" : "Out of"}>
            <Select
              value={stage}
              onChange={setStage}
              placeholder={kind === "released" ? "Directly" : kind === "expense" ? "Card / outside Upwork" : "Choose…"}
              options={MONEY_STAGE.list.filter((x) => x.value !== "bank" && (kind !== "released" || x.value === "escrow" || x.value === "review"))}
            />
          </Field>
        )}
        <Field label="Client">
          <Select
            value={clientId}
            onChange={(v) => {
              setClientId(v);
              setContractId("");
              setMilestoneId("");
            }}
            placeholder="—"
            options={(options?.clients ?? []).map((c) => ({ value: c._id as string, label: `${c.name} (${c.code})` }))}
          />
        </Field>
        <Field label="Contract">
          <Select
            value={contractId}
            onChange={(v) => {
              setContractId(v);
              setMilestoneId("");
            }}
            placeholder="—"
            options={(client?.contracts ?? []).map((k) => ({ value: k._id as string, label: `${k.code} ${k.title}` }))}
          />
        </Field>
        {contract?.billing === "fixed" && (
          <Field label="Milestone">
            <Select
              value={milestoneId}
              onChange={setMilestoneId}
              placeholder="—"
              options={contract.milestones.map((m) => ({ value: m._id as string, label: `${m.code} ${m.title}` }))}
            />
          </Field>
        )}
      </div>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

function RejectRowModal({ row, onClose }: { row: Row; onClose: () => void }) {
  const reject = useApiMutation(api.imports.rejectRow);
  const [reason, setReason] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Reject line ${row.line}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={s.busy} onClick={() => s.run(() => reject({ rowId: row._id, reason }), onClose)}>
            Reject row
          </Button>
        </>
      }
    >
      <Field label="Reason" required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

// ── Refund cases ───────────────────────────────────────────────────────────

export function RequestRefundModal({
  clientId,
  contracts,
  onClose,
}: {
  clientId: Id<"clients">;
  contracts: { _id: Id<"contracts">; code: string; title: string }[];
  onClose: () => void;
}) {
  const request = useApiMutation(api.finance.requestRefund);
  const [contractId, setContractId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title="Record refund request"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={s.busy}
            onClick={() => {
              const requestedCents = parseMoney(amount);
              if (!requestedCents) return s.setError("Enter the amount requested.");
              s.run(() => request({ clientId, contractId: (contractId || undefined) as Id<"contracts"> | undefined, requestedCents, reason }), onClose);
            }}
          >
            Save request
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Contract">
          <Select value={contractId} onChange={setContractId} placeholder="—" options={contracts.map((k) => ({ value: k._id as string, label: `${k.code} ${k.title}` }))} />
        </Field>
        <Field label="Amount requested (USD)" required>
          <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      <Field label="Reason" required>
        <textarea className="input min-h-[60px]" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        A request shows as a risk only. Cash changes when Finance records the refund Upwork actually confirmed.
      </p>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}

export function ResolveRefundModal({
  refundCase,
  onClose,
}: {
  refundCase: { _id: Id<"refundCases">; code: string; requestedCents: number };
  onClose: () => void;
}) {
  const resolve = useApiMutation(api.finance.resolveRefund);
  const [outcome, setOutcome] = useState<"settled" | "declined">("settled");
  const [amount, setAmount] = useState(centsToInput(refundCase.requestedCents));
  const [stage, setStage] = useState<Stage>("available");
  const [date, setDate] = useState(todayIso());
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const s = useSubmit();
  return (
    <Modal
      open
      title={`Resolve ${refundCase.code}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={outcome === "settled" ? "danger" : "primary"}
            disabled={s.busy}
            onClick={() => {
              const amountCents = parseMoney(amount);
              if (outcome === "settled" && !amountCents) return s.setError("Enter the refunded amount.");
              s.run(
                () =>
                  resolve({
                    refundCaseId: refundCase._id,
                    outcome,
                    note,
                    amountCents: outcome === "settled" ? (amountCents ?? undefined) : undefined,
                    stage: outcome === "settled" ? stage : undefined,
                    effectiveAt: outcome === "settled" ? dayToMs(date) : undefined,
                    sourceRef: outcome === "settled" ? ref : undefined,
                  }),
                onClose,
              );
            }}
          >
            {outcome === "settled" ? "Post confirmed refund" : "Mark declined"}
          </Button>
        </>
      }
    >
      <Field label="Outcome">
        <Select
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: "settled", label: "Upwork confirmed the refund" },
            { value: "declined", label: "Declined / withdrawn" },
          ]}
        />
      </Field>
      {outcome === "settled" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Refunded amount (USD)" required>
            <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Taken from">
            <Select value={stage} onChange={setStage} options={MONEY_STAGE.list.filter((x) => x.value !== "bank")} />
          </Field>
          <Field label="Date on Upwork" required>
            <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Upwork reference ID">
            <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label="Note">
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorText>{s.error}</ErrorText>
    </Modal>
  );
}
