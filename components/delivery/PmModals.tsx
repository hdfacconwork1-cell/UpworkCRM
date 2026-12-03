"use client";

import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { dayToMs, msToDay } from "@/lib/format";
import { PRIORITY, PROJECT_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery } from "@/lib/session";
import { Select } from "../sales/shared";
import { Button, ErrorText, Field, Modal } from "../ui";

type Stage = Doc<"projects">["stage"];
type Priority = Doc<"projects">["priority"];

export type QuickRow = {
  _id: Id<"projects">;
  code: string;
  title: string;
  client: { name: string };
  stage: Stage;
  priority: Priority;
  dueAt?: number;
  editorId?: Id<"users">;
  nextAction?: string;
  nextActionDueAt?: number;
};

/** One-stop quick update from the PM Workspace. `waiting` pre-fills "Mark waiting on client". */
export function QuickUpdateModal({ row, waiting, onClose }: { row: QuickRow; waiting?: boolean; onClose: () => void }) {
  const update = useApiMutation(api.pm.quickUpdate);
  const editors = useApiQuery(api.pm.editorOptions, {}) ?? [];
  const [stage, setStage] = useState<Stage>(waiting ? "waiting_assets" : row.stage);
  const [priority, setPriority] = useState<Priority>(row.priority);
  const [due, setDue] = useState(msToDay(row.dueAt));
  const [editorId, setEditorId] = useState<string>(row.editorId ?? "");
  const [nextAction, setNextAction] = useState(waiting && !row.nextAction ? "Follow up with the client" : (row.nextAction ?? ""));
  const [nextDue, setNextDue] = useState(msToDay(row.nextActionDueAt));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const dueAt = due ? dayToMs(due) : null;
      const nextActionDueAt = nextDue ? dayToMs(nextDue) : null;
      if (dueAt === undefined || nextActionDueAt === undefined) throw new Error("date");
      // Send only what changed, so the audit trail shows exactly what the PM did.
      await update({
        projectId: row._id,
        ...(stage !== row.stage && { stage }),
        ...(priority !== row.priority && { priority }),
        ...((dueAt ?? undefined) !== row.dueAt && { dueAt }),
        ...((editorId || undefined) !== row.editorId && { leadEditorId: (editorId || null) as Id<"users"> | null }),
        ...((nextAction.trim() || undefined) !== row.nextAction && { nextAction: nextAction.trim() || null }),
        ...((nextActionDueAt ?? undefined) !== row.nextActionDueAt && { nextActionDueAt }),
        note: note || undefined,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message === "date" ? "Check the dates." : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={waiting ? `Waiting on client · ${row.title}` : `Update ${row.code}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save update"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-500">
          {row.client.name} · {row.title}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stage">
            <Select value={stage} onChange={setStage} options={PROJECT_STAGE.list} />
          </Field>
          <Field label="Priority">
            <Select value={priority} onChange={setPriority} options={PRIORITY.list} />
          </Field>
          <Field label="Deadline">
            <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Assigned editor">
            <Select value={editorId} onChange={setEditorId} placeholder="Unassigned" options={editors.map((u) => ({ value: u._id as string, label: u.name }))} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <Field label="Next action" hint="The one next step you own. Tick it off in Today's Priorities.">
            <input className="input" maxLength={200} value={nextAction} onChange={(e) => setNextAction(e.target.value)} />
          </Field>
          <Field label="Do by">
            <input type="date" className="input" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
          </Field>
        </div>
        <Field label="Note for the history" hint="Optional — e.g. why the deadline moved.">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  );
}
