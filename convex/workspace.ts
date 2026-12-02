import { authedQuery } from "./lib/functions";
import { dailyBidTarget } from "./lib/reporting";
import { netConnects } from "./lib/sales";

const DAY = 24 * 60 * 60 * 1000;
const OPEN = new Set(["active", "awaiting_reply", "on_hold"]);
const REPLIED = new Set(["client_replied", "interviewed", "hired"]);

// My Work Queue: the signed-in seller's own bids and leads, ranked by urgency.
export const myQueue = authedQuery({
  args: {},
  handler: async (ctx) => {
    ctx.viewer.require("leads.read");
    const me = ctx.viewer.user._id;
    const now = new Date();
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const todayEnd = todayStart + DAY - 1;
    const weekEnd = todayStart + 7 * DAY;

    const bids = await ctx.db
      .query("bids")
      .withIndex("by_bidder", (q) => q.eq("bidderId", me))
      .collect();
    const leads = (
      await ctx.db
        .query("leads")
        .withIndex("by_owner", (q) => q.eq("ownerId", me))
        .collect()
    ).filter((l) => OPEN.has(l.outcome) || l.outcome === "won");

    const profileNames = new Map<string, string>();
    const profileName = async (id: (typeof leads)[number]["profileId"]) => {
      if (!profileNames.has(id)) profileNames.set(id, (await ctx.db.get(id))?.name ?? "—");
      return profileNames.get(id)!;
    };

    type Item = {
      key: string;
      priority: "overdue" | "today" | "call" | "convert" | "upcoming" | "unplanned";
      title: string;
      action: string;
      profile: string;
      due?: number;
      leadId?: string;
      bidId?: string;
    };
    const items: Item[] = [];
    for (const l of leads) {
      const base = { leadId: l._id, title: l.company ? `${l.clientName} · ${l.company}` : l.clientName, profile: await profileName(l.profileId) };
      if (l.outcome === "won") {
        items.push({ ...base, key: `won-${l._id}`, priority: "convert", action: "Hired — convert to client" });
      } else if (l.callStatus === "scheduled") {
        items.push({ ...base, key: `call-${l._id}`, priority: "call", action: "Scheduled call", due: l.nextFollowUpAt });
      } else if (l.nextFollowUpAt && l.nextFollowUpAt < todayStart) {
        items.push({ ...base, key: `fu-${l._id}`, priority: "overdue", action: "Follow-up overdue", due: l.nextFollowUpAt });
      } else if (l.nextFollowUpAt && l.nextFollowUpAt <= todayEnd) {
        items.push({ ...base, key: `fu-${l._id}`, priority: "today", action: "Follow-up due today", due: l.nextFollowUpAt });
      } else if (l.nextFollowUpAt && l.nextFollowUpAt <= weekEnd) {
        items.push({ ...base, key: `fu-${l._id}`, priority: "upcoming", action: "Follow-up this week", due: l.nextFollowUpAt });
      } else if (!l.nextFollowUpAt) {
        items.push({ ...base, key: `np-${l._id}`, priority: "unplanned", action: "No next follow-up planned" });
      }
    }
    // Replies on bids that haven't become leads yet.
    for (const b of bids) {
      if (REPLIED.has(b.proposalStatus) && !b.leadId) {
        items.push({
          key: `reply-${b._id}`,
          priority: "convert",
          title: b.jobTitle ?? b.code,
          action: "Client replied — convert bid to lead",
          profile: await profileName(b.profileId),
          bidId: b._id,
        });
      }
    }
    const order = ["overdue", "today", "call", "convert", "upcoming", "unplanned"];
    items.sort(
      (a, b) =>
        order.indexOf(a.priority) - order.indexOf(b.priority) ||
        (a.due ?? Infinity) - (b.due ?? Infinity),
    );

    const bidsToday = bids.filter((b) => b.submittedAt >= todayStart && b.submittedAt <= todayEnd);
    const dueToday = leads.filter((l) => OPEN.has(l.outcome) && l.nextFollowUpAt && l.nextFollowUpAt <= todayEnd);
    return {
      kpis: {
        bidsToday: bidsToday.length,
        dailyTarget: await dailyBidTarget(ctx, me, todayStart),
        connectsToday: bidsToday.reduce((s, b) => s + netConnects(b), 0),
        repliesWaiting: bids.filter((b) => REPLIED.has(b.proposalStatus) && !b.leadId).length,
        followUpsDue: dueToday.length,
        overdue: leads.filter((l) => OPEN.has(l.outcome) && l.nextFollowUpAt && l.nextFollowUpAt < todayStart).length,
        scheduledCalls: leads.filter((l) => l.callStatus === "scheduled").length,
        openLeads: leads.filter((l) => OPEN.has(l.outcome)).length,
      },
      items,
    };
  },
});
