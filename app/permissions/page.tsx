"use client";

import { Check, Minus } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import {
  ALL_ROLES,
  AGENCY_WIDE_ROLES,
  CAPABILITIES,
  CAPABILITY_LABELS,
  ROLE_LABELS,
  roleHas,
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
            <li>Suspending a user ends their sessions immediately.</li>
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
