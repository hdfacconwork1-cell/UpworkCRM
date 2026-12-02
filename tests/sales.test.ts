import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, bidArgs, DAY, setup } from "./helpers";

async function salesWorld() {
  const { t, owner } = await setup();
  const shuja = await addUser(t, owner, "Shuja", ["bidder"]);
  const tanveer = await addUser(t, owner, "Tanveer", ["bidder"]);
  const faizan = await addProfile(t, owner, "Faizan", shuja.userId);
  const minahil = await addProfile(t, owner, "Minahil", tanveer.userId);
  return { t, owner, shuja, tanveer, faizan, minahil };
}

function originalsOf(profileId: Id<"upworkProfiles">, baseConnects = 16) {
  const a = bidArgs(profileId, { baseConnects });
  return {
    profileId: a.profileId, submittedAt: a.submittedAt, applyAs: a.applyAs, source: a.source,
    jobUrl: a.jobUrl, jobTitle: a.jobTitle, baseConnects: a.baseConnects as number, boostedConnects: a.boostedConnects,
  };
}

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));

describe("Connects accounting (SRS §9 Connects refund)", () => {
  test("16 base + 30 boost, refund 30, credit 10 → net 6; outbid alone refunds nothing", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });
    await t.mutation(api.bids.setStatus, { sessionToken: shuja.token, bidId, boostStatus: "outbid" });
    expect((await t.query(api.bids.get, { sessionToken: shuja.token, bidId })).netConnects).toBe(46);

    const bid = await t.query(api.bids.get, { sessionToken: shuja.token, bidId });
    await t.mutation(api.bids.update, {
      sessionToken: shuja.token,
      bidId,
      proposalStatus: bid.proposalStatus,
      boostStatus: "outbid",
      jobAvailability: bid.jobAvailability,
      refundedConnects: 30,
      creditedConnects: 10,
      clientStats: bid.clientStats,
    });
    expect((await t.query(api.bids.get, { sessionToken: shuja.token, bidId })).netConnects).toBe(6);
  });

  test("refunds can't exceed Connects spent", async () => {
    const { t, shuja, faizan } = await salesWorld();
    expect(
      await err(t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan, { refundedConnects: 50 }) })),
    ).toMatch(/can't exceed/);
  });
});

describe("Bid → Lead → Client (SRS §9)", () => {
  test("full conversion with paid trial: one ID each, history linked, no duplicates", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });

    // Can't convert before the client replies.
    expect(await err(t.mutation(api.bids.convertToLead, { sessionToken: shuja.token, bidId }))).toMatch(/replied/);
    await t.mutation(api.bids.setStatus, { sessionToken: shuja.token, bidId, proposalStatus: "client_replied" });
    const leadId = await t.mutation(api.bids.convertToLead, { sessionToken: shuja.token, bidId });
    expect(await err(t.mutation(api.bids.convertToLead, { sessionToken: shuja.token, bidId }))).toMatch(/already has a lead/);

    const lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.code).toMatch(/^LEAD-\d{4}-0001$/);
    expect(lead.bid?.code).toMatch(/^BID-\d{4}-0001$/);
    expect(lead.stats.location).toBe("United States"); // read from the bid, not re-entered
    expect(lead.bid?.netConnects).toBe(46);

    // Convert requires a confirmed hire.
    const convert = (extra = {}) =>
      t.mutation(api.clients.convertLead, {
        sessionToken: shuja.token,
        leadId,
        name: "John Carter",
        company: "Carter Media",
        title: "Sample edit",
        engagement: "paid_trial",
        billing: "fixed",
        relationship: "one_time",
        agreedValueCents: 4000,
        startAt: DAY,
        ...extra,
      });
    expect(await err(convert())).toMatch(/Won/);
    await t.mutation(api.leads.setInline, { sessionToken: shuja.token, leadId, outcome: "won" });
    const result = await convert();
    expect(result.clientCode).toMatch(/^CLIENT-\d{4}-0001$/);
    expect(result.contractCode).toMatch(/^CTR-\d{4}-0001$/);
    expect(await err(convert())).toMatch(/already been converted/);

    const after = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(after.outcome).toBe("converted");
    expect(after.client?.code).toBe(result.clientCode);
    // Converted outcome can't be undone by hand.
    expect(await err(t.mutation(api.leads.setInline, { sessionToken: shuja.token, leadId, outcome: "active" }))).toMatch(
      /can't be changed/,
    );
    await t.run(async (ctx) => {
      const clients = await ctx.db.query("clients").collect();
      const contracts = await ctx.db.query("contracts").collect();
      expect(clients).toHaveLength(1);
      expect(clients[0]!.sellerId).toBe(shuja.userId);
      expect(contracts[0]!.engagement).toBe("paid_trial");
      expect(contracts[0]!.agreedValueCents).toBe(4000);
    });
  });

  test("direct message lead: no bid or job link, Connects unknown", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token,
      source: "direct",
      profileId: faizan,
      leadDate: DAY,
      clientName: "Emma Wilson",
      billingType: "unknown",
      stage: "initial_response",
      outcome: "active",
      callStatus: "no",
      jobStatus: "open",
    });
    const lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.bid).toBeNull(); // UI shows "Unknown", never a fabricated 0
    expect(lead.jobUrl).toBeUndefined();
  });

  test("a free trial is recorded at $0 and fixed contracts need a value", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "invite", profileId: faizan, leadDate: DAY, clientName: "A",
      billingType: "fixed", stage: "proposal_sent", outcome: "won", callStatus: "completed", jobStatus: "hired_us",
    });
    const base = { sessionToken: shuja.token, leadId, name: "A", title: "Trial", billing: "fixed" as const, relationship: "one_time" as const, startAt: DAY };
    expect(await err(t.mutation(api.clients.convertLead, { ...base, engagement: "actual_contract" }))).toMatch(/agreed project value/);
    await t.mutation(api.clients.convertLead, { ...base, engagement: "free_trial", agreedValueCents: 99900 });
    await t.run(async (ctx) => {
      const contract = (await ctx.db.query("contracts").collect())[0]!;
      expect(contract.agreedValueCents).toBe(0);
    });
  });
});

describe("Opportunity is potential, never booked (SRS §4.8)", () => {
  test("$150 × 4/month × 3 months = $1,800 potential; trial rejected freezes it as lost", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "invite", profileId: faizan, leadDate: DAY, clientName: "Maya",
      billingType: "fixed", stage: "budget_discussion", outcome: "active", callStatus: "no", jobStatus: "open",
    });
    await t.mutation(api.leads.saveOpportunity, {
      sessionToken: shuja.token, leadId, kind: "monthly", unitPriceCents: 15000, quantityPerMonth: 4, months: 3, evidence: "client_said",
    });
    let lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.opportunityValue).toEqual({ monthlyPotentialCents: 60000, horizonPotentialCents: 180000 });

    // Unknown months → unknown horizon, not a guess.
    await t.mutation(api.leads.saveOpportunity, {
      sessionToken: shuja.token, leadId, kind: "monthly", unitPriceCents: 15000, quantityPerMonth: 4, evidence: "client_said",
    });
    lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.opportunityValue?.horizonPotentialCents).toBeUndefined();

    expect(await err(t.mutation(api.leads.setOpportunityStatus, { sessionToken: shuja.token, leadId, status: "lost" }))).toMatch(/reason/);
    await t.mutation(api.leads.setOpportunityStatus, { sessionToken: shuja.token, leadId, status: "lost", reason: "Trial rejected" });
    lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.opportunity?.status).toBe("lost");
    expect(lead.versions.map((v) => v.reason)).toEqual(["lost", "saved", "saved"]);
    await t.run(async (ctx) => {
      expect(await ctx.db.query("clients").collect()).toHaveLength(0); // nothing booked
    });
  });

  test("120 videos × $30 bulk = $3,600 intended scope", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "invite", profileId: faizan, leadDate: DAY, clientName: "Bulk",
      billingType: "fixed", stage: "requirements", outcome: "active", callStatus: "no", jobStatus: "open",
    });
    await t.mutation(api.leads.saveOpportunity, {
      sessionToken: shuja.token, leadId, kind: "bulk", unitPriceCents: 3000, bulkQuantity: 120, evidence: "job_post",
    });
    const lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.opportunityValue?.horizonPotentialCents).toBe(360000);
  });
});

describe("Follow-ups and stages", () => {
  test("follow-ups count per stage; stage changes and outcome are separate", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "invite", profileId: faizan, leadDate: DAY, clientName: "B",
      billingType: "unknown", stage: "initial_response", outcome: "active", callStatus: "no", jobStatus: "open",
    });
    for (let i = 0; i < 4; i++) {
      await t.mutation(api.leads.logActivity, { sessionToken: shuja.token, leadId, type: "follow_up", summary: `Ping ${i}` });
    }
    await t.mutation(api.leads.logActivity, {
      sessionToken: shuja.token, leadId, type: "follow_up", summary: "Asked for budget", stage: "budget_discussion",
    });
    await t.mutation(api.leads.setInline, { sessionToken: shuja.token, leadId, outcome: "ghosted" });
    const lead = await t.query(api.leads.get, { sessionToken: shuja.token, leadId });
    expect(lead.stageFollowUps).toEqual({ initial_response: 4, budget_discussion: 1 }); // 3 is a target, not a cap
    expect(lead.stage).toBe("budget_discussion"); // ghosted keeps the stage it reached
    expect(lead.outcome).toBe("ghosted");
    expect(await err(t.mutation(api.leads.setInline, { sessionToken: shuja.token, leadId, outcome: "converted" }))).toMatch(
      /Convert to Client/,
    );
  });
});

describe("Access and attribution (SRS §9 RBAC bypass, Sales reassignment)", () => {
  test("bidders only see and change their own profiles' records", async () => {
    const { t, shuja, tanveer, faizan, minahil } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });

    expect((await t.query(api.bids.list, { sessionToken: tanveer.token })).rows).toHaveLength(0);
    expect(await err(t.query(api.bids.get, { sessionToken: tanveer.token, bidId }))).toMatch(/access/);
    expect(await err(t.mutation(api.bids.setStatus, { sessionToken: tanveer.token, bidId, proposalStatus: "hired" }))).toMatch(/access/);
    // Can't file a bid on someone else's profile, or credit someone else.
    expect(await err(t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(minahil) }))).toMatch(/access/);
    expect(
      await err(t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan), bidderId: tanveer.userId })),
    ).toMatch(/your own/);
    // Original submission details are locked for bidders.
    expect(
      await err(t.mutation(api.bids.correctOriginals, { sessionToken: shuja.token, bidId, ...originalsOf(faizan), reason: "x" })),
    ).toMatch(/Owner, BUH or Admin/);
  });

  test("an editor can't read sales data at all", async () => {
    const { t, owner } = await salesWorld();
    const editor = await addUser(t, owner, "Osama", ["editor"]);
    expect(await err(t.query(api.bids.list, { sessionToken: editor.token }))).toMatch(/permission/);
    expect(await err(t.query(api.leads.list, { sessionToken: editor.token }))).toMatch(/permission/);
  });

  test("reassigning a profile moves access but never rewrites past credit", async () => {
    const { t, owner, shuja, tanveer, faizan } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });
    await t.mutation(api.profiles.assign, { sessionToken: owner, profileId: faizan, kind: "bidder", userId: tanveer.userId, reason: "Leave" });

    expect((await t.query(api.bids.list, { sessionToken: shuja.token })).rows).toHaveLength(0);
    const seen = await t.query(api.bids.get, { sessionToken: tanveer.token, bidId });
    expect(seen.bidderId).toBe(shuja.userId);
    expect(seen.bidderName).toBe("Shuja");
  });

  test("owner can correct originals with a reason, and it's audited", async () => {
    const { t, owner, shuja, faizan } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });
    await t.mutation(api.bids.correctOriginals, { sessionToken: owner, bidId, ...originalsOf(faizan, 18), reason: "Typo in Connects" });
    const events = await t.query(api.auditLog.recent, { sessionToken: owner, search: "originals" });
    expect(events.rows[0]?.reason).toBe("Typo in Connects");
    expect((await t.query(api.bids.get, { sessionToken: owner, bidId })).netConnects).toBe(48);
  });
});

describe("My Work Queue", () => {
  test("shows replies to convert and overdue follow-ups first", async () => {
    const { t, shuja, faizan } = await salesWorld();
    const bidId = await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan) });
    await t.mutation(api.bids.setStatus, { sessionToken: shuja.token, bidId, proposalStatus: "client_replied" });
    await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "invite", profileId: faizan, leadDate: DAY, clientName: "Late",
      billingType: "unknown", stage: "requirements", outcome: "awaiting_reply", callStatus: "no", jobStatus: "open",
      nextFollowUpAt: Date.UTC(2020, 0, 1),
    });
    const q = await t.query(api.workspace.myQueue, { sessionToken: shuja.token });
    expect(q.items.map((i) => i.priority)).toEqual(["overdue", "convert"]);
    expect(q.kpis.repliesWaiting).toBe(1);
  });
});
