"use client";

import { Pencil, Plus, UserCog } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  formatDate,
  formatDateTime,
  Loading,
  Modal,
  PageHeader,
  Stat,
} from "@/components/ui";
import { api } from "@/convex/_generated/api";
import { OwnerDelete } from "@/components/OwnerActions";
import type { Id } from "@/convex/_generated/dataModel";
import type { Role } from "@/convex/lib/permissions";
import {
  errorMessage,
  useApiMutation,
  useApiQuery,
  useIsOwner,
  useSession,
} from "@/lib/session";

type Kind = "bidder" | "pm" | "backup";
const KIND_LABEL: Record<Kind, string> = { bidder: "Bidder", pm: "PM", backup: "Backup" };

export default function ProfilesPage() {
  const { can } = useSession();
  const manage = can("profiles.manage");
  const profiles = useApiQuery(api.profiles.list, {});
  const history = useApiQuery(api.profiles.history, {});
  const isOwner = useIsOwner();
  const removeAssignment = useApiMutation(api.admin.deleteAssignment);
  const removeProfile = useApiMutation(api.admin.deleteProfile);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<NonNullable<typeof profiles>[number] | null>(null);
  const [assigning, setAssigning] = useState<NonNullable<typeof profiles>[number] | null>(null);

  const now = Date.now();
  const unassigned = profiles?.filter((p) => p.status === "active" && !p.bidder).length ?? 0;

  return (
    <>
      <PageHeader
        title="Upwork Profile Assignments"
        subtitle="Which bidder and PM are responsible for each Upwork profile, with full history."
        screenId="PAGE-UPWORK-PROFILES-01"
        actions={
          manage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> Add profile
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Upwork profiles" value={profiles?.length ?? "—"} />
        <Stat
          label="Active"
          value={profiles?.filter((p) => p.status === "active").length ?? "—"}
        />
        <Stat label="Without a bidder" value={unassigned} hint="Active profiles" />
        <Stat
          label="Assignment changes"
          value={history?.length ?? "—"}
          hint="History preserved"
        />
      </div>

      <Card title="Upwork profile → bidder → PM responsibility" className="mb-6" bodyClassName="overflow-x-auto">
        {profiles === undefined ? (
          <Loading />
        ) : profiles.length === 0 ? (
          <EmptyState>No Upwork profiles you can see yet.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Profile</th>
                <th>Current bidder</th>
                <th>Default PM</th>
                <th>Backup</th>
                <th>Status</th>
                <th>Last change</th>
                {manage && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {profiles.map((p) => (
                <tr key={p._id}>
                  <td>
                    <div className="font-medium text-slate-800">{p.reportingLabel}</div>
                    <div className="text-xs text-slate-500">
                      {p.code}
                      {p.region && ` · ${p.region}`}
                      {p.niche && ` · ${p.niche}`}
                    </div>
                  </td>
                  <td>{p.bidder?.name ?? <span className="text-amber-600">Unassigned</span>}</td>
                  <td>{p.pm?.name ?? <span className="text-slate-400">—</span>}</td>
                  <td>
                    {p.backup?.name ? (
                      <span>
                        {p.backup.name}
                        <span className="block text-xs text-slate-500">
                          until {formatDate(p.backup.endAt)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td>
                    <Badge tone={p.status === "active" ? "green" : "gray"}>{p.status}</Badge>
                  </td>
                  <td className="text-slate-500">{formatDate(p.lastChangeAt || p._creationTime)}</td>
                  {manage && (
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" onClick={() => setAssigning(p)}>
                          <UserCog size={13} /> Assign
                        </Button>
                        <Button size="sm" onClick={() => setEditing(p)}>
                          <Pencil size={13} /> Edit
                        </Button>
                        <OwnerDelete
                          what={`profile ${p.name}`}
                          askReason={false}
                          description={<>A profile can be deleted only while no bids, leads, clients or ledger events use it. Otherwise set it inactive.</>}
                          onDelete={() => removeProfile({ profileId: p._id })}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="Assignment history (effective-dated)" className="xl:col-span-2" bodyClassName="overflow-x-auto">
          {history === undefined ? (
            <Loading />
          ) : history.length === 0 ? (
            <EmptyState>No assignments yet.</EmptyState>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Profile</th>
                  <th>Role</th>
                  <th>Person</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Assigned by</th>
                  {isOwner && <th />}
                </tr>
              </thead>
              <tbody>
                {history.map((a) => {
                  const current = a.startAt <= now && (!a.endAt || a.endAt > now);
                  return (
                    <tr key={a._id}>
                      <td className="font-medium">{a.profileName}</td>
                      <td>{KIND_LABEL[a.kind]}</td>
                      <td>{a.user?.name ?? "—"}</td>
                      <td className="text-slate-500">{formatDateTime(a.startAt)}</td>
                      <td>
                        {current && !a.endAt ? (
                          <Badge tone="green">Current</Badge>
                        ) : (
                          <span className="text-slate-500">{formatDateTime(a.endAt)}</span>
                        )}
                      </td>
                      <td className="text-slate-500">
                        {a.assignedByName}
                        {a.reason && <span className="block text-xs">{a.reason}</span>}
                      </td>
                      {isOwner && (
                        <td className="text-right">
                          <OwnerDelete
                            what="this assignment"
                            label=""
                            askReason={false}
                            description={<>This removes {a.user?.name ?? "the person"}&apos;s {KIND_LABEL[a.kind]} assignment from the history. Who can see the profile changes straight away.</>}
                            onDelete={() => removeAssignment({ assignmentId: a._id })}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Profile-level rules">
          <ul className="space-y-3 p-4 text-sm text-slate-600">
            <li>Changing a bidder ends the old assignment and starts a new one — history is never rewritten.</li>
            <li>Bids and sales credit keep their original bidder, even after reassignment.</li>
            <li>Backup access is temporary and needs an end date.</li>
            <li>Bidders and PMs only see the profiles they're currently assigned to.</li>
            <li className="rounded-lg bg-brand-50 p-3 text-xs text-brand-900">
              Upwork login credentials are never stored here. Profiles are reporting records only.
            </li>
          </ul>
        </Card>
      </div>

      {creating && <ProfileFormModal onClose={() => setCreating(false)} />}
      {editing && <ProfileFormModal profile={editing} onClose={() => setEditing(null)} />}
      {assigning && <AssignModal profile={assigning} onClose={() => setAssigning(null)} />}
    </>
  );
}

function ProfileFormModal({
  profile,
  onClose,
}: {
  profile?: {
    _id: Id<"upworkProfiles">;
    name: string;
    reportingLabel: string;
    niche?: string;
    region?: string;
    status: "active" | "inactive";
  };
  onClose: () => void;
}) {
  const create = useApiMutation(api.profiles.create);
  const update = useApiMutation(api.profiles.update);
  const [name, setName] = useState(profile?.name ?? "");
  const [label, setLabel] = useState(profile?.reportingLabel ?? "");
  const [niche, setNiche] = useState(profile?.niche ?? "");
  const settings = useApiQuery(api.settings.get, {});
  const [region, setRegion] = useState(profile?.region ?? "");
  const [status, setStatus] = useState(profile?.status ?? "active");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      if (profile) {
        await update({ profileId: profile._id, reportingLabel: label, niche, region, status });
      } else {
        await create({ name, reportingLabel: label, niche, region });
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
      title={profile ? `Edit profile ${profile.name}` : "Add Upwork profile"}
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
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Profile name" required hint={profile ? "Name can't change after creation." : undefined}>
          <input
            className="input"
            value={name}
            disabled={Boolean(profile)}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Reporting label" hint="Shown on reports, e.g. “Faizan (Video)”">
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Functional niche">
          <input className="input" list="service-categories" value={niche} onChange={(e) => setNiche(e.target.value)} />
          <datalist id="service-categories">
            {(settings?.settings.serviceCategories ?? []).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="Region">
          <input className="input" value={region} onChange={(e) => setRegion(e.target.value)} />
        </Field>
      </div>
      {profile && (
        <Field label="Status">
          <select
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as "active" | "inactive")}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

function AssignModal({
  profile,
  onClose,
}: {
  profile: {
    _id: Id<"upworkProfiles">;
    name: string;
    bidder: { _id: Id<"users">; name: string } | null;
    pm: { _id: Id<"users">; name: string } | null;
  };
  onClose: () => void;
}) {
  const users = useApiQuery(api.team.list, {});
  const assign = useApiMutation(api.profiles.assign);
  const [kind, setKind] = useState<Kind>("bidder");
  const [userId, setUserId] = useState<string>("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const neededRole: Role = kind === "pm" ? "pm" : "bidder";
  const candidates =
    users?.filter(
      (u) =>
        u.status === "active" &&
        (u.roles.includes(neededRole) || u.roles.includes("buh")),
    ) ?? [];
  const current = kind === "bidder" ? profile.bidder : kind === "pm" ? profile.pm : null;

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await assign({
        profileId: profile._id,
        kind,
        userId: (userId || undefined) as Id<"users"> | undefined,
        endAt: endDate ? new Date(`${endDate}T23:59:59`).getTime() : undefined,
        reason,
      });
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
      title={`Assign — ${profile.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            Save assignment
          </Button>
        </>
      }
    >
      <Field label="Responsibility">
        <div className="flex gap-2">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setKind(k);
                setUserId("");
              }}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium ${
                kind === k
                  ? "border-brand-600 bg-brand-50 text-brand-800"
                  : "border-slate-200 text-slate-600"
              }`}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </Field>
      {current && (
        <p className="text-sm text-slate-500">
          Currently: <span className="font-medium text-slate-700">{current.name}</span>. Saving
          ends that assignment now.
        </p>
      )}
      <Field label="Assign to">
        <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">— Leave unassigned —</option>
          {candidates.map((u) => (
            <option key={u._id} value={u._id}>
              {u.name}
            </option>
          ))}
        </select>
      </Field>
      {kind === "backup" && (
        <Field label="Backup access ends" required hint="Temporary access expires automatically.">
          <input
            className="input"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
      )}
      <Field label="Reason">
        <input
          className="input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Shuja on leave"
        />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
