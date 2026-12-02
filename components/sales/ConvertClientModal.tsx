"use client";

import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, money, parseMoney, todayIso } from "@/lib/format";
import { ENGAGEMENT, RELATIONSHIP } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery } from "@/lib/session";
import { Button, ErrorText, Field, Loading, Modal } from "../ui";
import { FormSection, Segmented } from "./shared";

type Engagement = (typeof ENGAGEMENT.list)[number]["value"];
type Relationship = (typeof RELATIONSHIP.list)[number]["value"];

// MOD-CLIENT-03: client identity comes from the lead, not retyped.
export function ConvertClientModal({
  leadId,
  onClose,
  onDone,
}: {
  leadId: Id<"leads">;
  onClose: () => void;
  onDone?: (result: { clientCode: string; contractCode: string }) => void;
}) {
  const lead = useApiQuery(api.leads.get, { leadId });
  const convert = useApiMutation(api.clients.convertLead);

  const [title, setTitle] = useState<string | null>(null);
  const [engagement, setEngagement] = useState<Engagement>("actual_contract");
  const [billing, setBilling] = useState<"fixed" | "hourly">("fixed");
  const [relationship, setRelationship] = useState<Relationship>("one_time");
  const [agreed, setAgreed] = useState("");
  const [hourly, setHourly] = useState("");
  const [expected, setExpected] = useState("");
  const [start, setStart] = useState(todayIso());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!lead) {
    return (
      <Modal open title="Add client" onClose={onClose}>
        <Loading />
      </Modal>
    );
  }
  const free = engagement === "free_trial";
  const projectTitle = title ?? lead.jobTitle ?? "";

  const save = async () => {
    setError("");
    const agreedValueCents = parseMoney(agreed);
    const hourlyRateCents = parseMoney(hourly);
    const expectedThisMonthCents = parseMoney(expected);
    if (agreedValueCents === null || hourlyRateCents === null || expectedThisMonthCents === null)
      return setError("Check the dollar amounts.");
    const startAt = dayToMs(start);
    if (!startAt) return setError("Enter the contract start date.");
    setBusy(true);
    try {
      const result = await convert({
        leadId,
        name: lead.clientName,
        company: lead.company,
        title: projectTitle,
        engagement,
        billing,
        relationship,
        agreedValueCents: billing === "fixed" ? agreedValueCents : undefined,
        hourlyRateCents: billing === "hourly" ? hourlyRateCents : undefined,
        expectedThisMonthCents,
        startAt,
        notes,
      });
      onDone?.(result);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const stats = lead.stats;
  return (
    <Modal
      open
      width="max-w-4xl"
      title="Add client — convert lead"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-slate-500">
            Saving creates one Client ID and keeps the linked lead and bid records.
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            Save client
          </Button>
        </>
      }
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <FormSection title="Lead link & client ID" hint="New Client ID generated on save">
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <div className="text-xs font-semibold text-slate-500">Client ID</div>
                <div className="mt-1 rounded-lg bg-brand-50 px-3 py-2 font-semibold text-brand-800">Assigned on save</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Linked lead</div>
                <div className="mt-1 rounded-lg bg-brand-50 px-3 py-2 font-semibold text-brand-800">{lead.code}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Related bid</div>
                <div className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-slate-700">{lead.bid?.code ?? "None (invite / direct)"}</div>
              </div>
            </div>
          </FormSection>

          <FormSection title="Client summary — from the lead">
            <div className="grid gap-3 sm:grid-cols-4 text-sm">
              {[
                ["Client name", lead.clientName],
                ["Company", lead.company ?? "—"],
                ["Upwork profile", lead.profileName],
                ["Seller (credit)", lead.ownerName],
              ].map(([k, v]) => (
                <div key={k}>
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className="font-medium text-slate-800">{v}</div>
                </div>
              ))}
            </div>
          </FormSection>

          <FormSection title="Project & engagement">
            <Field label="Project / job title" required>
              <input className="input" value={projectTitle} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Engagement type" required>
                <Segmented value={engagement} onChange={setEngagement} options={ENGAGEMENT.list} />
              </Field>
              <Field label="Upwork contract type" required hint="Upwork only has fixed-price and hourly contracts.">
                <Segmented
                  value={billing}
                  onChange={setBilling}
                  options={[
                    { value: "fixed", label: "Fixed price" },
                    { value: "hourly", label: "Hourly" },
                  ]}
                />
              </Field>
              <Field label="Relationship" hint="Recurring describes the deliveries, not a contract type.">
                <Segmented value={relationship} onChange={setRelationship} options={RELATIONSHIP.list} />
              </Field>
            </div>
          </FormSection>

          <FormSection title="Commercial details" hint={free ? "A free trial has no commercial value" : "Only the field for the chosen contract type is used"}>
            <div className="grid gap-4 md:grid-cols-3">
              {billing === "fixed" ? (
                <Field label="Agreed project value (USD)" required={!free}>
                  <input className="input" disabled={free} value={free ? "0" : agreed} onChange={(e) => setAgreed(e.target.value)} />
                </Field>
              ) : (
                <Field label="Hourly rate (USD)" required={!free}>
                  <input className="input" disabled={free} value={free ? "0" : hourly} onChange={(e) => setHourly(e.target.value)} />
                </Field>
              )}
              <Field label="Contract start date" required>
                <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label="Expected payment this month" hint="A forecast, not earnings">
                <input className="input" disabled={free} value={free ? "0" : expected} onChange={(e) => setExpected(e.target.value)} />
              </Field>
            </div>
            {lead.opportunity && (
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                The lead's post-trial opportunity
                {lead.opportunityValue?.horizonPotentialCents !== undefined &&
                  ` (${money(lead.opportunityValue.horizonPotentialCents)})`}{" "}
                stays separate as potential. Only the agreed value above is contracted.
              </p>
            )}
          </FormSection>

          <Field label="Internal notes">
            <textarea className="input min-h-[60px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>

        <FormSection title="About the client (Upwork)" className="self-start">
          <dl className="space-y-2 text-sm">
            {[
              ["Location", stats.location ?? "—"],
              ["Hire rate", stats.hireRate !== undefined ? `${stats.hireRate}%` : "—"],
              ["Total spending", money(stats.totalSpentCents)],
              ["Jobs posted", stats.jobsPosted ?? "—"],
              ["Average spending", money(stats.avgSpendCents)],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-2">
                <dt className="text-slate-500">{k}</dt>
                <dd className="font-medium text-slate-800">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-lg bg-brand-50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-brand-900">Net Connects spent</span>
              <span className="text-xl font-bold text-brand-800">{lead.bid ? lead.bid.netConnects : "Unknown"}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {lead.bid ? "From the linked bid. Read-only." : "No linked bid, so Connects are unknown."}
            </p>
          </div>
        </FormSection>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
