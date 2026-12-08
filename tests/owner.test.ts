import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, bidArgs, setup } from "./helpers";

// Business Owner: full administrative control, every change audited as an override.

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));
const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function world() {
  const { t, owner } = await setup();
  const fin = await addUser(t, owner, "Sana", ["finance"]);
  const pm = await addUser(t, owner, "Aizaz", ["pm"]);
  const buh = await addUser(t, owner, "Hadi", ["buh"]);
  const bidder = await addUser(t, owner, "Shuja", ["bidder"]);
  const bidder2 = await addUser(t, owner, "Huzaifa", ["bidder"]);
  const profileId = await addProfile(t, owner, "Faizan", bidder.userId);
  await t.mutation(api.profiles.assign, { sessionToken: owner, profileId, kind: "pm", userId: pm.userId });
  const leadId = await t.mutation(api.leads.create, {
    sessionToken: owner, source: "invite", profileId, leadDate: today() - 60 * D, clientName: "Jack Miller",
    billingType: "fixed", stage: "proposal_sent", outcome: "won", callStatus: "completed", jobStatus: "hired_us",
  });
  const { clientId } = await t.mutation(api.clients.convertLead, {
    sessionToken: owner, leadId, name: "Jack Miller", title: "Channel edits", engagement: "actual_contract",
    billing: "fixed", relationship: "recurring", agreedValueCents: 200000, startAt: today() - 60 * D,
  });
  const contractId = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!._id;
  const rec = (args: Record<string, unknown>, token = fin.token) =>
    t.mutation(api.finance.record, { sessionToken: token, profileId, effectiveAt: today() - 20 * D, ...args } as never) as Promise<{ eventId: Id<"financialEvents">; code: string }>;
  const position = async () => (await t.query(api.finance.transactions, { sessionToken: owner, tab: "transactions" })).position.pools;
  const overrides = async () => (await t.query(api.auditLog.recent, { sessionToken: owner })).rows.filter((r) => r.override);
  return { t, owner, fin, pm, buh, bidder, bidder2, profileId, leadId, clientId, contractId, rec, position, overrides };
}

describe("Business Owner — full control", () => {
  test("only the Owner can use the admin actions", async () => {
    const { t, fin, buh, bidder, clientId, rec, contractId } = await world();
    const { eventId } = await rec({ kind: "released", contractId, amountCents: 10000 });
    for (const token of [fin.token, buh.token, bidder.token]) {
      expect(await err(t.mutation(api.admin.deleteFinancialEvent, { sessionToken: token, eventId }))).toMatch(/Business Owner/);
      expect(await err(t.mutation(api.admin.deleteClient, { sessionToken: token, clientId }))).toMatch(/Business Owner/);
    }
  });

  test("bid originals: Owner edits without a reason and can re-credit the seller; others keep the old rules", async () => {
    const { t, owner, buh, bidder, bidder2, profileId, overrides } = await world();
    const bidId = await t.mutation(api.bids.create, { sessionToken: bidder.token, ...bidArgs(profileId) });
    const originals = { ...bidArgs(profileId), baseConnects: 11, boostedConnects: 10 };
    const { proposalStatus, boostStatus, jobAvailability, refundedConnects, creditedConnects, clientStats, ...orig } = originals;
    expect(await err(t.mutation(api.bids.correctOriginals, { sessionToken: bidder.token, bidId, ...orig, reason: "x" }))).toMatch(/Owner, BUH or Admin/);
    expect(await err(t.mutation(api.bids.correctOriginals, { sessionToken: buh.token, bidId, ...orig }))).toMatch(/reason/);
    expect(await err(t.mutation(api.bids.correctOriginals, { sessionToken: buh.token, bidId, ...orig, bidderId: bidder2.userId, reason: "x" }))).toMatch(/Only the Owner/);

    await t.mutation(api.bids.correctOriginals, { sessionToken: owner, bidId, ...orig, bidderId: bidder2.userId });
    const bid = await t.query(api.bids.get, { sessionToken: owner, bidId });
    expect(bid).toMatchObject({ baseConnects: 11, boostedConnects: 10, bidderId: bidder2.userId, netConnects: 21 });
    expect((await overrides()).some((o) => o.action === "bid.originals_corrected")).toBe(true);
  });

  test("deleting a bid keeps its lead and updates the Connects totals", async () => {
    const { t, owner, bidder, profileId } = await world();
    const bidId = await t.mutation(api.bids.create, { sessionToken: bidder.token, ...bidArgs(profileId, { proposalStatus: "client_replied" }) });
    const leadId = await t.mutation(api.bids.convertToLead, { sessionToken: bidder.token, bidId });
    expect((await t.query(api.bids.list, { sessionToken: owner })).kpis.netConnects).toBe(46);
    await t.mutation(api.admin.deleteBid, { sessionToken: owner, bidId, reason: "Duplicate entry" });
    expect((await t.query(api.bids.list, { sessionToken: owner })).kpis).toMatchObject({ total: 0, netConnects: 0 });
    const lead = await t.query(api.leads.get, { sessionToken: owner, leadId });
    expect(lead.bidId).toBeUndefined();
    const audit = (await t.query(api.auditLog.recent, { sessionToken: owner, action: "bid.deleted" })).rows[0]!;
    expect(audit).toMatchObject({ override: true, reason: "Duplicate entry" });
  });

  test("ledger: the Owner edits and deletes events; balances follow, linked events go too", async () => {
    const { t, owner, fin, clientId, contractId, rec, position } = await world();
    const rel = await rec({ kind: "released", contractId, amountCents: 100000, feeCents: 10000 });
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 90000, effectiveAt: today() - 10 * D });
    expect(await position()).toMatchObject({ pending: 0, available: 90000 });

    // Edit: release becomes $1,200; the extra stays pending.
    expect(await err(t.mutation(api.admin.updateFinancialEvent, { sessionToken: fin.token, eventId: rel.eventId, amountCents: 120000, effectiveAt: today() - 20 * D }))).toMatch(/Business Owner/);
    await t.mutation(api.admin.updateFinancialEvent, { sessionToken: owner, eventId: rel.eventId, amountCents: 120000, effectiveAt: today() - 20 * D, contractId, notes: "Corrected from statement" });
    expect(await position()).toMatchObject({ pending: 20000, available: 90000 });
    const tx = await t.query(api.finance.transactions, { sessionToken: owner, tab: "transactions" });
    expect(tx.period.releasedCents).toBe(120000);

    // Delete: the release takes its fee and clearing with it.
    await t.mutation(api.admin.deleteFinancialEvent, { sessionToken: owner, eventId: rel.eventId, reason: "Recorded on the wrong profile" });
    expect(await position()).toMatchObject({ escrow: 0, review: 0, pending: 0, available: 0 });
    expect((await t.query(api.finance.transactions, { sessionToken: owner, tab: "expenses" })).rows).toEqual([]);
    expect((await t.query(api.finance.clientFinance, { sessionToken: owner, clientId })).summary.releasedCents).toBe(0);
  });

  test("Owner posts past balance locks (flagged); Finance still can't", async () => {
    const { t, owner, fin, rec, overrides } = await world();
    expect(await err(rec({ kind: "withdrawal", amountCents: 5000 }))).toMatch(/available balance is only/);
    await rec({ kind: "withdrawal", amountCents: 5000 }, owner);
    expect((await overrides()).some((o) => o.action === "finance.withdrawal")).toBe(true);
    void fin;
  });

  test("refund cases: reopening a settled case removes its refund; deleting can keep the money", async () => {
    const { t, owner, pm, fin, clientId, contractId, rec, position } = await world();
    const rel = await rec({ kind: "released", contractId, amountCents: 15000 });
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 15000, effectiveAt: today() - 10 * D });
    const { refundCaseId } = await t.mutation(api.finance.requestRefund, { sessionToken: pm.token, clientId, contractId, requestedCents: 15000, reason: "Unhappy" });
    await t.mutation(api.finance.resolveRefund, { sessionToken: fin.token, refundCaseId, outcome: "settled", amountCents: 15000, stage: "available", effectiveAt: today() - 2 * D });
    expect((await position()).available).toBe(0);
    expect(await err(t.mutation(api.finance.resolveRefund, { sessionToken: owner, refundCaseId, outcome: "declined" }))).toMatch(/already settled/);

    await t.mutation(api.admin.reopenRefundCase, { sessionToken: owner, refundCaseId });
    expect((await position()).available).toBe(15000);
    const cases = await t.query(api.finance.refundCases, { sessionToken: owner });
    expect(cases[0]!.status).toBe("requested");
    await t.mutation(api.admin.deleteRefundCase, { sessionToken: owner, refundCaseId });
    expect(await t.query(api.finance.refundCases, { sessionToken: owner })).toEqual([]);
  });

  test("ended contract: Owner edits it, reopens it (restoring milestones the closure cancelled), or deletes it with its money", async () => {
    const { t, owner, pm, contractId, rec, position, overrides } = await world();
    const { milestoneId } = await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "Batch", amountCents: 50000, readiness: "in_production", pmTargetSubmitAt: today() + 5 * D });
    await rec({ kind: "funded", milestoneId, amountCents: 50000 });
    await t.mutation(api.clients.endContract, { sessionToken: owner, contractId, endKind: "terminated", reason: "Client left" });
    const k = (await t.query(api.contracts.detail, { sessionToken: owner, contractId })).contract;
    const base = { title: k.title, engagement: k.engagement, billing: k.billing, relationship: k.relationship, startAt: k.startAt, agreedValueCents: 250000 };
    expect(await err(t.mutation(api.clients.updateContract, { sessionToken: pm.token, contractId, ...base, reason: "x" }))).toMatch(/ended/);
    expect(await err(t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "x", amountCents: 1, readiness: "not_started" }))).toMatch(/ended/);
    await t.mutation(api.clients.updateContract, { sessionToken: owner, contractId, ...base });
    await t.mutation(api.billing.addMilestone, { sessionToken: owner, contractId, title: "Late add", amountCents: 1000, readiness: "not_started" });
    expect((await overrides()).map((o) => o.action)).toEqual(expect.arrayContaining(["contract.updated", "milestone.created"]));

    await t.mutation(api.admin.reopenContract, { sessionToken: owner, contractId });
    const d = await t.query(api.contracts.detail, { sessionToken: owner, contractId });
    expect(d.contract.status).toBe("active");
    expect(d.milestones.find((m) => m.title === "Batch")!.cancelledAt).toBeUndefined();

    expect((await position()).escrow).toBe(50000);
    await t.mutation(api.admin.deleteContract, { sessionToken: owner, contractId, reason: "Created by mistake" });
    expect((await position()).escrow).toBe(0);
    expect(await err(t.query(api.contracts.detail, { sessionToken: owner, contractId }))).toMatch(/not found/i);
  });

  test("milestones: Owner restores, rewrites the delivery log, and deletes", async () => {
    const { t, owner, pm, contractId } = await world();
    const { milestoneId } = await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "Batch", amountCents: 50000, readiness: "in_production" });
    await t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId, kind: "submitted", at: today() - 3 * D });
    await t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId, kind: "approved", at: today() - 1 * D });
    expect(await err(t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId, kind: "revision_requested", at: today() }))).toMatch(/already approved/);
    await t.mutation(api.contracts.logMilestone, { sessionToken: owner, milestoneId, kind: "revision_requested", at: today() });
    let m = (await t.query(api.contracts.detail, { sessionToken: owner, contractId })).milestones[0]!;
    expect(m.approvedAt).toBeUndefined();
    expect(m.submittedAt).toBeUndefined();

    // Delete the revision entry: approval and submission come back from the log.
    const revision = m.activity.find((a) => a.kind === "revision_requested")!;
    await t.mutation(api.admin.deleteMilestoneActivity, { sessionToken: owner, activityId: revision._id });
    m = (await t.query(api.contracts.detail, { sessionToken: owner, contractId })).milestones[0]!;
    expect(m.submittedAt).toBe(today() - 3 * D);
    expect(m.approvedAt).toBe(today() - 1 * D);

    await t.mutation(api.billing.cancelMilestone, { sessionToken: pm.token, milestoneId, reason: "Dropped" });
    await t.mutation(api.admin.restoreMilestone, { sessionToken: owner, milestoneId });
    await t.mutation(api.admin.deleteMilestone, { sessionToken: owner, milestoneId });
    expect((await t.query(api.contracts.detail, { sessionToken: owner, contractId })).milestones).toEqual([]);
  });

  test("billed hourly weeks stay locked for PMs but the Owner can correct them", async () => {
    const { t, owner, pm, fin, clientId, profileId } = await world();
    const { contractId } = await t.mutation(api.clients.addContract, {
      sessionToken: owner, clientId, title: "Hourly", engagement: "actual_contract", billing: "hourly", relationship: "recurring", hourlyRateCents: 3000, startAt: today() - 30 * D,
    });
    const day = today() - 14 * D;
    await t.mutation(api.contracts.saveEntry, { sessionToken: pm.token, contractId, workDate: day, minutes: 120 });
    const week = (await t.query(api.contracts.detail, { sessionToken: owner, contractId })).weeks[0]!;
    await t.mutation(api.finance.record, { sessionToken: fin.token, profileId, kind: "hourly_invoiced", contractId, hourlyWeekId: week._id, amountCents: 6000, effectiveAt: today() - 5 * D });
    expect(await err(t.mutation(api.contracts.saveEntry, { sessionToken: pm.token, contractId, workDate: day, minutes: 60 }))).toMatch(/already billed/);
    await t.mutation(api.contracts.saveEntry, { sessionToken: owner, contractId, workDate: day, minutes: 60 });
    expect((await t.query(api.contracts.detail, { sessionToken: owner, contractId })).weeks[0]!.minutes).toBe(180);
  });

  test("deleting a client removes its contracts and money, and the lead goes back to Won", async () => {
    const { t, owner, leadId, clientId, contractId, rec, position } = await world();
    await rec({ kind: "released", contractId, amountCents: 40000 });
    expect((await position()).pending).toBe(40000);
    const impact = await t.query(api.admin.deleteImpact, { sessionToken: owner, kind: "client", id: clientId });
    expect(impact!.lines).toEqual(["1 contract", "1 ledger event"]);
    expect((await t.query(api.admin.deleteImpact, { sessionToken: owner, kind: "lead", id: leadId }))!.blocked).toMatch(/client/);
    await t.mutation(api.admin.deleteClient, { sessionToken: owner, clientId });
    expect((await position()).pending).toBe(0);
    const lead = await t.query(api.leads.get, { sessionToken: owner, leadId });
    expect(lead.outcome).toBe("won");
    expect(lead.clientId).toBeUndefined();
    await t.mutation(api.admin.deleteLead, { sessionToken: owner, leadId });
    expect((await t.query(api.leads.list, { sessionToken: owner })).rows).toEqual([]);
  });

  test("leads: Owner changes attribution and reopens a converted outcome", async () => {
    const { t, owner, bidder, bidder2, leadId, profileId } = await world();
    const lead = await t.query(api.leads.get, { sessionToken: owner, leadId });
    const fields = {
      clientName: lead.clientName, billingType: lead.billingType, stage: lead.stage, callStatus: lead.callStatus, jobStatus: lead.jobStatus,
    };
    expect(await err(t.mutation(api.leads.update, { sessionToken: bidder.token, leadId, ...fields, outcome: "won", ownerId: bidder2.userId }))).toMatch(/Only the Owner|access/);
    await t.mutation(api.leads.update, { sessionToken: owner, leadId, ...fields, outcome: "on_hold", ownerId: bidder2.userId, leadDate: today() - 10 * D, profileId });
    const after = await t.query(api.leads.get, { sessionToken: owner, leadId });
    expect(after).toMatchObject({ outcome: "on_hold", ownerId: bidder2.userId, leadDate: today() - 10 * D });
  });
});
