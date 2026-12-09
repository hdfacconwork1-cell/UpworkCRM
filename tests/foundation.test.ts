import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { addProfile, addUser, newBackend, setup } from "./helpers";

const err = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.data ?? e.message));

describe("Setup and PIN sign-in", () => {
  test("first run creates the Owner once; invalid PINs are rejected clearly", async () => {
    const t = newBackend();
    expect((await t.query(api.auth.setupState, {})).needsSetup).toBe(true);
    expect(await t.query(api.auth.signInScreen, {})).toEqual({ needsSetup: true, roster: [] });
    expect(await err(t.mutation(api.auth.setupOwner, { name: "X", pin: "12ab" }))).toMatch(/6 digits/);
    const { token } = await t.mutation(api.auth.setupOwner, { name: "Owner", pin: "111111" });
    expect(await err(t.mutation(api.auth.setupOwner, { name: "Y", pin: "222222" }))).toMatch(/already/);
    const me = await t.query(api.auth.me, { sessionToken: token });
    expect(me?.roles).toEqual(["owner"]);
    // The sign-in screen gets setup state and the roster in one query, with no secrets.
    const screen = await t.query(api.auth.signInScreen, {});
    expect(screen.needsSetup).toBe(false);
    expect(screen.roster.map((u) => u.name)).toEqual(["Owner"]);
    expect(Object.keys(screen.roster[0]!).sort()).toEqual(["_id", "name", "roles", "title"]);
    expect(me && "pinHash" in me).toBe(false);
  });

  test("5 wrong PINs lock the user; a reset unlocks", async () => {
    const { t, owner } = await setup();
    const { userId } = await addUser(t, owner, "Shuja", ["bidder"]);
    await t.mutation(api.team.setPin, { sessionToken: owner, userId, pin: "333333" });
    for (let i = 0; i < 4; i++) expect((await t.mutation(api.auth.signIn, { userId, pin: "000000" })).ok).toBe(false);
    const locked = await t.mutation(api.auth.signIn, { userId, pin: "000000" });
    expect(locked.ok || locked.error).toMatch(/Locked/);
    expect((await t.mutation(api.auth.signIn, { userId, pin: "333333" })).ok).toBe(false);
    await t.mutation(api.team.setPin, { sessionToken: owner, userId, pin: "333333" });
    expect((await t.mutation(api.auth.signIn, { userId, pin: "333333" })).ok).toBe(true);
  });

  test("suspending a user ends their sessions (SRS §9 Suspend user)", async () => {
    const { t, owner } = await setup();
    const shuja = await addUser(t, owner, "Shuja", ["bidder"]);
    await t.mutation(api.team.update, { sessionToken: owner, userId: shuja.userId, name: "Shuja", roles: ["bidder"], status: "suspended" });
    expect(await t.query(api.auth.me, { sessionToken: shuja.token })).toBeNull();
    expect(await err(t.query(api.profiles.list, { sessionToken: shuja.token }))).toMatch(/session/);
  });

  test("there is always an active Owner, and only Owners grant Owner", async () => {
    const { t, owner } = await setup();
    const admin = await addUser(t, owner, "Admin", ["admin"]);
    const me = await t.query(api.auth.me, { sessionToken: owner });
    expect(
      await err(t.mutation(api.team.update, { sessionToken: owner, userId: me!._id, name: "Owner", roles: ["admin"], status: "active" })),
    ).toMatch(/at least one active Owner/);
    expect(await err(t.mutation(api.team.create, { sessionToken: admin.token, name: "Z", roles: ["owner"] }))).toMatch(/Only an Owner/);
  });
});

describe("Profile scope", () => {
  test("bidders see only their assigned profiles; history is kept on reassignment", async () => {
    const { t, owner } = await setup();
    const a = await addUser(t, owner, "A", ["bidder"]);
    const b = await addUser(t, owner, "B", ["bidder"]);
    const p1 = await addProfile(t, owner, "P1", a.userId);
    await addProfile(t, owner, "P2", b.userId);
    expect((await t.query(api.profiles.list, { sessionToken: a.token })).map((p) => p.name)).toEqual(["P1"]);
    await t.mutation(api.profiles.assign, { sessionToken: owner, profileId: p1, kind: "bidder", userId: b.userId });
    expect(await t.query(api.profiles.list, { sessionToken: a.token })).toHaveLength(0);
    const history = await t.query(api.profiles.history, { sessionToken: owner, profileId: p1 });
    expect(history.filter((h) => h.endAt)).toHaveLength(1);
    expect(await err(t.mutation(api.profiles.assign, { sessionToken: a.token, profileId: p1, kind: "bidder", userId: a.userId }))).toMatch(
      /permission/,
    );
  });
});
