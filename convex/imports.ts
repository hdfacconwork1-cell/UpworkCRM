import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope, type Viewer } from "./lib/core";
import { authedMutation, authedQuery } from "./lib/functions";
import { postEvent, type Category, type Kind, type Stage } from "./lib/ledger";
import { expenseCategoryValidator, financeKindValidator, moneyStageValidator } from "./schema";

// Upwork CSV import & reconciliation (SRS §7.2). Rows are staged; nothing
// touches balances until Finance approves a row, which posts one verified
// event carrying the Upwork reference. Re-importing a file can't duplicate.

const MAX_ROWS = 2000;

async function requireProfile(ctx: QueryCtx, viewer: Viewer, profileId: Id<"upworkProfiles">) {
  const scope = await profileScope(ctx, viewer.user);
  if (scope !== "all" && !scope.has(profileId)) fail("You don't have access to that Upwork profile.");
}

// Upwork transaction "Type" → proposed posting. Mapping must be re-checked
// against the profile's real exports (SRS §4.3); Finance can change any row.
function proposeFor(upworkType: string | undefined, amountCents: number | undefined) {
  const t = (upworkType ?? "").toLowerCase();
  const positive = (amountCents ?? 0) > 0;
  const p = (kind: Kind, category?: Category, fromStage?: Stage) => ({ kind, category, fromStage });
  if (t.includes("withdrawal fee") || t.includes("transfer fee")) return p("expense", "withdrawal_fee", "available");
  if (t.includes("withdraw")) return p("withdrawal");
  if (t.includes("service fee") || t === "fee") return p("expense", "service_fee", "pending");
  if (t.includes("connect")) return p("expense", "connects_purchase", "available");
  if (t.includes("membership") || t.includes("subscription") || t.includes("plus")) return p("expense", "subscription", "available");
  if (t.includes("vat") || t.includes("tax")) return p("expense", "vat", "available");
  if (t.includes("refund")) return p("refund", undefined, "available");
  if (positive && (t.includes("fixed") || t.includes("milestone") || t.includes("hourly") || t.includes("bonus") || t.includes("payment"))) {
    return p("released");
  }
  return null;
}

export function readyToApprove(r: Pick<Doc<"importRows">, "kind" | "category" | "contractId" | "clientId">) {
  if (!r.kind) return false;
  if (r.kind === "released" || r.kind === "hourly_invoiced") return Boolean(r.contractId);
  if (r.kind === "funded" || r.kind === "submitted") return false; // needs a milestone; set via update
  if (r.kind === "refund") return Boolean(r.clientId);
  if (r.kind === "expense") return Boolean(r.category);
  return true;
}

export const createBatch = authedMutation({
  args: {
    profileId: v.id("upworkProfiles"),
    fileName: v.string(),
    fileHash: v.string(),
    rows: v.array(
      v.object({
        line: v.number(),
        raw: v.any(),
        sourceRef: v.optional(v.string()),
        date: v.optional(v.number()),
        upworkType: v.optional(v.string()),
        description: v.optional(v.string()),
        amountCents: v.optional(v.number()),
        currency: v.optional(v.string()),
        problem: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("finance.write");
    await requireProfile(ctx, ctx.viewer, args.profileId);
    if (!args.rows.length) fail("The file has no transaction rows.");
    if (args.rows.length > MAX_ROWS) fail(`Import at most ${MAX_ROWS} rows at a time.`);
    if (!/^[0-9a-f]{64}$/.test(args.fileHash)) fail("Invalid file fingerprint.");

    const seenFile = await ctx.db
      .query("importBatches")
      .withIndex("by_hash", (q) => q.eq("profileId", args.profileId).eq("fileHash", args.fileHash))
      .first();
    const code = await nextCode(ctx, "IMP", { yearly: true });
    const batchId = await ctx.db.insert("importBatches", {
      code,
      profileId: args.profileId,
      fileName: args.fileName.slice(0, 200),
      fileHash: args.fileHash,
      importedBy: ctx.viewer.user._id,
      importedAt: Date.now(),
      rowCount: args.rows.length,
      duplicateFile: Boolean(seenFile),
    });

    const clients = await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", args.profileId)).collect();
    const contractsByClient = new Map<Id<"clients">, Doc<"contracts">[]>();
    for (const c of clients) {
      contractsByClient.set(c._id, await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", c._id)).collect());
    }
    const inFile = new Set<string>();
    const counts = { matched: 0, unmatched: 0, duplicate: 0, invalid: 0 };

    for (const row of args.rows) {
      const ref = row.sourceRef?.trim() || undefined;
      let status: Doc<"importRows">["status"];
      let problem = row.problem;
      let proposal: ReturnType<typeof proposeFor> = null;
      let clientId: Id<"clients"> | undefined;
      let contractId: Id<"contracts"> | undefined;

      if (problem || row.date === undefined || row.amountCents === undefined || row.amountCents === 0) {
        status = "invalid";
        problem ??= "Missing date or amount.";
      } else if (ref && (inFile.has(ref) || (await alreadyImported(ctx, args.profileId, ref)))) {
        status = "duplicate";
        problem = inFile.has(ref) ? "Repeated within this file." : "Already imported — no new ledger entry.";
      } else {
        proposal = proposeFor(row.upworkType, row.amountCents);
        const text = `${row.description ?? ""} ${row.upworkType ?? ""}`.toLowerCase();
        const hit = clients.filter((c) => [c.name, c.company].some((n) => n && n.length > 2 && text.includes(n.toLowerCase())));
        if (hit.length === 1) {
          clientId = hit[0]!._id;
          const open = (contractsByClient.get(clientId) ?? []).filter((k) => k.status !== "ended");
          const pool = open.length ? open : contractsByClient.get(clientId) ?? [];
          if (pool.length === 1) contractId = pool[0]!._id;
        }
        const candidate = { kind: proposal?.kind, category: proposal?.category, clientId, contractId };
        status = readyToApprove(candidate) ? "matched" : "unmatched";
        if (status === "unmatched") {
          problem = !proposal ? "Unknown Upwork type — choose how to post it." : !clientId ? "Couldn't match a client." : "Choose the contract.";
        }
      }
      if (ref) inFile.add(ref);
      counts[status as keyof typeof counts]++;
      await ctx.db.insert("importRows", {
        batchId,
        profileId: args.profileId,
        line: row.line,
        raw: row.raw,
        sourceRef: ref,
        date: row.date,
        upworkType: row.upworkType,
        description: row.description,
        amountCents: row.amountCents,
        currency: row.currency,
        status,
        problem,
        kind: proposal?.kind,
        category: proposal?.category,
        fromStage: proposal?.fromStage,
        clientId,
        contractId,
      });
    }
    await audit(ctx, ctx.viewer.user, {
      action: "finance.import",
      entityType: "importBatch",
      entityId: batchId,
      entityCode: code,
      summary: `${code}: ${args.fileName} — ${args.rows.length} rows (${counts.matched} matched, ${counts.unmatched} unmatched, ${counts.duplicate} duplicate, ${counts.invalid} invalid)${seenFile ? "; same file imported before" : ""}`,
      after: { fileHash: args.fileHash, ...counts },
    });
    return { batchId, code, ...counts, duplicateFile: Boolean(seenFile) };
  },
});

async function alreadyImported(ctx: QueryCtx, profileId: Id<"upworkProfiles">, ref: string) {
  const event = (
    await ctx.db.query("financialEvents").withIndex("by_source", (q) => q.eq("profileId", profileId).eq("sourceRef", ref)).collect()
  ).some((e) => !e.reversesId);
  if (event) return true;
  const staged = await ctx.db.query("importRows").withIndex("by_source", (q) => q.eq("profileId", profileId).eq("sourceRef", ref)).collect();
  return staged.some((r) => r.status === "matched" || r.status === "unmatched" || r.status === "approved");
}

export const batches = authedQuery({
  args: {},
  handler: async (ctx) => {
    ctx.viewer.require("finance.read");
    const scope = await profileScope(ctx, ctx.viewer.user);
    const list = (await ctx.db.query("importBatches").order("desc").take(100)).filter((b) => scope === "all" || scope.has(b.profileId));
    return Promise.all(
      list.map(async (b) => {
        const rows = await ctx.db.query("importRows").withIndex("by_batch", (q) => q.eq("batchId", b._id)).collect();
        const count = (s: Doc<"importRows">["status"]) => rows.filter((r) => r.status === s).length;
        return {
          ...b,
          profileName: (await ctx.db.get(b.profileId))?.name ?? "—",
          importedByName: (await ctx.db.get(b.importedBy))?.name ?? "—",
          counts: {
            matched: count("matched"),
            unmatched: count("unmatched"),
            duplicate: count("duplicate"),
            invalid: count("invalid"),
            approved: count("approved"),
            rejected: count("rejected"),
          },
        };
      }),
    );
  },
});

export const batch = authedQuery({
  args: { batchId: v.id("importBatches") },
  handler: async (ctx, { batchId }) => {
    ctx.viewer.require("finance.read");
    const b = await ctx.db.get(batchId);
    if (!b) fail("Import not found.");
    await requireProfile(ctx, ctx.viewer, b.profileId);
    const rows = await ctx.db.query("importRows").withIndex("by_batch", (q) => q.eq("batchId", batchId)).collect();
    const names = new Map<string, string>();
    for (const r of rows) {
      for (const id of [r.clientId, r.contractId, r.milestoneId, r.eventId]) {
        if (id && !names.has(id)) {
          const doc = await ctx.db.get(id);
          names.set(id, doc ? ("name" in doc ? doc.name : doc.code) : "—");
        }
      }
    }
    return {
      batch: { ...b, profileName: (await ctx.db.get(b.profileId))?.name ?? "—" },
      rows: rows.map((r) => ({
        ...r,
        clientName: r.clientId && names.get(r.clientId),
        contractCode: r.contractId && names.get(r.contractId),
        milestoneCode: r.milestoneId && names.get(r.milestoneId),
        eventCode: r.eventId && names.get(r.eventId),
      })),
      canWrite: ctx.viewer.can("finance.write"),
    };
  },
});

async function loadOpenRow(ctx: MutationCtx, viewer: Viewer, rowId: Id<"importRows">) {
  const row = await ctx.db.get(rowId);
  if (!row) fail("Row not found.");
  await requireProfile(ctx, viewer, row.profileId);
  if (row.status !== "matched" && row.status !== "unmatched") fail(`This row is ${row.status}; it can't be changed.`);
  return row;
}

// Match / unmatch: Finance sets how a row will post.
export const updateRow = authedMutation({
  args: {
    rowId: v.id("importRows"),
    kind: v.optional(financeKindValidator),
    category: v.optional(expenseCategoryValidator),
    fromStage: v.optional(moneyStageValidator),
    clientId: v.optional(v.id("clients")),
    contractId: v.optional(v.id("contracts")),
    milestoneId: v.optional(v.id("milestones")),
  },
  handler: async (ctx, { rowId, ...m }) => {
    ctx.viewer.require("finance.write");
    const row = await loadOpenRow(ctx, ctx.viewer, rowId);
    if (m.clientId) {
      const c = await ctx.db.get(m.clientId);
      if (!c || c.profileId !== row.profileId) fail("That client belongs to a different Upwork profile.");
    }
    if (m.contractId) {
      const k = await ctx.db.get(m.contractId);
      if (!k || (m.clientId && k.clientId !== m.clientId)) fail("That contract belongs to a different client.");
    }
    if (m.milestoneId) {
      const ms = await ctx.db.get(m.milestoneId);
      if (!ms || (m.contractId && ms.contractId !== m.contractId)) fail("That milestone belongs to a different contract.");
    }
    const next = { ...m, category: m.kind === "expense" ? m.category : undefined };
    const ready = readyToApprove(next) || ((next.kind === "funded" || next.kind === "submitted") && Boolean(next.milestoneId));
    await ctx.db.patch(rowId, { ...next, status: ready ? "matched" : "unmatched", problem: ready ? undefined : "Complete the match before approving." });
    return null;
  },
});

async function approveOne(ctx: MutationCtx, viewer: Viewer, row: Doc<"importRows">) {
  if (row.status !== "matched") fail("Only matched rows can be approved.");
  if (!row.kind || row.date === undefined || row.amountCents === undefined) fail("This row is incomplete.");
  const posted = await postEvent(ctx, viewer.user, {
    kind: row.kind,
    category: row.category,
    profileId: row.profileId,
    clientId: row.clientId,
    contractId: row.contractId,
    milestoneId: row.milestoneId,
    stage: row.fromStage,
    amountCents: Math.abs(row.amountCents),
    currency: row.currency,
    effectiveAt: row.date,
    sourceRef: row.sourceRef,
    importBatchId: row.batchId,
    evidence: `Upwork CSV line ${row.line}`,
    notes: row.description,
  });
  await ctx.db.patch(row._id, { status: "approved", eventId: posted.eventId, reviewedBy: viewer.user._id, reviewedAt: Date.now(), problem: undefined });
  return posted;
}

export const approveRow = authedMutation({
  args: { rowId: v.id("importRows") },
  handler: async (ctx, { rowId }) => {
    ctx.viewer.require("finance.write");
    const row = await loadOpenRow(ctx, ctx.viewer, rowId);
    return approveOne(ctx, ctx.viewer, row);
  },
});

// Approve every matched row in date order; rows that fail stay pending with the reason.
export const approveMatched = authedMutation({
  args: { batchId: v.id("importBatches") },
  handler: async (ctx, { batchId }) => {
    ctx.viewer.require("finance.write");
    const b = await ctx.db.get(batchId);
    if (!b) fail("Import not found.");
    await requireProfile(ctx, ctx.viewer, b.profileId);
    const rows = (await ctx.db.query("importRows").withIndex("by_batch", (q) => q.eq("batchId", batchId)).collect())
      .filter((r) => r.status === "matched")
      .sort((a, b2) => (a.date ?? 0) - (b2.date ?? 0) || a.line - b2.line);
    let approved = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await approveOne(ctx, ctx.viewer, row);
        approved++;
      } catch (e) {
        // postEvent validates before writing, so a failed row leaves nothing behind.
        failed++;
        await ctx.db.patch(row._id, { problem: e instanceof ConvexError ? String(e.data) : "Could not post this row." });
      }
    }
    return { approved, failed };
  },
});

export const rejectRow = authedMutation({
  args: { rowId: v.id("importRows"), reason: v.string() },
  handler: async (ctx, { rowId, reason }) => {
    ctx.viewer.require("finance.write");
    const row = await loadOpenRow(ctx, ctx.viewer, rowId);
    if (!reason.trim()) fail("Give a reason for rejecting the row.");
    await ctx.db.patch(row._id, { status: "rejected", rejectReason: reason.trim(), reviewedBy: ctx.viewer.user._id, reviewedAt: Date.now() });
    const b = await ctx.db.get(row.batchId);
    await audit(ctx, ctx.viewer.user, {
      action: "finance.import_row_rejected",
      entityType: "importBatch",
      entityId: row.batchId,
      entityCode: b?.code,
      summary: `${b?.code} line ${row.line}${row.sourceRef ? ` (ref ${row.sourceRef})` : ""} rejected`,
      reason: reason.trim(),
    });
    return null;
  },
});
