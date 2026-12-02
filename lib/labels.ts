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
