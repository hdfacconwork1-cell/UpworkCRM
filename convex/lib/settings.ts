import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { DEFAULT_TIMING, type Timing } from "./timing";

export type AppSettings = Omit<Doc<"appSettings">, "_id" | "_creationTime" | "updatedBy" | "updatedAt"> & {
  updatedAt?: number;
  updatedBy?: Doc<"appSettings">["updatedBy"];
};

export const DEFAULT_SETTINGS: AppSettings = {
  currency: "USD",
  timeZone: "Asia/Karachi",
  weekStartsOn: "monday",
  serviceCategories: ["YouTube editing", "Short-form / Reels", "Podcast editing", "Motion graphics", "Thumbnails"],
  integrations: {},
};

export async function loadSettings(ctx: QueryCtx): Promise<AppSettings> {
  const row = await ctx.db.query("appSettings").first();
  if (!row) return DEFAULT_SETTINGS;
  const { _id, _creationTime, ...rest } = row;
  return rest;
}

// The timing rule version in force at `at` (default: now). Defaults if none.
export async function timingVersionAt(ctx: QueryCtx, at = Date.now()) {
  return await ctx.db
    .query("timingRules")
    .withIndex("by_effective", (q) => q.lte("effectiveFrom", at))
    .order("desc")
    .first();
}

export async function loadTiming(ctx: QueryCtx, at = Date.now()): Promise<Timing> {
  const row = await timingVersionAt(ctx, at);
  if (!row) return DEFAULT_TIMING;
  return { reviewDays: row.reviewDays, holdDays: row.holdDays, hourlyDays: row.hourlyDays, staleDays: row.staleDays };
}
