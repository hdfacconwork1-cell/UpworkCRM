"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { centsToInput, dayToMs, msToDay, parseCount, parseMoney, todayIso } from "@/lib/format";
import {
  BILLING_TYPE,
  CALL_STATUS,
  JOB_AVAILABILITY,
  LEAD_OUTCOME,
  LEAD_SOURCE,
  LEAD_STAGE,
} from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery, useApiQueryOrGone, useIsOwner, useMe } from "@/lib/session";
import { OwnerDelete } from "../OwnerActions";
import { Button, ErrorText, Field, Loading, Modal } from "../ui";
import { FormSection, Segmented, Select, useCanActForOthers, useProfiles, useTeam } from "./shared";

type Stage = (typeof LEAD_STAGE.list)[number]["value"];
type Outcome = (typeof LEAD_OUTCOME.list)[number]["value"];
type Call = (typeof CALL_STATUS.list)[number]["value"];
type JobStatus = (typeof JOB_AVAILABILITY.list)[number]["value"];
type Billing = (typeof BILLING_TYPE.list)[number]["value"];
type Source = (typeof LEAD_SOURCE.list)[number]["value"];

const EMPTY = {
  leadDate: todayIso(),
  source: "invite" as Source,
  bidId: "",
  profileId: "",
  ownerId: "",
  clientName: "",
  company: "",
  jobTitle: "",
  jobUrl: "",
  billingType: "unknown" as Billing,
  budget: "",
  linkedin: "",
  website: "",
  location: "",
  hireRate: "",
  totalSpent: "",
  jobsPosted: "",
  avgSpend: "",
  stage: "initial_response" as Stage,
  outcome: "active" as Outcome,
  callStatus: "no" as Call,
  jobStatus: "open" as JobStatus,
  nextFollowUp: "",
  notes: "",
};

export function LeadFormModal({
  leadId,
  onClose,
  onConvert,
}: {
  leadId?: Id<"leads">;
  onClose: () => void;
  onConvert?: () => void;
}) {
  const editing = Boolean(leadId);
  const lead = useApiQueryOrGone(api.leads.get, leadId ? { leadId } : "skip");
  const me = useMe();
  const profiles = useProfiles();
  const team = useTeam();
  const actForOthers = useCanActForOthers();
  const isOwner = useIsOwner();
  // The Owner edits fields fixed at creation (date, profile, seller) too.
  const originLocked = editing && !isOwner;
  const router = useRouter();
  const bidList = useApiQuery(api.bids.list, editing ? "skip" : {});

  const create = useApiMutation(api.leads.create);
  const update = useApiMutation(api.leads.update);
  const remove = useApiMutation(api.admin.deleteLead);

  const [f, setF] = useState(EMPTY);
  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => setF((p) => ({ ...p, [k]: v }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!editing);

  useEffect(() => {
    if (lead === null) onClose();
  }, [lead, onClose]);

  useEffect(() => {
    if (!lead || loaded) return;
    setF({
      leadDate: msToDay(lead.leadDate),
      source: lead.source,
      bidId: lead.bidId ?? "",
      profileId: lead.profileId,
      ownerId: lead.ownerId,
      clientName: lead.clientName,
      company: lead.company ?? "",
      jobTitle: lead.jobTitle ?? "",
      jobUrl: lead.jobUrl ?? "",
      billingType: lead.billingType,
      budget: centsToInput(lead.estimatedBudgetCents),
      linkedin: lead.linkedin ?? "",
      website: lead.website ?? "",
      location: lead.stats.location ?? "",
      hireRate: lead.stats.hireRate?.toString() ?? "",
      totalSpent: centsToInput(lead.stats.totalSpentCents),
      jobsPosted: lead.stats.jobsPosted?.toString() ?? "",
      avgSpend: centsToInput(lead.stats.avgSpendCents),
      stage: lead.stage,
      outcome: lead.outcome,
      callStatus: lead.callStatus,
      jobStatus: lead.jobStatus,
      nextFollowUp: msToDay(lead.nextFollowUpAt),
      notes: lead.notes ?? "",
    });
    setLoaded(true);
  }, [lead, loaded]);

  useEffect(() => {
    if (!editing && !f.profileId && profiles.length) set("profileId", profiles[0]!._id);
  }, [editing, f.profileId, profiles]);

  // Bids that can still become a lead: client replied and no lead yet.
  const eligibleBids = useMemo(
    () =>
      (bidList?.rows ?? []).filter(
        (b) => !b.lead && ["client_replied", "interviewed", "hired"].includes(b.proposalStatus),
      ),
    [bidList],
  );
  const chosenBid = eligibleBids.find((b) => b._id === f.bidId);
  const fromBid = editing ? Boolean(lead?.bidId) : f.source === "bid";

  const save = async () => {
    setError("");
    const leadDate = dayToMs(f.leadDate);
    if (!leadDate) return setError("Enter the lead date.");
    const budget = parseMoney(f.budget);
    const totalSpent = parseMoney(f.totalSpent);
    const avgSpend = parseMoney(f.avgSpend);
    if (budget === null || totalSpent === null || avgSpend === null) return setError("Check the dollar amounts.");
    const jobsPosted = parseCount(f.jobsPosted);
    if (jobsPosted === null) return setError("Jobs posted must be a whole number.");
    const hireRate = f.hireRate.trim() === "" ? undefined : Number(f.hireRate);
    if (hireRate !== undefined && (Number.isNaN(hireRate) || hireRate < 0 || hireRate > 100))
      return setError("Hire rate must be between 0 and 100.");

    const fields = {
      clientName: f.clientName,
      company: f.company,
      jobTitle: f.jobTitle,
      jobUrl: f.jobUrl,
      billingType: f.billingType,
      estimatedBudgetCents: budget,
      linkedin: f.linkedin,
      website: f.website,
      clientStats: fromBid
        ? undefined
        : { location: f.location.trim() || undefined, hireRate, totalSpentCents: totalSpent, jobsPosted, avgSpendCents: avgSpend },
      stage: f.stage,
      outcome: f.outcome,
      callStatus: f.callStatus,
      jobStatus: f.jobStatus,
      nextFollowUpAt: dayToMs(f.nextFollowUp),
      notes: f.notes,
    };
    setBusy(true);
    try {
      if (leadId) {
        await update({
          leadId,
          ...fields,
          ...(isOwner
            ? { leadDate, profileId: f.profileId as Id<"upworkProfiles">, ownerId: (f.ownerId || undefined) as Id<"users"> | undefined }
            : {}),
        });
        onClose();
      } else {
        if (f.source === "bid" && !f.bidId) throw new Error("bid");
        const id = await create({
          ...fields,
          source: f.source,
          bidId: (f.bidId || undefined) as Id<"bids"> | undefined,
          profileId: (chosenBid?.profileId ?? f.profileId) as Id<"upworkProfiles">,
          ownerId: (f.ownerId || undefined) as Id<"users"> | undefined,
          leadDate,
        });
        onClose();
        router.push(`/leads/${id}`);
      }
    } catch (e) {
      setError(e instanceof Error && e.message === "bid" ? "Choose the related bid." : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sellers = team.filter((u) => (u.status === "active" && u.roles.includes("bidder")) || u._id === f.ownerId);
  const outcomeOptions = LEAD_OUTCOME.list.filter((o) => o.value !== "converted" || f.outcome === "converted");
  const converted = lead?.outcome === "converted";

  return (
    <Modal
      open
      width="max-w-4xl"
      title={editing ? `Edit lead ${lead?.code ?? ""}` : "Add lead"}
      onClose={onClose}
      footer={
        <>
          {editing && lead && (
            <OwnerDelete
              what={`lead ${lead.code}`}
              impact={{ kind: "lead", id: lead._id }}
              onDelete={(why) => remove({ leadId: lead._id, reason: why })}
              onDone={() => {
                onClose();
                router.push("/leads");
              }}
              variant="secondary"
              size="md"
            />
          )}
          {editing && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                onClose();
                router.push(`/leads/${leadId}`);
              }}
            >
              View full lead activity <ArrowRight size={14} />
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          {editing && onConvert && !converted && (
            <Button
              disabled={lead?.outcome !== "won" && !isOwner}
              title={lead?.outcome !== "won" ? (isOwner ? "Owner: converting before the outcome is Won is logged as an override" : "Save the outcome as Won first") : undefined}
              onClick={onConvert}
            >
              Convert to client
            </Button>
          )}
          <Button variant="primary" onClick={save} disabled={busy || !loaded}>
            {editing ? "Save changes" : "Save lead"}
          </Button>
        </>
      }
    >
      {!loaded ? (
        <Loading />
      ) : (
        <>
          <FormSection
            title="Lead details"
            hint={fromBid ? "Linked to a bid — client stats come from the bid" : "Invite / direct leads don't need a bid or job link"}
          >
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Lead date" required>
                <input type="date" className="input" disabled={originLocked} value={f.leadDate} onChange={(e) => set("leadDate", e.target.value)} />
              </Field>
              <div className="md:col-span-2">
                <Field label="Lead source" required>
                  <Segmented
                    value={f.source}
                    disabled={editing}
                    onChange={(v) => {
                      set("source", v);
                      if (v !== "bid") set("bidId", "");
                    }}
                    options={LEAD_SOURCE.list}
                  />
                </Field>
              </div>
              {f.source === "bid" && (
                <div className="md:col-span-3">
                  <Field label="Related bid" required hint={editing ? undefined : "Bids where the client replied and that don't have a lead yet"}>
                    {editing ? (
                      <div className="input bg-slate-50">{lead?.bid?.code ?? "—"}</div>
                    ) : (
                      <Select
                        value={f.bidId}
                        onChange={(v) => {
                          set("bidId", v);
                          const b = eligibleBids.find((x) => x._id === v);
                          if (b) {
                            setF((p) => ({ ...p, bidId: v, jobTitle: p.jobTitle || b.jobTitle || "", jobUrl: p.jobUrl || b.jobUrl, budget: p.budget || centsToInput(b.estimatedBudgetCents) }));
                          }
                        }}
                        options={eligibleBids.map((b) => ({ value: b._id as string, label: `${b.code} · ${b.jobTitle ?? b.jobUrl} · ${b.profileName}` }))}
                        placeholder={eligibleBids.length ? "Choose a bid" : "No replied bids without a lead"}
                      />
                    )}
                  </Field>
                </div>
              )}
              <Field label="Upwork profile" required>
                <Select
                  value={chosenBid?.profileId ?? f.profileId}
                  disabled={originLocked || Boolean(chosenBid)}
                  onChange={(v) => set("profileId", v)}
                  options={profiles.map((p) => ({ value: p._id as string, label: p.reportingLabel }))}
                />
              </Field>
              <Field label="Client / lead name" required>
                <input className="input" value={f.clientName} onChange={(e) => set("clientName", e.target.value)} />
              </Field>
              <Field label="Company">
                <input className="input" value={f.company} onChange={(e) => set("company", e.target.value)} />
              </Field>
              <div className="md:col-span-2">
                <Field label="Job title / requirement">
                  <input className="input" value={f.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} />
                </Field>
              </div>
              <Field label="Upwork job link">
                <input className="input" value={f.jobUrl} onChange={(e) => set("jobUrl", e.target.value)} placeholder="Optional" />
              </Field>
              <Field label="Billing type">
                <Select value={f.billingType} onChange={(v) => set("billingType", v)} options={BILLING_TYPE.list} />
              </Field>
              <Field label="Estimated budget (USD)">
                <input className="input" value={f.budget} onChange={(e) => set("budget", e.target.value)} placeholder="Optional" />
              </Field>
              {(actForOthers && !editing && f.source !== "bid") || (editing && isOwner) ? (
                <Field label="Seller" hint={editing ? "Owner: who gets credit for this lead" : "Who gets credit for this lead"}>
                  <Select
                    value={f.ownerId}
                    onChange={(v) => set("ownerId", v)}
                    options={sellers.map((u) => ({ value: u._id as string, label: u.name }))}
                    placeholder={`Me (${me.name})`}
                  />
                </Field>
              ) : (
                <div />
              )}
              <Field label="LinkedIn">
                <input className="input" value={f.linkedin} onChange={(e) => set("linkedin", e.target.value)} placeholder="Optional" />
              </Field>
              <Field label="Website">
                <input className="input" value={f.website} onChange={(e) => set("website", e.target.value)} placeholder="Optional" />
              </Field>
            </div>
          </FormSection>

          {!fromBid && (
            <FormSection title="Client overview" hint="Optional for invites and direct messages">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <Field label="Location">
                  <input className="input" value={f.location} onChange={(e) => set("location", e.target.value)} />
                </Field>
                <Field label="Hire rate (%)">
                  <input className="input" value={f.hireRate} onChange={(e) => set("hireRate", e.target.value)} />
                </Field>
                <Field label="Total spending (USD)">
                  <input className="input" value={f.totalSpent} onChange={(e) => set("totalSpent", e.target.value)} />
                </Field>
                <Field label="Jobs posted">
                  <input className="input" value={f.jobsPosted} onChange={(e) => set("jobsPosted", e.target.value)} />
                </Field>
                <Field label="Average spending (USD)">
                  <input className="input" value={f.avgSpend} onChange={(e) => set("avgSpend", e.target.value)} />
                </Field>
              </div>
              <p className="text-xs text-slate-500">No linked bid, so Connects spent are unknown — not zero.</p>
            </FormSection>
          )}

          <FormSection title="Lead tracking & follow-up" hint="Stage, outcome, call and job status are independent">
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Conversation stage">
                <Select value={f.stage} onChange={(v) => set("stage", v)} options={LEAD_STAGE.list} />
              </Field>
              <Field label="Lead outcome" required>
                <Select value={f.outcome} disabled={converted && !isOwner} onChange={(v) => set("outcome", v)} options={outcomeOptions} />
              </Field>
              <Field label="Call">
                <Select value={f.callStatus} onChange={(v) => set("callStatus", v)} options={CALL_STATUS.list} />
              </Field>
              <Field label="Job status">
                <Select value={f.jobStatus} onChange={(v) => set("jobStatus", v)} options={JOB_AVAILABILITY.list} />
              </Field>
              <Field label="Next follow-up">
                <input type="date" className="input" value={f.nextFollowUp} onChange={(e) => set("nextFollowUp", e.target.value)} />
              </Field>
            </div>
            <Field label="Internal notes" hint="Short summary — log each conversation on the lead page">
              <textarea className="input min-h-[70px]" value={f.notes} onChange={(e) => set("notes", e.target.value)} />
            </Field>
          </FormSection>
          <ErrorText>{error}</ErrorText>
        </>
      )}
    </Modal>
  );
}
