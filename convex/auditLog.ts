import { v } from "convex/values";
import { authedQuery } from "./lib/functions";

export const recent = authedQuery({
  args: {
    entityType: v.optional(v.string()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("audit.read");
    const limit = Math.min(args.limit ?? 200, 500);
    // Scan newest first; filters are applied in memory (fine at demo scale).
    const events = await ctx.db
      .query("auditEvents")
      .withIndex("by_at")
      .order("desc")
      .take(2000);
    const term = args.search?.trim().toLowerCase();
    return events
      .filter((e) => !args.entityType || e.entityType === args.entityType)
      .filter(
        (e) =>
          !term ||
          e.summary.toLowerCase().includes(term) ||
          e.actorName.toLowerCase().includes(term) ||
          (e.entityCode ?? "").toLowerCase().includes(term) ||
          e.action.toLowerCase().includes(term),
      )
      .slice(0, limit);
  },
});
