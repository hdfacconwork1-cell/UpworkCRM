"use client";

import { ArrowRight, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { BidFormModal } from "@/components/sales/BidFormModal";
import { LeadFormModal } from "@/components/sales/LeadFormModal";
import { LogActivityModal } from "@/components/sales/LeadModals";
import { Badge, Button, Card, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay } from "@/lib/format";
import { useApiQuery, useMe } from "@/lib/session";

const PRIORITY = {
  overdue: { label: "Overdue", tone: "red" },
  today: { label: "Due today", tone: "amber" },
  call: { label: "Call", tone: "blue" },
  convert: { label: "Convert", tone: "green" },
  upcoming: { label: "This week", tone: "gray" },
  unplanned: { label: "No plan", tone: "purple" },
} as const;

export default function WorkspacePage() {
  return (
    <RequireCap cap="leads.write">
      <WorkQueue />
    </RequireCap>
  );
}

function WorkQueue() {
  const me = useMe();
  const data = useApiQuery(api.workspace.myQueue, {});
  const [modal, setModal] = useState<
    | { kind: "bid"; bidId?: Id<"bids"> }
    | { kind: "lead" }
    | { kind: "log"; leadId: Id<"leads"> }
    | null
  >(null);
  const leadForLog = useApiQuery(api.leads.get, modal?.kind === "log" ? { leadId: modal.leadId } : "skip");

  if (data === undefined) return <Loading />;
  const k = data.kpis;
  const targetPct = Math.min(100, Math.round((k.bidsToday / k.dailyTarget) * 100));

  return (
    <>
      <PageHeader
        title="My Work Queue"
        subtitle={`${me.name}'s follow-ups, calls and replies, most urgent first.`}
        screenId="PAGE-BIDDER-WORKSPACE-01"
        actions={
          <>
            <Button variant="primary" onClick={() => setModal({ kind: "bid" })}>
              <Plus size={16} /> Add bid
            </Button>
            <Button onClick={() => setModal({ kind: "lead" })}>
              <Plus size={16} /> Add lead
            </Button>
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Bids today" value={k.bidsToday} hint={`Daily target ${k.dailyTarget}`} />
        <Stat label="Net Connects today" value={k.connectsToday} hint="After confirmed adjustments" />
        <Stat label="Replies waiting" value={k.repliesWaiting} hint="Bids to turn into leads" />
        <Stat label="Follow-ups due" value={k.followUpsDue} hint={`${k.overdue} overdue`} />
        <Stat label="Scheduled calls" value={k.scheduledCalls} hint={`${k.openLeads} open leads`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Action queue — sorted by urgency" className="xl:col-span-2" bodyClassName="overflow-x-auto">
          {data.items.length === 0 ? (
            <EmptyState>Nothing waiting on you. Time to send some proposals.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Client / job</th>
                  <th>Next action</th>
                  <th>Profile</th>
                  <th>Due</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.key}>
                    <td>
                      <Badge tone={PRIORITY[item.priority].tone}>{PRIORITY[item.priority].label}</Badge>
                    </td>
                    <td className="font-medium text-slate-800">{item.title}</td>
                    <td className="text-slate-600">{item.action}</td>
                    <td>{item.profile}</td>
                    <td className="whitespace-nowrap text-slate-500">{formatDay(item.due)}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        {item.leadId && item.priority !== "convert" && (
                          <Button size="sm" onClick={() => setModal({ kind: "log", leadId: item.leadId as Id<"leads"> })}>
                            Log activity
                          </Button>
                        )}
                        {item.leadId ? (
                          <Link href={`/leads/${item.leadId}`}>
                            <Button size="sm">
                              Open lead <ArrowRight size={13} />
                            </Button>
                          </Link>
                        ) : (
                          <Button size="sm" onClick={() => setModal({ kind: "bid", bidId: item.bidId as Id<"bids"> })}>
                            Open bid <ArrowRight size={13} />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Daily bid target">
          <div className="space-y-4 p-4">
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="font-medium text-slate-700">Bids submitted today</span>
                <span className="text-slate-500">
                  {k.bidsToday} of {k.dailyTarget}
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-brand-600" style={{ width: `${targetPct}%` }} />
              </div>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="font-medium text-slate-700">Follow-ups due today</span>
                <span className="text-slate-500">{k.followUpsDue} open</span>
              </div>
              <p className="text-xs text-slate-500">Log each follow-up on the lead so it counts toward the stage target.</p>
            </div>
            <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
              Targets are operational. Connects and earnings can't be edited from this workspace.
            </p>
          </div>
        </Card>
      </div>

      {modal?.kind === "bid" && <BidFormModal bidId={modal.bidId} onClose={() => setModal(null)} />}
      {modal?.kind === "lead" && <LeadFormModal onClose={() => setModal(null)} />}
      {modal?.kind === "log" &&
        (leadForLog ? (
          <LogActivityModal
            leadId={modal.leadId}
            currentStage={leadForLog.stage}
            currentNext={leadForLog.nextFollowUpAt}
            onClose={() => setModal(null)}
          />
        ) : null)}
    </>
  );
}
