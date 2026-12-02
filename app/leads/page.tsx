"use client";

import { ArrowRight, Download, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { LeadFormModal } from "@/components/sales/LeadFormModal";
import {
  FilterField,
  FilterPanel,
  RangePicker,
  Select,
  useProfiles,
  useTeam,
} from "@/components/sales/shared";
import { Badge, Button, Card, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, downloadCsv, formatDay, msToDay, rangeFor, type RangeKey } from "@/lib/format";
import { JOB_AVAILABILITY, LEAD_OUTCOME, LEAD_SOURCE, LEAD_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery, useSession } from "@/lib/session";

type Outcome = (typeof LEAD_OUTCOME.list)[number]["value"];
type Source = (typeof LEAD_SOURCE.list)[number]["value"];

export default function LeadsPage() {
  return (
    <RequireCap cap="leads.read">
      <LeadManagement />
    </RequireCap>
  );
}

function LeadManagement() {
  const { can } = useSession();
  const write = can("leads.write");
  const profiles = useProfiles();
  const team = useTeam();

  const [range, setRange] = useState<RangeKey>("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [source, setSource] = useState<Source | "">("");
  const [search, setSearch] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [rowError, setRowError] = useState("");

  const data = useApiQuery(api.leads.list, {
    ...rangeFor(range, custom),
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
    ownerId: (ownerId || undefined) as Id<"users"> | undefined,
    outcome: outcome || undefined,
    source: source || undefined,
    search: search || undefined,
  });
  const setInline = useApiMutation(api.leads.setInline);

  const now = new Date();
  const todayEnd = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const isOpen = (o: Outcome) => o === "active" || o === "awaiting_reply" || o === "on_hold";
  const rows = (data?.rows ?? []).filter(
    (l) => !dueOnly || (isOpen(l.outcome) && l.nextFollowUpAt !== undefined && l.nextFollowUpAt <= todayEnd),
  );

  const inline = (leadId: Id<"leads">, patch: { outcome?: Outcome; nextFollowUpAt?: number | null }) => {
    setRowError("");
    setInline({ leadId, ...patch }).catch((e) => setRowError(errorMessage(e)));
  };

  const exportCsv = () =>
    downloadCsv("leads.csv", [
      ["Lead ID", "Lead date", "Client", "Company", "Profile", "Seller", "Source", "Bid", "Stage", "Outcome", "Follow-ups", "Next follow-up", "Job status", "Client ID"],
      ...rows.map((l) => [
        l.code, msToDay(l.leadDate), l.clientName, l.company, l.profileName, l.ownerName, LEAD_SOURCE.label(l.source), l.bidCode,
        LEAD_STAGE.label(l.stage), LEAD_OUTCOME.label(l.outcome), l.followUps, msToDay(l.nextFollowUpAt), JOB_AVAILABILITY.label(l.jobStatus), l.clientCode,
      ]),
    ]);

  const k = data?.kpis;
  return (
    <>
      <PageHeader
        title="Lead Management"
        subtitle="Prospects, conversation progress, follow-ups and conversion."
        screenId="PAGE-LEAD-LIST-01"
        actions={
          write && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> Add lead
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Total leads" value={k?.total ?? "—"} hint="Created in date range" />
        <Stat label="Open / active" value={k?.open ?? "—"} hint="Active, awaiting reply, on hold" />
        <Stat label="Follow-ups due" value={k?.followUpsDue ?? "—"} hint="Today or overdue" />
        <Stat label="Won / converted" value={k?.won ?? "—"} />
        <Stat label="Ghosted" value={k?.ghosted ?? "—"} hint="Reached stage is kept" />
      </div>

      <FilterPanel
        footer={
          <>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" className="accent-brand-700" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
              Only follow-ups due today or overdue
            </label>
            <button
              type="button"
              onClick={() => {
                setRange("all");
                setProfileId("");
                setOwnerId("");
                setOutcome("");
                setSource("");
                setSearch("");
                setDueOnly(false);
              }}
              className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"
            >
              <RotateCcw size={12} /> Reset filters
            </button>
          </>
        }
      >
        <FilterField label="Search" wide>
          <input className="input" placeholder="Lead ID, client, company, job…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
        <FilterField label="Lead date" wide>
          <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} options={profiles.map((p) => ({ value: p._id as string, label: p.reportingLabel }))} placeholder="All profiles" />
        </FilterField>
        <FilterField label="Seller">
          <Select value={ownerId} onChange={setOwnerId} options={team.filter((u) => u.roles.includes("bidder")).map((u) => ({ value: u._id as string, label: u.name }))} placeholder="All sellers" />
        </FilterField>
        <FilterField label="Outcome">
          <Select value={outcome} onChange={setOutcome} options={LEAD_OUTCOME.list} placeholder="All outcomes" />
        </FilterField>
        <FilterField label="Source">
          <Select value={source} onChange={setSource} options={LEAD_SOURCE.list} placeholder="All sources" />
        </FilterField>
      </FilterPanel>

      <Card
        title="Lead records & next actions"
        actions={
          <Button size="sm" onClick={exportCsv} disabled={!rows.length}>
            <Download size={13} /> Export
          </Button>
        }
        bodyClassName="overflow-x-auto"
      >
        {rowError && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{rowError}</p>}
        {data === undefined ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState>No leads match these filters.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Lead ID / date</th>
                <th>Lead / client</th>
                <th>Profile</th>
                <th>Source / bid</th>
                <th>Stage</th>
                <th>Outcome</th>
                <th>Follow-ups</th>
                <th>Next follow-up</th>
                <th>Job</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => {
                const overdue = isOpen(l.outcome) && l.nextFollowUpAt !== undefined && l.nextFollowUpAt < todayEnd;
                return (
                  <tr key={l._id}>
                    <td className="whitespace-nowrap">
                      <Link href={`/leads/${l._id}`} className="font-semibold text-slate-800 hover:text-brand-700 hover:underline">
                        {l.code}
                      </Link>
                      <div className="text-xs text-slate-500">{formatDay(l.leadDate)}</div>
                    </td>
                    <td className="min-w-[160px]">
                      <div className="font-medium text-slate-800">{l.company ?? l.clientName}</div>
                      <div className="text-xs text-slate-500">
                        {l.company ? l.clientName : ""}
                        {l.jobTitle && `${l.company ? " · " : ""}${l.jobTitle}`}
                      </div>
                    </td>
                    <td>
                      {l.profileName}
                      <div className="text-xs text-slate-500">{l.ownerName}</div>
                    </td>
                    <td className="whitespace-nowrap text-xs">
                      {LEAD_SOURCE.label(l.source)}
                      <div className="text-slate-500">{l.bidCode ?? "No bid"}</div>
                    </td>
                    <td>
                      <Badge tone={LEAD_STAGE.tone(l.stage)}>{LEAD_STAGE.label(l.stage)}</Badge>
                    </td>
                    <td>
                      {l.outcome === "converted" ? (
                        <Badge tone="green">Converted · {l.clientCode}</Badge>
                      ) : (
                        <select
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium outline-none focus:border-brand-600 disabled:bg-slate-50"
                          value={l.outcome}
                          disabled={!write}
                          onChange={(e) => inline(l._id, { outcome: e.target.value as Outcome })}
                        >
                          {LEAD_OUTCOME.list
                            .filter((o) => o.value !== "converted")
                            .map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                        </select>
                      )}
                    </td>
                    <td className="text-center">
                      <div className="font-semibold">{l.followUps}</div>
                      <div className="text-[11px] text-slate-500">{l.stageFollowUps}/3 this stage</div>
                    </td>
                    <td>
                      {isOpen(l.outcome) ? (
                        <input
                          type="date"
                          className={`rounded-md border px-2 py-1 text-xs outline-none focus:border-brand-600 ${overdue ? "border-red-300 bg-red-50 text-red-700" : "border-slate-200"}`}
                          value={msToDay(l.nextFollowUpAt)}
                          disabled={!write}
                          onChange={(e) => inline(l._id, { nextFollowUpAt: e.target.value ? (dayToMs(e.target.value) ?? null) : null })}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">Not planned</span>
                      )}
                    </td>
                    <td>
                      <Badge tone={JOB_AVAILABILITY.tone(l.jobStatus)}>{JOB_AVAILABILITY.label(l.jobStatus)}</Badge>
                    </td>
                    <td>
                      <Link href={`/leads/${l._id}`}>
                        <Button size="sm">
                          View activity <ArrowRight size={13} />
                        </Button>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-500">
        <span className="font-semibold text-slate-700">Lead rules:</span> stage, outcome and job status are separate. Ghosted or rejected leads keep the
        stage they reached and their full history. Three follow-ups per stage is a target, not an automatic cut-off.
      </p>

      {creating && <LeadFormModal onClose={() => setCreating(false)} />}
    </>
  );
}
