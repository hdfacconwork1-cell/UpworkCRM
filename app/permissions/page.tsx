"use client";

import { Check, Minus } from "lucide-react";
import { useState } from "react";
import { Select, useProfiles, useTeam } from "@/components/sales/shared";
import { Badge, Card, PageHeader } from "@/components/ui";
import {
  ALL_ROLES,
  AGENCY_WIDE_ROLES,
  CAPABILITIES,
  CAPABILITY_LABELS,
  ROLE_LABELS,
  capabilitiesFor,
  roleHas,
  type Role,
} from "@/convex/lib/permissions";

export default function PermissionsPage() {
  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        subtitle="What each role can do. Every action is checked on the server, not just hidden in the UI."
        screenId="PAGE-ACCESS-PERMISSIONS-01"
      />

      <Card title="Role capability matrix" className="mb-6" bodyClassName="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Capability</th>
              {ALL_ROLES.map((r) => (
                <th key={r} className="text-center">
                  {ROLE_LABELS[r]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CAPABILITIES.map((cap) => (
              <tr key={cap}>
                <td>
                  <div className="font-medium text-slate-800">{CAPABILITY_LABELS[cap]}</div>
                  <div className="font-mono text-[11px] text-slate-400">{cap}</div>
                </td>
                {ALL_ROLES.map((r) => (
                  <td key={r} className="text-center">
                    {roleHas(r, cap) ? (
                      <Check size={16} className="mx-auto text-brand-600" />
                    ) : (
                      <Minus size={16} className="mx-auto text-slate-300" />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <EffectiveRights />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Access = role × scope × record">
          <ul className="space-y-2 p-4 text-sm text-slate-600">
            <li>
              <span className="font-medium text-slate-800">Agency-wide roles:</span>{" "}
              {AGENCY_WIDE_ROLES.map((r) => ROLE_LABELS[r]).join(", ")} see every Upwork profile.
            </li>
            <li>
              <span className="font-medium text-slate-800">Scoped roles:</span> bidders and PMs only
              see records on profiles they're currently assigned to (including temporary backup access).
            </li>
            <li>A person can hold several roles; their capabilities combine.</li>
            <li>Suspending a user, or changing or resetting a PIN, ends their other sessions immediately.</li>
            <li>Refused actions and blocked page visits are written to the audit trail and alert Admins.</li>
          </ul>
        </Card>
        <Card title="Protected actions">
          <ul className="space-y-2 p-4 text-sm text-slate-600">
            <li>Only an Owner can grant or remove the Owner role, or reset another Owner's PIN.</li>
            <li>There must always be at least one active Owner.</li>
            <li>Audit history and financial records are append-only — they can't be edited or deleted.</li>
            <li className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              Demo build: the matrix is fixed in code. Custom roles aren't editable from this page.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}

// Preview what a person (or a role combination) can actually do.
function EffectiveRights() {
  const team = useTeam();
  const profiles = useProfiles();
  const [userId, setUserId] = useState("");
  const [roles, setRoles] = useState<Role[]>(["bidder"]);
  const user = team.find((u) => u._id === userId);
  const active = user ? user.roles : roles;
  const caps = capabilitiesFor(active);
  const wide = active.some((r) => AGENCY_WIDE_ROLES.includes(r));
  const assigned = user
    ? profiles.filter((p) => [p.bidder?._id, p.pm?._id, p.backup?._id].includes(user._id))
    : [];

  return (
    <Card title="Preview effective rights" className="mb-6">
      <div className="grid gap-4 p-4 lg:grid-cols-3">
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">Team member</span>
            <Select value={userId} onChange={setUserId} placeholder="— Or pick roles below —" options={team.map((u) => ({ value: u._id as string, label: u.name }))} />
          </label>
          {!user && (
            <div className="flex flex-wrap gap-1.5">
              {ALL_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1 text-xs">
                  <input
                    type="checkbox"
                    checked={roles.includes(r)}
                    onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))}
                  />
                  {ROLE_LABELS[r]}
                </label>
              ))}
            </div>
          )}
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <div className="mb-1 font-semibold text-slate-700">Profile scope</div>
            {active.length === 0
              ? "No roles — no access."
              : wide
                ? "Every Upwork profile (agency-wide role)."
                : user
                  ? assigned.length
                    ? `Only assigned profiles: ${assigned.map((p) => p.name).join(", ")}.`
                    : "Only assigned profiles — currently none."
                  : "Only profiles the person is currently assigned to."}
          </div>
        </div>
        <div className="lg:col-span-2">
          <div className="mb-2 text-xs font-semibold text-slate-600">
            {caps.size} of {CAPABILITIES.length} capabilities
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CAPABILITIES.map((c) => (
              <span key={c} className={caps.has(c) ? "" : "opacity-40 line-through"}>
                <Badge tone={caps.has(c) ? "green" : "gray"}>{CAPABILITY_LABELS[c]}</Badge>
              </span>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
