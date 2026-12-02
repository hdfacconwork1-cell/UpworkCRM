"use client";

import { KeyRound, LogOut, MonitorSmartphone, Pencil } from "lucide-react";
import { useState } from "react";
import { PinModal } from "@/components/PinModal";
import { Avatar, Badge, Button, Card, ErrorText, Field, formatDateTime, Loading, Modal, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import { CAPABILITY_LABELS, ROLE_LABELS } from "@/convex/lib/permissions";
import { errorMessage, useApiMutation, useApiQuery, useMe, useSession } from "@/lib/session";

export default function AccountPage() {
  const me = useMe();
  const { signOut } = useSession();
  const account = useApiQuery(api.security.myAccount, {});
  const revoke = useApiMutation(api.security.revokeSession);
  const everywhere = useApiMutation(api.security.signOutEverywhere);
  const [changingPin, setChangingPin] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const run = (p: Promise<unknown>) => {
    setError("");
    setNote("");
    return p.catch((e) => setError(errorMessage(e)));
  };

  const others = account?.sessions.filter((s) => s.state === "active" && !s.current).length ?? 0;

  return (
    <>
      <PageHeader title="My Account & Security" subtitle="Your profile, PIN, sessions and sign-in history." screenId="PAGE-ACCOUNT-SECURITY-01" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          title="My profile"
          actions={
            <Button size="sm" onClick={() => setEditing(true)}>
              <Pencil size={13} /> Edit
            </Button>
          }
        >
          <div className="flex items-center gap-4 p-4">
            <Avatar name={me.name} className="h-12 w-12 text-base" />
            <div>
              <div className="text-lg font-semibold text-slate-800">{me.name}</div>
              <div className="text-sm text-slate-500">
                {me.code}
                {me.title && ` · ${me.title}`}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {me.roles.map((r) => (
                  <Badge key={r} tone="blue">
                    {ROLE_LABELS[r]}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
          <p className="px-4 pb-4 text-xs text-slate-400">Roles and status are changed by an Owner or Admin on the Users page.</p>
        </Card>

        <Card title="Account security">
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="flex justify-between px-4 py-3">
              <dt className="text-slate-500">Sign-in method</dt>
              <dd className="font-medium">6-digit PIN · locks for 15 min after 5 wrong tries</dd>
            </div>
            <div className="flex justify-between px-4 py-3">
              <dt className="text-slate-500">Last sign-in</dt>
              <dd className="font-medium">{formatDateTime(me.lastLoginAt)}</dd>
            </div>
            <div className="flex justify-between px-4 py-3">
              <dt className="text-slate-500">This session ends</dt>
              <dd className="font-medium">{formatDateTime(me.sessionExpiresAt)}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2 border-t border-slate-100 p-4">
            <Button onClick={() => setChangingPin(true)}>
              <KeyRound size={14} /> Change my PIN
            </Button>
            <Button onClick={signOut}>
              <LogOut size={14} /> Sign out
            </Button>
          </div>
          <p className="px-4 pb-4 text-xs text-slate-400">
            Changing your PIN signs out your other sessions. Demo build: no MFA or email recovery — an Owner or Admin can reset a forgotten PIN.
          </p>
        </Card>

        <Card
          title={`Sessions${account ? ` (${account.activeCount} active)` : ""}`}
          actions={
            <>
              <Button
                size="sm"
                disabled={!others}
                onClick={() => run(everywhere({ keepCurrent: true }).then((n) => setNote(`Ended ${n} other session(s).`)))}
              >
                Log out other sessions
              </Button>
              <Button size="sm" variant="danger" onClick={() => run(everywhere({ keepCurrent: false }))}>
                Log out all
              </Button>
            </>
          }
        >
          {!account ? (
            <Loading />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {account.sessions.map((s) => (
                <li key={s._id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <MonitorSmartphone size={16} className="text-slate-400" />
                    <div>
                      <div className="font-medium text-slate-800">
                        {s.device ?? "Unknown device"}
                        {s.current && <span className="ml-1.5 text-xs font-normal text-brand-700">(this browser)</span>}
                      </div>
                      <div className="text-xs text-slate-500">
                        Started {formatDateTime(s.startedAt)}
                        {s.state === "active" ? ` · ends ${formatDateTime(s.expiresAt)}` : ` · ended ${formatDateTime(s.endedAt)}${s.revokedReason ? ` (${s.revokedReason})` : ""}`}
                      </div>
                    </div>
                  </div>
                  {s.state === "active" ? (
                    !s.current && (
                      <Button size="sm" variant="ghost" onClick={() => run(revoke({ sessionId: s._id }))}>
                        End
                      </Button>
                    )
                  ) : (
                    <Badge tone="gray">{s.state === "revoked" ? "Ended" : "Expired"}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(error || note) && (
            <div className="border-t border-slate-100 px-4 py-2">
              {note && <span className="text-xs text-brand-700">{note}</span>}
              <ErrorText>{error}</ErrorText>
            </div>
          )}
        </Card>

        <Card title="Sign-in history">
          {!account ? (
            <Loading />
          ) : account.history.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto text-sm">
              {account.history.map((h) => (
                <li key={h._id} className="flex justify-between gap-3 px-4 py-2">
                  <span className={h.action === "auth.failed_pin" || h.action === "auth.locked" ? "text-red-700" : "text-slate-700"}>{h.summary}</span>
                  <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(h.at)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="px-4 py-2 text-[11px] text-slate-400">A wrong PIN you didn&apos;t enter? Change your PIN and tell an Admin.</p>
        </Card>

        <Card title="What I can do" className="lg:col-span-2">
          <div className="flex flex-wrap gap-2 p-4">
            {me.capabilities.map((c) => (
              <Badge key={c} tone="green">
                {CAPABILITY_LABELS[c]}
              </Badge>
            ))}
          </div>
        </Card>
      </div>
      {changingPin && <PinModal user={me} onClose={() => setChangingPin(false)} />}
      {editing && <EditProfileModal name={me.name} title={me.title} onClose={() => setEditing(false)} />}
    </>
  );
}

function EditProfileModal({ name, title, onClose }: { name: string; title?: string; onClose: () => void }) {
  const update = useApiMutation(api.security.updateMyProfile);
  const [form, setForm] = useState({ name, title: title ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await update({ name: form.name, title: form.title });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title="Edit my profile"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Display name" required>
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Job title">
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  );
}
