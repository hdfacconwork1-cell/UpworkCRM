"use client";

import { AlertTriangle, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ProjectFormModal } from "@/components/delivery/ProjectModals";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel } from "@/components/sales/shared";
import { Badge, Button, Card, cn, EmptyState, Loading, PageHeader, Stat } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDay } from "@/lib/format";
import { PRIORITY, PROJECT_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery } from "@/lib/session";

type Board = FunctionReturnType<typeof api.projects.board>;
type Row = Board["rows"][number];
type Stage = (typeof PROJECT_STAGE.list)[number]["value"];

export default function ProjectsPage() {
  return (
    <RequireCap cap="projects.read">
      <ProductionBoard />
    </RequireCap>
  );
}

function ProductionBoard() {
  const [search, setSearch] = useState("");
  const [mine, setMine] = useState(false);
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const data = useApiQuery(api.projects.board, { search: search || undefined, mine, includeCompleted });
  const setStage = useApiMutation(api.projects.setStage);

  const move = async (row: Row, stage: Stage) => {
    setError("");
    try {
      await setStage({ projectId: row._id, stage });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const columns = PROJECT_STAGE.list.filter((s) => includeCompleted || s.value !== "completed");
  const atRisk = data?.rows.filter((r) => r.risks.length) ?? [];

  return (
    <>
      <PageHeader
        title="Production operations"
        subtitle="Every work order by stage, what's at risk, and who is carrying the load."
        screenId="PAGE-PROJECT-LIST-01"
        actions={
          data?.canManage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> New project
            </Button>
          )
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Active projects" value={data?.kpis.active ?? "…"} />
        <Stat label="At risk" value={data?.kpis.atRisk ?? "…"} />
        <Stat label="Waiting for assets" value={data?.kpis.waitingAssets ?? "…"} />
        <Stat label="In client review" value={data?.kpis.inReview ?? "…"} />
        <Stat label="Due in 7 days" value={data?.kpis.dueThisWeek ?? "…"} />
      </div>

      <FilterPanel>
        <FilterField label="Search" wide>
          <input className="input" placeholder="Project ID, title, client" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FilterField>
        <FilterField label="Show">
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only my work
          </label>
        </FilterField>
        <FilterField label="Completed">
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" checked={includeCompleted} onChange={(e) => setIncludeCompleted(e.target.checked)} /> Include
          </label>
        </FilterField>
      </FilterPanel>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-6 flex gap-3 overflow-x-auto pb-2">
            {columns.map((col) => {
              const rows = data.rows.filter((r) => r.stage === col.value);
              return (
                <div key={col.value} className="w-72 shrink-0 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
                    <span className="text-sm font-semibold text-slate-700">{col.label}</span>
                    <Badge tone={col.tone}>{rows.length}</Badge>
                  </div>
                  <div className="space-y-2 p-2">
                    {rows.length === 0 && <p className="px-1 py-3 text-center text-xs text-slate-400">Empty</p>}
                    {rows.map((r) => (
                      <ProjectCard key={r._id} row={r} canManage={data.canManage} onMove={move} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`At risk (${atRisk.length})`}>
              {atRisk.length === 0 ? (
                <EmptyState>Nothing at risk.</EmptyState>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {atRisk.map((r) => (
                    <li key={r._id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-red-500" />
                      <div>
                        <Link href={`/projects/${r._id}`} className="font-medium text-brand-800 hover:underline">
                          {r.title}
                        </Link>{" "}
                        <span className="text-xs text-slate-500">
                          {r.code} · {r.clientName}
                        </span>
                        <div className="text-xs text-red-600">{r.risks.join(" · ")}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Workload by editor">
              {data.workload.length === 0 ? (
                <EmptyState>No open deliverables.</EmptyState>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Editor</th>
                      <th className="text-right">Open</th>
                      <th className="text-right">Overdue</th>
                      <th className="text-right">Awaiting assets</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workload.map((w) => (
                      <tr key={w.editorId ?? "none"}>
                        <td className={cn(!w.editorId && "italic text-slate-500")}>{w.name}</td>
                        <td className="text-right font-medium">{w.open}</td>
                        <td className={cn("text-right", w.overdue > 0 && "font-medium text-red-600")}>{w.overdue}</td>
                        <td className="text-right">{w.awaitingAssets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}

      {creating && <ProjectFormModal onClose={() => setCreating(false)} />}
    </>
  );
}

function ProjectCard({ row, canManage, onMove }: { row: Row; canManage: boolean; onMove: (r: Row, s: Stage) => void }) {
  const overdue = row.risks.includes("Past due date");
  return (
    <div className={cn("rounded-lg border bg-white p-3 shadow-sm", row.risks.length ? "border-red-200" : "border-slate-200")}>
      <div className="flex items-start justify-between gap-2">
        <Link href={`/projects/${row._id}`} className="text-sm font-semibold text-brand-800 hover:underline">
          {row.title}
        </Link>
        {row.priority !== "normal" && <Badge tone={PRIORITY.tone(row.priority)}>{PRIORITY.label(row.priority)}</Badge>}
      </div>
      <div className="mt-0.5 text-xs text-slate-500">
        {row.code} · {row.clientName}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        <span>
          {row.deliverablesDone}/{row.deliverablesTotal} done
        </span>
        {row.awaitingAssets > 0 && <span className="text-amber-700">{row.awaitingAssets} awaiting assets</span>}
        {row.revisionRound > 0 && <span>Rev {row.revisionRound}</span>}
        <span className={cn(overdue && "font-medium text-red-600")}>Due {formatDay(row.dueAt)}</span>
      </div>
      <div className="mt-1 text-xs text-slate-500">
        {row.pmName ? `PM ${row.pmName}` : "No PM"}
        {row.editorNames.length > 0 && ` · ${row.editorNames.join(", ")}`}
      </div>
      {row.risks.length > 0 && <div className="mt-1.5 text-[11px] text-red-600">{row.risks.join(" · ")}</div>}
      {canManage && (
        <select
          className="mt-2 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
          value={row.stage}
          onChange={(e) => onMove(row, e.target.value as Stage)}
          aria-label="Move to stage"
        >
          {PROJECT_STAGE.list.map((s) => (
            <option key={s.value} value={s.value}>
              Move to: {s.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
