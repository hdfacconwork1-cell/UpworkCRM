"use client";

import { ShieldOff } from "lucide-react";
import type { ReactNode } from "react";
import type { Capability } from "@/convex/lib/permissions";
import { useSession } from "@/lib/session";

// UI convenience only: the server enforces the same capability on every call.
export function RequireCap({ cap, children }: { cap?: Capability; children: ReactNode }) {
  const { can } = useSession();
  if (cap && !can(cap)) {
    return (
      <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
        <ShieldOff className="mb-3 text-slate-400" size={28} />
        <h2 className="font-semibold text-slate-800">No access</h2>
        <p className="mt-1 text-sm text-slate-500">
          Your role doesn't include access to this page.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
