"use client";

import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { centsToInput, dayToMs, money, msToDay, parseCount, parseMoney } from "@/lib/format";
import { ACTIVITY_TYPE, EVIDENCE, LEAD_STAGE, OPPORTUNITY_KIND } from "@/lib/labels";
import { errorMessage, useApiMutation } from "@/lib/session";
import { Button, ErrorText, Field, Modal } from "../ui";
import { Segmented, Select } from "./shared";

type Stage = (typeof LEAD_STAGE.list)[number]["value"];
type ActivityType = Exclude<(typeof ACTIVITY_TYPE.list)[number]["value"], "system">;

export function LogActivityModal({
  leadId,
  currentStage,
  currentNext,
  onClose,
}: {
  leadId: Id<"leads">;
  currentStage: Stage;
  currentNext?: number;
  onClose: () => void;
}) {
  const log = useApiMutation(api.leads.logActivity);
  const [type, setType] = useState<ActivityType>("follow_up");
  const [stage, setStage] = useState<Stage>(currentStage);
  const [summary, setSummary] = useState("");
  const [details, setDetails] = useState("");
  const [next, setNext] = useState(msToDay(currentNext));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await log({
        leadId,
        type,
        summary,
        details,
        stage,
        nextFollowUpAt: next ? (dayToMs(next) ?? null) : null,
      });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Log activity"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            Save activity
          </Button>
        </>
      }
    >
      <Field label="What happened">
        <Segmented
          value={type}
          onChange={setType}
          options={ACTIVITY_TYPE.list.filter((a) => a.value !== "system") as { value: ActivityType; label: string }[]}
        />
      </Field>
      <Field label="Summary" required>
        <input className="input" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Sent sample edits and asked about budget" />
      </Field>
      <Field label="Details">
        <textarea className="input min-h-[70px]" value={details} onChange={(e) => setDetails(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Conversation stage" hint="Changing it moves the lead">
          <Select value={stage} onChange={setStage} options={LEAD_STAGE.list} />
        </Field>
        <Field label="Next follow-up" hint="Leave empty if none is planned">
          <input type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

type Kind = (typeof OPPORTUNITY_KIND.list)[number]["value"];
type Evidence = (typeof EVIDENCE.list)[number]["value"];

export function OpportunityModal({
  leadId,
  current,
  onClose,
}: {
  leadId: Id<"leads">;
  current?: {
    kind: Kind;
    unitPriceCents?: number;
    quantityPerMonth?: number;
    months?: number;
    bulkQuantity?: number;
    oneTimeValueCents?: number;
    evidence: Evidence;
    expectedStartAt?: number;
    notes?: string;
  };
  onClose: () => void;
}) {
  const save = useApiMutation(api.leads.saveOpportunity);
  const [kind, setKind] = useState<Kind>(current?.kind ?? "monthly");
  const [unitPrice, setUnitPrice] = useState(centsToInput(current?.unitPriceCents));
  const [qty, setQty] = useState(current?.quantityPerMonth?.toString() ?? "");
  const [months, setMonths] = useState(current?.months?.toString() ?? "");
  const [bulkQty, setBulkQty] = useState(current?.bulkQuantity?.toString() ?? "");
  const [oneTime, setOneTime] = useState(centsToInput(current?.oneTimeValueCents));
  const [evidence, setEvidence] = useState<Evidence>(current?.evidence ?? "client_said");
  const [start, setStart] = useState(msToDay(current?.expectedStartAt));
  const [notes, setNotes] = useState(current?.notes ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const p = parseMoney(unitPrice);
  const q = parseCount(qty);
  const mo = parseCount(months);
  const bq = parseCount(bulkQty);
  const ot = parseMoney(oneTime);
  const monthly = kind === "monthly" && p && q ? p * q : undefined;
  const horizon =
    kind === "one_time" ? (ot ?? undefined) : kind === "bulk" ? (p && bq ? p * bq : undefined) : monthly && mo ? monthly * mo : undefined;

  const submit = async () => {
    setError("");
    if ([p, q, mo, bq, ot].some((x) => x === null)) return setError("Check the numbers — amounts in dollars, quantities as whole numbers.");
    setBusy(true);
    try {
      await save({
        leadId,
        kind,
        unitPriceCents: p ?? undefined,
        quantityPerMonth: q ?? undefined,
        months: mo ?? undefined,
        bulkQuantity: bq ?? undefined,
        oneTimeValueCents: ot ?? undefined,
        evidence,
        expectedStartAt: dayToMs(start),
        notes,
      });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Commercial opportunity"
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            Save new version
          </Button>
        </>
      }
    >
      <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        Potential only — never counted as earned, contracted or cash. Every save keeps the previous version.
      </p>
      <Field label="Opportunity type">
        <Segmented value={kind} onChange={setKind} options={OPPORTUNITY_KIND.list} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        {kind === "one_time" ? (
          <Field label="One-time value (USD)" required>
            <input className="input" value={oneTime} onChange={(e) => setOneTime(e.target.value)} />
          </Field>
        ) : (
          <Field label={kind === "bulk" ? "Price per deliverable (USD)" : "Price per video (USD)"} required>
            <input className="input" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
          </Field>
        )}
        {kind === "monthly" && (
          <>
            <Field label="Videos per month" required>
              <input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
            </Field>
            <Field label="Expected months" hint="Leave empty if unknown">
              <input className="input" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
            </Field>
          </>
        )}
        {kind === "bulk" && (
          <Field label="Intended quantity" required>
            <input className="input" inputMode="numeric" value={bulkQty} onChange={(e) => setBulkQty(e.target.value)} />
          </Field>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Pricing evidence">
          <Select value={evidence} onChange={setEvidence} options={EVIDENCE.list} />
        </Field>
        <Field label="Expected first work date">
          <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
      </div>
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Client wants 4 long-form videos a month after a paid trial" />
      </Field>
      <div className="grid grid-cols-2 gap-3 rounded-lg bg-brand-50 p-3 text-sm">
        <div>
          <div className="text-xs text-slate-500">Monthly potential</div>
          <div className="text-lg font-bold text-brand-800">{kind === "monthly" ? money(monthly) : "—"}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">{kind === "monthly" ? "Total over expected months" : "Total potential"}</div>
          <div className="text-lg font-bold text-brand-800">
            {horizon !== undefined ? money(horizon) : kind === "monthly" && monthly ? "Unknown (no months)" : "—"}
          </div>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

export function MarkLostModal({ leadId, onClose }: { leadId: Id<"leads">; onClose: () => void }) {
  const setStatus = useApiMutation(api.leads.setOpportunityStatus);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await setStatus({ leadId, status: "lost", reason });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title="Mark opportunity as Lost Potential"
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={save} disabled={busy}>
            Mark lost
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        The current estimate is frozen as Lost Potential for reporting. It is not a financial loss, and any trial earnings stay.
      </p>
      <Field label="Reason" required>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Trial rejected — client chose another editor" />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
