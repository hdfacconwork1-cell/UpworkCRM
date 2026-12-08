"use client";

import { ArrowRight, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  centsToInput,
  dayToMs,
  msToDay,
  parseCount,
  parseMoney,
  todayIso,
} from "@/lib/format";
import { BID_SOURCE, BOOST_STATUS, JOB_AVAILABILITY, PROPOSAL_STATUS } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQueryOrGone, useIsOwner, useMe } from "@/lib/session";
import { OwnerDelete } from "../OwnerActions";
import { Button, ErrorText, Field, Loading, Modal } from "../ui";
import {
  FormSection,
  Segmented,
  Select,
  useCanActForOthers,
  useProfiles,
  useTeam,
} from "./shared";

type ProposalStatus = (typeof PROPOSAL_STATUS.list)[number]["value"];
type BoostStatus = (typeof BOOST_STATUS.list)[number]["value"];
type JobAvailability = (typeof JOB_AVAILABILITY.list)[number]["value"];
type Source = (typeof BID_SOURCE.list)[number]["value"];

const REPLIED = new Set<ProposalStatus>(["client_replied", "interviewed", "hired"]);

const EMPTY = {
  submittedAt: todayIso(),
  profileId: "",
  bidderId: "",
  applyAs: "agency" as "agency" | "individual",
  source: "bidding" as Source,
  jobUrl: "",
  jobTitle: "",
  budget: "",
  proposalStatus: "not_viewed" as ProposalStatus,
  boostStatus: "not_boosted" as BoostStatus,
  jobAvailability: "open" as JobAvailability,
  base: "",
  boosted: "0",
  refunded: "0",
  credited: "0",
  location: "",
  hireRate: "",
  totalSpent: "",
  jobsPosted: "",
  avgSpend: "",
};

export function BidFormModal({ bidId, onClose }: { bidId?: Id<"bids">; onClose: () => void }) {
  const editing = Boolean(bidId);
  const bid = useApiQueryOrGone(api.bids.get, bidId ? { bidId } : "skip");
  const me = useMe();
  const profiles = useProfiles();
  const team = useTeam();
  const actForOthers = useCanActForOthers();
  const isOwner = useIsOwner();
  const router = useRouter();

  const create = useApiMutation(api.bids.create);
  const update = useApiMutation(api.bids.update);
  const correct = useApiMutation(api.bids.correctOriginals);
  const toLead = useApiMutation(api.bids.convertToLead);
  const remove = useApiMutation(api.admin.deleteBid);

  const [f, setF] = useState(EMPTY);
  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => setF((p) => ({ ...p, [k]: v }));
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!editing);

  // Deleted (by the Owner, here or elsewhere): nothing left to edit.
  useEffect(() => {
    if (bid === null) onClose();
  }, [bid, onClose]);

  useEffect(() => {
    if (!bid || loaded) return;
    setF({
      submittedAt: msToDay(bid.submittedAt),
      profileId: bid.profileId,
      bidderId: bid.bidderId,
      applyAs: bid.applyAs,
      source: bid.source,
      jobUrl: bid.jobUrl,
      jobTitle: bid.jobTitle ?? "",
      budget: centsToInput(bid.estimatedBudgetCents),
      proposalStatus: bid.proposalStatus,
      boostStatus: bid.boostStatus,
      jobAvailability: bid.jobAvailability,
      base: String(bid.baseConnects),
      boosted: String(bid.boostedConnects),
      refunded: String(bid.refundedConnects),
      credited: String(bid.creditedConnects),
      location: bid.clientStats.location ?? "",
      hireRate: bid.clientStats.hireRate?.toString() ?? "",
      totalSpent: centsToInput(bid.clientStats.totalSpentCents),
      jobsPosted: bid.clientStats.jobsPosted?.toString() ?? "",
      avgSpend: centsToInput(bid.clientStats.avgSpendCents),
    });
    setLoaded(true);
  }, [bid, loaded]);

  // Default the profile for a new bid to the first one the user can use.
  useEffect(() => {
    if (!editing && !f.profileId && profiles.length) set("profileId", profiles[0]!._id);
  }, [editing, f.profileId, profiles]);

  // The Owner edits every field directly; others correct originals with a reason.
  const originalsLocked = editing && !correcting && !isOwner;
  const canCorrect = actForOthers;

  const counts = {
    base: parseCount(f.base),
    boosted: parseCount(f.boosted),
    refunded: parseCount(f.refunded),
    credited: parseCount(f.credited),
  };
  const initialTotal = (counts.base ?? 0) + (counts.boosted ?? 0);
  const net = initialTotal - (counts.refunded ?? 0) - (counts.credited ?? 0);

  const save = async () => {
    setError("");
    const submittedAt = dayToMs(f.submittedAt);
    if (!submittedAt) return setError("Enter the submission date.");
    if (!f.profileId) return setError("Choose the Upwork profile.");
    const budget = parseMoney(f.budget);
    const totalSpent = parseMoney(f.totalSpent);
    const avgSpend = parseMoney(f.avgSpend);
    if (budget === null || totalSpent === null || avgSpend === null) return setError("Check the dollar amounts.");
    if (Object.values(counts).some((c) => c === null)) return setError("Connects must be whole numbers.");
    const baseConnects = counts.base;
    if (baseConnects === undefined || baseConnects === null) return setError("Enter the base Connects used.");
    const jobsPosted = parseCount(f.jobsPosted);
    if (jobsPosted === null) return setError("Jobs posted must be a whole number.");
    const hireRate = f.hireRate.trim() === "" ? undefined : Number(f.hireRate);
    if (hireRate !== undefined && (Number.isNaN(hireRate) || hireRate < 0 || hireRate > 100))
      return setError("Hire rate must be between 0 and 100.");

    const originals = {
      profileId: f.profileId as Id<"upworkProfiles">,
      submittedAt,
      applyAs: f.applyAs,
      source: f.source,
      jobUrl: f.jobUrl,
      jobTitle: f.jobTitle || undefined,
      estimatedBudgetCents: budget,
      baseConnects,
      boostedConnects: counts.boosted ?? 0,
    };
    const mutable = {
      proposalStatus: f.proposalStatus,
      boostStatus: f.boostStatus,
      jobAvailability: f.jobAvailability,
      refundedConnects: counts.refunded ?? 0,
      creditedConnects: counts.credited ?? 0,
      clientStats: {
        location: f.location.trim() || undefined,
        hireRate,
        totalSpentCents: totalSpent,
        jobsPosted,
        avgSpendCents: avgSpend,
      },
    };
    setBusy(true);
    try {
      if (!bidId) {
        await create({
          ...originals,
          ...mutable,
          bidderId: (f.bidderId || undefined) as Id<"users"> | undefined,
        });
      } else {
        if (isOwner) {
          await correct({ bidId, ...originals, bidderId: (f.bidderId || undefined) as Id<"users"> | undefined, reason: reason.trim() || undefined });
        } else if (correcting) {
          if (!reason.trim()) throw new Error("reason");
          await correct({ bidId, ...originals, reason });
        }
        await update({ bidId, ...mutable });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message === "reason" ? "Give a reason for the correction." : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const convert = async () => {
    if (!bidId) return;
    setBusy(true);
    setError("");
    try {
      await update({
        bidId,
        proposalStatus: f.proposalStatus,
        boostStatus: f.boostStatus,
        jobAvailability: f.jobAvailability,
        refundedConnects: counts.refunded ?? 0,
        creditedConnects: counts.credited ?? 0,
        clientStats: bid!.clientStats,
      });
      const leadId = await toLead({ bidId });
      router.push(`/leads/${leadId}`);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const bidders = team.filter((u) => (u.status === "active" && u.roles.includes("bidder")) || u._id === f.bidderId);

  return (
    <Modal
      open
      width="max-w-4xl"
      title={editing ? `Edit bid ${bid?.code ?? ""}` : "Add bid"}
      onClose={onClose}
      footer={
        <>
          {editing && bid && (
            <OwnerDelete
              what={`bid ${bid.code}`}
              description={
                <>
                  This permanently removes {bid.code} and its Connects from every total.
                  {bid.lead ? ` Lead ${bid.lead.code} stays, without the link back to this bid.` : ""}
                </>
              }
              onDelete={(why) => remove({ bidId: bid._id, reason: why })}
              onDone={onClose}
              variant="secondary"
              size="md"
            />
          )}
          <span className="mr-auto self-center text-xs text-slate-500">
            {editing && bid?.lead ? `Linked: ${bid.code} → ${bid.lead.code}` : "Bid ID is assigned on save and never reused."}
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy || !loaded}>
            {editing ? "Save changes" : "Save bid"}
          </Button>
        </>
      }
    >
      {!loaded ? (
        <Loading />
      ) : (
        <>
          <FormSection
            title="Bid information"
            hint={
              originalsLocked
                ? "Submission details are read-only after saving"
                : editing && isOwner
                  ? "Owner: every field is editable — changes are logged as an override"
                  : correcting
                  ? "Correcting originals — logged with your reason"
                  : undefined
            }
          >
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Date submitted" required>
                <input type="date" className="input" disabled={originalsLocked} value={f.submittedAt} onChange={(e) => set("submittedAt", e.target.value)} />
              </Field>
              <Field label="Upwork profile" required>
                <Select
                  value={f.profileId}
                  disabled={originalsLocked}
                  onChange={(v) => set("profileId", v)}
                  options={profiles.filter((p) => p.status === "active" || p._id === f.profileId).map((p) => ({ value: p._id as string, label: p.reportingLabel }))}
                  placeholder="Choose profile"
                />
              </Field>
              <Field label="Apply as" required>
                <Segmented
                  value={f.applyAs}
                  disabled={originalsLocked}
                  onChange={(v) => set("applyAs", v)}
                  options={[
                    { value: "agency", label: "Agency" },
                    { value: "individual", label: "Individual" },
                  ]}
                />
              </Field>
              <div className="md:col-span-2">
                <Field label="Upwork job link" required>
                  <input className="input" disabled={originalsLocked} value={f.jobUrl} onChange={(e) => set("jobUrl", e.target.value)} placeholder="https://www.upwork.com/jobs/…" />
                </Field>
              </div>
              <Field label="Estimated job budget (USD)">
                <input className="input" disabled={originalsLocked} value={f.budget} onChange={(e) => set("budget", e.target.value)} placeholder="Optional" />
              </Field>
              <div className="md:col-span-2">
                <Field label="Job title">
                  <input className="input" disabled={originalsLocked} value={f.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} placeholder="Optional" />
                </Field>
              </div>
              <Field label="Proposal source" required>
                <Select value={f.source} disabled={originalsLocked} onChange={(v) => set("source", v)} options={BID_SOURCE.list} />
              </Field>
              {((actForOthers && !editing) || (editing && isOwner)) && (
                <Field label="Bidder" hint={editing ? "Re-crediting also moves the linked lead and client" : "Who gets credit for this bid"}>
                  <Select
                    value={f.bidderId}
                    onChange={(v) => set("bidderId", v)}
                    options={bidders.map((u) => ({ value: u._id as string, label: u.name }))}
                    placeholder={`Me (${me.name})`}
                  />
                </Field>
              )}
            </div>
            {editing && isOwner && (
              <Field label="Note for the activity log">
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional, e.g. wrong profile selected" />
              </Field>
            )}
            {editing && canCorrect && !isOwner && (
              <div className="rounded-lg bg-slate-50 p-3">
                {correcting ? (
                  <Field label="Reason for correcting original details" required>
                    <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong profile selected" />
                  </Field>
                ) : (
                  <button type="button" onClick={() => setCorrecting(true)} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline">
                    <Lock size={12} /> Correct original submission details (Owner / BUH / Admin)
                  </button>
                )}
              </div>
            )}
          </FormSection>

          <div className="grid gap-4 lg:grid-cols-2">
            <FormSection title="Proposal tracking" hint="Each status changes independently">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                <Field label="Proposal status">
                  <Select value={f.proposalStatus} onChange={(v) => set("proposalStatus", v)} options={PROPOSAL_STATUS.list} />
                </Field>
                <Field label="Boost status">
                  <Select value={f.boostStatus} onChange={(v) => set("boostStatus", v)} options={BOOST_STATUS.list} />
                </Field>
                <Field label="Job availability">
                  <Select value={f.jobAvailability} onChange={(v) => set("jobAvailability", v)} options={JOB_AVAILABILITY.list} />
                </Field>
              </div>
              {editing && (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-brand-50 p-3">
                  <div className="text-xs text-slate-600">
                    <div className="font-semibold text-brand-900">Lead handoff</div>
                    {bid?.lead
                      ? `Already linked to ${bid.lead.code}.`
                      : REPLIED.has(f.proposalStatus)
                        ? "Client replied — the bid stays as is and a lead is created."
                        : "Available once the client replies."}
                  </div>
                  {bid?.lead ? (
                    <Button size="sm" onClick={() => router.push(`/leads/${bid.lead!._id}`)}>
                      Open lead <ArrowRight size={13} />
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" disabled={(!REPLIED.has(f.proposalStatus) && !isOwner) || busy} onClick={convert}>
                      Convert to lead <ArrowRight size={13} />
                    </Button>
                  )}
                </div>
              )}
            </FormSection>

            <FormSection title="Connects & boost accounting" hint="Only confirmed refunds and credits reduce the net">
              <div className="grid grid-cols-3 gap-3">
                <Field label="Base Connects" required>
                  <input className="input" inputMode="numeric" disabled={originalsLocked} value={f.base} onChange={(e) => set("base", e.target.value)} />
                </Field>
                <Field label="Boosted Connects">
                  <input className="input" inputMode="numeric" disabled={originalsLocked} value={f.boosted} onChange={(e) => set("boosted", e.target.value)} />
                </Field>
                <Field label="Initial total">
                  <div className="input bg-brand-50 font-semibold text-brand-800">{initialTotal}</div>
                </Field>
                <Field label="Confirmed refund (−)">
                  <input className="input" inputMode="numeric" value={f.refunded} onChange={(e) => set("refunded", e.target.value)} />
                </Field>
                <Field label="Confirmed credits (−)">
                  <input className="input" inputMode="numeric" value={f.credited} onChange={(e) => set("credited", e.target.value)} />
                </Field>
                <Field label="Net Connects">
                  <div className="input flex items-center justify-between bg-brand-50">
                    <span className="text-[11px] text-slate-500">
                      {counts.base ?? 0}+{counts.boosted ?? 0}−{counts.refunded ?? 0}−{counts.credited ?? 0}
                    </span>
                    <span className="text-lg font-bold text-brand-800">{net}</span>
                  </div>
                </Field>
              </div>
              {f.boostStatus === "outbid" && (
                <p className="text-xs text-amber-700">
                  Outbid doesn't refund Connects by itself — enter a refund only once Upwork confirms it.
                </p>
              )}
            </FormSection>
          </div>

          <FormSection title="Client statistics" hint="From the Upwork job post · carried into the lead">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Field label="Client location">
                <input className="input" value={f.location} onChange={(e) => set("location", e.target.value)} />
              </Field>
              <Field label="Hire rate (%)">
                <input className="input" inputMode="decimal" value={f.hireRate} onChange={(e) => set("hireRate", e.target.value)} />
              </Field>
              <Field label="Total spending (USD)">
                <input className="input" value={f.totalSpent} onChange={(e) => set("totalSpent", e.target.value)} />
              </Field>
              <Field label="Jobs posted">
                <input className="input" inputMode="numeric" value={f.jobsPosted} onChange={(e) => set("jobsPosted", e.target.value)} />
              </Field>
              <Field label="Average spending (USD)">
                <input className="input" value={f.avgSpend} onChange={(e) => set("avgSpend", e.target.value)} />
              </Field>
            </div>
          </FormSection>
          <ErrorText>{error}</ErrorText>
        </>
      )}
    </Modal>
  );
}
