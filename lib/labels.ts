type Tone = "green" | "gray" | "amber" | "red" | "blue" | "purple";
type Options<K extends string> = { value: K; label: string; tone: Tone }[];

function opts<K extends string>(list: Options<K>) {
  const map = Object.fromEntries(list.map((o) => [o.value, o])) as Record<K, Options<K>[number]>;
  return { list, label: (k: K) => map[k]?.label ?? k, tone: (k: K) => map[k]?.tone ?? "gray" };
}

export const BID_SOURCE = opts([
  { value: "bidding", label: "Bidding", tone: "gray" },
  { value: "paid_invite", label: "Paid invite", tone: "purple" },
  { value: "organic_invite", label: "Organic invite", tone: "blue" },
] as const);

export const PROPOSAL_STATUS = opts([
  { value: "not_viewed", label: "Not viewed", tone: "gray" },
  { value: "viewed", label: "Viewed", tone: "blue" },
  { value: "client_replied", label: "Client replied", tone: "amber" },
  { value: "interviewed", label: "Interviewed", tone: "purple" },
  { value: "hired", label: "Hired", tone: "green" },
  { value: "not_hired", label: "Not hired", tone: "red" },
  { value: "withdrawn", label: "Withdrawn", tone: "gray" },
] as const);

export const BOOST_STATUS = opts([
  { value: "not_boosted", label: "Not boosted", tone: "gray" },
  { value: "boosted_active", label: "Boosted — active", tone: "green" },
  { value: "outbid", label: "Outbid", tone: "amber" },
] as const);

export const JOB_AVAILABILITY = opts([
  { value: "open", label: "Open", tone: "gray" },
  { value: "hired_us", label: "Hired us", tone: "green" },
  { value: "hired_other", label: "Hired someone else", tone: "red" },
  { value: "closed", label: "Closed", tone: "gray" },
] as const);

export const LEAD_SOURCE = opts([
  { value: "bid", label: "From bid", tone: "gray" },
  { value: "invite", label: "Invite", tone: "purple" },
  { value: "direct", label: "Direct message", tone: "blue" },
] as const);

export const LEAD_STAGE = opts([
  { value: "no_response", label: "No response", tone: "gray" },
  { value: "initial_response", label: "Initial response", tone: "blue" },
  { value: "requirements", label: "Requirements", tone: "blue" },
  { value: "budget_discussion", label: "Budget discussion", tone: "amber" },
  { value: "proposal_sent", label: "Proposal sent", tone: "purple" },
  { value: "closed", label: "Closed", tone: "green" },
] as const);

export const LEAD_OUTCOME = opts([
  { value: "active", label: "Active", tone: "blue" },
  { value: "awaiting_reply", label: "Awaiting client reply", tone: "amber" },
  { value: "on_hold", label: "On hold", tone: "gray" },
  { value: "ghosted", label: "Ghosted", tone: "red" },
  { value: "rejected", label: "Rejected", tone: "red" },
  { value: "won", label: "Won / hired", tone: "green" },
  { value: "converted", label: "Converted to client", tone: "green" },
] as const);

export const CALL_STATUS = opts([
  { value: "no", label: "No call", tone: "gray" },
  { value: "scheduled", label: "Scheduled", tone: "amber" },
  { value: "completed", label: "Completed", tone: "green" },
] as const);

export const BILLING_TYPE = opts([
  { value: "fixed", label: "Fixed price", tone: "gray" },
  { value: "hourly", label: "Hourly", tone: "gray" },
  { value: "unknown", label: "Not known yet", tone: "gray" },
] as const);

export const ACTIVITY_TYPE = opts([
  { value: "follow_up", label: "Follow-up sent", tone: "blue" },
  { value: "message", label: "Client message", tone: "purple" },
  { value: "call", label: "Call", tone: "green" },
  { value: "note", label: "Note", tone: "gray" },
  { value: "system", label: "System", tone: "gray" },
] as const);

export const OPPORTUNITY_KIND = opts([
  { value: "one_time", label: "One-time", tone: "gray" },
  { value: "monthly", label: "Recurring monthly", tone: "blue" },
  { value: "bulk", label: "Bulk order", tone: "purple" },
] as const);

export const EVIDENCE = opts([
  { value: "job_post", label: "Job post", tone: "gray" },
  { value: "client_said", label: "Client said", tone: "blue" },
  { value: "seller_estimate", label: "Seller estimate", tone: "amber" },
  { value: "confirmed", label: "Confirmed", tone: "green" },
] as const);

export const ENGAGEMENT = opts([
  { value: "free_trial", label: "Free trial", tone: "gray" },
  { value: "paid_trial", label: "Paid trial", tone: "amber" },
  { value: "actual_contract", label: "Actual contract", tone: "green" },
] as const);

export const RELATIONSHIP = opts([
  { value: "one_time", label: "One-time", tone: "gray" },
  { value: "recurring", label: "Recurring", tone: "blue" },
  { value: "bulk", label: "Bulk", tone: "purple" },
] as const);

export const STAGE_ORDER = LEAD_STAGE.list.map((s) => s.value);
export const FOLLOW_UP_TARGET = 3; // per stage — a target, not a cap

// ── Delivery & contracts (Phase 3) ─────────────────────────────────────────

export const CLIENT_STATUS = opts([
  { value: "trial", label: "Trial", tone: "amber" },
  { value: "active", label: "Active", tone: "green" },
  { value: "on_hold", label: "On hold", tone: "gray" },
  { value: "inactive", label: "Inactive", tone: "gray" },
  { value: "ended", label: "Ended", tone: "red" },
] as const);

export const CONTRACT_STATUS = opts([
  { value: "initial_planning", label: "Draft", tone: "blue" },
  { value: "active", label: "Active", tone: "green" },
  { value: "paused", label: "Paused", tone: "amber" },
  { value: "ended", label: "Ended", tone: "gray" },
] as const);

/** Closed contracts show how they ended. */
export const contractStatusLabel = (k: { status: "initial_planning" | "active" | "paused" | "ended"; endKind?: "completed" | "terminated" }) =>
  k.status === "ended" ? (k.endKind === "terminated" ? "Ended early" : "Ended · completed") : CONTRACT_STATUS.label(k.status);

// Upwork's hourly cycle. "Logged" is a finished week Finance hasn't confirmed yet:
// on Upwork it is already in the Monday–Friday review window.
export const WEEK_STATUS = opts([
  { value: "draft", label: "Work in progress", tone: "gray" },
  { value: "logged", label: "In review (unconfirmed)", tone: "purple" },
  { value: "in_review", label: "In review", tone: "purple" },
  { value: "pending", label: "Pending", tone: "amber" },
  { value: "available", label: "Available", tone: "green" },
  { value: "paid", label: "Paid", tone: "gray" },
] as const);

// Upwork's milestone cycle: the furthest stage the money has reached.
export const MILESTONE_STATUS = opts([
  { value: "unfunded", label: "Unfunded", tone: "gray" },
  { value: "funded", label: "Funded", tone: "blue" },
  { value: "submitted", label: "Submitted", tone: "purple" },
  { value: "in_review", label: "In review", tone: "purple" },
  { value: "released", label: "Released", tone: "green" },
  { value: "paid", label: "Paid", tone: "gray" },
  { value: "refunded", label: "Refunded", tone: "red" },
  { value: "cancelled", label: "Cancelled", tone: "gray" },
] as const);

export const FUNDING = opts([
  { value: "unfunded", label: "Unfunded", tone: "gray" },
  { value: "partial", label: "Partially funded", tone: "amber" },
  { value: "funded", label: "Funded", tone: "green" },
] as const);

export const MILESTONE_ACTIVITY = opts([
  { value: "submitted", label: "Submitted for payment", tone: "blue" },
  { value: "resubmitted", label: "Resubmitted", tone: "blue" },
  { value: "revision_requested", label: "Revision requested", tone: "amber" },
  { value: "approved", label: "Client approved", tone: "green" },
  { value: "work_completed", label: "Work completed", tone: "green" },
] as const);

export const CONTRACT_BILLING = opts([
  { value: "fixed", label: "Fixed price", tone: "gray" },
  { value: "hourly", label: "Hourly", tone: "blue" },
] as const);

export const TRIAL_OUTCOME = opts([
  { value: "pending", label: "Trial pending", tone: "amber" },
  { value: "approved", label: "Trial approved", tone: "green" },
  { value: "rejected", label: "Trial rejected", tone: "red" },
] as const);

export const PROJECT_STAGE = opts([
  { value: "planning", label: "Planning", tone: "gray" },
  { value: "pm_handoff", label: "PM", tone: "blue" },
  { value: "waiting_assets", label: "Waiting on client", tone: "amber" },
  { value: "production", label: "In production", tone: "green" },
  { value: "client_review", label: "Feedback", tone: "purple" },
  { value: "revisions", label: "In revision", tone: "amber" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "on_hold", label: "On hold", tone: "red" },
] as const);

export const DELIVERABLE_STAGE = opts([
  { value: "awaiting_assets", label: "Awaiting assets", tone: "amber" },
  { value: "ready", label: "Ready to start", tone: "blue" },
  { value: "in_production", label: "In production", tone: "purple" },
  { value: "internal_qa", label: "Internal QA", tone: "blue" },
  { value: "client_review", label: "Client review", tone: "blue" },
  { value: "revisions", label: "Revisions", tone: "amber" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "cancelled", label: "Cancelled", tone: "gray" },
] as const);

export const READINESS = opts([
  { value: "not_started", label: "Not started", tone: "gray" },
  { value: "awaiting_assets", label: "Awaiting client assets", tone: "amber" },
  { value: "in_production", label: "In production", tone: "purple" },
  { value: "ready_to_submit", label: "Ready to submit", tone: "blue" },
  { value: "delivered", label: "Delivered", tone: "green" },
] as const);

export const RELIABILITY = opts([
  { value: "secure", label: "Secure", tone: "green" },
  { value: "estimated", label: "Estimated", tone: "blue" },
  { value: "at_risk", label: "At risk", tone: "red" },
  { value: "cancelled", label: "Cancelled", tone: "gray" },
] as const);

// Stored values predate the High/Medium/Low wording of the PM Workspace spec.
export const PRIORITY = opts([
  { value: "urgent", label: "High", tone: "red" },
  { value: "high", label: "Medium", tone: "amber" },
  { value: "normal", label: "Low", tone: "gray" },
] as const);

// ── Verified ledger (Phase 4) ──────────────────────────────────────────────

export const FINANCE_KIND = opts([
  { value: "funded", label: "Escrow funded", tone: "blue" },
  { value: "submitted", label: "Submitted for review", tone: "purple" },
  { value: "hourly_invoiced", label: "Hourly invoiced", tone: "purple" },
  { value: "released", label: "Released (pending hold)", tone: "amber" },
  { value: "cleared", label: "Now available", tone: "green" },
  { value: "refund", label: "Refund", tone: "red" },
  { value: "withdrawal", label: "Withdrawal to bank", tone: "gray" },
  { value: "expense", label: "Upwork expense", tone: "red" },
  { value: "opening_balance", label: "Opening balance", tone: "gray" },
] as const);

export const EXPENSE_CATEGORY = opts([
  { value: "service_fee", label: "Upwork service fee", tone: "gray" },
  { value: "connects_purchase", label: "Connects purchase", tone: "blue" },
  { value: "subscription", label: "Subscription / membership", tone: "purple" },
  { value: "vat", label: "VAT / tax", tone: "amber" },
  { value: "withdrawal_fee", label: "Withdrawal / transfer fee", tone: "gray" },
  { value: "other_upwork", label: "Other Upwork charge", tone: "gray" },
] as const);

export const MONEY_STAGE = opts([
  { value: "escrow", label: "Escrow (funded)", tone: "blue" },
  { value: "review", label: "In review", tone: "purple" },
  { value: "pending", label: "Pending hold", tone: "amber" },
  { value: "available", label: "Available", tone: "green" },
  { value: "bank", label: "Bank", tone: "gray" },
] as const);

export const IMPORT_ROW_STATUS = opts([
  { value: "matched", label: "Matched — ready", tone: "blue" },
  { value: "unmatched", label: "Needs matching", tone: "amber" },
  { value: "duplicate", label: "Duplicate", tone: "gray" },
  { value: "invalid", label: "Invalid", tone: "red" },
  { value: "approved", label: "Posted", tone: "green" },
  { value: "rejected", label: "Rejected", tone: "gray" },
] as const);

export const REFUND_STATUS = opts([
  { value: "requested", label: "Requested — risk", tone: "amber" },
  { value: "declined", label: "Declined", tone: "gray" },
  { value: "settled", label: "Refund confirmed", tone: "red" },
] as const);
