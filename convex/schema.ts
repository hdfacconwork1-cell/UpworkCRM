import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const roleValidator = v.union(
  v.literal("owner"),
  v.literal("buh"),
  v.literal("admin"),
  v.literal("bidder"),
  v.literal("pm"),
  v.literal("production_lead"),
  v.literal("editor"),
  v.literal("finance"),
);

export const userStatusValidator = v.union(
  v.literal("active"),
  v.literal("suspended"),
  v.literal("inactive"),
);

export const assignmentKindValidator = v.union(
  v.literal("bidder"),
  v.literal("pm"),
  v.literal("backup"),
);

// ── Sales (Phase 2) ─────────────────────────────────────────────────────────

export const bidSourceValidator = v.union(
  v.literal("bidding"),
  v.literal("paid_invite"),
  v.literal("organic_invite"),
);
export const proposalStatusValidator = v.union(
  v.literal("not_viewed"),
  v.literal("viewed"),
  v.literal("client_replied"),
  v.literal("interviewed"),
  v.literal("hired"),
  v.literal("not_hired"),
  v.literal("withdrawn"),
);
export const boostStatusValidator = v.union(
  v.literal("not_boosted"),
  v.literal("boosted_active"),
  v.literal("outbid"),
);
export const jobAvailabilityValidator = v.union(
  v.literal("open"),
  v.literal("hired_us"),
  v.literal("hired_other"),
  v.literal("closed"),
);
export const leadSourceValidator = v.union(
  v.literal("bid"),
  v.literal("invite"),
  v.literal("direct"),
);
export const leadStageValidator = v.union(
  v.literal("no_response"),
  v.literal("initial_response"),
  v.literal("requirements"),
  v.literal("budget_discussion"),
  v.literal("proposal_sent"),
  v.literal("closed"),
);
export const leadOutcomeValidator = v.union(
  v.literal("active"),
  v.literal("awaiting_reply"),
  v.literal("on_hold"),
  v.literal("ghosted"),
  v.literal("rejected"),
  v.literal("won"),
  v.literal("converted"),
);
export const callStatusValidator = v.union(
  v.literal("no"),
  v.literal("scheduled"),
  v.literal("completed"),
);
export const billingTypeValidator = v.union(
  v.literal("fixed"),
  v.literal("hourly"),
  v.literal("unknown"),
);
export const activityTypeValidator = v.union(
  v.literal("follow_up"),
  v.literal("message"),
  v.literal("call"),
  v.literal("note"),
  v.literal("system"),
);
export const opportunityKindValidator = v.union(
  v.literal("one_time"),
  v.literal("monthly"),
  v.literal("bulk"),
);
export const evidenceValidator = v.union(
  v.literal("job_post"),
  v.literal("client_said"),
  v.literal("seller_estimate"),
  v.literal("confirmed"),
);
export const opportunityStatusValidator = v.union(
  v.literal("open"),
  v.literal("converted"),
  v.literal("lost"),
);
export const engagementValidator = v.union(
  v.literal("free_trial"),
  v.literal("paid_trial"),
  v.literal("actual_contract"),
);
export const contractBillingValidator = v.union(
  v.literal("fixed"),
  v.literal("hourly"),
);
export const relationshipValidator = v.union(
  v.literal("one_time"),
  v.literal("recurring"),
  v.literal("bulk"),
);

// The five approved Upwork client statistics (SRS §5.2). Money in cents.
export const clientStatsValidator = v.object({
  location: v.optional(v.string()),
  hireRate: v.optional(v.number()), // percent
  totalSpentCents: v.optional(v.number()),
  jobsPosted: v.optional(v.number()),
  avgSpendCents: v.optional(v.number()),
});

export const opportunityFields = {
  kind: opportunityKindValidator,
  unitPriceCents: v.optional(v.number()), // per video / service
  quantityPerMonth: v.optional(v.number()), // monthly
  months: v.optional(v.number()), // monthly; unknown when absent
  bulkQuantity: v.optional(v.number()), // bulk
  oneTimeValueCents: v.optional(v.number()), // one-time
  evidence: evidenceValidator,
  expectedStartAt: v.optional(v.number()),
  notes: v.optional(v.string()),
};

export default defineSchema({
  bids: defineTable({
    code: v.string(), // BID-2026-0042
    profileId: v.id("upworkProfiles"),
    bidderId: v.id("users"), // immutable seller attribution
    createdBy: v.id("users"),
    submittedAt: v.number(), // UTC midnight of submission date
    applyAs: v.union(v.literal("agency"), v.literal("individual")),
    source: bidSourceValidator,
    jobUrl: v.string(),
    jobTitle: v.optional(v.string()),
    estimatedBudgetCents: v.optional(v.number()),
    proposalStatus: proposalStatusValidator,
    boostStatus: boostStatusValidator,
    jobAvailability: jobAvailabilityValidator,
    baseConnects: v.number(),
    boostedConnects: v.number(),
    refundedConnects: v.number(), // confirmed refunds only
    creditedConnects: v.number(), // confirmed credits only
    clientStats: clientStatsValidator,
    leadId: v.optional(v.id("leads")),
  })
    .index("by_profile", ["profileId", "submittedAt"])
    .index("by_bidder", ["bidderId", "submittedAt"])
    .index("by_submitted", ["submittedAt"]),

  leads: defineTable({
    code: v.string(), // LEAD-2026-0019
    source: leadSourceValidator,
    bidId: v.optional(v.id("bids")),
    profileId: v.id("upworkProfiles"),
    ownerId: v.id("users"), // qualifying seller (attribution)
    createdBy: v.id("users"),
    leadDate: v.number(),
    clientName: v.string(),
    company: v.optional(v.string()),
    jobTitle: v.optional(v.string()),
    jobUrl: v.optional(v.string()),
    billingType: billingTypeValidator,
    estimatedBudgetCents: v.optional(v.number()),
    linkedin: v.optional(v.string()),
    website: v.optional(v.string()),
    // Only for invite/direct leads; bid leads read stats from the bid.
    clientStats: v.optional(clientStatsValidator),
    stage: leadStageValidator,
    outcome: leadOutcomeValidator,
    callStatus: callStatusValidator,
    jobStatus: jobAvailabilityValidator,
    nextFollowUpAt: v.optional(v.number()),
    notes: v.optional(v.string()),
    opportunity: v.optional(
      v.object({
        ...opportunityFields,
        status: opportunityStatusValidator,
        lostReason: v.optional(v.string()),
        version: v.number(),
        updatedAt: v.number(),
        updatedBy: v.id("users"),
      }),
    ),
    clientId: v.optional(v.id("clients")),
  })
    .index("by_profile", ["profileId", "leadDate"])
    .index("by_owner", ["ownerId"])
    .index("by_bid", ["bidId"])
    .index("by_leadDate", ["leadDate"]),

  leadActivities: defineTable({
    leadId: v.id("leads"),
    at: v.number(),
    byId: v.id("users"),
    type: activityTypeValidator,
    stage: leadStageValidator, // stage the activity belongs to
    summary: v.string(),
    details: v.optional(v.string()),
  }).index("by_lead", ["leadId", "at"]),

  // Every saved opportunity, plus snapshots at conversion and loss.
  opportunityVersions: defineTable({
    leadId: v.id("leads"),
    version: v.number(),
    reason: v.union(
      v.literal("saved"),
      v.literal("at_conversion"),
      v.literal("lost"),
      v.literal("reopened"),
    ),
    snapshot: v.any(),
    monthlyPotentialCents: v.optional(v.number()),
    horizonPotentialCents: v.optional(v.number()),
    at: v.number(),
    byId: v.id("users"),
  }).index("by_lead", ["leadId", "version"]),

  clients: defineTable({
    code: v.string(), // CLIENT-2026-0042
    leadId: v.id("leads"),
    bidId: v.optional(v.id("bids")),
    profileId: v.id("upworkProfiles"),
    sellerId: v.id("users"), // original seller, never rewritten
    createdBy: v.id("users"),
    name: v.string(),
    company: v.optional(v.string()),
    status: v.union(
      v.literal("trial"),
      v.literal("active"),
      v.literal("on_hold"),
      v.literal("inactive"),
      v.literal("ended"),
    ),
    firstEngagementAt: v.number(),
    notes: v.optional(v.string()),
  })
    .index("by_lead", ["leadId"])
    .index("by_profile", ["profileId"]),

  contracts: defineTable({
    code: v.string(), // CTR-2026-0001
    clientId: v.id("clients"),
    title: v.string(),
    engagement: engagementValidator,
    billing: contractBillingValidator, // actual Upwork type: fixed or hourly only
    relationship: relationshipValidator, // recurring describes the relationship, not the contract type
    agreedValueCents: v.optional(v.number()), // fixed
    hourlyRateCents: v.optional(v.number()), // hourly
    expectedThisMonthCents: v.optional(v.number()), // forecast, not earnings
    startAt: v.number(),
    status: v.union(
      v.literal("initial_planning"),
      v.literal("active"),
      v.literal("paused"),
      v.literal("ended"),
    ),
    createdBy: v.id("users"),
  }).index("by_client", ["clientId"]),

  // Team members. A user signs in by picking their name and entering a PIN.
  users: defineTable({
    code: v.string(), // USR-0001
    name: v.string(),
    email: v.optional(v.string()),
    title: v.optional(v.string()),
    roles: v.array(roleValidator),
    status: userStatusValidator,
    pinHash: v.optional(v.string()),
    pinSalt: v.optional(v.string()),
    failedPinAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    lastLoginAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_code", ["code"]),

  sessions: defineTable({
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"]),

  // Sequence counters for human-readable IDs (BID-2026-0042 etc.). Never reused.
  counters: defineTable({
    key: v.string(),
    value: v.number(),
  }).index("by_key", ["key"]),

  upworkProfiles: defineTable({
    code: v.string(), // PRF-0001
    name: v.string(), // e.g. "Faizan"
    reportingLabel: v.string(), // e.g. "Faizan (Video)"
    niche: v.optional(v.string()),
    region: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("inactive")),
  }).index("by_name", ["name"]),

  // Effective-dated: a new assignment closes the previous one instead of editing it,
  // so historical bid/sales attribution never changes.
  profileAssignments: defineTable({
    profileId: v.id("upworkProfiles"),
    userId: v.id("users"),
    kind: assignmentKindValidator,
    startAt: v.number(),
    endAt: v.optional(v.number()),
    assignedBy: v.id("users"),
    reason: v.optional(v.string()),
  })
    .index("by_profile", ["profileId", "startAt"])
    .index("by_user", ["userId"]),

  // Append-only. Never patched or deleted from the app.
  auditEvents: defineTable({
    at: v.number(),
    actorId: v.optional(v.id("users")),
    actorName: v.string(),
    action: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    entityCode: v.optional(v.string()),
    summary: v.string(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    reason: v.optional(v.string()),
  })
    .index("by_at", ["at"])
    .index("by_entity", ["entityType", "entityId", "at"]),
});
