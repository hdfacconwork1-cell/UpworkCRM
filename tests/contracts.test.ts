import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, setup } from "./helpers";

// Contract Management Upgrade — acceptance checklist.

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));
const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const mondayOf = (ms: number) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * D;

async function world() {
  const { t, owner } = await setup();
  const fin = await addUser(t, owner, "Sana", ["finance"]);
  const pm = await addUser(t, owner, "Aizaz", ["pm"]);
  const otherPm = await addUser(t, owner, "Other PM", ["pm"]);
  const bidder = await addUser(t, owner, "Shuja", ["bidder"]);
  const editor = await addUser(t, owner, "Umer", ["editor"]);
  const profileId = await addProfile(t, owner, "Faizan", bidder.userId);
  await t.mutation(api.profiles.assign, { sessionToken: owner, profileId, kind: "pm", userId: pm.userId });
  const otherProfile = await addProfile(t, owner, "Other");
  await t.mutation(api.profiles.assign, { sessionToken: owner, profileId: otherProfile, kind: "pm", userId: otherPm.userId });
  const leadId = await t.mutation(api.leads.create, {
    sessionToken: owner, source: "invite", profileId, leadDate: today() - 90 * D, clientName: "Jack Miller",
    billingType: "fixed", stage: "proposal_sent", outcome: "won", callStatus: "completed", jobStatus: "hired_us",
  });
  await t.mutation(api.leads.saveOpportunity, {
    sessionToken: owner, leadId, kind: "monthly", unitPriceCents: 50000, quantityPerMonth: 4, months: 6, evidence: "client_said",
  } as never);
  const { clientId } = await t.mutation(api.clients.convertLead, {
    sessionToken: owner, leadId, name: "Jack Miller", title: "Channel edits", engagement: "actual_contract",
    billing: "fixed", relationship: "recurring", agreedValueCents: 100000, startAt: today() - 90 * D,
  });
  const fixedId = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!._id;
  const { contractId: hourlyId } = (await t.mutation(api.clients.addContract, {
    sessionToken: owner, clientId, title: "Shorts retainer", engagement: "actual_contract", billing: "hourly",
    relationship: "recurring", hourlyRateCents: 3000, weeklyLimitMinutes: 600, startAt: today() - 90 * D,
  })) as { contractId: Id<"contracts"> };
  const rec = (args: Record<string, unknown>) =>
    t.mutation(api.finance.record, { sessionToken: fin.token, profileId, effectiveAt: today() - 3 * D, ...args } as never) as Promise<{ eventId: Id<"financialEvents">; code: string }>;
  const detail = (contractId: Id<"contracts">, token = owner) => t.query(api.contracts.detail, { sessionToken: token, contractId });
  const milestone = async (title: string, amountCents: number, extra: Record<string, unknown> = {}) =>
    (await t.mutation(api.billing.addMilestone, {
      sessionToken: pm.token, contractId: fixedId, title, amountCents, readiness: "in_production", pmTargetSubmitAt: today() + 5 * D, ...extra,
    })).milestoneId;
  const entry = (contractId: Id<"contracts">, workDate: number, minutes: number, description = "Editing") =>
    t.mutation(api.contracts.saveEntry, { sessionToken: pm.token, contractId, workDate, minutes, description });
  return { t, owner, fin, pm, otherPm, bidder, editor, profileId, leadId, clientId, fixedId, hourlyId, rec, detail, milestone, entry };
}

describe("Hourly weekly timesheets", () => {
  test("daily entries on several dates roll up into one week, capped by the weekly limit", async () => {
    const { hourlyId, detail, entry } = await world();
    const w = mondayOf(today() - 21 * D);
    await entry(hourlyId, w, 240, "Rough cut ep 1");
    await entry(hourlyId, w + D, 300, "Colour + audio");
    await entry(hourlyId, w + 3 * D, 180, "Revisions");
    const week = (await detail(hourlyId)).weeks.find((x) => x.weekStart === w)!;
    expect(week.entries.map((e) => e.minutes)).toEqual([240, 300, 180]);
    expect(week).toMatchObject({ minutes: 720, billableMinutes: 600, limitMinutes: 600, rateCents: 3000, amountCents: 30000 });
    expect(week.state.status).toBe("logged");
  });

  test("entries are checked: no future days, no more than 24h a day", async () => {
    const { hourlyId, entry } = await world();
    expect(await err(entry(hourlyId, today() + 2 * D, 60))).toMatch(/future/i);
    await entry(hourlyId, today() - 10 * D, 20 * 60);
    expect(await err(entry(hourlyId, today() - 10 * D, 5 * 60))).toMatch(/24/);
  });

  test("a rate change re-prices unbilled weeks and leaves billed weeks untouched", async () => {
    const { t, pm, hourlyId, detail, entry, rec } = await world();
    const w1 = mondayOf(today() - 28 * D);
    const w2 = w1 + 7 * D;
    await entry(hourlyId, w1, 120);
    await entry(hourlyId, w2, 120);
    let d = await detail(hourlyId);
    const week1 = d.weeks.find((x) => x.weekStart === w1)!;
    expect(week1.amountCents).toBe(6000);
    await rec({ kind: "hourly_invoiced", contractId: hourlyId, hourlyWeekId: week1._id, amountCents: 6000 });

    expect(await err(t.mutation(api.contracts.changeRate, { sessionToken: pm.token, contractId: hourlyId, rateCents: 4000, effectiveFrom: w1, reason: " " }))).toMatch(/why/i);
    const r = await t.mutation(api.contracts.changeRate, { sessionToken: pm.token, contractId: hourlyId, rateCents: 4000, effectiveFrom: w1 + 2 * D, reason: "Annual increase" });
    expect(r).toMatchObject({ repriced: 1, frozen: 1 });
    d = await detail(hourlyId);
    expect(d.weeks.find((x) => x.weekStart === w1)).toMatchObject({ rateCents: 3000, amountCents: 6000 });
    expect(d.weeks.find((x) => x.weekStart === w2)).toMatchObject({ rateCents: 4000, amountCents: 8000 });
    expect(d.rates[0]).toMatchObject({ rateCents: 4000, effectiveFrom: w1 });
    expect(d.terms?.rateCents).toBe(4000);
    // Billed week is locked; a duplicate change for the same week is refused.
    expect(await err(entry(hourlyId, w1 + D, 60))).toMatch(/billed|invoiced|locked/i);
    expect(await err(t.mutation(api.contracts.changeRate, { sessionToken: pm.token, contractId: hourlyId, rateCents: 4500, effectiveFrom: w1, reason: "Again" }))).toMatch(/already/i);
    // New weeks use the new rate.
    const w3 = w2 + 7 * D;
    await entry(hourlyId, w3, 60);
    expect((await detail(hourlyId)).weeks.find((x) => x.weekStart === w3)!.amountCents).toBe(4000);
  });

  test("week status follows the ledger: logged → in review → pending → available", async () => {
    const { hourlyId, detail, entry, rec } = await world();
    const w = mondayOf(today() - 28 * D);
    await entry(hourlyId, w, 60);
    const weekId = (await detail(hourlyId)).weeks[0]!._id;
    const status = async () => (await detail(hourlyId)).weeks[0]!.state.status;
    expect(await status()).toBe("logged");
    await rec({ kind: "hourly_invoiced", contractId: hourlyId, hourlyWeekId: weekId, amountCents: 3000, effectiveAt: w + 8 * D });
    expect(await status()).toBe("in_review");
    const rel = await rec({ kind: "released", contractId: hourlyId, hourlyWeekId: weekId, stage: "review", amountCents: 3000, effectiveAt: w + 15 * D });
    expect(await status()).toBe("pending");
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 3000, effectiveAt: w + 20 * D });
    expect(await status()).toBe("available");
  });
});

describe("Fixed-price milestones", () => {
  test("milestones are funded, submitted, revised, released and settled independently", async () => {
    const { t, pm, fixedId, detail, milestone, rec } = await world();
    const m1 = await milestone("Episode 1", 50000, { scope: "1 long-form video", plannedStartAt: today() - 10 * D });
    const m2 = await milestone("Episode 2", 30000);
    const log = (milestoneId: Id<"milestones">, kind: "submitted" | "revision_requested" | "approved" | "work_completed", at = today() - 5 * D) =>
      t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId, kind, at });
    const ms = async (id: Id<"milestones">) => (await detail(fixedId)).milestones.find((m) => m._id === id)!;

    // Partial funding.
    await rec({ kind: "funded", milestoneId: m1, amountCents: 20000 });
    expect((await ms(m1)).money).toMatchObject({ funding: "partial", fundedCents: 20000 });
    expect((await ms(m2)).money.funding).toBe("unfunded");
    await rec({ kind: "funded", milestoneId: m1, amountCents: 30000 });
    expect((await ms(m1)).money.funding).toBe("funded");

    // Submission → revision → resubmission → approval history.
    await log(m1, "submitted", today() - 8 * D);
    await t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId: m1, kind: "revision_requested", at: today() - 6 * D, note: "Shorter intro" });
    await log(m1, "submitted", today() - 4 * D);
    await log(m1, "approved", today() - 3 * D);
    const after = await ms(m1);
    expect(after.revisions).toBe(1);
    expect(after.activity.map((a) => a.kind)).toEqual(["approved", "resubmitted", "revision_requested", "submitted"]);
    expect(after.reliability).toBe("secure");

    // Partial release, then the rest.
    const rel1 = await rec({ kind: "released", milestoneId: m1, stage: "escrow", amountCents: 20000, effectiveAt: today() - 3 * D });
    expect((await ms(m1)).money).toMatchObject({ release: "partial", releasedCents: 20000, remainingCents: 30000, pendingCents: 20000 });
    await rec({ kind: "cleared", relatedEventId: rel1.eventId, amountCents: 20000, effectiveAt: today() });
    await rec({ kind: "released", milestoneId: m1, stage: "escrow", amountCents: 30000, effectiveAt: today() });
    expect((await ms(m1)).money).toMatchObject({ release: "full", releasedCents: 50000, remainingCents: 0, pendingCents: 30000, availableCents: 20000 });

    // Episode 2 untouched.
    expect((await ms(m2)).money).toMatchObject({ funding: "unfunded", releasedCents: 0, remainingCents: 30000 });
    // Amount can't drop below what was released.
    expect(await err(t.mutation(api.billing.updateMilestone, { sessionToken: pm.token, milestoneId: m1, title: "Episode 1", amountCents: 40000, readiness: "delivered" }))).toMatch(/released|funded/i);
  });

  test("refund requested is risk only; a confirmed refund reduces earnings once", async () => {
    const { t, owner, fin, pm, clientId, fixedId, detail, milestone, rec } = await world();
    const m1 = await milestone("Episode 1", 50000);
    await rec({ kind: "released", milestoneId: m1, amountCents: 50000, effectiveAt: today() - 20 * D });
    const { refundCaseId } = await t.mutation(api.finance.requestRefund, { sessionToken: pm.token, clientId, contractId: fixedId, requestedCents: 10000, reason: "Partial dissatisfaction" });
    let d = await detail(fixedId);
    expect(d.money).toMatchObject({ releasedCents: 50000, refundedCents: 0 });
    expect(d.refundCases[0]!.status).toBe("requested");
    await t.mutation(api.finance.resolveRefund, {
      sessionToken: fin.token, refundCaseId, outcome: "settled", amountCents: 10000, stage: "pending", effectiveAt: today() - D,
    });
    d = await detail(fixedId);
    expect(d.money.refundedCents).toBe(10000);
    expect(d.money.netCents).toBe(40000);
    const client = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(client.contracts.find((k) => k._id === fixedId)!.money.refundedCents).toBe(10000);
  });
});

describe("Pause, resume and end", () => {
  test("pausing stops new hours and puts unsubmitted work at risk until resumed", async () => {
    // At-risk counts work due out this month: pin the clock to the 3rd so the
    // milestone's payout (target + review + hold) always lands in the same month.
    const now = new Date();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 3, 12));
    try {
      await pauseScenario();
    } finally {
      vi.useRealTimers();
    }
  });
  async function pauseScenario() {
    const { t, owner, fixedId, hourlyId, detail, milestone, entry } = await world();
    await milestone("Episode 1", 50000);
    const before = (await detail(fixedId)).forecast;
    expect(before.atRiskCents).toBe(0);
    await t.mutation(api.contracts.pause, { sessionToken: owner, contractId: fixedId, reason: "Client travelling" });
    await t.mutation(api.contracts.pause, { sessionToken: owner, contractId: hourlyId, reason: "Client travelling" });
    expect((await detail(fixedId)).forecast.atRiskCents).toBe(50000);
    expect(await err(entry(hourlyId, today(), 60))).toMatch(/paused/i);
    await entry(hourlyId, today() - 2 * D, 60); // work done before the pause can still be logged
    expect(await err(t.mutation(api.contracts.pause, { sessionToken: owner, contractId: fixedId, reason: "again" }))).toMatch(/already paused/);
    await t.mutation(api.contracts.resume, { sessionToken: owner, contractId: fixedId });
    await t.mutation(api.contracts.resume, { sessionToken: owner, contractId: hourlyId });
    expect((await detail(fixedId)).forecast).toMatchObject({ atRiskCents: before.atRiskCents, expectedThisMonthCents: before.expectedThisMonthCents });
    await entry(hourlyId, today() - D, 60);
  }

  test("ending early cancels only unperformed work, keeps receivables and marks the opportunity", async () => {
    const { t, owner, fin, pm, clientId, fixedId, detail, milestone, rec } = await world();
    const done = await milestone("Episode 1", 50000);
    const future = await milestone("Episode 2", 30000);
    await rec({ kind: "funded", milestoneId: done, amountCents: 50000 });
    await t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId: done, kind: "submitted", at: today() - 2 * D });

    expect(await err(t.mutation(api.clients.endContract, { sessionToken: owner, contractId: fixedId, endKind: "terminated", reason: "x", clientRating: 7 }))).toMatch(/rating/i);
    await t.mutation(api.clients.endContract, {
      sessionToken: owner, contractId: fixedId, endKind: "terminated", reason: "Client paused channel", closedAt: today(),
      deliveredScope: "Episode 1", cancelledScope: "Episode 2", clientRating: 4, clientFeedback: "Good work", internalNotes: "Ask again in Q2",
      opportunity: "at_risk", keepClientActive: true,
    });
    const d = await detail(fixedId);
    expect(d.contract).toMatchObject({ status: "ended", endKind: "terminated" });
    expect(d.contract.closure).toMatchObject({ clientRating: 4, opportunity: "at_risk", deliveredScope: "Episode 1" });
    expect(d.milestones.find((m) => m._id === future)!.cancelledAt).toBeDefined();
    const kept = d.milestones.find((m) => m._id === done)!;
    expect(kept.cancelledAt).toBeUndefined();
    expect(kept.money.inEscrowCents).toBe(50000); // the ledger is never erased
    // Receivable still forecast: submitted work, not the cancelled episode.
    expect(d.nextPayment).toMatchObject({ amountCents: 50000, label: "Episode 1" });
    const dash = await t.query(api.finance.dashboard, { sessionToken: fin.token, from: today() - 30 * D, to: today(), clientId });
    expect(dash.forecast.planned.thisMonth + dash.forecast.planned.nextMonth).toBe(50000);
    // Opportunity at risk (not lost), client kept active; finance can still record the release.
    const c = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(c.lead?.opportunity).toMatchObject({ status: "open", atRisk: true });
    expect(c.client.status).toBe("active");
    await rec({ kind: "released", milestoneId: done, stage: "escrow", amountCents: 50000, effectiveAt: today() });
    expect((await detail(fixedId)).money.releasedCents).toBe(50000);
  });

  test("closing as lost marks the opportunity lost, never an accounting loss", async () => {
    const { t, owner, fin, clientId, fixedId } = await world();
    const before = await t.query(api.finance.dashboard, { sessionToken: fin.token, from: today() - 30 * D, to: today() });
    await t.mutation(api.clients.endContract, { sessionToken: owner, contractId: fixedId, endKind: "terminated", reason: "Client went in-house", opportunity: "lost" });
    const c = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(c.lead?.opportunity?.status).toBe("lost");
    const after = await t.query(api.finance.dashboard, { sessionToken: fin.token, from: today() - 30 * D, to: today() });
    // Potential leaves the pipeline; earned money and cash are unchanged.
    expect(before.kpis.opportunityCents).toBeGreaterThan(0);
    expect(after.kpis).toEqual({ ...before.kpis, opportunityCents: 0 });
  });
});

describe("One reconciled ledger", () => {
  test("contract, client, filtered and agency totals agree; fees and refunds stay separate", async () => {
    const { t, owner, fin, clientId, fixedId, hourlyId, detail, milestone, entry, rec } = await world();
    const m1 = await milestone("Episode 1", 50000);
    await rec({ kind: "released", milestoneId: m1, amountCents: 50000, feeCents: 5000 });
    await entry(hourlyId, mondayOf(today() - 21 * D), 120);
    const weekId = (await detail(hourlyId)).weeks[0]!._id;
    await rec({ kind: "released", contractId: hourlyId, hourlyWeekId: weekId, amountCents: 6000, feeCents: 600 });

    const fixed = (await detail(fixedId)).money;
    const hourly = (await detail(hourlyId)).money;
    expect(fixed).toMatchObject({ releasedCents: 50000, feesCents: 5000 });
    expect(hourly).toMatchObject({ releasedCents: 6000, feesCents: 600 });

    const client = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(client.releasedCents).toBe(fixed.releasedCents + hourly.releasedCents);
    expect(client.contracts.reduce((s, k) => s + k.money.releasedCents, 0)).toBe(client.releasedCents);

    const range = { from: today() - 30 * D, to: today() };
    const agency = await t.query(api.finance.dashboard, { sessionToken: fin.token, ...range });
    const byClient = await t.query(api.finance.dashboard, { sessionToken: fin.token, ...range, clientId });
    const byHourly = await t.query(api.finance.dashboard, { sessionToken: fin.token, ...range, billing: "hourly" });
    const byFixed = await t.query(api.finance.dashboard, { sessionToken: fin.token, ...range, billing: "fixed" });
    expect(agency.kpis.earnedCents).toBe(56000);
    expect(byClient.kpis.earnedCents).toBe(56000);
    expect(byHourly.kpis.earnedCents + byFixed.kpis.earnedCents).toBe(agency.kpis.earnedCents);
    expect(byHourly.kpis.earnedCents).toBe(6000);
    expect(byClient.contractFiltered).toBe(true);
    // Seller filter: the profile's bidder is credited with this client.
    const seller = (await t.query(api.clients.get, { sessionToken: owner, clientId })).client.sellerId;
    if (seller) expect((await t.query(api.finance.dashboard, { sessionToken: fin.token, ...range, sellerId: seller })).kpis.earnedCents).toBe(56000);
  });
});

describe("Permission boundaries", () => {
  test("only planners log hours and delivery; only Finance records money; scope is enforced", async () => {
    const { t, owner, fin, pm, otherPm, bidder, editor, fixedId, hourlyId, detail, milestone, rec } = await world();
    const m1 = await milestone("Episode 1", 50000);
    const save = (token: string) => t.mutation(api.contracts.saveEntry, { sessionToken: token, contractId: hourlyId, workDate: today() - D, minutes: 60 });
    for (const who of [bidder, fin, editor]) expect(await err(save(who.token))).toMatch(/permission|Only the Owner/);
    expect(await err(t.mutation(api.contracts.logMilestone, { sessionToken: bidder.token, milestoneId: m1, kind: "submitted", at: today() }))).toMatch(/permission|Only the Owner/);
    expect(await err(t.mutation(api.contracts.changeRate, { sessionToken: fin.token, contractId: hourlyId, rateCents: 1, effectiveFrom: today(), reason: "x" }))).toMatch(/permission|Only the Owner/);
    expect(await err(t.mutation(api.contracts.pause, { sessionToken: editor.token, contractId: fixedId, reason: "x" }))).toMatch(/permission/);
    expect(await err(rec({ kind: "funded", milestoneId: m1, amountCents: 100, sessionToken: pm.token }))).toMatch(/permission/);
    // Another profile's PM can't open the contract at all.
    expect(await err(detail(fixedId, otherPm.token))).toMatch(/permission|not found|scope|access/i);
    // Sellers see totals but not the raw ledger.
    await rec({ kind: "released", milestoneId: m1, amountCents: 50000 });
    const seen = await detail(fixedId, bidder.token);
    expect(seen.money.releasedCents).toBe(50000);
    expect(seen.ledger).toEqual([]);
    expect(seen.can).toMatchObject({ finance: false, seesLedger: false });
    expect((await detail(fixedId, owner)).ledger.length).toBeGreaterThan(0);
  });

  test("major contract edits need a reason, and the reason is audited", async () => {
    const { t, pm, fixedId, detail } = await world();
    const k = (await detail(fixedId)).contract;
    const base = { title: k.title, engagement: k.engagement, billing: k.billing, relationship: k.relationship, startAt: k.startAt };
    expect(await err(t.mutation(api.clients.updateContract, { sessionToken: pm.token, contractId: fixedId, ...base, agreedValueCents: 150000 }))).toMatch(/reason/i);
    await t.mutation(api.clients.updateContract, { sessionToken: pm.token, contractId: fixedId, ...base, agreedValueCents: 150000, reason: "Scope extended to 3 videos" });
    const h = (await detail(fixedId)).history;
    expect(h.some((e) => e.reason === "Scope extended to 3 videos")).toBe(true);
  });
});

describe("Client page contracts overview (Upwork-style)", () => {
  test("milestone status follows the money: unfunded → funded → submitted → in review → released → paid, or refunded", async () => {
    const { t, owner, pm, clientId, milestone, rec } = await world();
    const m1 = await milestone("Episode 1", 40000);
    const m2 = await milestone("Episode 2", 20000);
    const status = async (id: Id<"milestones">) =>
      (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts.flatMap((k) => k.milestones).find((m) => m._id === id)!.money.status;
    expect(await status(m1)).toBe("unfunded");
    await rec({ kind: "funded", milestoneId: m1, amountCents: 40000, effectiveAt: today() - 20 * D });
    expect(await status(m1)).toBe("funded");
    await t.mutation(api.contracts.logMilestone, { sessionToken: pm.token, milestoneId: m1, kind: "submitted", at: today() - 19 * D });
    expect(await status(m1)).toBe("submitted");
    await rec({ kind: "submitted", milestoneId: m1, amountCents: 40000, effectiveAt: today() - 19 * D });
    expect(await status(m1)).toBe("in_review");
    const rel = await rec({ kind: "released", milestoneId: m1, stage: "review", amountCents: 40000, effectiveAt: today() - 15 * D });
    expect(await status(m1)).toBe("released");
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 40000, effectiveAt: today() - 10 * D });
    expect(await status(m1)).toBe("released"); // available, not yet withdrawn
    await rec({ kind: "withdrawal", amountCents: 40000, effectiveAt: today() - 5 * D });
    expect(await status(m1)).toBe("paid");

    await rec({ kind: "released", milestoneId: m2, amountCents: 20000, effectiveAt: today() - 4 * D });
    await rec({ kind: "refund", clientId, milestoneId: m2, stage: "pending", amountCents: 20000, effectiveAt: today() - 2 * D } as never);
    expect(await status(m2)).toBe("refunded");
  });

  test("hourly weeks reach Paid once withdrawals cover them, oldest first", async () => {
    const { t, owner, clientId, hourlyId, detail, entry, rec } = await world();
    const w1 = mondayOf(today() - 35 * D);
    const w2 = w1 + 7 * D;
    await entry(hourlyId, w1, 120); // $60
    await entry(hourlyId, w2, 60); // $30
    const weeks = (await detail(hourlyId)).weeks;
    for (const [w, amount, at] of [[weeks.find((x) => x.weekStart === w1)!, 6000, w1 + 14 * D], [weeks.find((x) => x.weekStart === w2)!, 3000, w2 + 14 * D]] as const) {
      const rel = await rec({ kind: "released", contractId: hourlyId, hourlyWeekId: w._id, amountCents: amount, effectiveAt: at });
      await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: amount, effectiveAt: at + 5 * D });
    }
    await rec({ kind: "withdrawal", amountCents: 6000, effectiveAt: today() });
    const k = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts.find((c) => c._id === hourlyId)!;
    const byStart = new Map(k.weeks.map((w) => [w.weekStart, w.state.status]));
    expect(byStart.get(w1)).toBe("paid");
    expect(byStart.get(w2)).toBe("available");
    expect(k.money).toMatchObject({ earnedCents: 9000, paidOutCents: 6000, availableCents: 3000, outstandingCents: 0 });
  });

  test("client summary is the sum of its contracts, matches Finance, and withdrawals never change earnings", async () => {
    const { t, owner, fin, clientId, fixedId, hourlyId, detail, milestone, entry, rec } = await world();
    const m1 = await milestone("Episode 1", 50000);
    await milestone("Episode 2", 30000);
    const rel = await rec({ kind: "released", milestoneId: m1, amountCents: 50000, feeCents: 5000, effectiveAt: today() - 12 * D });
    await rec({ kind: "cleared", relatedEventId: rel.eventId, amountCents: 45000, effectiveAt: today() - 7 * D });
    await entry(hourlyId, mondayOf(today() - 21 * D), 120);
    const weekId = (await detail(hourlyId)).weeks[0]!._id;
    await rec({ kind: "released", contractId: hourlyId, hourlyWeekId: weekId, amountCents: 6000, effectiveAt: today() - 3 * D });

    const before = await t.query(api.clients.get, { sessionToken: owner, clientId });
    const sum = before.summary;
    expect(sum.earnedCents).toBe(56000);
    expect(sum).toMatchObject({ fixedEarnedCents: 50000, hourlyEarnedCents: 6000, feesCents: 5000 });
    expect(sum.earnedCents).toBe(before.contracts.reduce((s, k) => s + k.money.earnedCents, 0));
    expect(sum.earnedCents).toBe(before.releasedCents);
    // Fixed: $1,000 agreed, $500 released → $500 outstanding. Hourly week fully released → $0.
    expect(before.contracts.find((k) => k._id === fixedId)!.money).toMatchObject({ valueCents: 100000, outstandingCents: 50000 });
    expect(before.contracts.find((k) => k._id === hourlyId)!.money.outstandingCents).toBe(0);
    expect(sum.pendingCents).toBe(6000);

    const dash = await t.query(api.finance.dashboard, { sessionToken: fin.token, from: today() - 60 * D, to: today(), clientId });
    expect(dash.kpis.earnedCents).toBe(sum.earnedCents);

    await rec({ kind: "withdrawal", amountCents: 45000, effectiveAt: today() });
    const after = (await t.query(api.clients.get, { sessionToken: owner, clientId })).summary;
    expect(after.earnedCents).toBe(sum.earnedCents);
    expect(after.paidOutCents).toBe(45000);
    expect(after.availableCents).toBe(0);
  });

  test("transaction history is visible to Finance roles only", async () => {
    const { t, owner, bidder, clientId, milestone, rec } = await world();
    const m1 = await milestone("Episode 1", 50000);
    await rec({ kind: "released", milestoneId: m1, amountCents: 50000 });
    const asOwner = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(asOwner.contracts.flatMap((k) => k.transactions).length).toBeGreaterThan(0);
    const asBidder = await t.query(api.clients.get, { sessionToken: bidder.token, clientId });
    expect(asBidder.seesLedger).toBe(false);
    expect(asBidder.contracts.flatMap((k) => k.transactions)).toEqual([]);
    expect(asBidder.summary.earnedCents).toBe(50000);
  });
});
