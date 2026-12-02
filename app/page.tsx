"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Loading } from "@/components/ui";
import { ALL_NAV_ITEMS } from "@/lib/nav";
import { useSession } from "@/lib/session";

// Send each person to the first page their role can open.
export default function Home() {
  const router = useRouter();
  const { can } = useSession();
  useEffect(() => {
    const first = ALL_NAV_ITEMS.find((i) => !i.cap || can(i.cap));
    router.replace(first?.href ?? "/account");
  }, [router, can]);
  return <Loading />;
}
