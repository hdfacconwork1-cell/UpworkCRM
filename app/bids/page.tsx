"use client";

import { Download, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { BidFormModal } from "@/components/sales/BidFormModal";
import {
  FilterField,
  FilterPanel,
  RangePicker,
  Select,
  useProfiles,
  useTeam,
} from "@/components/sales/shared";
import { Button, Card, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadCsv, formatDay, percent, rangeFor, type RangeKey } from "@/lib/format";
import { BID_SOURCE, BOOST_STATUS, JOB_AVAILABILITY, PROPOSAL_STATUS } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery, useSession } from "@/lib/session";

type ProposalStatus = (typeof PROPOSAL_STATUS.list)[number]["value"];
type Source = (typeof BID_SOURCE.list)[number]["value"];

export default function BidsPage() {
  return (
    <RequireCap cap="bids.read">
      <BidManagement />
    </RequireCap>
  );
}

function BidManagement() {
  const { can } = useSession();
  const write = can("bids.write");
  const profiles = useProfiles();
  const team = useTeam();

  const [range, setRange] = useState<RangeKey>("this_month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [profileId, setProfileId] = useState("");
  const [bidderId, setBidderId] = useState("");
  const [source, setSource] = useState<Source | "">("");
  const [status, setStatus] = useState<ProposalStatus | "">("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Id<"bids"> | "new" | null>(null);
  const [rowError, setRowError] = useState("");

  const data = useApiQuery(api.bids.list, {
    ...rangeFor(range, custom),
    profileId: (profileId || undefined) as Id<"upworkProfiles"> | undefined,
    bidderId: (bidderId || undefined) as Id<"users"> | undefined,
    source: source || undefined,
    proposalStatus: status || undefined,
    search: search || undefined,
  });
  const setBidStatus = useApiMutation(api.bids.setStatus);

  const reset = () => {
    setRange("this_month");
    setProfileId("");
    setBidderId("");
    setSource("");
    setStatus("");
    setSearch("");
  };

  const inline = (
    bidId: Id<"bids">,
    patch: {
      proposalStatus?: ProposalStatus;
      boostStatus?: (typeof BOOST_STATUS.list)[number]["value"];
      jobAvailability?: (typeof JOB_AVAILABILITY.list)[number]["value"];
    },
  ) => {
    setRowError("");
    setBidStatus({ bidId, ...patch }).catch((e) => setRowError(errorMessage(e)));
  };

  const exportCsv = () => {
    if (!data) return;
    downloadCsv("bids.csv", [
      ["Bid ID", "Submitted", "Job title", "Job link", "Profile", "Bidder", "Source", "Proposal status", "Boost status", "Job availability", "Base", "Boosted", "Refunded", "Credited", "Net Connects", "Lead"],
      ...data.rows.map((b) => [
        b.code, new Date(b.submittedAt).toISOString().slice(0, 10), b.jobTitle, b.jobUrl, b.profileName, b.bidderName,
        BID_SOURCE.label(b.source), PROPOSAL_STATUS.label(b.proposalStatus), BOOST_STATUS.label(b.boostStatus),
        JOB_AVAILABILITY.label(b.jobAvailability), b.baseConnects, b.boostedConnects, b.refundedConnects, b.creditedConnects,
        b.netConnects, b.lead?.code,
      ]),
    ]);
  };

  const k = data?.kpis;
  return (
    <>
      <PageHeader
        title="Bid Management"
        subtitle="All submitted proposals, Connects accounting and quick status updates."
        screenId="PAGE-BID-LIST-01"
        actions={
          write && (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus size={16} /> Add bid
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Bids submitted" value={k?.total ?? "—"} hint="Selected date range" />
        <Stat label="Net Connects used" value={k?.netConnects ?? "—"} hint="After confirmed refunds & credits" />
        <Stat label="Viewed" value={k?.viewed ?? "—"} hint={k ? `${percent(k.total ? k.viewed / k.total : 0)} of bids` : undefined} />
        <Stat label="Client replies" value={k?.replied ?? "—"} hint={k ? `${percent(k.responseRate)} response rate` : undefined} />
        <Stat label="Interviews" value={k?.interviews ?? "—"} />
        <Stat label="Hires" value={k?.hires ?? "—"} hint={k ? `${percent(k.hireRate)} hire rate` : undefined} />
      </div>

      <FilterPanel
        footer={
          <>
            <span>Dates filter on bid submission date. You only see profiles you have access to.</span>
            <button type="button" onClick={reset} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
              <RotateCcw size={12} /> Reset filters
            </button>
          </>
        }
      >
        <FilterField label="Search" wide>
          <input className="input" placeholder="Bid ID, job title or link…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
        <FilterField label="Date range" wide>
          <RangePicker range={range} custom={custom} onRange={setRange} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Upwork profile">
          <Select value={profileId} onChange={setProfileId} options={profiles.map((p) => ({ value: p._id as string, label: p.reportingLabel }))} placeholder="All profiles" />
        </FilterField>
        <FilterField label="Bidder">
          <Select value={bidderId} onChange={setBidderId} options={team.filter((u) => u.roles.includes("bidder")).map((u) => ({ value: u._id as string, label: u.name }))} placeholder="All bidders" />
        </FilterField>
        <FilterField label="Source">
          <Select value={source} onChange={setSource} options={BID_SOURCE.list} placeholder="All sources" />
        </FilterField>
        <FilterField label="Proposal status">
          <Select value={status} onChange={setStatus} options={PROPOSAL_STATUS.list} placeholder="All statuses" />
        </FilterField>
      </FilterPanel>

      <Card
        title="Bidding records"
        actions={
          <>
            <span className="hidden text-xs text-slate-500 sm:inline">
              {data ? `${data.rows.length} records` : ""} · statuses editable inline
            </span>
            <Button size="sm" onClick={exportCsv} disabled={!data?.rows.length}>
              <Download size={13} /> Export
            </Button>
          </>
        }
        bodyClassName="overflow-x-auto"
      >
        {rowError && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{rowError}</p>}
        {data === undefined ? (
          <Loading />
        ) : data.rows.length === 0 ? (
          <EmptyState>No bids match these filters.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Bid ID / submitted</th>
                <th>Job</th>
                <th>Profile</th>
                <th>Source</th>
                <th>Proposal</th>
                <th>Boost</th>
                <th>Job</th>
                <th>Connects</th>
                <th>Net</th>
                <th>Lead</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((b) => (
                <tr key={b._id}>
                  <td className="whitespace-nowrap">
                    <div className="font-semibold text-slate-800">{b.code}</div>
                    <div className="text-xs text-slate-500">{formatDay(b.submittedAt)}</div>
                  </td>
                  <td className="min-w-[180px] max-w-[260px]">
                    <a href={b.jobUrl} target="_blank" rel="noreferrer" className="font-medium text-slate-800 hover:text-brand-700 hover:underline">
                      {b.jobTitle ?? "Upwork job"}
                    </a>
                    <div className="text-xs text-slate-500">{b.bidderName}</div>
                  </td>
                  <td>{b.profileName}</td>
                  <td className="text-xs">{BID_SOURCE.label(b.source)}</td>
                  <td>
                    <InlineSelect disabled={!write} value={b.proposalStatus} options={PROPOSAL_STATUS.list} onChange={(v) => inline(b._id, { proposalStatus: v })} />
                  </td>
                  <td>
                    <InlineSelect disabled={!write} value={b.boostStatus} options={BOOST_STATUS.list} onChange={(v) => inline(b._id, { boostStatus: v })} />
                  </td>
                  <td>
                    <InlineSelect disabled={!write} value={b.jobAvailability} options={JOB_AVAILABILITY.list} onChange={(v) => inline(b._id, { jobAvailability: v })} />
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500">
                    {b.baseConnects} base + {b.boostedConnects} boost
                    <div>
                      −{b.refundedConnects} refund · −{b.creditedConnects} credit
                    </div>
                  </td>
                  <td className="text-base font-bold text-brand-700">{b.netConnects}</td>
                  <td className="whitespace-nowrap">
                    {b.lead ? (
                      <Link href={`/leads/${b.lead._id}`} className="font-medium text-brand-700 hover:underline">
                        {b.lead.code}
                      </Link>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td>
                    <Button size="sm" onClick={() => setEditing(b._id)}>
                      {write ? "Edit" : "View"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-500">
        <span className="font-semibold text-slate-700">Connects rule:</span> Base + Boosted − confirmed refunds − confirmed credits = Net Connects.
        Outbid never refunds Connects automatically. Original submission details can only be corrected by an Owner, BUH or Admin, and every change is audited.
      </p>

      {editing && <BidFormModal bidId={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function InlineSelect<K extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: K;
  options: readonly { value: K; label: string }[];
  onChange: (v: K) => void;
  disabled?: boolean;
}) {
  return (
    <select
      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 outline-none focus:border-brand-600 disabled:bg-slate-50"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as K)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
