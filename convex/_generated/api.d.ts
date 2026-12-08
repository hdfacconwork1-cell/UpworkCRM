/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as alerts from "../alerts.js";
import type * as auditLog from "../auditLog.js";
import type * as auth from "../auth.js";
import type * as backup from "../backup.js";
import type * as bids from "../bids.js";
import type * as billing from "../billing.js";
import type * as clients from "../clients.js";
import type * as contracts from "../contracts.js";
import type * as finance from "../finance.js";
import type * as imports from "../imports.js";
import type * as leads from "../leads.js";
import type * as lib_contracts from "../lib/contracts.js";
import type * as lib_core from "../lib/core.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_delivery from "../lib/delivery.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_ledger from "../lib/ledger.js";
import type * as lib_permissions from "../lib/permissions.js";
import type * as lib_reporting from "../lib/reporting.js";
import type * as lib_sales from "../lib/sales.js";
import type * as lib_settings from "../lib/settings.js";
import type * as lib_timing from "../lib/timing.js";
import type * as pm from "../pm.js";
import type * as profiles from "../profiles.js";
import type * as projects from "../projects.js";
import type * as reports from "../reports.js";
import type * as security from "../security.js";
import type * as seed from "../seed.js";
import type * as settings from "../settings.js";
import type * as team from "../team.js";
import type * as workspace from "../workspace.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  alerts: typeof alerts;
  auditLog: typeof auditLog;
  auth: typeof auth;
  backup: typeof backup;
  bids: typeof bids;
  billing: typeof billing;
  clients: typeof clients;
  contracts: typeof contracts;
  finance: typeof finance;
  imports: typeof imports;
  leads: typeof leads;
  "lib/contracts": typeof lib_contracts;
  "lib/core": typeof lib_core;
  "lib/crypto": typeof lib_crypto;
  "lib/delivery": typeof lib_delivery;
  "lib/functions": typeof lib_functions;
  "lib/ledger": typeof lib_ledger;
  "lib/permissions": typeof lib_permissions;
  "lib/reporting": typeof lib_reporting;
  "lib/sales": typeof lib_sales;
  "lib/settings": typeof lib_settings;
  "lib/timing": typeof lib_timing;
  pm: typeof pm;
  profiles: typeof profiles;
  projects: typeof projects;
  reports: typeof reports;
  security: typeof security;
  seed: typeof seed;
  settings: typeof settings;
  team: typeof team;
  workspace: typeof workspace;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
