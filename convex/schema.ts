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

export const contractStatusValidator = v.union(
  v.literal("initial_planning"),
  v.literal("active"),
  v.literal("paused"),
  v.literal("ended"),
);
export const clientStatusValidator = v.union(
  v.literal("trial"),
  v.literal("active"),
  v.literal("on_hold"),
  v.literal("inactive"),
  v.literal("ended"),
);
export const projectStageValidator = v.union(
  v.literal("planning"),
  v.literal("pm_handoff"),
  v.literal("waiting_assets"),
  v.literal("production"),
  v.literal("client_review"),
  v.literal("revisions"),
  v.literal("completed"),
  v.literal("on_hold"),
);
export const deliverableStageValidator = v.union(
  v.literal("awaiting_assets"),
  v.literal("ready"),
  v.literal("in_production"),
  v.literal("internal_qa"),
  v.literal("client_review"),
  v.literal("revisions"),
  v.literal("completed"),
  v.literal("cancelled"),
);
export const readinessValidator = v.union(
  v.literal("not_started"),
  v.literal("awaiting_assets"),
  v.literal("in_production"),
  v.literal("ready_to_submit"),
  v.literal("delivered"),
);

// ── Verified ledger (Phase 4) ──────────────────────────────────────────────
// Money moves between stages. "Outside" (client, Upwork, vendors) is no stage.
export const moneyStageValidator = v.union(
  v.literal("escrow"),
  v.literal("review"),
  v.literal("pending"),
  v.literal("available"),
  v.literal("bank"),
);
export const financeKindValidator = v.union(
  v.literal("funded"), // client funds a milestone → escrow
  v.literal("submitted"), // escrow → in review
  v.literal("hourly_invoiced"), // hourly week invoiced → in review
  v.literal("released"), // escrow / review / direct → pending hold (gross earnings)
  v.literal("cleared"), // pending → available
  v.literal("refund"), // confirmed refund out of a stage
  v.literal("withdrawal"), // available → bank
  v.literal("expense"), // Upwork-related charge
  v.literal("opening_balance"), // reconciled starting balance
);
export const expenseCategoryValidator = v.union(
  v.literal("service_fee"),
  v.literal("connects_purchase"),
  v.literal("subscription"),
  v.literal("vat"),
  v.literal("withdrawal_fee"),
  v.literal("other_upwork"),
);
export const refundCaseStatusValidator = v.union(
  v.literal("requested"),
  v.literal("declined"),
  v.literal("settled"),
);
export const importRowStatusValidator = v.union(
  v.literal("matched"),
  v.literal("unmatched"),
  v.literal("duplicate"),
  v.literal("invalid"),
  v.literal("approved"),
  v.literal("rejected"),
);

export const targetMetricValidator = v.union(
  v.literal("bids"), // bids sent
  v.literal("new_clients"), // clients converted (new sales)
  v.literal("sales_value"), // first-contract value of new clients
  v.literal("released"), // verified released earnings from won clients
  v.literal("recurring_released"), // PM recurring: releases from repeat contracts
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
        atRisk: v.optional(v.boolean()), // still open, but a contract closed early
        atRiskReason: v.optional(v.string()),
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
  })
    .index("by_lead", ["leadId", "at"])
    .index("by_actor", ["byId", "at"]),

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
    // Contact & profile (Client Details page)
    contact: v.optional(
      v.object({
        email: v.optional(v.string()),
        phone: v.optional(v.string()),
        whatsapp: v.optional(v.string()),
        linkedin: v.optional(v.string()),
        website: v.optional(v.string()),
        youtube: v.optional(v.string()),
        timezone: v.optional(v.string()),
        preferredChannel: v.optional(v.string()),
      }),
    ),
    pmId: v.optional(v.id("users")), // account PM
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
    status: contractStatusValidator,
    createdBy: v.id("users"),
    scope: v.optional(v.string()),
    deadlineAt: v.optional(v.number()),
    upworkContractUrl: v.optional(v.string()),
    // Trials only: outcome decides whether the post-trial opportunity is lost.
    trialOutcome: v.optional(
      v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    ),
    // Ending a contract (SRS §4.6). Earned money is untouched; only future plans stop.
    endedAt: v.optional(v.number()),
    endKind: v.optional(v.union(v.literal("completed"), v.literal("terminated"))),
    endReason: v.optional(v.string()),
    // Contract management upgrade.
    ownerId: v.optional(v.id("users")), // responsible staff member
    weeklyLimitMinutes: v.optional(v.number()), // hourly: base weekly cap (rate changes carry their own)
    pausedAt: v.optional(v.number()),
    closure: v.optional(
      v.object({
        deliveredScope: v.optional(v.string()),
        cancelledScope: v.optional(v.string()),
        unsettledNote: v.optional(v.string()),
        clientRating: v.optional(v.number()), // 1–5
        clientFeedback: v.optional(v.string()),
        internalNotes: v.optional(v.string()),
        opportunity: v.union(v.literal("unchanged"), v.literal("at_risk"), v.literal("lost")),
        recordedAt: v.number(),
        recordedBy: v.id("users"),
      }),
    ),
  }).index("by_client", ["clientId"]),

  // Hourly rate / weekly-limit changes, effective from a Monday. Weeks already
  // billed keep the rate they were billed at.
  contractRates: defineTable({
    contractId: v.id("contracts"),
    rateCents: v.number(),
    weeklyLimitMinutes: v.optional(v.number()),
    effectiveFrom: v.number(), // Monday 00:00 UTC
    reason: v.string(),
    setBy: v.id("users"),
  }).index("by_contract", ["contractId", "effectiveFrom"]),

  // Hourly timesheet: one row per work date (and description). Weeks roll up
  // into hourlyWeeks, which the ledger links to.
  timeEntries: defineTable({
    contractId: v.id("contracts"),
    weekStart: v.number(),
    workDate: v.number(), // UTC midnight
    minutes: v.number(),
    description: v.optional(v.string()),
    loggedBy: v.id("users"),
  }).index("by_contract_week", ["contractId", "weekStart", "workDate"]),

  // Delivery history of a fixed-price milestone (not money: see financialEvents).
  milestoneActivity: defineTable({
    milestoneId: v.id("milestones"),
    contractId: v.id("contracts"),
    kind: v.union(
      v.literal("submitted"),
      v.literal("resubmitted"),
      v.literal("revision_requested"),
      v.literal("approved"),
      v.literal("work_completed"),
    ),
    at: v.number(),
    note: v.optional(v.string()),
    by: v.id("users"),
  }).index("by_milestone", ["milestoneId", "at"]),

  // Work orders. Several projects may share one Upwork contract.
  projects: defineTable({
    code: v.string(), // PRJ-2026-0142
    clientId: v.id("clients"),
    contractId: v.id("contracts"),
    profileId: v.id("upworkProfiles"), // copied from the client for scoping
    title: v.string(),
    scope: v.optional(v.string()),
    stage: projectStageValidator,
    priority: v.union(v.literal("normal"), v.literal("high"), v.literal("urgent")),
    pmId: v.optional(v.id("users")),
    productionLeadId: v.optional(v.id("users")),
    leadEditorId: v.optional(v.id("users")),
    startAt: v.optional(v.number()),
    dueAt: v.optional(v.number()),
    trelloUrl: v.optional(v.string()),
    driveUrl: v.optional(v.string()),
    footageUrl: v.optional(v.string()),
    revisionsIncluded: v.optional(v.number()),
    revisionRound: v.number(),
    latestFeedback: v.optional(v.string()),
    feedbackAt: v.optional(v.number()),
    blocker: v.optional(v.string()), // at-risk / escalation reason
    forecastUpdatedAt: v.number(), // stale-forecast flag source
    // PM Workspace: the one next step the PM owns, and stage timestamps.
    nextAction: v.optional(v.string()),
    nextActionDueAt: v.optional(v.number()),
    waitingSince: v.optional(v.number()), // set on entering "waiting on client"
    completedAt: v.optional(v.number()), // set on completion, cleared if reopened
    createdBy: v.id("users"),
  })
    .index("by_client", ["clientId"])
    .index("by_contract", ["contractId"])
    .index("by_profile", ["profileId"])
    .index("by_pm", ["pmId"]),

  deliverables: defineTable({
    projectId: v.id("projects"),
    title: v.string(),
    spec: v.optional(v.string()), // e.g. "Vertical 9:16 + cover"
    editorId: v.optional(v.id("users")),
    assetsReceived: v.boolean(),
    stage: deliverableStageValidator,
    dueAt: v.optional(v.number()),
    milestoneId: v.optional(v.id("milestones")),
    position: v.number(),
  })
    .index("by_project", ["projectId", "position"])
    .index("by_editor", ["editorId"]),

  // Fixed-price billing plan. Money stages (funded, in review, released,
  // available) come only from verified finance events in Phase 4.
  milestones: defineTable({
    code: v.string(), // MS-2026-0001
    contractId: v.id("contracts"),
    projectId: v.optional(v.id("projects")),
    title: v.string(),
    amountCents: v.number(),
    position: v.number(),
    readiness: readinessValidator,
    pmTargetSubmitAt: v.optional(v.number()),
    cancelledAt: v.optional(v.number()),
    cancelReason: v.optional(v.string()),
    notes: v.optional(v.string()),
    forecastUpdatedAt: v.number(),
    scope: v.optional(v.string()), // deliverables covered
    plannedStartAt: v.optional(v.number()),
    submittedAt: v.optional(v.number()), // latest formal submission for payment
    approvedAt: v.optional(v.number()), // client approval (money moves only via the ledger)
    workCompletedAt: v.optional(v.number()),
  }).index("by_contract", ["contractId", "position"]),

  // Hourly billing: Monday–Sunday UTC weeks. No escrow stage.
  hourlyWeeks: defineTable({
    contractId: v.id("contracts"),
    weekStart: v.number(), // Monday 00:00 UTC
    minutes: v.number(),
    rateCents: v.number(),
    amountCents: v.number(),
    notes: v.optional(v.string()),
    loggedBy: v.id("users"),
    billableMinutes: v.optional(v.number()), // after the weekly limit; absent = minutes
    limitMinutes: v.optional(v.number()), // weekly limit applied when rolled up
  }).index("by_contract", ["contractId", "weekStart"]),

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
    revokedReason: v.optional(v.string()),
    device: v.optional(v.string()), // short browser/OS label from the sign-in screen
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

  // Sales targets (SRS §6.3): per bidder or per profile, effective-dated.
  // New-sale targets and PM recurring targets are separate metrics.
  targets: defineTable({
    metric: targetMetricValidator,
    period: v.union(v.literal("daily"), v.literal("monthly")),
    userId: v.optional(v.id("users")),
    profileId: v.optional(v.id("upworkProfiles")),
    value: v.number(), // count, or cents for money metrics
    effectiveFrom: v.number(),
    effectiveTo: v.optional(v.number()), // set when superseded; history kept
    note: v.optional(v.string()),
    setBy: v.id("users"),
  })
    .index("by_user", ["userId", "metric"])
    .index("by_profile", ["profileId", "metric"]),

  // Append-only verified journal. Corrections are reversing events, never edits.
  financialEvents: defineTable({
    code: v.string(), // FIN-2026-0001
    kind: financeKindValidator,
    category: v.optional(expenseCategoryValidator), // expenses only
    profileId: v.id("upworkProfiles"),
    clientId: v.optional(v.id("clients")),
    contractId: v.optional(v.id("contracts")),
    milestoneId: v.optional(v.id("milestones")),
    hourlyWeekId: v.optional(v.id("hourlyWeeks")),
    relatedEventId: v.optional(v.id("financialEvents")), // e.g. the release a clearing/fee belongs to
    refundCaseId: v.optional(v.id("refundCases")),
    fromStage: v.optional(moneyStageValidator),
    toStage: v.optional(moneyStageValidator),
    amountCents: v.number(), // USD, always positive; direction comes from the stages
    currency: v.string(), // original currency, e.g. USD
    originalAmount: v.optional(v.number()), // in original currency (minor units)
    fxRate: v.optional(v.number()), // transaction-time rate to USD
    connectsQty: v.optional(v.number()), // Connects purchases
    effectiveAt: v.number(), // when it happened on Upwork (UTC)
    postedAt: v.number(), // when recorded here
    sourceRef: v.optional(v.string()), // Upwork transaction / reference ID
    importBatchId: v.optional(v.id("importBatches")),
    evidence: v.optional(v.string()),
    notes: v.optional(v.string()),
    reversesId: v.optional(v.id("financialEvents")),
    reason: v.optional(v.string()), // required on reversals
    createdBy: v.id("users"),
  })
    .index("by_profile", ["profileId", "effectiveAt"])
    .index("by_source", ["profileId", "sourceRef"])
    .index("by_client", ["clientId", "effectiveAt"])
    .index("by_contract", ["contractId"])
    .index("by_milestone", ["milestoneId"])
    .index("by_related", ["relatedEventId"])
    .index("by_reverses", ["reversesId"])
    .index("by_effective", ["effectiveAt"]),

  // A refund request is a risk indicator only; cash changes when it settles.
  refundCases: defineTable({
    code: v.string(), // RFD-2026-0001
    clientId: v.id("clients"),
    contractId: v.optional(v.id("contracts")),
    profileId: v.id("upworkProfiles"),
    requestedCents: v.number(),
    reason: v.string(),
    status: refundCaseStatusValidator,
    requestedAt: v.number(),
    requestedBy: v.id("users"),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
    resolution: v.optional(v.string()),
    settledEventId: v.optional(v.id("financialEvents")),
  })
    .index("by_client", ["clientId"])
    .index("by_status", ["status"]),

  importBatches: defineTable({
    code: v.string(), // IMP-2026-0001
    profileId: v.id("upworkProfiles"),
    fileName: v.string(),
    fileHash: v.string(), // SHA-256 of the uploaded file
    importedBy: v.id("users"),
    importedAt: v.number(),
    rowCount: v.number(),
    duplicateFile: v.boolean(), // same file seen before for this profile
  })
    .index("by_profile", ["profileId", "importedAt"])
    .index("by_hash", ["profileId", "fileHash"]),

  // Staged CSV rows. They never affect balances until approved.
  importRows: defineTable({
    batchId: v.id("importBatches"),
    profileId: v.id("upworkProfiles"),
    line: v.number(),
    raw: v.any(),
    sourceRef: v.optional(v.string()),
    date: v.optional(v.number()),
    upworkType: v.optional(v.string()),
    description: v.optional(v.string()),
    amountCents: v.optional(v.number()), // signed, as in the file
    currency: v.optional(v.string()),
    status: importRowStatusValidator,
    problem: v.optional(v.string()),
    // Proposed posting, editable by Finance before approval.
    kind: v.optional(financeKindValidator),
    category: v.optional(expenseCategoryValidator),
    fromStage: v.optional(moneyStageValidator),
    clientId: v.optional(v.id("clients")),
    contractId: v.optional(v.id("contracts")),
    milestoneId: v.optional(v.id("milestones")),
    eventId: v.optional(v.id("financialEvents")),
    reviewedBy: v.optional(v.id("users")),
    reviewedAt: v.optional(v.number()),
    rejectReason: v.optional(v.string()),
  })
    .index("by_batch", ["batchId", "line"])
    .index("by_source", ["profileId", "sourceRef"])
    .index("by_status", ["status"]),

  // ── Platform (Phase 6) ──────────────────────────────────────────────────

  // Single row of agency-wide settings. Absent = defaults (convex/lib/settings.ts).
  appSettings: defineTable({
    currency: v.string(), // reporting currency; Upwork pays USD
    timeZone: v.string(), // IANA zone for display; stored dates stay UTC
    weekStartsOn: v.union(v.literal("monday"), v.literal("sunday")),
    serviceCategories: v.array(v.string()),
    integrations: v.object({
      driveFolderUrl: v.optional(v.string()),
      trelloBoardUrl: v.optional(v.string()),
      upworkExportNote: v.optional(v.string()),
    }),
    updatedAt: v.number(),
    updatedBy: v.id("users"),
  }),

  // Versioned Upwork timing rules. A new version never edits an old one;
  // the version in force at a moment is the latest effectiveFrom <= then.
  timingRules: defineTable({
    reviewDays: v.number(),
    holdDays: v.number(),
    hourlyDays: v.number(),
    staleDays: v.number(),
    effectiveFrom: v.number(),
    note: v.string(),
    setBy: v.id("users"),
  }).index("by_effective", ["effectiveFrom"]),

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
    clientId: v.optional(v.id("clients")), // for a client's activity feed
    override: v.optional(v.boolean()), // Owner bypassed a lock or used an Owner-only action
  })
    .index("by_at", ["at"])
    .index("by_actor", ["actorId", "at"])
    .index("by_entity", ["entityType", "entityId", "at"])
    .index("by_client", ["clientId", "at"])
    .index("by_action", ["action", "at"]),
});
