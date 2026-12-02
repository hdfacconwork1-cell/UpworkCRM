/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import type { Role } from "../convex/lib/permissions";

export const modules = import.meta.glob("../convex/**/*.*s");

export function newBackend() {
  return convexTest(schema, modules);
}

export type T = ReturnType<typeof newBackend>;

let pinCounter = 100000;

/** Fresh backend with an Owner signed in. */
export async function setup() {
  const t = newBackend();
  const { token: owner } = await t.mutation(api.auth.setupOwner, { name: "Owner", pin: "111111" });
  return { t, owner };
}

export async function addUser(t: T, owner: string, name: string, roles: Role[]) {
  const userId = await t.mutation(api.team.create, { sessionToken: owner, name, roles });
  const pin = String(pinCounter++);
  await t.mutation(api.team.setPin, { sessionToken: owner, userId, pin });
  const res = await t.mutation(api.auth.signIn, { userId, pin });
  if (!res.ok) throw new Error(res.error);
  return { userId, token: res.token };
}

export async function addProfile(t: T, owner: string, name: string, bidder?: Id<"users">) {
  const profileId = await t.mutation(api.profiles.create, { sessionToken: owner, name });
  if (bidder) {
    await t.mutation(api.profiles.assign, { sessionToken: owner, profileId, kind: "bidder", userId: bidder });
  }
  return profileId;
}

export const DAY = Date.UTC(2026, 10, 22);

export function bidArgs(profileId: Id<"upworkProfiles">, extra: Record<string, unknown> = {}) {
  return {
    profileId,
    submittedAt: DAY,
    applyAs: "agency" as const,
    source: "bidding" as const,
    jobUrl: "https://www.upwork.com/jobs/~021234",
    jobTitle: "YouTube editor",
    baseConnects: 16,
    boostedConnects: 30,
    proposalStatus: "not_viewed" as const,
    boostStatus: "boosted_active" as const,
    jobAvailability: "open" as const,
    refundedConnects: 0,
    creditedConnects: 0,
    clientStats: { location: "United States", hireRate: 82 },
    ...extra,
  };
}
