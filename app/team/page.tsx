"use client";

import { KeyRound, LogOut, Pencil, Plus, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  formatDateTime,
  Loading,
  Modal,
  PageHeader,
  Stat,
} from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ALL_ROLES, ROLE_LABELS, type Role } from "@/convex/lib/permissions";
import {
  errorMessage,
  useApiMutation,
  useApiQuery,
  useMe,
  useSession,
} from "@/lib/session";
import { PinModal } from "@/components/PinModal";

type Status = "active" | "suspended" | "inactive";

type TeamRow = {
  _id: Id<"users">;
  code: string;
  name: string;
  title?: string;
  email?: string;
  roles: Role[];
  status: Status;
  hasPin?: boolean;
  lastLoginAt?: number;
  lockedUntil?: number;
};

const STATUS_TONE = { active: "green", suspended: "red", inactive: "gray" } as const;

export default function TeamPage() {
  const me = useMe();
  const { can } = useSession();
  const manage = can("team.manage");
  const users = useApiQuery(api.team.list, {}) as TeamRow[] | undefined;
  const loadDemo = useApiMutation(api.seed.loadDemoTeam);

  const [editing, setEditing] = useState<TeamRow | "new" | null>(null);
  const [pinFor, setPinFor] = useState<TeamRow | null>(null);
  const [accessFor, setAccessFor] = useState<TeamRow | null>(null);
  const [seedError, setSeedError] = useState("");

  const count = (pred: (u: TeamRow) => boolean) => users?.filter(pred).length ?? 0;
  const hasAny = (u: TeamRow, roles: Role[]) => u.roles.some((r) => roles.includes(r));

  return (
    <>
      <PageHeader
        title="Users & Team Access"
        subtitle="Team members, their roles, and who can sign in."
        screenId="PAGE-TEAM-USERS-01"
        actions={
          manage && (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus size={16} /> Add team member
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Team members" value={users?.length ?? "—"} />
        <Stat label="Active" value={count((u) => u.status === "active")} />
        <Stat label="Bidders" value={count((u) => hasAny(u, ["bidder"]))} />
        <Stat
          label="PM & production"
          value={count((u) => hasAny(u, ["pm", "production_lead", "editor"]))}
        />
        <Stat
          label="Finance / admin"
          value={count((u) => hasAny(u, ["finance", "admin"]))}
        />
      </div>

      {me.roles.includes("owner") && users?.length === 1 && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 p-4">
          <div>
            <div className="font-semibold text-brand-900">Start with a demo team?</div>
            <div className="text-sm text-slate-600">
              Adds 10 fictional team members and 4 Upwork profiles. Set their PINs
              afterwards.
            </div>
          </div>
          <Button
            variant="primary"
            onClick={() => {
              setSeedError("");
              loadDemo({}).catch((e) => setSeedError(errorMessage(e)));
            }}
          >
            <Sparkles size={16} /> Load demo team
          </Button>
          <div className="w-full">
            <ErrorText>{seedError}</ErrorText>
          </div>
        </div>
      )}

      <Card title="Users with role and sign-in status" bodyClassName="overflow-x-auto">
        {users === undefined ? (
          <Loading />
        ) : users.length === 0 ? (
          <EmptyState>No team members yet.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Roles</th>
                <th>Status</th>
                {manage && <th>PIN</th>}
                {manage && <th>Last sign-in</th>}
                {manage && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u._id}>
                  <td>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} />
                      <div>
                        <div className="font-medium text-slate-800">
                          {u.name}
                          {u._id === me._id && (
                            <span className="ml-1.5 text-xs font-normal text-slate-400">(you)</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {u.code}
                          {u.email && ` · ${u.email}`}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((r) => (
                        <Badge key={r} tone={r === "owner" ? "purple" : "blue"}>
                          {ROLE_LABELS[r]}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[u.status]}>{u.status}</Badge>
                  </td>
                  {manage && (
                    <td>
                      {u.lockedUntil && u.lockedUntil > Date.now() ? (
                        <Badge tone="red">Locked</Badge>
                      ) : u.hasPin ? (
                        <Badge tone="green">Set</Badge>
                      ) : (
                        <Badge tone="amber">Not set</Badge>
                      )}
                    </td>
                  )}
                  {manage && (
                    <td className="text-slate-500">{formatDateTime(u.lastLoginAt)}</td>
                  )}
                  {manage && (
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => setAccessFor(u)}>
                          <ShieldCheck size={13} /> Access
                        </Button>
                        <Button size="sm" onClick={() => setPinFor(u)}>
                          <KeyRound size={13} /> {u.hasPin ? "Reset PIN" : "Set PIN"}
                        </Button>
                        <Button size="sm" onClick={() => setEditing(u)}>
                          <Pencil size={13} /> Edit
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {editing && (
        <UserFormModal
          user={editing === "new" ? null : editing}
          canGrantOwner={me.roles.includes("owner")}
          onClose={() => setEditing(null)}
        />
      )}
      {pinFor && <PinModal user={pinFor} onClose={() => setPinFor(null)} />}
      {accessFor && <AccessModal user={accessFor} onClose={() => setAccessFor(null)} />}
    </>
  );
}

function UserFormModal({
  user,
  canGrantOwner,
  onClose,
}: {
  user: TeamRow | null;
  canGrantOwner: boolean;
  onClose: () => void;
}) {
  const create = useApiMutation(api.team.create);
  const update = useApiMutation(api.team.update);
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [title, setTitle] = useState(user?.title ?? "");
  const [roles, setRoles] = useState<Role[]>(user?.roles ?? []);
  const [status, setStatus] = useState<Status>(user?.status ?? "active");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const toggle = (r: Role) =>
    setRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      if (user) {
        await update({ userId: user._id, name, email, title, roles, status });
      } else {
        await create({ name, email, title, roles });
      }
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
      title={user ? `Edit ${user.name}` : "Add team member"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            {user ? "Save changes" : "Add member"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" required>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Job title">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      </div>
      <Field label="Work email" hint="For reference only — the demo signs in with a PIN.">
        <input
          className="input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <div>
        <span className="mb-1.5 block text-xs font-semibold text-slate-600">
          Roles <span className="text-red-500">*</span>
        </span>
        <div className="grid grid-cols-2 gap-2">
          {ALL_ROLES.map((r) => {
            const locked = r === "owner" && !canGrantOwner;
            return (
              <label
                key={r}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                  roles.includes(r) ? "border-brand-600 bg-brand-50" : "border-slate-200"
                } ${locked ? "opacity-50" : "cursor-pointer"}`}
              >
                <input
                  type="checkbox"
                  className="accent-brand-700"
                  checked={roles.includes(r)}
                  disabled={locked}
                  onChange={() => toggle(r)}
                />
                {ROLE_LABELS[r]}
              </label>
            );
          })}
        </div>
      </div>
      {user && (
        <Field
          label="Account status"
          hint="Suspending or deactivating signs the person out everywhere immediately."
        >
          <select
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as Status)}
          >
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

// Access audit for one user: sessions, sign-in history and refused actions.
function AccessModal({ user, onClose }: { user: TeamRow; onClose: () => void }) {
  const data = useApiQuery(api.security.userAccess, { userId: user._id });
  const revoke = useApiMutation(api.security.revokeUserSessions);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  return (
    <Modal open title={`Access audit · ${user.name}`} onClose={onClose} width="max-w-2xl">
      {!data ? (
        <Loading />
      ) : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Last sign-in" value={<span className="text-sm">{formatDateTime(data.lastLoginAt)}</span>} />
            <Stat label="Active sessions" value={data.activeSessions.length} />
            <Stat label="Wrong PINs now" value={data.failedPinAttempts} hint={data.lockedUntil ? `Locked until ${formatDateTime(data.lockedUntil)}` : undefined} />
          </div>
          {data.activeSessions.length > 0 && (
            <div>
              <div className="mb-1 font-semibold text-slate-700">Active sessions</div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {data.activeSessions.map((s) => (
                  <li key={s._id} className="flex justify-between px-3 py-2">
                    <span>{s.device ?? "Unknown device"}</span>
                    <span className="text-xs text-slate-500">
                      since {formatDateTime(s.startedAt)} · ends {formatDateTime(s.expiresAt)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-center gap-3">
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setError("");
                    revoke({ userId: user._id })
                      .then((n) => setNote(`Ended ${n} session(s).`))
                      .catch((e) => setError(errorMessage(e)));
                  }}
                >
                  <LogOut size={13} /> End all sessions
                </Button>
                {note && <span className="text-xs text-brand-700">{note}</span>}
                <ErrorText>{error}</ErrorText>
              </div>
            </div>
          )}
          <div>
            <div className="mb-1 font-semibold text-slate-700">Sign-in history</div>
            {data.history.length === 0 ? (
              <p className="text-slate-500">No sign-in activity yet.</p>
            ) : (
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {data.history.map((h) => (
                  <li key={h._id} className="flex justify-between gap-3 px-3 py-1.5">
                    <span className={h.action === "auth.failed_pin" || h.action === "auth.locked" ? "text-red-700" : "text-slate-700"}>{h.summary}</span>
                    <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(h.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="mb-1 font-semibold text-slate-700">Refused actions (30 days)</div>
            {data.denied.length === 0 ? (
              <p className="text-slate-500">None.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-red-100">
                {data.denied.map((d) => (
                  <li key={d._id} className="flex justify-between px-3 py-1.5">
                    <span className="font-mono text-xs text-red-700">{d.where}</span>
                    <span className="text-xs text-slate-500">{formatDateTime(d.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
