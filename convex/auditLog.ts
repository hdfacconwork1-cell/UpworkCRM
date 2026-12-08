import { v } from "convex/values";
import { authedQuery } from "./lib/functions";

// PAGE-SECURITY-AUDIT-01: search the append-only trail by actor, record type,
// action, time and text (including before/after values).
export const recent = authedQuery({
  args: {
    entityType: v.optional(v.string()),
    actorId: v.optional(v.id("users")),
    action: v.optional(v.string()), // prefix, e.g. "finance." or "security.denied"
    from: v.optional(v.number()),
    to: v.optional(v.number()), // inclusive day (UTC midnight)
    search: v.optional(v.string()),
    overridesOnly: v.optional(v.boolean()), // Owner overrides and Owner-only actions
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("audit.read");
    const limit = Math.min(args.limit ?? 200, 500);
    const to = args.to !== undefined ? args.to + 24 * 60 * 60 * 1000 - 1 : undefined;
    const base = args.actorId
      ? ctx.db.query("auditEvents").withIndex("by_actor", (q) => {
          const a = q.eq("actorId", args.actorId);
          return args.from !== undefined ? (to !== undefined ? a.gte("at", args.from).lte("at", to) : a.gte("at", args.from)) : to !== undefined ? a.lte("at", to) : a;
        })
      : ctx.db.query("auditEvents").withIndex("by_at", (q) =>
          args.from !== undefined ? (to !== undefined ? q.gte("at", args.from).lte("at", to) : q.gte("at", args.from)) : to !== undefined ? q.lte("at", to) : q,
        );
    // Newest first; remaining filters in memory over a bounded scan.
    const events = await base.order("desc").take(3000);
    const term = args.search?.trim().toLowerCase();
    const rows = events
      .filter((e) => !args.overridesOnly || e.override)
      .filter((e) => !args.entityType || e.entityType === args.entityType)
      .filter((e) => !args.action || e.action.startsWith(args.action))
      .filter((e) => {
        if (!term) return true;
        const hay = [e.summary, e.actorName, e.entityCode ?? "", e.action, e.reason ?? ""].join(" ").toLowerCase();
        if (hay.includes(term)) return true;
        if (e.before === undefined && e.after === undefined) return false;
        return JSON.stringify([e.before, e.after]).toLowerCase().includes(term);
      });
    return { rows: rows.slice(0, limit), total: rows.length, scanned: events.length, truncated: events.length === 3000 };
  },
});

// Records needing review on the audit page: denied actions and sign-in trouble in the last 7 days.
export const securitySummary = authedQuery({
  args: {},
  handler: async (ctx) => {
    ctx.viewer.require("audit.read");
    const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const count = async (action: string) =>
      (await ctx.db.query("auditEvents").withIndex("by_action", (q) => q.eq("action", action).gte("at", since)).collect()).length;
    return {
      denied: await count("security.denied"),
      failedPins: await count("auth.failed_pin"),
      lockouts: await count("auth.locked"),
      signIns: await count("auth.signed_in"),
      settingsChanges: (await count("settings.updated")) + (await count("settings.timing_published")),
      exports: await count("backup.exported"),
      ownerOverrides: (await ctx.db.query("auditEvents").withIndex("by_at", (q) => q.gte("at", since)).collect()).filter((e) => e.override).length,
    };
  },
});
