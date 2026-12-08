import { v } from "convex/values";
import { audit, fail } from "./lib/core";
import { DAY_MS, utcDay } from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { DEFAULT_SETTINGS, loadSettings, loadTiming, timingVersionAt } from "./lib/settings";
import { DEFAULT_TIMING } from "./lib/timing";

// PAGE-SETTINGS-INTEGRATIONS-01. Everyone may read settings (pickers and
// forecast copy need them); only settings.manage may change them.

function cleanUrl(raw: string | undefined, label: string) {
  const s = raw?.trim();
  if (!s) return undefined;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    fail(`${label}: enter a full https:// link.`);
  }
  if (u.protocol !== "https:") fail(`${label}: only https:// links are allowed.`);
  if (u.username || u.password) fail(`${label}: links must not contain a username or password.`);
  return u.toString();
}

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const get = authedQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await loadSettings(ctx);
    const now = Date.now();
    const current = await timingVersionAt(ctx, now);
    const versions = await ctx.db.query("timingRules").withIndex("by_effective").order("desc").take(50);
    const names = new Map<string, string>();
    for (const id of new Set([...versions.map((x) => x.setBy), ...(settings.updatedBy ? [settings.updatedBy] : [])])) {
      const u = await ctx.db.get(id);
      names.set(id, u?.name ?? "Unknown");
    }
    const i = settings.integrations;
    return {
      settings: { ...settings, updatedByName: settings.updatedBy ? names.get(settings.updatedBy) : undefined },
      timing: await loadTiming(ctx, now),
      timingIsDefault: !current,
      currentVersionId: current?._id,
      defaults: DEFAULT_TIMING,
      versions: versions.map((x) => ({
        ...x,
        setByName: names.get(x.setBy),
        state: x.effectiveFrom > now ? ("scheduled" as const) : x._id === current?._id ? ("in_force" as const) : ("superseded" as const),
      })),
      integrations: [
        { key: "drive", name: "Google Drive", state: i.driveFolderUrl ? "linked" : "not_set", detail: i.driveFolderUrl ?? "Link the shared client-assets folder." },
        { key: "trello", name: "Trello", state: i.trelloBoardUrl ? "linked" : "not_set", detail: i.trelloBoardUrl ?? "Link the production board for reference." },
        {
          key: "upwork",
          name: "Upwork",
          state: "manual" as const,
          detail: i.upworkExportNote ?? "No API access assumed. Transactions arrive by CSV export → Finance › Import, then reviewed before posting.",
        },
      ] as { key: string; name: string; state: "linked" | "not_set" | "manual"; detail: string }[],
      canManage: ctx.viewer.can("settings.manage"),
    };
  },
});

export const update = authedMutation({
  args: {
    currency: v.string(),
    timeZone: v.string(),
    weekStartsOn: v.union(v.literal("monday"), v.literal("sunday")),
    serviceCategories: v.array(v.string()),
    integrations: v.object({
      driveFolderUrl: v.optional(v.string()),
      trelloBoardUrl: v.optional(v.string()),
      upworkExportNote: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("settings.manage");
    const currency = args.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) fail("Currency must be a 3-letter code, e.g. USD.");
    const timeZone = args.timeZone.trim();
    if (!validTimeZone(timeZone)) fail("Unknown time zone. Use an IANA name such as Asia/Karachi.");
    const categories = [...new Set(args.serviceCategories.map((c) => c.trim()).filter(Boolean))];
    if (categories.length > 40) fail("Keep the service list to 40 categories or fewer.");
    if (categories.some((c) => c.length > 60)) fail("Service category names must be 60 characters or fewer.");
    const note = args.integrations.upworkExportNote?.trim();
    if (note && note.length > 300) fail("Keep the Upwork note under 300 characters.");
    const next = {
      currency,
      timeZone,
      weekStartsOn: args.weekStartsOn,
      serviceCategories: categories,
      integrations: {
        driveFolderUrl: cleanUrl(args.integrations.driveFolderUrl, "Google Drive"),
        trelloBoardUrl: cleanUrl(args.integrations.trelloBoardUrl, "Trello"),
        upworkExportNote: note || undefined,
      },
    };
    const row = await ctx.db.query("appSettings").first();
    const { updatedAt: _a, updatedBy: _b, ...before } = row ? await loadSettings(ctx) : DEFAULT_SETTINGS;
    const stamp = { updatedAt: Date.now(), updatedBy: ctx.viewer.user._id };
    if (row) await ctx.db.replace(row._id, { ...next, ...stamp });
    else await ctx.db.insert("appSettings", { ...next, ...stamp });
    await audit(ctx, ctx.viewer.user, {
      action: "settings.updated",
      entityType: "system",
      entityId: "appSettings",
      entityCode: "SETTINGS",
      summary: "System settings updated",
      before,
      after: next,
    });
    return null;
  },
});

const LIMITS = {
  reviewDays: [1, 60, "Review window"],
  holdDays: [0, 30, "Security hold"],
  hourlyDays: [1, 60, "Hourly availability"],
  staleDays: [1, 90, "Stale forecast"],
} as const;

// Publishes a new timing version. Never edits an old one, never backdates:
// the earliest effective date is today (UTC), so past forecasts keep their basis.
export const publishTiming = authedMutation({
  args: {
    reviewDays: v.number(),
    holdDays: v.number(),
    hourlyDays: v.number(),
    staleDays: v.number(),
    effectiveFrom: v.number(),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("settings.manage");
    for (const [k, [min, max, label]] of Object.entries(LIMITS)) {
      const n = args[k as keyof typeof LIMITS];
      if (!Number.isInteger(n) || n < min || n > max) fail(`${label} must be a whole number of days between ${min} and ${max}.`);
    }
    const note = args.note.trim();
    if (!note) fail("Say why the rule is changing (e.g. a link to Upwork's notice).");
    const effectiveFrom = utcDay(args.effectiveFrom);
    const today = utcDay(Date.now());
    // Backdating re-bases past forecasts, so only the Owner may do it.
    const backdated = effectiveFrom < today;
    if (backdated && !ctx.viewer.isOwner) fail("Timing rules can't be backdated. Choose today or a later date.");
    if (effectiveFrom > today + 365 * DAY_MS) fail("Choose an effective date within the next year.");
    const clash = await ctx.db
      .query("timingRules")
      .withIndex("by_effective", (q) => q.eq("effectiveFrom", effectiveFrom))
      .first();
    if (clash) fail("A version already starts on that date. Pick another date.");
    const before = await loadTiming(ctx, effectiveFrom);
    const after = { reviewDays: args.reviewDays, holdDays: args.holdDays, hourlyDays: args.hourlyDays, staleDays: args.staleDays };
    const id = await ctx.db.insert("timingRules", { ...after, effectiveFrom, note, setBy: ctx.viewer.user._id });
    await audit(ctx, ctx.viewer.user, {
      action: "settings.timing_published",
      entityType: "system",
      entityId: id,
      entityCode: "TIMING",
      summary: `Upwork timing rules v${new Date(effectiveFrom).toISOString().slice(0, 10)} published`,
      before,
      after: { ...after, effectiveFrom },
      reason: note,
      override: backdated,
    });
    return id;
  },
});

// Withdraw a version that hasn't taken effect yet. In-force history is kept.
export const cancelTiming = authedMutation({
  args: { versionId: v.id("timingRules") },
  handler: async (ctx, { versionId }) => {
    ctx.viewer.require("settings.manage");
    const row = await ctx.db.get(versionId);
    if (!row) fail("Version not found.");
    const inForce = row.effectiveFrom <= Date.now();
    if (inForce && !ctx.viewer.isOwner) fail("This version is already in force or past. Publish a new version instead.");
    await ctx.db.delete(versionId);
    await audit(ctx, ctx.viewer.user, {
      action: "settings.timing_cancelled",
      entityType: "system",
      entityId: versionId,
      entityCode: "TIMING",
      summary: `${inForce ? "Timing version in force from" : "Scheduled timing version for"} ${new Date(row.effectiveFrom).toISOString().slice(0, 10)} ${inForce ? "deleted" : "withdrawn"}`,
      before: row,
      override: inForce,
    });
    return null;
  },
});

// Lightweight: the timing in force now, for forecast copy in the UI.
export const timing = authedQuery({
  args: {},
  handler: async (ctx) => await loadTiming(ctx),
});
