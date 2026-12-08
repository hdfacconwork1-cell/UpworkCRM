import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, setup, type T } from "./helpers";

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));
const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function clientWorld(engagement: "free_trial" | "paid_trial" | "actual_contract" = "actual_contract", billing: "fixed" | "hourly" = "fixed") {
  const { t, owner } = await setup();
  const pm = await addUser(t, owner, "Aizaz", ["pm"]);
  const lead = await addUser(t, owner, "Ali", ["production_lead"]);
  const editor = await addUser(t, owner, "Umer", ["editor"]);
  const editor2 = await addUser(t, owner, "Hamza", ["editor"]);
  const profileId = await addProfile(t, owner, "Faizan");
  await t.mutation(api.profiles.assign, { sessionToken: owner, profileId, kind: "pm", userId: pm.userId });
  const leadId = await t.mutation(api.leads.create, {
    sessionToken: owner, source: "invite", profileId, leadDate: today(), clientName: "Jack",
    billingType: billing, stage: "proposal_sent", outcome: "won", callStatus: "completed", jobStatus: "hired_us",
  });
  await t.mutation(api.leads.saveOpportunity, {
    sessionToken: owner, leadId, kind: "monthly", unitPriceCents: 10000, quantityPerMonth: 8, evidence: "client_said",
  });
  const { clientId } = await t.mutation(api.clients.convertLead, {
    sessionToken: owner, leadId, name: "Jack", title: "YouTube editing", engagement, billing,
    relationship: "recurring", agreedValueCents: billing === "fixed" ? 100000 : undefined,
    hourlyRateCents: billing === "hourly" ? 3000 : undefined, startAt: today() - 30 * D,
  });
  const detail = await t.query(api.clients.get, { sessionToken: owner, clientId });
  expect(detail.client.pmId).toBe(pm.userId); // profile PM becomes account PM
  const contractId = detail.contracts[0]!._id;
  return { t, owner, pm, lead, editor, editor2, profileId, leadId, clientId, contractId };
}

async function addProject(t: T, token: string, contractId: Id<"contracts">, extra: Record<string, unknown> = {}) {
  return t.mutation(api.projects.create, { sessionToken: token, contractId, title: "Episode batch", priority: "normal", ...extra });
}

describe("Milestone forecast (SRS §4.3)", () => {
  test("client delays assets → milestone is at risk and excluded from expected", async () => {
    const { t, owner, pm, clientId, contractId } = await clientWorld();
    const target = today() + 2 * D;
    const { milestoneId } = await t.mutation(api.billing.addMilestone, {
      sessionToken: pm.token, contractId, title: "Video 1", amountCents: 40000, readiness: "in_production", pmTargetSubmitAt: target,
    });
    let c = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!;
    expect(c.status).toBe("active"); // first plan item activates the contract
    expect(c.milestones[0]!.reliability).toBe("estimated");
    expect(c.milestones[0]!.expectedAvailableAt).toBe(target + 19 * D); // 14 review + 5 hold

    await t.mutation(api.billing.updateMilestone, {
      sessionToken: pm.token, milestoneId, title: "Video 1", amountCents: 40000, readiness: "awaiting_assets", pmTargetSubmitAt: target,
    });
    c = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!;
    expect(c.milestones[0]!.reliability).toBe("at_risk");
    expect(c.milestones[0]!.reason).toMatch(/assets/);
    expect(c.forecast.expectedThisMonthCents).toBe(0);
    expect(c.forecast.atRiskCents).toBe(40000);
  });

  test("planning beyond the agreed value warns but is allowed; hourly contracts refuse milestones", async () => {
    const { t, pm, contractId } = await clientWorld();
    const r = await t.mutation(api.billing.addMilestone, {
      sessionToken: pm.token, contractId, title: "Big", amountCents: 150000, readiness: "not_started",
    });
    expect(r.overPlanned).toBe(true);
    const h = await clientWorld("actual_contract", "hourly");
    expect(
      await err(h.t.mutation(api.billing.addMilestone, { sessionToken: h.pm.token, contractId: h.contractId, title: "x", amountCents: 1, readiness: "not_started" })),
    ).toMatch(/weekly hours/);
  });

  test("hourly week is normalised to Monday and priced at the contract rate", async () => {
    const { t, owner, pm, clientId, contractId } = await clientWorld("actual_contract", "hourly");
    const r = await t.mutation(api.billing.logHourlyWeek, { sessionToken: pm.token, contractId, weekOf: today() - 7 * D, minutes: 600 });
    expect(new Date(r.weekStart).getUTCDay()).toBe(1);
    expect(r.amountCents).toBe(30000);
    // Re-logging the same week corrects it instead of duplicating.
    await t.mutation(api.billing.logHourlyWeek, { sessionToken: pm.token, contractId, weekOf: r.weekStart + 2 * D, minutes: 300 });
    const c = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!;
    expect(c.weeks).toHaveLength(1);
    expect(c.weeks[0]!.amountCents).toBe(15000);
    expect(c.weeks[0]!.state.expectedAvailableAt).toBe(r.weekStart + 16 * D);
    expect(await err(t.mutation(api.billing.logHourlyWeek, { sessionToken: pm.token, contractId, weekOf: today() + 10 * D, minutes: 60 }))).toMatch(/future/);
  });
});

describe("Contracts (SRS §4.6)", () => {
  test("one client, many contracts; terminating one cancels only its remaining plan", async () => {
    const { t, owner, pm, clientId, contractId } = await clientWorld();
    const { contractId: second } = await t.mutation(api.clients.addContract, {
      sessionToken: owner, clientId, title: "Shorts package", engagement: "actual_contract", billing: "fixed",
      relationship: "bulk", agreedValueCents: 50000, startAt: today(),
    });
    await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "Done", amountCents: 30000, readiness: "delivered", pmTargetSubmitAt: today() - 3 * D });
    await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "Next", amountCents: 30000, readiness: "in_production", pmTargetSubmitAt: today() + 3 * D });
    await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId: second, title: "Pack", amountCents: 50000, readiness: "in_production", pmTargetSubmitAt: today() + 3 * D });

    expect(await err(t.mutation(api.clients.endContract, { sessionToken: owner, contractId, endKind: "terminated", reason: " " }))).toMatch(/reason/);
    await t.mutation(api.clients.endContract, { sessionToken: owner, contractId, endKind: "terminated", reason: "Client paused channel" });

    const detail = await t.query(api.clients.get, { sessionToken: owner, clientId });
    const ended = detail.contracts.find((k) => k._id === contractId)!;
    const other = detail.contracts.find((k) => k._id === second)!;
    expect(ended.status).toBe("ended");
    expect(ended.milestones.find((m) => m.title === "Done")!.cancelledAt).toBeUndefined(); // delivered work stays
    expect(ended.milestones.find((m) => m.title === "Next")!.reliability).toBe("cancelled");
    expect(ended.forecast.source).toBe("ended");
    expect(other.milestones[0]!.cancelledAt).toBeUndefined();
    expect(detail.client.status).toBe("active"); // another contract is still running
    expect(await err(t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, title: "x", amountCents: 1, readiness: "not_started" }))).toMatch(/ended/);

    await t.mutation(api.clients.endContract, { sessionToken: owner, contractId: second, endKind: "completed", reason: "Delivered" });
    expect((await t.query(api.clients.get, { sessionToken: owner, clientId })).client.status).toBe("inactive");
  });

  test("trial rejected → opportunity becomes Lost Potential and the trial ends", async () => {
    const { t, owner, pm, leadId, clientId, contractId } = await clientWorld("paid_trial");
    await t.mutation(api.clients.setTrialOutcome, { sessionToken: owner, contractId, outcome: "rejected" });
    const lead = await t.query(api.leads.get, { sessionToken: owner, leadId });
    expect(lead.opportunity?.status).toBe("lost");
    expect(lead.opportunity?.lostReason).toBe("Trial rejected");
    const detail = await t.query(api.clients.get, { sessionToken: owner, clientId });
    expect(detail.contracts[0]!.status).toBe("ended");
    expect(await err(t.mutation(api.clients.setTrialOutcome, { sessionToken: pm.token, contractId, outcome: "approved" }))).toMatch(/already/);
  });

  test("trial approved → client becomes active", async () => {
    const { t, owner, clientId, contractId } = await clientWorld("free_trial");
    expect((await t.query(api.clients.get, { sessionToken: owner, clientId })).client.status).toBe("trial");
    await t.mutation(api.clients.setTrialOutcome, { sessionToken: owner, contractId, outcome: "approved" });
    expect((await t.query(api.clients.get, { sessionToken: owner, clientId })).client.status).toBe("active");
  });
});

describe("Projects and editor restrictions", () => {
  test("editors see only their projects, update only their deliverables, and never see billing", async () => {
    const { t, owner, pm, lead, editor, editor2, contractId } = await clientWorld();
    const { projectId } = await addProject(t, pm.token, contractId, { productionLeadId: lead.userId });
    const { projectId: other } = await addProject(t, pm.token, contractId, { title: "Other" });
    await t.mutation(api.billing.addMilestone, { sessionToken: pm.token, contractId, projectId, title: "M1", amountCents: 40000, readiness: "in_production", pmTargetSubmitAt: today() + D });
    const mine = await t.mutation(api.projects.addDeliverable, { sessionToken: lead.token, projectId, title: "Ep 1", editorId: editor.userId, assetsReceived: false });
    const theirs = await t.mutation(api.projects.addDeliverable, { sessionToken: lead.token, projectId, title: "Ep 2", editorId: editor2.userId, assetsReceived: true });

    const board = await t.query(api.projects.board, { sessionToken: editor.token });
    expect(board.rows.map((r) => r.title)).toEqual(["Episode batch"]);
    expect(board.canManage).toBe(false);
    expect(await err(t.query(api.projects.get, { sessionToken: editor.token, projectId: other }))).toMatch(/access/);

    const detail = await t.query(api.projects.get, { sessionToken: editor.token, projectId });
    expect(detail.seesMoney).toBe(false);
    expect(detail.milestones[0]!.amountCents).toBeUndefined();
    expect(detail.contract?.agreedValueCents).toBeUndefined();
    expect(await err(t.query(api.clients.list, { sessionToken: editor.token }))).toMatch(/permission/);

    await t.mutation(api.projects.setDeliverableProgress, { sessionToken: editor.token, deliverableId: mine, assetsReceived: true });
    await t.mutation(api.projects.setDeliverableProgress, { sessionToken: editor.token, deliverableId: mine, stage: "in_production" });
    expect(await err(t.mutation(api.projects.setDeliverableProgress, { sessionToken: editor.token, deliverableId: theirs, stage: "completed" }))).toMatch(/assigned to you/);
    expect(await err(t.mutation(api.projects.setStage, { sessionToken: editor.token, projectId, stage: "completed" }))).toMatch(/Only the Owner/);
    expect(await err(t.mutation(api.billing.addMilestone, { sessionToken: lead.token, contractId, title: "x", amountCents: 1, readiness: "not_started" }))).toMatch(/plan billing/);

    const after = await t.query(api.projects.get, { sessionToken: owner, projectId });
    expect(after.deliverables.find((d) => d._id === mine)!.stage).toBe("in_production");
    expect(after.project.pmId).toBe(pm.userId);
  });

  test("feedback opens revision rounds and flags rounds beyond what's included", async () => {
    const { t, pm, contractId } = await clientWorld();
    const { projectId } = await addProject(t, pm.token, contractId, { revisionsIncluded: 1 });
    expect((await t.mutation(api.projects.recordFeedback, { sessionToken: pm.token, projectId, feedback: "Tighter cuts", startRevision: true })).beyondIncluded).toBe(false);
    const r = await t.mutation(api.projects.recordFeedback, { sessionToken: pm.token, projectId, feedback: "Change music", startRevision: true });
    expect(r).toEqual({ revisionRound: 2, beyondIncluded: true });
  });

  test("waiting for assets and past due projects show as at risk", async () => {
    const { t, pm, contractId } = await clientWorld();
    const { projectId } = await addProject(t, pm.token, contractId, { dueAt: today() - 2 * D, startAt: today() - 10 * D });
    await t.mutation(api.projects.setStage, { sessionToken: pm.token, projectId, stage: "waiting_assets" });
    const board = await t.query(api.projects.board, { sessionToken: pm.token });
    expect(board.rows[0]!.risks).toEqual(["Waiting on client", "Past due date"]);
    expect(board.kpis.atRisk).toBe(1);
  });
});
