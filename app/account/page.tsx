"use client";

import { KeyRound, LogOut } from "lucide-react";
import { useState } from "react";
import { PinModal } from "@/components/PinModal";
import { Avatar, Badge, Button, Card, formatDateTime, PageHeader } from "@/components/ui";
import { CAPABILITY_LABELS, ROLE_LABELS } from "@/convex/lib/permissions";
import { useMe, useSession } from "@/lib/session";

export default function AccountPage() {
  const me = useMe();
  const { signOut } = useSession();
  const [changingPin, setChangingPin] = useState(false);

  return (
    <>
      <PageHeader
        title="My Account & Security"
        subtitle="Your profile, PIN and what your role lets you do."
        screenId="PAGE-ACCOUNT-SECURITY-01"
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="My profile">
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
        </Card>
        <Card title="Account security">
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="flex justify-between px-4 py-3">
              <dt className="text-slate-500">Sign-in method</dt>
              <dd className="font-medium">6-digit PIN</dd>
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
          <div className="flex gap-2 border-t border-slate-100 p-4">
            <Button onClick={() => setChangingPin(true)}>
              <KeyRound size={14} /> Change my PIN
            </Button>
            <Button onClick={signOut}>
              <LogOut size={14} /> Sign out
            </Button>
          </div>
          <p className="px-4 pb-4 text-xs text-slate-400">
            Demo build: no MFA or email recovery. If you forget your PIN, ask an Owner or Admin to reset it.
          </p>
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
    </>
  );
}
