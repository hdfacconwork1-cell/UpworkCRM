"use client";

import { ConvexError } from "convex/values";
import { Button } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const message =
    error instanceof ConvexError && typeof error.data === "string"
      ? error.data
      : "Something went wrong while loading this page.";
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h2 className="font-semibold text-slate-800">Couldn't load this page</h2>
      <p className="mt-2 text-sm text-slate-500">{message}</p>
      <Button variant="primary" className="mt-4" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
