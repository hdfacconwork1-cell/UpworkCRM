import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { addProfile, addUser, bidArgs, setup } from "./helpers";

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));
const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function world() {
  const { t, owner } = await setup();
  const shuja = await addUser(t, owner, "Shuja", ["bidder"]);
  const hajra = await addUser(t, owner, "Hajra", ["bidder"]);
  const pm = await addUser(t, owner, "Aizaz", ["pm"]);
  const fin = await addUser(t, owner, "Sana", ["finance"]);
  const editor = await addUser(t, owner, "Umer", ["editor"]);
  const faizan = await addProfile(t, owner, "Faizan", shuja.userId);
  await t.mutation(api.profiles.assign, { sessionToken: owner, profileId: faizan, kind: "pm", userId: pm.userId });
  // Shuja: 3 bids this week; one hired → lead → client.
  const day = today() - 2 * D;
  const ids = [];
  for (const status of ["viewed", "interviewed", "not_viewed"] as const) {
    ids.push(await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan, { submittedAt: day, proposalStatus: status }) }));
  }
  await t.mutation(api.bids.create, { sessionToken: shuja.token, ...bidArgs(faizan, { submittedAt: today() - 60 * D }) }); // outside the period
  await t.mutation(api.bids.setStatus, { sessionToken: shuja.token, bidId: ids[1]!, proposalStatus: "client_replied" });
  const leadId = await t.mutation(api.bids.convertToLead, { sessionToken: shuja.token, bidId: ids[1]! });
  await t.mutation(api.bids.setStatus, { sessionToken: shuja.token, bidId: ids[1]!, proposalStatus: "hired" });
  await t.mutation(api.leads.setInline, { sessionToken: shuja.token, leadId, outcome: "won" } as never);
  const { clientId } = await t.mutation(api.clients.convertLead, {
    sessionToken: shuja.token, leadId, name: "Jack", title: "Edits", engagement: "actual_contract", billing: "fixed",
    relationship: "recurring", agreedValueCents: 60000, startAt: day,
  });
  return { t, owner, shuja, hajra, pm, fin, editor, faizan, clientId, from: today() - 6 * D, to: today() };
}

describe("Bidder performance (SRS §5.12–5.13, §6.3)", () => {
  test("funnel by submitted date; credit stays with the original seller after reassignment", async () => {
    const { t, owner, shuja, hajra, faizan, from, to } = await world();
    await t.mutation(api.profiles.assign, { sessionToken: owner, profileId: faizan, kind: "bidder", userId: hajra.userId });
    const r = await t.query(api.reports.bidders, { sessionToken: owner, from, to });
    const s = r.rows.find((x) => x.name === "Shuja")!;
    expect(s).toMatchObject({ bids: 3, viewed: 2, interviews: 1, hires: 1, clientsConverted: 1, salesValueCents: 60000 });
    expect(s.connects).toBe(3 * 46);
    expect(s.conversionRate).toBeCloseTo(1 / 3);
    expect(r.rows.find((x) => x.name === "Hajra")).toMatchObject({ bids: 0, clientsConverted: 0 });
    expect(r.totals.bids).toBe(3);
  });

  test("released earnings: first contract credits the seller; repeat contracts are PM recurring", async () => {
    const { t, owner, shuja, fin, faizan, clientId, from, to } = await world();
    const detail = await t.query(api.clients.get, { sessionToken: owner, clientId });
    const first = detail.contracts[0]!._id;
    const { contractId: second } = await t.mutation(api.clients.addContract, {
      sessionToken: owner, clientId, title: "Retainer", engagement: "actual_contract", billing: "hourly", relationship: "recurring", hourlyRateCents: 3000, startAt: today() - D,
    });
    await t.mutation(api.finance.record, { sessionToken: fin.token, profileId: faizan, kind: "released", contractId: first, amountCents: 60000, effectiveAt: today() - D });
    await t.mutation(api.finance.record, { sessionToken: fin.token, profileId: faizan, kind: "released", contractId: second, amountCents: 9000, effectiveAt: today() - D });
    const r = await t.query(api.reports.bidders, { sessionToken: owner, from, to });
    expect(r.rows.find((x) => x.name === "Shuja")!.releasedCents).toBe(60000); // not 69000: no double credit
    const me = await t.query(api.reports.bidder, { sessionToken: shuja.token, userId: shuja.userId, from, to });
    expect(me.kpis.releasedCents).toBe(60000);
    expect(me.clients[0]).toMatchObject({ name: "Jack", releasedCents: 60000 });
  });

  test("bidders see only themselves", async () => {
    const { t, shuja, hajra, from, to } = await world();
    const r = await t.query(api.reports.bidders, { sessionToken: hajra.token, from, to });
    expect(r.rows.map((x) => x.name)).toEqual(["Hajra"]);
    expect(r.seesAll).toBe(false);
    expect(await err(t.query(api.reports.bidder, { sessionToken: hajra.token, userId: shuja.userId, from, to }))).toMatch(/your own/);
    const me = await t.query(api.reports.bidder, { sessionToken: shuja.token, userId: shuja.userId, from, to });
    expect(me.series.reduce((s, d) => s + d.bids, 0)).toBe(3);
    expect(me.byProfile[0]).toMatchObject({ name: "Faizan", bids: 3, converted: 1 });
  });
});

describe("Targets (SRS §6.3)", () => {
  test("effective-dated targets: a new one supersedes the old from its date; history kept", async () => {
    const { t, owner, shuja, pm, from, to } = await world();
    const base = { metric: "bids" as const, period: "daily" as const, userId: shuja.userId };
    expect(await err(t.mutation(api.reports.setTarget, { sessionToken: pm.token, ...base, value: 5, effectiveFrom: from }))).toMatch(/permission/);
    await t.mutation(api.reports.setTarget, { sessionToken: owner, ...base, value: 12, effectiveFrom: today() - 30 * D });
    await t.mutation(api.reports.setTarget, { sessionToken: owner, ...base, value: 15, effectiveFrom: today() - 2 * D });
    expect(await err(t.mutation(api.reports.setTarget, { sessionToken: owner, ...base, value: 9, effectiveFrom: today() - 3 * D }))).toMatch(/already starts/);
    const me = await t.query(api.reports.bidder, { sessionToken: shuja.token, userId: shuja.userId, from, to });
    expect(me.attainment.bids.target).toBe(4 * 12 + 3 * 15); // 7 days: 4 at 12, 3 at 15
    const q = await t.query(api.workspace.myQueue, { sessionToken: shuja.token });
    expect(q.kpis.dailyTarget).toBe(15);
    const list = await t.query(api.reports.targets, { sessionToken: owner });
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.value === 12)!.effectiveTo).toBe(today() - 3 * D);
  });
});

describe("Agency overview & alerts (SRS §5.14, §7.3)", () => {
  test("overview counts operational work, follows permissions, and alerts go to the right people", async () => {
    const { t, owner, shuja, pm, fin, editor, faizan, clientId, from, to } = await world();
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: shuja.token, source: "direct", profileId: faizan, leadDate: today() - 3 * D, clientName: "Emma",
      billingType: "unknown", stage: "initial_response", outcome: "active", callStatus: "no", jobStatus: "open", nextFollowUpAt: today() - 2 * D,
    });
    const contractId = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!._id;
    await t.mutation(api.projects.create, { sessionToken: pm.token, contractId, title: "Batch", priority: "high", dueAt: today() - D, startAt: today() - 9 * D });

    const o = await t.query(api.reports.overview, { sessionToken: owner, from, to });
    expect(o.kpis).toMatchObject({ newLeads: 2, interviews: 1, overdueFollowUps: 1, openProjects: 1, atRiskProjects: 1, availableCents: 0 });
    expect(o.attention.map((a) => a.blocker)).toEqual(expect.arrayContaining(["Past due date", expect.stringMatching(/Follow-up overdue/)]));
    expect(o.pipeline[0]).toMatchObject({ name: "Faizan", bids: 3, owner: "Shuja" });

    const asBidder = await t.query(api.reports.overview, { sessionToken: shuja.token, from, to });
    expect(asBidder.kpis.availableCents).toBeUndefined(); // no finance rights
    expect(asBidder.kpis.openProjects).toBeUndefined();

    const sa = await t.query(api.alerts.mine, { sessionToken: shuja.token });
    expect(sa.map((a) => a.id)).toContain("sales-overdue");
    const pa = await t.query(api.alerts.mine, { sessionToken: pm.token });
    expect(pa.map((a) => a.id)).toContain("pm-overdue");
    const fa = await t.query(api.alerts.mine, { sessionToken: fin.token });
    expect(fa.map((a) => a.area)).not.toContain("Delivery");
    const ea = await t.query(api.alerts.mine, { sessionToken: editor.token });
    expect(ea.filter((a) => a.area === "Finance" || a.area === "Sales")).toEqual([]);
    const oa = await t.query(api.alerts.mine, { sessionToken: owner });
    expect(oa.map((a) => a.id)).toContain("pm-overdue"); // Owner oversees every project
    expect(leadId).toBeDefined();
  });
});
