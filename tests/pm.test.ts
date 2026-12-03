import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addProfile, addUser, setup } from "./helpers";

const D = 24 * 60 * 60 * 1000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

// Two PMs on two profiles, one client each; an editor; an admin.
async function pmWorld() {
  const { t, owner } = await setup();
  const pmA = await addUser(t, owner, "PM Alpha", ["pm"]);
  const pmB = await addUser(t, owner, "PM Beta", ["pm"]);
  const editor = await addUser(t, owner, "Editor One", ["editor"]);
  const admin = await addUser(t, owner, "Admin", ["admin"]);
  const bidder = await addUser(t, owner, "Bidder", ["bidder"]);
  const make = async (profileName: string, pmId: Id<"users">, clientName: string) => {
    const profileId = await addProfile(t, owner, profileName);
    await t.mutation(api.profiles.assign, { sessionToken: owner, profileId, kind: "pm", userId: pmId });
    const leadId = await t.mutation(api.leads.create, {
      sessionToken: owner, source: "invite", profileId, leadDate: today(), clientName,
      billingType: "fixed", stage: "proposal_sent", outcome: "won", callStatus: "completed", jobStatus: "hired_us",
    });
    const { clientId } = await t.mutation(api.clients.convertLead, {
      sessionToken: owner, leadId, name: clientName, title: "YouTube editing", engagement: "actual_contract", billing: "fixed",
      relationship: "recurring", agreedValueCents: 100000, startAt: today() - 30 * D,
    });
    const contractId = (await t.query(api.clients.get, { sessionToken: owner, clientId })).contracts[0]!._id;
    return { clientId, contractId };
  };
  const a = await make("Profile A", pmA.userId, "Client A");
  const b = await make("Profile B", pmB.userId, "Client B");
  const project = (token: string, contractId: Id<"contracts">, extra: Record<string, unknown> = {}) =>
    t.mutation(api.projects.create, { sessionToken: token, contractId, title: "Episode", priority: "normal", ...extra });
  return { t, owner, pmA, pmB, editor, admin, bidder, a, b, project };
}

describe("PM Workspace", () => {
  test("PMs see their own work by default; management sees all PMs", async () => {
    const { t, owner, pmA, pmB, admin, a, b, project } = await pmWorld();
    await project(pmA.token, a.contractId, { title: "Alpha ep 1", dueAt: today() });
    await project(pmB.token, b.contractId, { title: "Beta ep 1" });

    const mine = await t.query(api.pm.workspace, { sessionToken: pmA.token });
    expect(mine.pmFilter).toBe(pmA.userId);
    expect(mine.rows.map((r) => r.title)).toEqual(["Alpha ep 1"]);
    expect(mine.rows[0]!.dueToday).toBe(true);
    expect(mine.rows[0]!.attention).toContain("No next action");
    // Out-of-scope PM filter returns nothing, not someone else's work.
    expect((await t.query(api.pm.workspace, { sessionToken: pmA.token, pmId: pmB.userId })).rows).toHaveLength(0);

    const all = await t.query(api.pm.workspace, { sessionToken: owner });
    expect(all.pmFilter).toBe("all");
    expect(all.rows).toHaveLength(2);
    expect(all.pmOptions.map((p) => p.name)).toEqual(["PM Alpha", "PM Beta"]);
    const viewOnly = await t.query(api.pm.workspace, { sessionToken: admin.token, pmId: pmB.userId });
    expect(viewOnly.rows.map((r) => r.title)).toEqual(["Beta ep 1"]);
    expect(viewOnly.canEdit).toBe(false);
  });

  test("editors and bidders can't open the workspace", async () => {
    const { t, editor, bidder } = await pmWorld();
    await expect(t.query(api.pm.workspace, { sessionToken: editor.token })).rejects.toThrow(/PM Workspace/);
    await expect(t.query(api.pm.workspace, { sessionToken: bidder.token })).rejects.toThrow(/permission/);
  });

  test("quick updates change only what's sent and keep before → after history", async () => {
    const { t, owner, pmA, pmB, editor, a, project } = await pmWorld();
    const { projectId } = await project(pmA.token, a.contractId, { dueAt: today() + 3 * D });

    await t.mutation(api.pm.quickUpdate, {
      sessionToken: pmA.token, projectId, stage: "production", leadEditorId: editor.userId,
      nextAction: "Review rough cut by EOD", nextActionDueAt: today(), dueAt: today() + 5 * D, note: "Client asked for 2 more days",
    });
    let row = (await t.query(api.pm.workspace, { sessionToken: pmA.token })).rows[0]!;
    expect(row).toMatchObject({ stage: "production", status: "in_progress", editorName: "Editor One", nextAction: "Review rough cut by EOD", dueAt: today() + 5 * D });
    const ws = await t.query(api.pm.workspace, { sessionToken: pmA.token });
    expect(ws.priorities.find((p) => p.checkable)?.title).toBe("Review rough cut by EOD");

    const audit = (await t.query(api.auditLog.recent, { sessionToken: owner, action: "project.updated" })).rows[0]!;
    expect(audit.reason).toBe("Client asked for 2 more days");
    expect(audit.before).toMatchObject({ stage: "pm_handoff", dueAt: today() + 3 * D });
    expect(audit.after).toMatchObject({ stage: "production", dueAt: today() + 5 * D, leadEditorId: editor.userId });

    // Ticking off the next action clears it but keeps the text in history.
    await t.mutation(api.pm.completeNextAction, { sessionToken: pmA.token, projectId });
    row = (await t.query(api.pm.workspace, { sessionToken: pmA.token })).rows[0]!;
    expect(row.nextAction).toBeUndefined();
    const done = (await t.query(api.auditLog.recent, { sessionToken: owner, action: "project.next_action_done" })).rows[0]!;
    expect(done.before).toMatchObject({ nextAction: "Review rough cut by EOD" });

    // Another PM can't touch it; an editor can't either.
    await expect(t.mutation(api.pm.quickUpdate, { sessionToken: pmB.token, projectId, stage: "completed" })).rejects.toThrow(/access/);
    await expect(t.mutation(api.pm.quickUpdate, { sessionToken: editor.token, projectId, stage: "completed" })).rejects.toThrow(/permission|Only/);
  });

  test("waiting on client, completion stamps, tabs and trends", async () => {
    const { t, pmA, a, project } = await pmWorld();
    const { projectId: p1 } = await project(pmA.token, a.contractId, { title: "Waiting one" });
    const { projectId: p2 } = await project(pmA.token, a.contractId, { title: "Done one" });
    await t.mutation(api.pm.quickUpdate, { sessionToken: pmA.token, projectId: p1, stage: "waiting_assets", nextAction: "Follow up with the client" });
    await t.mutation(api.pm.quickUpdate, { sessionToken: pmA.token, projectId: p2, stage: "completed" });

    const ws = await t.query(api.pm.workspace, { sessionToken: pmA.token });
    const waiting = ws.rows.find((r) => r._id === p1)!;
    expect(waiting.status).toBe("waiting");
    expect(waiting.waitingSince).toBeDefined();
    expect(waiting.attention).toContain("Waiting on client");
    const done = ws.rows.find((r) => r._id === p2)!;
    expect(done.status).toBe("completed");
    expect(done.attention).toEqual([]);
    expect(ws.trends.completedThisWeek).toBe(1);
    expect(ws.mix).toMatchObject({ waiting: 1 });

    // Reopening clears the completion stamp; history keeps the earlier change.
    await t.mutation(api.pm.quickUpdate, { sessionToken: pmA.token, projectId: p2, stage: "revisions" });
    const again = (await t.query(api.pm.workspace, { sessionToken: pmA.token })).rows.find((r) => r._id === p2)!;
    expect(again.completedAt).toBeUndefined();
    expect((await t.query(api.pm.workspace, { sessionToken: pmA.token })).trends.completedThisWeek).toBe(0);
  });

  test("date range hides open work due later but keeps overdue and undated work", async () => {
    const { t, pmA, a, project } = await pmWorld();
    await project(pmA.token, a.contractId, { title: "Late", startAt: today() - 20 * D, dueAt: today() - 2 * D });
    await project(pmA.token, a.contractId, { title: "Undated" });
    await project(pmA.token, a.contractId, { title: "Next month", dueAt: today() + 40 * D });
    const ws = await t.query(api.pm.workspace, { sessionToken: pmA.token, from: today(), to: today() + 6 * D });
    expect(ws.rows.map((r) => r.title).sort()).toEqual(["Late", "Undated"]);
    expect(ws.hiddenLater).toBe(1);
    expect(ws.rows.find((r) => r.title === "Late")!.overdue).toBe(true);
    expect(ws.priorities.some((p) => p.title.startsWith("Overdue"))).toBe(true);
  });
});
