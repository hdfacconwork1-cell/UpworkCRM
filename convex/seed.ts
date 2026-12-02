import type { Id } from "./_generated/dataModel";
import { audit, fail, nextCode } from "./lib/core";
import { authedMutation } from "./lib/functions";
import type { Role } from "./lib/permissions";

// Fictional team and Upwork profiles for the demo. Seeded users have no PIN:
// the Owner sets PINs on the Users & Team page before they can sign in.
const TEAM: { name: string; title: string; roles: Role[] }[] = [
  { name: "Business Unit Head", title: "Business Unit Head", roles: ["buh"] },
  { name: "Finance Manager", title: "Client Financial Manager", roles: ["finance"] },
  { name: "System Admin", title: "System Admin", roles: ["admin"] },
  { name: "Shuja Ahmed", title: "Bidder", roles: ["bidder"] },
  { name: "Tanveer Ali", title: "Bidder", roles: ["bidder"] },
  { name: "Hajra Malik", title: "Bidder", roles: ["bidder"] },
  { name: "Asim Khan", title: "Bidder", roles: ["bidder"] },
  { name: "Aizaz Ahmed", title: "Project Manager", roles: ["pm"] },
  { name: "Abdul Rehman", title: "Production Lead", roles: ["production_lead"] },
  { name: "Osama Siddiqui", title: "Editor", roles: ["editor"] },
];

const PROFILES = [
  { name: "Faizan", region: "US", niche: "Video Editing & Post-Production", bidder: "Shuja Ahmed" },
  { name: "Minahil", region: "Canada", niche: "Reels & Short-Form Video", bidder: "Tanveer Ali" },
  { name: "Shumaila", region: "UK", niche: "Podcast & Long-Form", bidder: "Hajra Malik" },
  { name: "Zafar", region: "UAE", niche: "Documentary & Ads", bidder: "Asim Khan" },
];

export const loadDemoTeam = authedMutation({
  args: {},
  handler: async (ctx) => {
    if (!ctx.viewer.hasRole("owner")) fail("Only an Owner can load demo data.");
    if (await ctx.db.query("upworkProfiles").first()) {
      fail("Demo team is already loaded.");
    }
    const now = Date.now();
    const ids = new Map<string, Id<"users">>();
    for (const member of TEAM) {
      const id = await ctx.db.insert("users", {
        code: await nextCode(ctx, "USR"),
        name: member.name,
        title: member.title,
        roles: member.roles,
        status: "active",
        failedPinAttempts: 0,
      });
      ids.set(member.name, id);
    }
    const pm = ids.get("Aizaz Ahmed")!;
    for (const p of PROFILES) {
      const profileId = await ctx.db.insert("upworkProfiles", {
        code: await nextCode(ctx, "PRF"),
        name: p.name,
        reportingLabel: `${p.name} (Video)`,
        niche: p.niche,
        region: p.region,
        status: "active",
      });
      for (const [kind, userId] of [
        ["bidder", ids.get(p.bidder)!],
        ["pm", pm],
      ] as const) {
        await ctx.db.insert("profileAssignments", {
          profileId,
          userId,
          kind,
          startAt: now,
          assignedBy: ctx.viewer.user._id,
          reason: "Demo setup",
        });
      }
    }
    await audit(ctx, ctx.viewer.user, {
      action: "seed.demo_team",
      entityType: "system",
      entityId: "seed",
      summary: `Loaded demo team (${TEAM.length} people, ${PROFILES.length} Upwork profiles)`,
    });
    return null;
  },
});
