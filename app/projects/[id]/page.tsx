"use client";

import { AlertTriangle, ArrowLeft, ExternalLink, MessageSquare, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { use, useState, type ReactNode } from "react";
import {
  DeliverableModal,
  FeedbackModal,
  ProjectFormModal,
  type DeliverableRow,
  type ProjectDetail,
} from "@/components/delivery/ProjectModals";
import { RequireCap } from "@/components/RequireCap";
import { Badge, Button, Card, cn, EmptyState, formatDateTime, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay, money } from "@/lib/format";
import { CONTRACT_BILLING, DELIVERABLE_STAGE, PRIORITY, PROJECT_STAGE, READINESS, RELIABILITY } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQueryOrGone, useSession } from "@/lib/session";
import { DeletedRecord, OwnerDelete } from "@/components/OwnerActions";
import { useRouter } from "next/navigation";

type DStage = (typeof DELIVERABLE_STAGE.list)[number]["value"];

export default function ProjectDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <RequireCap cap="projects.read">
      <ProjectDetails projectId={id as Id<"projects">} />
    </RequireCap>
  );
}

function ProjectDetails({ projectId }: { projectId: Id<"projects"> }) {
  const detail = useApiQueryOrGone(api.projects.get, { projectId });
  const removeProject = useApiMutation(api.admin.deleteProject);
  const router = useRouter();
  const { can } = useSession();
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [deliverable, setDeliverable] = useState<DeliverableRow | "new" | null>(null);

  if (detail === null) return <DeletedRecord what="project" backHref="/projects" backLabel="Back to production operations" />;
  if (!detail) return <Loading />;
  const p = detail.project;

  return (
    <>
      <Link href="/projects" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-700">
        <ArrowLeft size={14} /> Production operations
      </Link>
      <PageHeader
        title={p.title}
        subtitle={`${p.code} · ${detail.client?.name ?? "—"} · ${detail.contract?.code ?? ""}`}
        screenId="PAGE-PROJECT-DETAIL-01"
        actions={
          detail.canManage && (
            <>
              <Button onClick={() => setFeedback(true)}>
                <MessageSquare size={14} /> Client feedback
              </Button>
              <OwnerDelete
                what={`project ${p.code}`}
                impact={{ kind: "project", id: projectId }}
                onDelete={(why) => removeProject({ projectId, reason: why })}
                onDone={() => router.push("/projects")}
                variant="secondary"
                size="md"
              />
              <Button onClick={() => setEditing(true)}>
                <Pencil size={14} /> Edit project
              </Button>
            </>
          )
        }
      />

      {detail.risks.length > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>At risk: {detail.risks.join(" · ")}</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Status">
          <dl className="divide-y divide-slate-100 px-4 py-2">
            <Row k="Stage" v={<Badge tone={PROJECT_STAGE.tone(p.stage)}>{PROJECT_STAGE.label(p.stage)}</Badge>} />
            <Row k="Priority" v={<Badge tone={PRIORITY.tone(p.priority)}>{PRIORITY.label(p.priority)}</Badge>} />
            <Row k="Start" v={formatDay(p.startAt)} />
            <Row k="Due" v={formatDay(p.dueAt)} />
            <Row
              k="Revisions"
              v={`Round ${p.revisionRound}${p.revisionsIncluded !== undefined ? ` of ${p.revisionsIncluded} included` : ""}`}
            />
            <Row k="Plan last updated" v={formatDateTime(p.forecastUpdatedAt)} />
          </dl>
        </Card>
        <Card title="Team">
          <dl className="divide-y divide-slate-100 px-4 py-2">
            <Row k="PM" v={detail.team.pmName} />
            <Row k="Production lead" v={detail.team.productionLeadName} />
            <Row k="Lead editor" v={detail.team.leadEditorName} />
          </dl>
        </Card>
        <Card title="Client & links">
          <dl className="divide-y divide-slate-100 px-4 py-2">
            <Row
              k="Client"
              v={
                detail.client && can("clients.read") ? (
                  <Link href={`/clients/${detail.client._id}`} className="text-brand-700 hover:underline">
                    {detail.client.name}
                  </Link>
                ) : (
                  detail.client?.name
                )
              }
            />
            {detail.contract && (
              <Row
                k="Contract"
                v={`${detail.contract.code} · ${CONTRACT_BILLING.label(detail.contract.billing)}${
                  detail.seesMoney
                    ? ` · ${detail.contract.billing === "fixed" ? money(detail.contract.agreedValueCents) : `${money(detail.contract.hourlyRateCents)}/h`}`
                    : ""
                }`}
              />
            )}
            {detail.client?.contact?.preferredChannel && <Row k="Preferred channel" v={detail.client.contact.preferredChannel} />}
            <Row k="Trello" v={<ExtLink href={p.trelloUrl} />} />
            <Row k="Drive" v={<ExtLink href={p.driveUrl} />} />
            <Row k="Raw footage" v={<ExtLink href={p.footageUrl} />} />
          </dl>
        </Card>

        {(p.scope || p.latestFeedback || p.blocker || p.nextAction) && (
          <Card title="Brief & feedback" className="lg:col-span-3">
            <div className="grid gap-4 p-4 text-sm md:grid-cols-4">
              <div>
                <div className="text-xs font-semibold text-slate-500">Scope</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{p.scope ?? "—"}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Latest client feedback {p.feedbackAt && `· ${formatDay(p.feedbackAt)}`}</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{p.latestFeedback ?? "—"}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">Blocker</div>
                <p className="mt-1 text-red-700">{p.blocker ?? "—"}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500">PM next action {p.nextActionDueAt && `· by ${formatDay(p.nextActionDueAt)}`}</div>
                <p className="mt-1 text-slate-700">{p.nextAction ?? "—"}</p>
              </div>
            </div>
          </Card>
        )}

        <Card
          title={`Deliverables (${detail.deliverables.length})`}
          className="lg:col-span-3"
          actions={
            detail.canManage && (
              <Button size="sm" onClick={() => setDeliverable("new")}>
                <Plus size={13} /> Add deliverable
              </Button>
            )
          }
        >
          <Deliverables detail={detail} onEdit={(d) => setDeliverable(d)} />
        </Card>

        <Card title="Billing milestones (forecast)" className="lg:col-span-2">
          {detail.milestones.length === 0 ? (
            <EmptyState>No milestones linked. PMs plan them on the client's Contracts tab.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Milestone</th>
                  {detail.seesMoney && <th className="text-right">Amount</th>}
                  <th>Readiness</th>
                  <th>PM submit</th>
                  <th>Reliability</th>
                </tr>
              </thead>
              <tbody>
                {detail.milestones.map((m) => (
                  <tr key={m._id} className={cn(!!m.cancelledAt && "opacity-60")}>
                    <td>
                      <div className="font-medium">{m.title}</div>
                      <div className="text-xs text-slate-500">{m.code}</div>
                    </td>
                    {detail.seesMoney && <td className="text-right">{money(m.amountCents)}</td>}
                    <td>
                      <Badge tone={READINESS.tone(m.readiness)}>{READINESS.label(m.readiness)}</Badge>
                    </td>
                    <td>{formatDay(m.pmTargetSubmitAt)}</td>
                    <td>
                      <Badge tone={RELIABILITY.tone(m.reliability)}>{RELIABILITY.label(m.reliability)}</Badge>
                      <div className="text-[11px] text-slate-500">{m.reason}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Activity">
          {detail.activity.length === 0 ? (
            <EmptyState>No activity yet.</EmptyState>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {detail.activity.map((e) => (
                <li key={e._id} className="px-4 py-2 text-xs">
                  <div className="text-slate-800">{e.summary}</div>
                  <div className="text-slate-400">
                    {e.actorName} · {formatDateTime(e.at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {editing && <ProjectFormModal project={p} onClose={() => setEditing(false)} />}
      {feedback && <FeedbackModal detail={detail} onClose={() => setFeedback(false)} />}
      {deliverable && (
        <DeliverableModal detail={detail} deliverable={deliverable === "new" ? undefined : deliverable} onClose={() => setDeliverable(null)} />
      )}
    </>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-medium text-slate-800">{v ?? "—"}</dd>
    </div>
  );
}

function ExtLink({ href }: { href?: string }) {
  if (!href) return <>—</>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
      Open <ExternalLink size={12} />
    </a>
  );
}

function Deliverables({ detail, onEdit }: { detail: ProjectDetail; onEdit: (d: DeliverableRow) => void }) {
  const progress = useApiMutation(api.projects.setDeliverableProgress);
  const removeDeliverable = useApiMutation(api.admin.deleteDeliverable);
  const [error, setError] = useState("");
  const run = async (args: Parameters<typeof progress>[0]) => {
    setError("");
    try {
      await progress(args);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  // Editors can't cancel; that's a PM / production lead decision.
  const stageOptions = (manager: boolean) => DELIVERABLE_STAGE.list.filter((s) => manager || s.value !== "cancelled");

  if (detail.deliverables.length === 0) return <EmptyState>No deliverables yet.</EmptyState>;
  return (
    <>
      {error && <p className="mx-4 mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <table className="data-table">
        <thead>
          <tr>
            <th>Deliverable</th>
            <th>Editor</th>
            <th>Assets</th>
            <th>Stage</th>
            <th>Due</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {detail.deliverables.map((d) => (
            <tr key={d._id} className={cn(d.stage === "cancelled" && "opacity-60")}>
              <td>
                <div className="font-medium">{d.title}</div>
                {d.spec && <div className="text-xs text-slate-500">{d.spec}</div>}
              </td>
              <td>{d.editorName ?? <span className="text-slate-400">Unassigned</span>}</td>
              <td>
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={d.assetsReceived}
                    disabled={!d.canUpdate}
                    onChange={(e) => run({ deliverableId: d._id, assetsReceived: e.target.checked })}
                  />
                  {d.assetsReceived ? "Received" : <span className="text-amber-700">Waiting</span>}
                </label>
              </td>
              <td>
                {d.canUpdate ? (
                  <select
                    className="rounded-md border border-slate-200 px-2 py-1 text-xs"
                    value={d.stage}
                    onChange={(e) => run({ deliverableId: d._id, stage: e.target.value as DStage })}
                  >
                    {stageOptions(detail.canManage).map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Badge tone={DELIVERABLE_STAGE.tone(d.stage)}>{DELIVERABLE_STAGE.label(d.stage)}</Badge>
                )}
              </td>
              <td>{formatDay(d.dueAt)}</td>
              <td className="whitespace-nowrap text-right">
                {detail.canManage && (
                  <Button size="sm" variant="ghost" onClick={() => onEdit(d)}>
                    Edit
                  </Button>
                )}
                <OwnerDelete what={`deliverable “${d.title}”`} askReason={false} onDelete={() => removeDeliverable({ deliverableId: d._id })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
