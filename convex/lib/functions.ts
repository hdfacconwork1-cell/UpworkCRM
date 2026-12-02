import {
  customMutation,
  customQuery,
} from "convex-helpers/server/customFunctions";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { fail, makeViewer, userFromSession } from "./core";

// Every app function goes through these wrappers: they require a valid
// session token and expose the signed-in user's capabilities as ctx.viewer.

export const authedQuery = customQuery(query, {
  args: { sessionToken: v.string() },
  input: async (ctx, { sessionToken }) => {
    const found = await userFromSession(ctx, sessionToken);
    if (!found) fail("Your session has ended. Please sign in again.");
    return { ctx: { viewer: makeViewer(found.user), session: found.session }, args: {} };
  },
});

export const authedMutation = customMutation(mutation, {
  args: { sessionToken: v.string() },
  input: async (ctx, { sessionToken }) => {
    const found = await userFromSession(ctx, sessionToken);
    if (!found) fail("Your session has ended. Please sign in again.");
    return { ctx: { viewer: makeViewer(found.user), session: found.session }, args: {} };
  },
});
