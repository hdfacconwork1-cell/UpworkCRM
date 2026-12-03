"use client";

import { ShieldOff } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import type { Capability, Role } from "@/convex/lib/permissions";
import { useReportDenied, useSession } from "@/lib/session";

// UI convenience only: the server enforces the same capability on every call.
// A blocked page visit is still logged, so admins can spot RBAC probing.
export function RequireCap({ cap, roles, children }: { cap?: Capability; roles?: readonly Role[]; children: ReactNode }) {
  const { can, me } = useSession();
  const pathname = usePathname();
  const reportDenied = useReportDenied();
  const blocked = Boolean(me && ((cap && !can(cap)) || (roles && !roles.some((r) => me.roles.includes(r)))));
  useEffect(() => {
    if (blocked) reportDenied(`page ${pathname}`);
  }, [blocked, pathname, reportDenied]);
  if (blocked) {
    return (
      <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
        <ShieldOff className="mb-3 text-slate-400" size={28} />
        <h2 className="font-semibold text-slate-800">No access</h2>
        <p className="mt-1 text-sm text-slate-500">
          Your role doesn&apos;t include access to this page. This visit has been noted in the audit trail.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
