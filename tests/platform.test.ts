import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { milestoneForecast } from "../convex/lib/delivery";
import { projectedClearAt } from "../convex/lib/ledger";
import { DAY_MS, DEFAULT_TIMING } from "../convex/lib/timing";
import { addUser, setup, type T } from "./helpers";

const today = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function signInAgain(t: T, userId: Id<"users">, pin: string) {
  const res = await t.mutation(api.auth.signIn, { userId, pin, device: "Firefox on Linux" });
  if (!res.ok) throw new Error(res.error);
  return res.token;
}

async function ownerId(t: T, owner: string) {
  return (await t.query(api.auth.me, { sessionToken: owner }))!._id;
}

describe("timing rules", () => {
  test("forecast helpers take the timing version", () => {
    const m = { pmTargetSubmitAt: today() + 2 * DAY_MS, readiness: "in_production", forecastUpdatedAt: Date.now() } as unknown as Doc<"milestones">;
    const base = milestoneForecast(m).expectedAvailableAt!;
    expect(base).toBe(m.pmTargetSubmitAt! + 19 * DAY_MS);
    const custom = { ...DEFAULT_TIMING, reviewDays: 10, holdDays: 7 };
    expect(milestoneForecast(m, Date.now(), custom).expectedAvailableAt).toBe(m.pmTargetSubmitAt! + 17 * DAY_MS);
    expect(projectedClearAt(0, custom)).toBe(7 * DAY_MS);
  });

  test("publish is versioned, audited, never backdated, and admin-only", async () => {
    const { t, owner } = await setup();
    const bidder = await addUser(t, owner, "Bidder", ["bidder"]);
    const admin = await addUser(t, owner, "Admin", ["admin"]);
    expect(await t.query(api.settings.timing, { sessionToken: owner })).toEqual(DEFAULT_TIMING);

    const args = { reviewDays: 14, holdDays: 7, hourlyDays: 18, staleDays: 10, note: "Upwork notice" };
    await expect(t.mutation(api.settings.publishTiming, { sessionToken: bidder.token, ...args, effectiveFrom: today() })).rejects.toThrow(/permission/);
    await expect(t.mutation(api.settings.publishTiming, { sessionToken: admin.token, ...args, effectiveFrom: today() - DAY_MS })).rejects.toThrow(/backdated/);
    await expect(t.mutation(api.settings.publishTiming, { sessionToken: owner, ...args, holdDays: 99, effectiveFrom: today() })).rejects.toThrow(/Security hold/);
    await expect(t.mutation(api.settings.publishTiming, { sessionToken: owner, ...args, note: " ", effectiveFrom: today() })).rejects.toThrow(/why/);

    await t.mutation(api.settings.publishTiming, { sessionToken: owner, ...args, effectiveFrom: today() });
    expect(await t.query(api.settings.timing, { sessionToken: bidder.token })).toEqual({ reviewDays: 14, holdDays: 7, hourlyDays: 18, staleDays: 10 });
    await expect(t.mutation(api.settings.publishTiming, { sessionToken: owner, ...args, effectiveFrom: today() })).rejects.toThrow(/already starts/);

    // A future version is scheduled: it doesn't apply yet and can be withdrawn.
    const future = await t.mutation(api.settings.publishTiming, { sessionToken: owner, ...args, holdDays: 3, effectiveFrom: today() + 10 * DAY_MS });
    expect((await t.query(api.settings.timing, { sessionToken: owner })).holdDays).toBe(7);
    const s = await t.query(api.settings.get, { sessionToken: owner });
    expect(s.versions.map((v) => v.state)).toEqual(["scheduled", "in_force"]);
    await t.mutation(api.settings.cancelTiming, { sessionToken: owner, versionId: future });
    const inForce = s.versions.find((v) => v.state === "in_force")!;
    await expect(t.mutation(api.settings.cancelTiming, { sessionToken: admin.token, versionId: inForce._id })).rejects.toThrow(/already in force/);

    const audit = await t.query(api.auditLog.recent, { sessionToken: owner, action: "settings.timing" });
    expect(audit.rows.map((e) => e.action)).toEqual(["settings.timing_cancelled", "settings.timing_published", "settings.timing_published"]);
    expect(audit.rows[2]!.before).toEqual(DEFAULT_TIMING);
  });
});

describe("settings", () => {
  test("validates links, currency and time zone; audits before/after", async () => {
    const { t, owner } = await setup();
    const base = { currency: "usd", timeZone: "Asia/Karachi", weekStartsOn: "monday" as const, serviceCategories: ["Reels", " Reels ", ""], integrations: {} };
    await expect(t.mutation(api.settings.update, { sessionToken: owner, ...base, timeZone: "Mars/Olympus" })).rejects.toThrow(/time zone/);
    await expect(t.mutation(api.settings.update, { sessionToken: owner, ...base, currency: "dollars" })).rejects.toThrow(/3-letter/);
    await expect(t.mutation(api.settings.update, { sessionToken: owner, ...base, integrations: { driveFolderUrl: "http://drive.example.com" } })).rejects.toThrow(/https/);
    await expect(t.mutation(api.settings.update, { sessionToken: owner, ...base, integrations: { trelloBoardUrl: "https://a:b@trello.com/b/x" } })).rejects.toThrow(/password/);

    await t.mutation(api.settings.update, { sessionToken: owner, ...base, integrations: { trelloBoardUrl: "https://trello.com/b/demo" } });
    const s = await t.query(api.settings.get, { sessionToken: owner });
    expect(s.settings.currency).toBe("USD");
    expect(s.settings.serviceCategories).toEqual(["Reels"]);
    expect(s.integrations.find((i) => i.key === "trello")!.state).toBe("linked");
    expect(s.integrations.find((i) => i.key === "upwork")!.state).toBe("manual");

    const rows = (await t.query(api.auditLog.recent, { sessionToken: owner, search: "trello.com/b/demo" })).rows;
    expect(rows[0]!.action).toBe("settings.updated");
    expect((rows[0]!.before as { currency: string }).currency).toBe("USD");
  });
});

describe("account security", () => {
  test("log out other sessions keeps this one; log out all ends everything", async () => {
    const { t, owner } = await setup();
    const id = await ownerId(t, owner);
    const second = await signInAgain(t, id, "111111");
    const third = await signInAgain(t, id, "111111");

    const acct = await t.query(api.security.myAccount, { sessionToken: owner });
    expect(acct.activeCount).toBe(3);
    expect(acct.sessions.filter((s) => s.current)).toHaveLength(1);
    expect(acct.sessions.some((s) => s.device === "Firefox on Linux")).toBe(true);
    expect(acct.history.some((h) => h.action === "auth.signed_in")).toBe(true);

    expect(await t.mutation(api.security.signOutEverywhere, { sessionToken: owner, keepCurrent: true })).toBe(2);
    expect(await t.query(api.auth.me, { sessionToken: second })).toBeNull();
    expect(await t.query(api.auth.me, { sessionToken: third })).toBeNull();
    expect(await t.query(api.auth.me, { sessionToken: owner })).not.toBeNull();

    await t.mutation(api.security.signOutEverywhere, { sessionToken: owner, keepCurrent: false });
    expect(await t.query(api.auth.me, { sessionToken: owner })).toBeNull();
  });

  test("changing your own PIN ends your other sessions", async () => {
    const { t, owner } = await setup();
    const id = await ownerId(t, owner);
    const other = await signInAgain(t, id, "111111");
    await t.mutation(api.team.setPin, { sessionToken: owner, userId: id, pin: "222222" });
    expect(await t.query(api.auth.me, { sessionToken: owner })).not.toBeNull();
    expect(await t.query(api.auth.me, { sessionToken: other })).toBeNull();
  });

  test("you can't end someone else's session; display name is audited", async () => {
    const { t, owner } = await setup();
    const editor = await addUser(t, owner, "Editor", ["editor"]);
    const mine = (await t.query(api.security.myAccount, { sessionToken: owner })).sessions[0]!._id;
    await expect(t.mutation(api.security.revokeSession, { sessionToken: editor.token, sessionId: mine })).rejects.toThrow(/not found/);
    await t.mutation(api.security.updateMyProfile, { sessionToken: editor.token, name: "Editor Renamed", title: "Senior editor" });
    const me = await t.query(api.auth.me, { sessionToken: editor.token });
    expect(me!.name).toBe("Editor Renamed");
    expect(me!.roles).toEqual(["editor"]);
  });

  test("admins can audit a user's access and end their sessions", async () => {
    const { t, owner } = await setup();
    const bidder = await addUser(t, owner, "Bidder", ["bidder"]);
    await expect(t.query(api.security.userAccess, { sessionToken: bidder.token, userId: bidder.userId })).rejects.toThrow(/permission/);
    const access = await t.query(api.security.userAccess, { sessionToken: owner, userId: bidder.userId });
    expect(access.activeSessions).toHaveLength(1);
    expect(access.lastLoginAt).toBeDefined();
    expect(await t.mutation(api.security.revokeUserSessions, { sessionToken: owner, userId: bidder.userId })).toBe(1);
    expect(await t.query(api.auth.me, { sessionToken: bidder.token })).toBeNull();
  });
});

describe("denied actions and audit search", () => {
  test("refusals are logged (throttled) and raise an admin alert", async () => {
    const { t, owner } = await setup();
    const editor = await addUser(t, owner, "Editor", ["editor"]);
    await t.mutation(api.security.reportDenied, { sessionToken: editor.token, where: "finance:record" });
    await t.mutation(api.security.reportDenied, { sessionToken: editor.token, where: "finance:record" });
    await t.mutation(api.security.reportDenied, { sessionToken: editor.token, where: "page /settings<script>" });

    const denied = await t.query(api.auditLog.recent, { sessionToken: owner, action: "security.denied" });
    expect(denied.rows).toHaveLength(2);
    expect(denied.rows.map((e) => e.entityId).sort()).toEqual(["finance:record", "page /settingsscript"]);
    expect(denied.rows.every((e) => e.actorName === "Editor")).toBe(true);

    const byActor = await t.query(api.auditLog.recent, { sessionToken: owner, actorId: editor.userId });
    expect(byActor.rows.every((e) => e.actorName === "Editor")).toBe(true);

    const alerts = await t.query(api.alerts.mine, { sessionToken: owner });
    expect(alerts.find((a) => a.id === "adm-denied")?.title).toMatch(/^2 refused/);
    expect((await t.query(api.alerts.mine, { sessionToken: editor.token })).some((a) => a.id === "adm-denied")).toBe(false);
    expect((await t.query(api.auditLog.securitySummary, { sessionToken: owner })).denied).toBe(2);
  });
});

describe("backup", () => {
  test("owner-only snapshot leaves out PINs and sessions, and is audited", async () => {
    const { t, owner } = await setup();
    const admin = await addUser(t, owner, "Admin", ["admin"]);
    await expect(t.mutation(api.backup.exportSnapshot, { sessionToken: admin.token })).rejects.toThrow(/Owner/);
    const snap = await t.mutation(api.backup.exportSnapshot, { sessionToken: owner });
    expect(snap.tables.sessions).toBeUndefined();
    expect(snap.counts.users).toBe(2);
    const text = JSON.stringify(snap);
    expect(text).not.toMatch(/pinHash|pinSalt|tokenHash/);
    const audit = await t.query(api.auditLog.recent, { sessionToken: owner, action: "backup." });
    expect(audit.rows).toHaveLength(1);
  });
});
