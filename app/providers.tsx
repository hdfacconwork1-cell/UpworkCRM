"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { preconnect } from "react-dom";
import { SessionProvider } from "@/lib/session";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL!;
const convex = new ConvexReactClient(convexUrl);

export function Providers({ children }: { children: ReactNode }) {
  // Emitted into <head> of the prerendered HTML: the browser resolves DNS and
  // opens TLS to the backend while the JavaScript is still downloading.
  preconnect(convexUrl);
  return (
    <ConvexProvider client={convex}>
      <SessionProvider>{children}</SessionProvider>
    </ConvexProvider>
  );
}
