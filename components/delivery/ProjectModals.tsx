"use client";

import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, msToDay, parseCount } from "@/lib/format";
import { DELIVERABLE_STAGE, PRIORITY, PROJECT_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery } from "@/lib/session";
import { FormSection, Segmented, Select, useTeam } from "../sales/shared";
import { Button, ErrorText, Field, Modal } from "../ui";

export type ProjectDetail = FunctionReturnType<typeof api.projects.get>;
export type DeliverableRow = ProjectDetail["deliverables"][number];

type Priority = (typeof PRIORITY.list)[number]["value"];
type Stage = (typeof PROJECT_STAGE.list)[number]["value"];
type DStage = (typeof DELIVERABLE_STAGE.list)[number]["value"];

function usePeople() {
  const team = useTeam().filter((u) => u.status === "active");
  const pick = (roles: string[]) =>
    team.filter((u) => u.roles.some((r) => roles.includes(r))).map((u) => ({ value: u._id as string, label: u.name }));
  return { pms: pick(["pm"]), leads: pick(["production_lead"]), editors: pick(["editor", "production_lead"]) };
}

const asUser = (v: string) => (v || undefined) as Id<"users"> | undefined;

export function ProjectFormModal({
  project,
  defaultContractId,
  onClose,
  onCreated,
}: {
  project?: ProjectDetail["project"];
  defaultContractId?: Id<"contracts">;
  onClose: () => void;
  onCreated?: (projectId: Id<"projects">) => void;
}) {
  const create = useApiMutation(api.projects.create);
  const update = useApiMutation(api.projects.update);
  const contracts = useApiQuery(api.projects.contractOptions, project ? "skip" : {}) ?? [];
  const people = usePeople();

  const [contractId, setContractId] = useState<string>(defaultContractId ?? "");
  const [title, setTitle] = useState(project?.title ?? "");
  const [scope, setScope] = useState(project?.scope ?? "");
  const [priority, setPriority] = useState<Priority>(project?.priority ?? "normal");
  const [stage, setStage] = useState<Stage>(project?.stage ?? "pm_handoff");
  const [pmId, setPmId] = useState<string>(project?.pmId ?? "");
  const [leadId, setLeadId] = useState<string>(project?.productionLeadId ?? "");
  const [editorId, setEditorId] = useState<string>(project?.leadEditorId ?? "");
  const [start, setStart] = useState(msToDay(project?.startAt));
  const [due, setDue] = useState(msToDay(project?.dueAt));
  const [trello, setTrello] = useState(project?.trelloUrl ?? "");
  const [drive, setDrive] = useState(project?.driveUrl ?? "");
  const [footage, setFootage] = useState(project?.footageUrl ?? "");
  const [revisions, setRevisions] = useState(project?.revisionsIncluded?.toString() ?? "");
  const [blocker, setBlocker] = useState(project?.blocker ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError("");
    const revisionsIncluded = parseCount(revisions);
    if (revisionsIncluded === null) return setError("Included revisions must be a whole number.");
    const fields = {
      title,
      scope,
      priority,
      pmId: asUser(pmId),
      productionLeadId: asUser(leadId),
      leadEditorId: asUser(editorId),
      startAt: dayToMs(start),
      dueAt: dayToMs(due),
      trelloUrl: trello,
      driveUrl: drive,
      footageUrl: footage,
      revisionsIncluded,
    };
    setBusy(true);
    try {
      if (project) {
        await update({ projectId: project._id, stage, blocker, ...fields });
      } else {
        if (!contractId) throw new Error("contract");
        const r = await create({ contractId: contractId as Id<"contracts">, ...fields });
        onCreated?.(r.projectId);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message === "contract" ? "Choose the contract this work belongs to." : errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      width="max-w-3xl"
      title={project ? `Edit project — ${project.code}` : "New project / work order"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {project ? "Save changes" : "Create project"}
          </Button>
        </>
      }
    >
      <FormSection title="Work order">
        {!project && (
          <Field label="Client contract" required hint="Several projects may share one Upwork contract.">
            <Select
              value={contractId}
              onChange={setContractId}
              placeholder={contracts.length ? "Choose a contract" : "No open contracts you can plan"}
              options={contracts.map((c) => ({ value: c.contractId as string, label: c.label }))}
            />
          </Field>
        )}
        <Field label="Project title" required>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Priority">
            <Segmented value={priority} onChange={setPriority} options={PRIORITY.list} />
          </Field>
          {project && (
            <Field label="Stage">
              <Select value={stage} onChange={setStage} options={PROJECT_STAGE.list} />
            </Field>
          )}
          <Field label="Start date">
            <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Due date">
            <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Revisions included">
            <input className="input" value={revisions} onChange={(e) => setRevisions(e.target.value)} />
          </Field>
        </div>
        <Field label="Scope / brief">
          <textarea className="input min-h-[60px]" value={scope} onChange={(e) => setScope(e.target.value)} />
        </Field>
      </FormSection>
      <FormSection title="Team">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="PM" hint={project ? undefined : "Defaults to the client's PM."}>
            <Select value={pmId} onChange={setPmId} placeholder="—" options={people.pms} />
          </Field>
          <Field label="Production lead">
            <Select value={leadId} onChange={setLeadId} placeholder="—" options={people.leads} />
          </Field>
          <Field label="Lead editor">
            <Select value={editorId} onChange={setEditorId} placeholder="—" options={people.editors} />
          </Field>
        </div>
      </FormSection>
      <FormSection title="Links">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Trello board">
            <input className="input" value={trello} onChange={(e) => setTrello(e.target.value)} />
          </Field>
          <Field label="Drive folder">
            <input className="input" value={drive} onChange={(e) => setDrive(e.target.value)} />
          </Field>
          <Field label="Raw footage">
            <input className="input" value={footage} onChange={(e) => setFootage(e.target.value)} />
          </Field>
        </div>
      </FormSection>
      {project && (
        <Field label="Blocker / escalation" hint="Anything here flags the project as at risk.">
          <input className="input" value={blocker} onChange={(e) => setBlocker(e.target.value)} />
        </Field>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

export function DeliverableModal({
  detail,
  deliverable,
  onClose,
}: {
  detail: ProjectDetail;
  deliverable?: DeliverableRow;
  onClose: () => void;
}) {
  const add = useApiMutation(api.projects.addDeliverable);
  const update = useApiMutation(api.projects.updateDeliverable);
  const people = usePeople();
  const [title, setTitle] = useState(deliverable?.title ?? "");
  const [spec, setSpec] = useState(deliverable?.spec ?? "");
  const [editorId, setEditorId] = useState<string>(deliverable?.editorId ?? "");
  const [due, setDue] = useState(msToDay(deliverable?.dueAt));
  const [milestoneId, setMilestoneId] = useState<string>(deliverable?.milestoneId ?? "");
  const [assets, setAssets] = useState(deliverable?.assetsReceived ?? false);
  const [stage, setStage] = useState<DStage>(deliverable?.stage ?? "awaiting_assets");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError("");
    setBusy(true);
    const fields = {
      title,
      spec,
      editorId: asUser(editorId),
      dueAt: dayToMs(due),
      milestoneId: (milestoneId || undefined) as Id<"milestones"> | undefined,
      assetsReceived: assets,
    };
    try {
      if (deliverable) await update({ deliverableId: deliverable._id, stage, ...fields });
      else await add({ projectId: detail.project._id, ...fields });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      width="max-w-2xl"
      title={deliverable ? "Edit deliverable" : "Add deliverable"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Deliverable" required>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Episode 12" />
        </Field>
        <Field label="Spec">
          <input className="input" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="e.g. 16:9, 12 min + thumbnail" />
        </Field>
        <Field label="Editor">
          <Select value={editorId} onChange={setEditorId} placeholder="Unassigned" options={people.editors} />
        </Field>
        <Field label="Due date">
          <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label="Billing milestone">
          <Select
            value={milestoneId}
            onChange={setMilestoneId}
            placeholder="None"
            options={detail.milestones.filter((m) => !m.cancelledAt).map((m) => ({ value: m._id as string, label: `${m.code} ${m.title}` }))}
          />
        </Field>
        {deliverable && (
          <Field label="Stage">
            <Select value={stage} onChange={setStage} options={DELIVERABLE_STAGE.list} />
          </Field>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={assets} onChange={(e) => setAssets(e.target.checked)} />
        Client assets received
      </label>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

export function FeedbackModal({ detail, onClose }: { detail: ProjectDetail; onClose: () => void }) {
  const record = useApiMutation(api.projects.recordFeedback);
  const [feedback, setFeedback] = useState("");
  const [startRevision, setStartRevision] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const p = detail.project;
  const nextRound = p.revisionRound + 1;
  const beyond = startRevision && p.revisionsIncluded !== undefined && nextRound > p.revisionsIncluded;
  return (
    <Modal
      open
      title="Record client feedback"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                await record({ projectId: p._id, feedback, startRevision });
                onClose();
              } catch (e) {
                setError(errorMessage(e));
                setBusy(false);
              }
            }}
          >
            Save feedback
          </Button>
        </>
      }
    >
      <Field label="Feedback" required>
        <textarea className="input min-h-[90px]" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={startRevision} onChange={(e) => setStartRevision(e.target.checked)} />
        Start revision round {nextRound}
      </label>
      {beyond && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          Round {nextRound} is beyond the {p.revisionsIncluded} included revision(s). Consider a paid change request.
        </p>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
