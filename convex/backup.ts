import type { TableNames } from "./_generated/dataModel";
import { audit, fail } from "./lib/core";
import { authedMutation } from "./lib/functions";
import schema from "./schema";

// Owner-only, secret-free JSON snapshot of the business data (SRS §8 backup).
// It's a mutation so the export itself is written to the audit trail in the
// same transaction. Full-fidelity backups use `npx convex export` (see
// docs/RUNBOOK.md); this snapshot is for offline review and portability.

const SKIP: TableNames[] = ["sessions"]; // live sign-in tokens never leave the server

export const exportSnapshot = authedMutation({
  args: {},
  handler: async (ctx) => {
    if (!ctx.viewer.hasRole("owner")) fail("Only an Owner can export a backup.");
    const tables: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const name of Object.keys(schema.tables) as TableNames[]) {
      if (SKIP.includes(name)) continue;
      const docs = await ctx.db.query(name).collect();
      tables[name] =
        name === "users"
          ? docs.map((d) => {
              const { pinHash, pinSalt, ...rest } = d as Record<string, unknown>;
              return rest;
            })
          : docs;
      counts[name] = docs.length;
    }
    const exportedAt = Date.now();
    await audit(ctx, ctx.viewer.user, {
      action: "backup.exported",
      entityType: "system",
      entityId: "backup",
      entityCode: "BACKUP",
      summary: `Data snapshot exported (${Object.values(counts).reduce((a, b) => a + b, 0)} records)`,
      after: counts,
    });
    return { format: "upwork-crm-snapshot", version: 1, exportedAt, counts, tables };
  },
});
