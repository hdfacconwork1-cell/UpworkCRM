"use client";

import { ArrowDown, ArrowUp, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock, Flame, Hourglass, Pencil, Search, Users } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { QuickUpdateModal, type QuickRow } from "@/components/delivery/PmModals";
import { RequireCap } from "@/components/RequireCap";
import { FilterField, FilterPanel, RangePicker, Select } from "@/components/sales/shared";
import { Avatar, Badge, Button, Card, cn, EmptyState, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { formatDay, rangeFor, type RangeKey } from "@/lib/format";
import { PRIORITY, PROJECT_STAGE } from "@/lib/labels";
import { errorMessage, useApiMutation, useApiQuery, useMe } from "@/lib/session";

const PM_ROLES = ["owner", "buh", "admin", "pm", "production_lead"] as const;

// Editors keep the Projects board; this page is for PMs and management.
export default function PmWorkspacePage() {
  return (
    <RequireCap cap="projects.read" roles={PM_ROLES}>
      <Workspace />
    </RequireCap>
  );
}

type Tab = "mine" | "today" | "attention" | "waiting" | "completed";
const TABS: { key: Tab; label: string }[] = [
  { key: "mine", label: "My Projects" },
  { key: "today", label: "Due Today" },
  { key: "attention", label: "Need Attention" },
  { key: "waiting", label: "Waiting on Client" },
  { key: "completed", label: "Completed" },
];

const STATUS = {
  active: { label: "Active", tone: "green" },
  in_progress: { label: "In progress", tone: "blue" },
  waiting: { label: "Waiting", tone: "amber" },
  planning: { label: "Planning", tone: "gray" },
  on_hold: { label: "On hold", tone: "red" },
  completed: { label: "Completed", tone: "green" },
} as const;

const PAGE = 10;

function ago(ms: number) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function Kpi({ icon, label, value, trend, warn }: { icon: ReactNode; label: string; value: number; trend?: { text: string; dir: "up" | "down" | "flat" }; warn?: boolean }) {
  return (
    <div className={cn("rounded-xl border bg-white p-3.5 shadow-sm", warn ? "border-amber-200" : "border-slate-200")}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <span className="text-brand-700">{icon}</span>
        {label}
      </div>
      <div className={cn("mt-1 text-2xl font-bold", warn ? "text-amber-700" : "text-brand-900")}>{value}</div>
      {trend && (
        <div className="mt-0.5 flex items-center gap-0.5 text-[11px] text-slate-500">
          {trend.dir === "up" ? <ArrowUp size={11} /> : trend.dir === "down" ? <ArrowDown size={11} /> : null}
          {trend.text}
        </div>
      )}
    </div>
  );
}

function diff(now: number, before: number, unit: string) {
  const d = now - before;
  return { text: d === 0 ? `No change vs ${unit}` : `${d > 0 ? "+" : ""}${d} vs ${unit}`, dir: d > 0 ? ("up" as const) : d < 0 ? ("down" as const) : ("flat" as const) };
}

function Workspace() {
  const me = useMe();
  const [range, setRange] = useState<RangeKey>("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [stage, setStage] = useState("");
  const [priority, setPriority] = useState("");
  const [pm, setPm] = useState<string>("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("mine");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<{ row: QuickRow; waiting?: boolean } | null>(null);
  const [error, setError] = useState("");
  const completeNext = useApiMutation(api.pm.completeNextAction);

  const r = rangeFor(range, custom);
  const data = useApiQuery(api.pm.workspace, {
    pmId: (pm || undefined) as Id<"users"> | "all" | undefined,
    from: r.from,
    to: r.to,
  });

  const q = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      (data?.rows ?? []).filter(
        (x) =>
          (!stage || x.stage === stage) &&
          (!priority || x.priority === priority) &&
          (!q || [x.client.name, x.client.code, x.title, x.code, x.scope ?? "", x.editorName ?? "", x.nextAction ?? ""].some((s) => s.toLowerCase().includes(q))),
      ),
    [data, stage, priority, q],
  );
  const open = filtered.filter((x) => x.status !== "completed");
  const isWaiting = (x: (typeof filtered)[number]) => x.stage === "waiting_assets" || x.stage === "client_review";
  const byTab: Record<Tab, typeof filtered> = {
    mine: open,
    today: open.filter((x) => x.dueToday),
    attention: open.filter((x) => x.attention.length > 0),
    waiting: open.filter(isWaiting),
    completed: filtered.filter((x) => x.status === "completed"),
  };
  const rows = byTab[tab];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);

  const reset = () => {
    setRange("all");
    setStage("");
    setPriority("");
    setPm("");
    setSearch("");
    setPage(0);
  };
  const pick = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };

  const tick = (projectId: Id<"projects">) => {
    setError("");
    completeNext({ projectId }).catch((e) => setError(errorMessage(e)));
  };

  if (!data) return <Loading />;
  const t = data.trends;
  const pmValue = pm || (data.pmFilter === "all" ? "all" : (data.pmFilter as string));
  const total = data.mix.production + data.mix.revisions + data.mix.waiting + data.mix.other;

  return (
    <>
      <PageHeader
        title="PM Workspace"
        subtitle="Your daily command centre for assigned clients and projects."
        screenId="PAGE-PM-WORKSPACE-01"
        actions={
          <Link href="/projects" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Production board
          </Link>
        }
      />

      <FilterPanel
        footer={
          <>
            <span>
              Date range: open work due by the end of the range (overdue and undated work always shows) · completed work by completion date.
              {data.hiddenLater > 0 && ` ${data.hiddenLater} open project(s) due later are hidden.`}
            </span>
            <button type="button" onClick={reset} className="font-medium text-brand-700 hover:underline">
              Reset filters
            </button>
          </>
        }
      >
        <FilterField label="Date range" wide>
          <RangePicker range={range} custom={custom} onRange={pick(setRange)} onCustom={setCustom} />
        </FilterField>
        <FilterField label="Project stage">
          <Select value={stage} onChange={pick(setStage)} placeholder="All stages" options={PROJECT_STAGE.list} />
        </FilterField>
        <FilterField label="PM">
          <Select
            value={pmValue}
            onChange={pick(setPm)}
            options={[{ value: "all", label: "All PMs" }, ...data.pmOptions.map((p) => ({ value: p._id as string, label: p.me ? `Me (${p.name})` : p.name }))]}
          />
        </FilterField>
        <FilterField label="Priority">
          <Select value={priority} onChange={pick(setPriority)} placeholder="All priorities" options={PRIORITY.list} />
        </FilterField>
      </FilterPanel>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            <Kpi icon={<Users size={14} />} label="Assigned clients" value={new Set(open.map((x) => x.client._id)).size} />
            <Kpi
              icon={<CalendarDays size={14} />}
              label="Active projects"
              value={open.filter((x) => x.stage !== "on_hold" && x.stage !== "planning").length}
              trend={{ text: `+${t.newThisWeek} new this week`, dir: t.newThisWeek ? "up" : "flat" }}
            />
            <Kpi icon={<Clock size={14} />} label="Due today" value={byTab.today.length} trend={diff(byTab.today.length, t.dueYesterday, "yesterday")} warn={byTab.today.length > 0} />
            <Kpi icon={<Pencil size={14} />} label="In revision" value={open.filter((x) => x.stage === "revisions").length} />
            <Kpi icon={<Hourglass size={14} />} label="Waiting on client" value={byTab.waiting.length} />
            <Kpi icon={<CheckCircle2 size={14} />} label="Completed this week" value={t.completedThisWeek} trend={diff(t.completedThisWeek, t.completedLastWeek, "last week")} />
          </div>

          <Card bodyClassName="overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 pt-3">
              <div className="flex flex-wrap gap-1" role="tablist">
                {TABS.map((x) => (
                  <button
                    key={x.key}
                    role="tab"
                    aria-selected={tab === x.key}
                    type="button"
                    onClick={() => {
                      setTab(x.key);
                      setPage(0);
                    }}
                    className={cn(
                      "-mb-px border-b-2 px-3 pb-2.5 text-sm font-medium",
                      tab === x.key ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-700",
                    )}
                  >
                    {x.label} ({byTab[x.key].length})
                  </button>
                ))}
              </div>
              <label className="relative mb-2.5 w-full sm:w-72">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-slate-400" />
                <input className="input pl-8" placeholder="Search client, project, deliverable or editor…" value={search} onChange={(e) => pick(setSearch)(e.target.value)} />
              </label>
            </div>

            {shown.length === 0 ? (
              <EmptyState>{tab === "attention" ? "Nothing needs attention. 🎉" : "No projects match."}</EmptyState>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Project / deliverable</th>
                    <th>Current stage</th>
                    <th>Deadline</th>
                    <th>Priority</th>
                    <th>Next action</th>
                    <th>Last update</th>
                    <th>Assigned editor</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => (
                    <tr key={x._id} className={cn(x.overdue && "shadow-[inset_3px_0_0_#dc2626]")}>
                      <td>
                        {x.client.linkable ? (
                          <Link href={`/clients/${x.client._id}`} className="font-semibold text-slate-800 hover:underline">
                            {x.client.name}
                          </Link>
                        ) : (
                          <span className="font-semibold text-slate-800">{x.client.name}</span>
                        )}
                        <div className="text-[11px] text-slate-400">{x.client.code}</div>
                      </td>
                      <td>
                        <Link href={`/projects/${x._id}`} className="font-medium text-brand-800 hover:underline">
                          {x.title}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {x.scope ? `${x.scope} · ` : ""}
                          {x.deliverablesTotal ? `${x.deliverablesDone}/${x.deliverablesTotal} deliverables` : x.code}
                          {x.revisionRound > 0 && ` · R${x.revisionRound}`}
                        </div>
                        {x.attention.length > 0 && <div className="mt-0.5 text-[11px] text-amber-700">{x.attention.slice(0, 2).join(" · ")}</div>}
                      </td>
                      <td>
                        <Badge tone={PROJECT_STAGE.tone(x.stage)}>{PROJECT_STAGE.label(x.stage)}</Badge>
                      </td>
                      <td className="whitespace-nowrap text-sm">
                        {x.dueAt === undefined ? (
                          <span className="text-slate-400">Not set</span>
                        ) : x.dueToday ? (
                          <span className="font-semibold text-red-700">Today</span>
                        ) : (
                          <span className={x.overdue ? "font-semibold text-red-700" : "text-slate-700"}>
                            {formatDay(x.dueAt)}
                            {x.overdue && " · late"}
                          </span>
                        )}
                      </td>
                      <td>
                        <Badge tone={PRIORITY.tone(x.priority)}>
                          {x.priority === "urgent" && <Flame size={11} className="mr-0.5" />}
                          {PRIORITY.label(x.priority)}
                        </Badge>
                      </td>
                      <td className="max-w-48 text-sm">
                        {x.nextAction ? (
                          <>
                            <div className="text-slate-700">{x.nextAction}</div>
                            {x.nextActionDueAt !== undefined && <div className="text-[11px] text-slate-400">by {formatDay(x.nextActionDueAt)}</div>}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs text-slate-500" title={x.lastUpdateBy ? `by ${x.lastUpdateBy}` : undefined}>
                        {ago(x.lastUpdateAt)}
                      </td>
                      <td>
                        {x.editorName ? (
                          <span className="flex items-center gap-1.5 whitespace-nowrap text-sm">
                            <Avatar name={x.editorName} className="h-6 w-6 text-[10px]" />
                            {x.editorName}
                          </span>
                        ) : (
                          <span className="text-sm text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td>
                        <Badge tone={STATUS[x.status].tone}>{STATUS[x.status].label}</Badge>
                      </td>
                      <td>
                        {data.canEdit && (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" onClick={() => setEditing({ row: x })} title="Update stage, deadline, editor or next action">
                              <Pencil size={12} /> Update
                            </Button>
                            {x.status !== "completed" && x.stage !== "waiting_assets" && (
                              <Button size="sm" variant="ghost" onClick={() => setEditing({ row: x, waiting: true })} title="Mark waiting on client" aria-label="Mark waiting on client">
                                <Hourglass size={12} />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
              <span>
                Showing {rows.length ? page * PAGE + 1 : 0}–{Math.min(rows.length, (page + 1) * PAGE)} of {rows.length} projects
              </span>
              {pages > 1 && (
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
                    <ChevronLeft size={14} />
                  </Button>
                  {Array.from({ length: pages }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPage(i)}
                      className={cn("h-7 w-7 rounded-md text-xs font-medium", i === page ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100")}
                    >
                      {i + 1}
                    </button>
                  ))}
                  <Button size="sm" variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">
                    <ChevronRight size={14} />
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card title={`Today's priorities (${data.priorities.length})`}>
            {data.priorities.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">You&apos;re clear for today.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.priorities.map((p) => (
                  <li key={p.key} className="flex items-start gap-2.5 px-4 py-2.5">
                    {p.checkable && data.canEdit ? (
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" aria-label={`Mark done: ${p.title}`} onChange={() => tick(p.projectId)} />
                    ) : (
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-300" aria-hidden />
                    )}
                    <Link href={`/projects/${p.projectId}`} className="min-w-0 flex-1 hover:underline">
                      <div className="text-sm text-slate-800">{p.title}</div>
                      <div className="truncate text-[11px] text-slate-500">{p.detail}</div>
                    </Link>
                    <Badge tone={p.level === "high" ? "red" : p.level === "medium" ? "amber" : "gray"}>{p.level === "high" ? "High" : p.level === "medium" ? "Medium" : "Low"}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="px-4 pb-3 text-xs text-red-600">{error}</p>}
          </Card>

          <Card title="Upcoming deadlines">
            {data.upcoming.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No dated work in view.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.upcoming.map((u) => {
                  const today = u.dueAt >= data.today && u.dueAt < data.today + 86_400_000;
                  return (
                    <li key={u.projectId} className="flex items-center gap-3 px-4 py-2.5">
                      <span
                        className={cn(
                          "w-14 shrink-0 rounded-md px-1.5 py-1 text-center text-[11px] font-semibold",
                          u.overdue ? "bg-red-100 text-red-700" : today ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600",
                        )}
                      >
                        {u.overdue ? "Late" : today ? "Today" : new Date(u.dueAt).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}
                      </span>
                      <Link href={`/projects/${u.projectId}`} className="min-w-0 flex-1 hover:underline">
                        <div className="truncate text-sm font-medium text-slate-800">{u.title}</div>
                        <div className="truncate text-[11px] text-slate-500">{u.client}</div>
                      </Link>
                      <Badge tone={PRIORITY.tone(u.priority)}>{PRIORITY.label(u.priority)}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title="Team & workload">
            <div className="space-y-2 p-4">
              <div className="mb-1 text-xs font-semibold text-slate-600">Production mix · {total} open</div>
              {[
                ["In production", data.mix.production],
                ["In revision", data.mix.revisions],
                ["Waiting on client / feedback", data.mix.waiting],
                ["Other (planning, PM, on hold)", data.mix.other],
              ].map(([label, n]) => (
                <div key={label as string}>
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>{label}</span>
                    <span className="font-semibold text-slate-800">{n}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${total ? ((n as number) / total) * 100 : 0}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <table className="data-table border-t border-slate-100">
              <thead>
                <tr>
                  <th>Editor</th>
                  <th className="text-right">Projects</th>
                  <th className="text-right">Open items</th>
                  <th className="text-right">Late</th>
                </tr>
              </thead>
              <tbody>
                {data.workload.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center text-sm text-slate-500">
                      No open work.
                    </td>
                  </tr>
                ) : (
                  data.workload.map((w) => (
                    <tr key={w.editorId ?? "none"}>
                      <td className={cn("text-sm", !w.editorId && "text-amber-700")}>{w.name}</td>
                      <td className="text-right">{w.projects}</td>
                      <td className="text-right">{w.openDeliverables}</td>
                      <td className={cn("text-right", w.overdue > 0 && "font-semibold text-red-700")}>{w.overdue}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
          {me.roles.some((r) => r === "owner" || r === "buh" || r === "admin") && (
            <p className="px-1 text-[11px] text-slate-400">Management view: pick a PM above to review their workload and execution.</p>
          )}
        </aside>
      </div>

      {editing && <QuickUpdateModal row={editing.row} waiting={editing.waiting} onClose={() => setEditing(null)} />}
    </>
  );
}
