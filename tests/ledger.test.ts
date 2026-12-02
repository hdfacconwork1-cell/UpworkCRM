import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, setup } from "./helpers";

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));
const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const HASH = (n: number) => String(n).padStart(64, "a");

async function financeWorld() {
  const { t, owner } = await setup();
  const fin = await addUser(t, owner, "Sana", ["finance"]);
  const pm = await addUser(t, owner, "Aizaz", ["pm"]);
  const bidder = await addUser(t, owner, "Shuja", ["bidder"]);
  const editor = await addUser(t, owner, "Umer", ["editor"]);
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
  const { milestoneId } = await t.mutation(api.billing.addMilestone, {
    sessionToken: pm.token, contractId, title: "Video batch", amountCents: 50000, readiness: "in_production", pmTargetSubmitAt: today() + 5 * D,
  });
  const rec = (args: Record<string, unknown>) =>
    t.mutation(api.finance.record, { sessionToken: fin.token, profileId, effectiveAt: today() - 20 * D, ...args } as never) as Promise<{ eventId: Id<"financialEvents">; code: string }>;
  const position = async () =>
    (await t.query(api.finance.transactions, { sessionToken: fin.token, tab: "transactions" })).position.pools;
  return { t, owner, fin, pm, bidder, editor, profileId, clientId, contractId, milestoneId, rec, position };
}

describe("Verified ledger (SRS §4.2–4.6)", () => {
  test("partial escrow: $500 milestone, $200 funded can't be marked $500 in review or released", async () => {
    const { rec, milestoneId } = await financeWorld();
    await rec({ kind: "funded", milestoneId, amountCents: 20000 });
    expect(await err(rec({ kind: "submitted", milestoneId, amountCents: 50000 }))).toMatch(/Only \$200\.00 of this milestone is escrow/);
    await rec({ kind: "submitted", milestoneId, amountCents: 20000 });
    expect(await err(rec({ kind: "released", milestoneId, stage: "review", amountCents: 50000 }))).toMatch(/in review/);
    expect(await err(rec({ kind: "funded", milestoneId, amountCents: 40000 }))).toMatch(/above its \$500\.00 value/);
    await rec({ kind: "funded", milestoneId, amountCents: 30000 }); // the rest, exactly to value
    await rec({ kind: "released", milestoneId, stage: "review", amountCents: 20000 });
  });

  test("client cash reconciliation: withdrawals reduce availability, never historic earnings", async () => {
    const { t, fin, rec, contractId, position } = await financeWorld();
    const rel = await rec({ kind: "released", contractId, amountCents: 100000, feeCents: 10000, sourceRef: "UP-1" });
    let p = await position();
    expect(p.pending).toBe(90000); // gross in, fee out
    expect(p.available).toBe(0);
    expect(await err(rec({ kind: "withdrawal", amountCents: 1000 }))).toMatch(/available balance is only \$0\.00/);
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 90000, effectiveAt: today() - 14 * D });
    expect(await err(rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 1 }))).toMatch(/Only \$0\.00 of FIN-\d{4}-0001 is still pending/);
    await rec({ kind: "withdrawal", amountCents: 50000, effectiveAt: today() - 10 * D });
    p = await position();
    expect(p).toMatchObject({ pending: 0, available: 40000, bank: 50000 });

    const tx = await t.query(api.finance.transactions, { sessionToken: fin.token, tab: "transactions", from: today() - 30 * D, to: today() });
    expect(tx.period.releasedCents).toBe(100000); // gross earnings unchanged by the withdrawal
    expect(tx.period.newlyAvailableCents).toBe(90000); // newly available ≠ available now
    expect(tx.position.pools.available).toBe(40000);
    expect(tx.period.netEarningsCents).toBe(90000); // gross − service fee
    const exp = await t.query(api.finance.transactions, { sessionToken: fin.token, tab: "expenses" });
    expect(exp.rows.map((r) => r.category)).toEqual(["service_fee"]);
  });

  test("refund requested is a risk only; the confirmed refund changes the ledger", async () => {
    const { t, owner, fin, pm, rec, clientId, contractId, position } = await financeWorld();
    const rel = await rec({ kind: "released", contractId, amountCents: 15000 });
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 15000, effectiveAt: today() - 10 * D });
    const { refundCaseId } = await t.mutation(api.finance.requestRefund, { sessionToken: pm.token, clientId, contractId, requestedCents: 15000, reason: "Client ended after 2 of 4 videos" });
    expect((await position()).available).toBe(15000);
    let cf = await t.query(api.finance.clientFinance, { sessionToken: owner, clientId });
    expect(cf.openRefundCents).toBe(15000);
    expect(await err(t.mutation(api.finance.resolveRefund, { sessionToken: pm.token, refundCaseId, outcome: "declined" }))).toMatch(/permission/);
    await t.mutation(api.finance.resolveRefund, {
      sessionToken: fin.token, refundCaseId, outcome: "settled", amountCents: 15000, stage: "available", effectiveAt: today() - 2 * D,
    });
    expect((await position()).available).toBe(0);
    cf = await t.query(api.finance.clientFinance, { sessionToken: owner, clientId });
    expect(cf.openRefundCents).toBe(0);
    expect(cf.summary.releasedCents).toBe(0); // released − refund of earned money
    expect(cf.summary.refundedCents).toBe(15000);
  });

  test("corrections are reversing events; linked events must be reversed first", async () => {
    const { t, fin, rec, contractId, position } = await financeWorld();
    const rel = await rec({ kind: "released", contractId, amountCents: 30000, feeCents: 3000 });
    const tx = await t.query(api.finance.transactions, { sessionToken: fin.token, tab: "expenses" });
    const feeId = tx.rows[0]!._id;
    expect(await err(t.mutation(api.finance.reverse, { sessionToken: fin.token, eventId: rel.eventId, reason: "Wrong client" }))).toMatch(/Reverse FIN-\d{4}-0002 first/);
    expect(await err(t.mutation(api.finance.reverse, { sessionToken: fin.token, eventId: feeId, reason: "" }))).toMatch(/reason/);
    await t.mutation(api.finance.reverse, { sessionToken: fin.token, eventId: feeId, reason: "Wrong client" });
    await t.mutation(api.finance.reverse, { sessionToken: fin.token, eventId: rel.eventId, reason: "Wrong client" });
    expect(await err(t.mutation(api.finance.reverse, { sessionToken: fin.token, eventId: rel.eventId, reason: "again" }))).toMatch(/already reversed/);
    expect(await position()).toMatchObject({ pending: 0, available: 0 });
    const all = await t.query(api.finance.transactions, { sessionToken: fin.token, tab: "transactions" });
    expect(all.rows).toHaveLength(2); // original kept + its reversal: append-only
  });

  test("only Finance writes the ledger; editors and bidders can't read it", async () => {
    const { t, owner, pm, bidder, editor, profileId, contractId, clientId } = await financeWorld();
    const args = { profileId, kind: "released" as const, contractId, amountCents: 100, effectiveAt: today() };
    for (const who of [pm, bidder, editor]) {
      expect(await err(t.mutation(api.finance.record, { sessionToken: who.token, ...args }))).toMatch(/permission/);
    }
    expect(await err(t.query(api.finance.transactions, { sessionToken: bidder.token, tab: "transactions" }))).toMatch(/permission/);
    expect(await err(t.query(api.finance.dashboard, { sessionToken: editor.token, from: 0, to: today() }))).toMatch(/permission/);
    const cf = await t.query(api.finance.clientFinance, { sessionToken: bidder.token, clientId });
    expect(cf.seesLedger).toBe(false);
    expect(cf.events).toEqual([]);
    await t.mutation(api.finance.record, { sessionToken: owner, ...args }); // Owner has every capability
  });

  test("a confirmed release overrides the PM forecast for that milestone", async () => {
    const { t, owner, rec, clientId, milestoneId } = await financeWorld();
    await rec({ kind: "released", milestoneId, amountCents: 50000, effectiveAt: today() });
    const c = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!;
    const releasedClears = today() + 5 * D;
    const sameMonth = new Date(releasedClears).getUTCMonth() === new Date(today()).getUTCMonth();
    expect(c.forecast.expectedThisMonthCents).toBe(sameMonth ? 50000 : 0);
    expect(c.forecast.atRiskCents).toBe(0);
  });
});

describe("Finance dashboard (PAGE-FINANCE-DASHBOARD-01)", () => {
  test("separates as-of available, period earnings, forecasts and potential", async () => {
    const { t, fin, bidder, rec, contractId, milestoneId, clientId } = await financeWorld();
    const rel = await rec({ kind: "released", contractId, amountCents: 100000, feeCents: 10000, effectiveAt: today() - 20 * D });
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 90000, effectiveAt: today() - 14 * D });
    await rec({ kind: "withdrawal", amountCents: 60000, effectiveAt: today() - 7 * D });
    await rec({ kind: "expense", category: "connects_purchase", stage: "available", amountCents: 1500, connectsQty: 100, effectiveAt: today() - 7 * D });
    const d = await t.query(api.finance.dashboard, { sessionToken: fin.token, from: today() - 30 * D, to: today() });
    expect(d.kpis.earnedCents).toBe(100000);
    expect(d.kpis.availableCents).toBe(28500);
    expect(d.kpis.expensesCents).toBe(11500); // service fee + Connects
    expect(d.kpis.netCashFlowCents).toBe(60000 - 11500);
    expect(d.connects).toMatchObject({ purchased: 100, purchasedCostCents: 1500, costPerConnect: 15 });
    expect(d.forecast.planned.thisMonth + d.forecast.planned.nextMonth).toBe(50000); // milestone still to release
    expect(milestoneId).toBeDefined();

    // Sellers see client stage totals, never the raw ledger.
    const detail = await t.query(api.clients.get, { sessionToken: bidder.token, clientId });
    expect("ledger" in detail.contracts[0]!).toBe(false);
    expect(detail.releasedCents).toBe(100000);
  });
});

describe("Upwork CSV import (SRS §7.2)", () => {
  const rows = (refs: string[]) => [
    { line: 2, raw: {}, sourceRef: refs[0], date: today() - 9 * D, upworkType: "Fixed Price", description: "Milestone 1 — Jack Miller", amountCents: 40000, currency: "USD" },
    { line: 3, raw: {}, sourceRef: refs[1], date: today() - 9 * D, upworkType: "Service Fee", description: "Service fee", amountCents: -4000, currency: "USD" },
    { line: 4, raw: {}, sourceRef: refs[2], date: today() - 5 * D, upworkType: "Connects", description: "80 Connects", amountCents: -1200, currency: "USD" },
    { line: 5, raw: {}, sourceRef: refs[3], date: today() - 3 * D, upworkType: "Mystery", description: "??", amountCents: 999, currency: "USD" },
    { line: 6, raw: {}, sourceRef: undefined, date: undefined, upworkType: "Fixed Price", description: "", amountCents: 100, currency: "USD" },
  ];

  test("importing the same CSV twice never duplicates ledger entries or balances", async () => {
    const { t, fin, profileId, position } = await financeWorld();
    const first = await t.mutation(api.imports.createBatch, { sessionToken: fin.token, profileId, fileName: "statement.csv", fileHash: HASH(1), rows: rows(["A1", "A2", "A3", "A4"]) });
    expect(first).toMatchObject({ matched: 3, unmatched: 1, invalid: 1, duplicate: 0, duplicateFile: false });
    expect((await position()).pending).toBe(0); // staged rows never move money

    const res = await t.mutation(api.imports.approveMatched, { sessionToken: fin.token, batchId: first.batchId });
    expect(res).toEqual({ approved: 2, failed: 1 }); // Connects paid from available fails: nothing has cleared yet
    expect((await position()).pending).toBe(36000);

    const second = await t.mutation(api.imports.createBatch, { sessionToken: fin.token, profileId, fileName: "statement.csv", fileHash: HASH(1), rows: rows(["A1", "A2", "A3", "A4"]) });
    expect(second).toMatchObject({ duplicate: 4, matched: 0, duplicateFile: true });
    expect((await position()).pending).toBe(36000);
    const detail = await t.query(api.imports.batch, { sessionToken: fin.token, batchId: first.batchId });
    const connects = detail.rows.find((r) => r.sourceRef === "A3")!;
    expect(connects.status).toBe("matched");
    expect(connects.problem).toMatch(/available balance/);

    // Finance fixes the unknown row by hand, or rejects it.
    const mystery = detail.rows.find((r) => r.sourceRef === "A4")!;
    await t.mutation(api.imports.rejectRow, { sessionToken: fin.token, rowId: mystery._id, reason: "Not ours" });
    expect(await err(t.mutation(api.imports.approveRow, { sessionToken: fin.token, rowId: mystery._id }))).toMatch(/rejected/);
    // A manual entry with an imported reference is refused too.
    expect(await err(t.mutation(api.finance.record, { sessionToken: fin.token, profileId, kind: "withdrawal", amountCents: 1, effectiveAt: today(), sourceRef: "A1" }))).toMatch(/already recorded/);
  });
});
