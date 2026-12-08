"use client";

import { ShieldAlert, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage, useApiQuery, useIsOwner } from "@/lib/session";
import { Button, ErrorText, Field, Modal } from "./ui";

// Owner-only controls. They render nothing for other roles; the server
// checks again, so hiding is never the protection.

type ImpactKind = "client" | "contract" | "milestone" | "lead" | "financialEvent" | "project";

/** A small "Owner override" tag for places where the Owner may edit past a lock. */
export function OwnerOverrideNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
      <ShieldAlert size={14} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Delete button + confirmation. `onDelete` receives the optional reason; it
 * should call the admin mutation. The dialog lists what goes with the record
 * when `impact` is given.
 */
export function OwnerDelete({
  what,
  title,
  description,
  impact,
  onDelete,
  onDone,
  size = "sm",
  variant = "ghost",
  label = "Delete",
  askReason = true,
  confirmLabel,
}: {
  what: string; // e.g. "bid BID-2026-0013"
  title?: string;
  description?: ReactNode;
  impact?: { kind: ImpactKind; id: string };
  onDelete: (reason?: string) => Promise<unknown>;
  onDone?: () => void;
  size?: "sm" | "md";
  variant?: "ghost" | "secondary" | "danger";
  label?: string;
  askReason?: boolean;
  confirmLabel?: string;
}) {
  const isOwner = useIsOwner();
  const [open, setOpen] = useState(false);
  if (!isOwner) return null;
  return (
    <>
      <Button
        size={size}
        variant={variant}
        className={variant === "ghost" ? "text-red-600 hover:bg-red-50" : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={`Delete ${what} (Owner)`}
      >
        <Trash2 size={size === "sm" ? 12 : 14} /> {label}
      </Button>
      {open && (
        <ConfirmDelete
          what={what}
          title={title}
          description={description}
          impact={impact}
          askReason={askReason}
          confirmLabel={confirmLabel}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            await onDelete(reason);
            setOpen(false);
            onDone?.();
          }}
        />
      )}
    </>
  );
}

function ConfirmDelete({
  what,
  title,
  description,
  impact,
  askReason,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  what: string;
  title?: string;
  description?: ReactNode;
  impact?: { kind: ImpactKind; id: string };
  askReason: boolean;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (reason?: string) => Promise<void>;
}) {
  const effect = useApiQuery(api.admin.deleteImpact, impact ? { kind: impact.kind, id: impact.id } : "skip");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blocked = effect?.blocked;
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim() || undefined);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={title ?? `Delete ${what}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={go} disabled={busy || Boolean(blocked) || (impact !== undefined && effect === undefined)}>
            <Trash2 size={14} /> {confirmLabel ?? "Delete permanently"}
          </Button>
        </>
      }
    >
      {blocked ? (
        <ErrorText>{blocked}</ErrorText>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            {description ?? <>This permanently removes {what}. Totals, dashboards and reports update straight away.</>}
          </p>
          {effect && effect.lines.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <div className="font-semibold">Also deleted:</div>
              <ul className="mt-1 list-disc pl-5">
                {effect.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {askReason && (
            <Field label="Reason (recorded in the activity log)">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional, e.g. duplicate entry" />
            </Field>
          )}
          <p className="text-xs text-slate-500">The audit trail keeps a snapshot of what was deleted, flagged as an Owner override.</p>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/** Shown in place of a record's page once it no longer exists. */
export function DeletedRecord({ what, backHref, backLabel }: { what: string; backHref: string; backLabel: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h2 className="font-semibold text-slate-800">This {what} no longer exists</h2>
      <p className="mt-2 text-sm text-slate-500">It was deleted. The activity log keeps a record of what it held.</p>
      <a href={backHref} className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">
        {backLabel}
      </a>
    </div>
  );
}
