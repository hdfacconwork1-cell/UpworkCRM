"use client";

import { DatabaseBackup, ExternalLink, Save, Undo2 } from "lucide-react";
import Link from "next/link";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { RequireCap } from "@/components/RequireCap";
import { Select } from "@/components/sales/shared";
import { Badge, Button, Card, ErrorText, Field, formatDateTime, Loading, PageHeader } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, formatDay, todayIso } from "@/lib/format";
import { errorMessage, useApiMutation, useApiQuery, useIsOwner, useSession } from "@/lib/session";

export default function SettingsPage() {
  return (
    <RequireCap cap="settings.manage">
      <Settings />
    </RequireCap>
  );
}

const TIMING_FIELDS = [
  { key: "reviewDays", label: "Fixed-price review window", hint: "Days after submission before an auto-release." },
  { key: "holdDays", label: "Security hold", hint: "Days after a release before funds are available." },
  { key: "hourlyDays", label: "Hourly: week start → available", hint: "Mon–Sun week, invoiced Monday, available Wednesday after review." },
  { key: "staleDays", label: "Stale forecast after", hint: "PM forecasts older than this are flagged." },
] as const;

type TimingKey = (typeof TIMING_FIELDS)[number]["key"];

function Settings() {
  const data = useApiQuery(api.settings.get, {});
  const { me } = useSession();
  if (!data) return <Loading />;
  return (
    <>
      <PageHeader
        title="System Settings"
        subtitle="Agency defaults, versioned Upwork timing rules and integration links. Every change is written to the audit trail."
        screenId="PAGE-SETTINGS-INTEGRATIONS-01"
        actions={
          <Link href="/audit?action=settings." className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Change history
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <GeneralCard data={data} />
        <IntegrationsCard data={data} />
        <TimingCard data={data} />
        {me?.roles.includes("owner") && <BackupCard />}
      </div>
    </>
  );
}

type Data = FunctionReturnType<typeof api.settings.get>;

function useSaveSettings(data: Data) {
  const update = useApiMutation(api.settings.update);
  return (patch: Partial<Parameters<typeof update>[0]>) => {
    const s = data.settings;
    return update({
      currency: s.currency,
      timeZone: s.timeZone,
      weekStartsOn: s.weekStartsOn,
      serviceCategories: s.serviceCategories,
      integrations: s.integrations,
      ...patch,
    });
  };
}

function SaveRow({ busy, error, saved, onSave, dirty }: { busy: boolean; error: string; saved: boolean; onSave: () => void; dirty: boolean }) {
  return (
    <div className="flex items-center gap-3 border-t border-slate-100 px-4 py-3">
      <Button variant="primary" onClick={onSave} disabled={busy || !dirty}>
        <Save size={14} /> {busy ? "Saving…" : "Save"}
      </Button>
      {saved && !dirty && <span className="text-xs text-brand-700">Saved.</span>}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

function GeneralCard({ data }: { data: Data }) {
  const s = data.settings;
  const save = useSaveSettings(data);
  const initial = { currency: s.currency, timeZone: s.timeZone, weekStartsOn: s.weekStartsOn, categories: s.serviceCategories.join("\n") };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const key = JSON.stringify(initial);
  useEffect(() => setForm(JSON.parse(key)), [key]);
  const dirty = JSON.stringify(form) !== key;

  const onSave = async () => {
    setBusy(true);
    setError("");
    try {
      await save({
        currency: form.currency,
        timeZone: form.timeZone,
        weekStartsOn: form.weekStartsOn,
        serviceCategories: form.categories.split("\n"),
      });
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Agency defaults">
      <div className="grid gap-4 p-4 sm:grid-cols-3">
        <Field label="Reporting currency" hint="Upwork pays in USD.">
          <input className="input uppercase" maxLength={3} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} />
        </Field>
        <Field label="Time zone" hint="IANA name. Dates are stored in UTC.">
          <input className="input" value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })} />
        </Field>
        <Field label="Report weeks start on">
          <Select
            value={form.weekStartsOn}
            onChange={(v) => setForm({ ...form, weekStartsOn: v })}
            options={[
              { value: "monday", label: "Monday (Upwork)" },
              { value: "sunday", label: "Sunday" },
            ]}
          />
        </Field>
        <div className="sm:col-span-3">
          <Field label="Service categories" hint="One per line. Suggested when you set a profile's niche.">
            <textarea className="input min-h-28" value={form.categories} onChange={(e) => setForm({ ...form, categories: e.target.value })} />
          </Field>
        </div>
      </div>
      <SaveRow busy={busy} error={error} saved={saved} onSave={onSave} dirty={dirty} />
      {s.updatedAt && (
        <p className="px-4 pb-3 text-[11px] text-slate-400">
          Last changed {formatDateTime(s.updatedAt)} by {s.updatedByName ?? "—"}
        </p>
      )}
    </Card>
  );
}

const STATE_TONE = { linked: "green", not_set: "gray", manual: "blue" } as const;
const STATE_LABEL = { linked: "Linked", not_set: "Not set", manual: "Manual CSV" } as const;

function IntegrationsCard({ data }: { data: Data }) {
  const i = data.settings.integrations;
  const save = useSaveSettings(data);
  const initial = { drive: i.driveFolderUrl ?? "", trello: i.trelloBoardUrl ?? "", note: i.upworkExportNote ?? "" };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const key = JSON.stringify(initial);
  useEffect(() => setForm(JSON.parse(key)), [key]);
  const dirty = JSON.stringify(form) !== key;

  const onSave = async () => {
    setBusy(true);
    setError("");
    try {
      await save({ integrations: { driveFolderUrl: form.drive, trelloBoardUrl: form.trello, upworkExportNote: form.note } });
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Integrations">
      <ul className="divide-y divide-slate-100">
        {data.integrations.map((x) => (
          <li key={x.key} className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-800">{x.name}</div>
              <div className="truncate text-xs text-slate-500">
                {x.state === "linked" ? (
                  <a href={x.detail} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
                    {x.detail} <ExternalLink size={11} />
                  </a>
                ) : (
                  x.detail
                )}
              </div>
            </div>
            <Badge tone={STATE_TONE[x.state]}>{STATE_LABEL[x.state]}</Badge>
          </li>
        ))}
      </ul>
      <div className="grid gap-4 border-t border-slate-100 p-4">
        <Field label="Google Drive folder link">
          <input className="input" placeholder="https://drive.google.com/…" value={form.drive} onChange={(e) => setForm({ ...form, drive: e.target.value })} />
        </Field>
        <Field label="Trello board link">
          <input className="input" placeholder="https://trello.com/b/…" value={form.trello} onChange={(e) => setForm({ ...form, trello: e.target.value })} />
        </Field>
        <Field label="Upwork export note" hint="How and when someone downloads the Upwork transaction CSV. Never store Upwork passwords here.">
          <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Field>
      </div>
      <SaveRow busy={busy} error={error} saved={saved} onSave={onSave} dirty={dirty} />
    </Card>
  );
}

function TimingCard({ data }: { data: Data }) {
  const publish = useApiMutation(api.settings.publishTiming);
  const cancel = useApiMutation(api.settings.cancelTiming);
  const isOwner = useIsOwner();
  const t = data.timing;
  const [form, setForm] = useState<Record<TimingKey, string>>({
    reviewDays: String(t.reviewDays),
    holdDays: String(t.holdDays),
    hourlyDays: String(t.hourlyDays),
    staleDays: String(t.staleDays),
  });
  const [effective, setEffective] = useState(todayIso());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const onPublish = async () => {
    setBusy(true);
    setError("");
    try {
      const at = dayToMs(effective);
      if (at === undefined) throw new Error("date");
      await publish({
        reviewDays: Number(form.reviewDays),
        holdDays: Number(form.holdDays),
        hourlyDays: Number(form.hourlyDays),
        staleDays: Number(form.staleDays),
        effectiveFrom: at,
        note,
      });
      setNote("");
    } catch (e) {
      setError(e instanceof Error && e.message === "date" ? "Choose an effective date." : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onCancel = async (id: Id<"timingRules">) => {
    setError("");
    try {
      await cancel({ versionId: id });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Card title="Upwork timing rules" className="lg:col-span-2" actions={data.timingIsDefault ? <Badge>Defaults</Badge> : <Badge tone="green">Custom version in force</Badge>}>
      <div className="grid gap-3 p-4 sm:grid-cols-4">
        {TIMING_FIELDS.map((f) => (
          <div key={f.key} className="rounded-lg border border-slate-200 p-3">
            <div className="text-xs font-medium text-slate-500">{f.label}</div>
            <div className="mt-0.5 text-xl font-bold text-brand-800">{t[f.key]} days</div>
            {t[f.key] !== data.defaults[f.key] && <div className="text-[11px] text-amber-700">Default {data.defaults[f.key]}</div>}
          </div>
        ))}
      </div>
      <p className="px-4 text-xs text-slate-500">
        Forecasts use the version in force today. Confirmed Upwork events in the ledger always override a forecast. Versions can&apos;t be backdated
        or edited — publish a new one instead.
      </p>

      <div className="m-4 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
        <div className="mb-3 text-sm font-semibold text-slate-700">Publish a new version</div>
        <div className="grid gap-3 sm:grid-cols-4">
          {TIMING_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <input className="input" inputMode="numeric" value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value.replace(/\D/g, "") })} />
            </Field>
          ))}
          <Field label="Effective from" required>
            {/* The Owner may backdate a version (re-bases past forecasts; logged as an override). */}
            <input type="date" className="input" min={isOwner ? undefined : todayIso()} value={effective} onChange={(e) => setEffective(e.target.value)} />
          </Field>
          <div className="sm:col-span-3">
            <Field label="Reason" required hint="E.g. a link to Upwork's announcement.">
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="primary" onClick={onPublish} disabled={busy}>
            {busy ? "Publishing…" : "Publish version"}
          </Button>
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      </div>

      <div className="overflow-x-auto border-t border-slate-100">
        <table className="data-table">
          <thead>
            <tr>
              <th>Effective from</th>
              <th className="text-right">Review</th>
              <th className="text-right">Hold</th>
              <th className="text-right">Hourly</th>
              <th className="text-right">Stale</th>
              <th>Reason</th>
              <th>Set by</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.versions.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center text-sm text-slate-500">
                  No versions yet — the SRS defaults ({data.defaults.reviewDays} / {data.defaults.holdDays} / {data.defaults.hourlyDays} days) apply.
                </td>
              </tr>
            ) : (
              data.versions.map((x) => (
                <tr key={x._id}>
                  <td className="whitespace-nowrap">{formatDay(x.effectiveFrom)}</td>
                  <td className="text-right">{x.reviewDays}</td>
                  <td className="text-right">{x.holdDays}</td>
                  <td className="text-right">{x.hourlyDays}</td>
                  <td className="text-right">{x.staleDays}</td>
                  <td className="max-w-xs text-sm text-slate-600">{x.note}</td>
                  <td>{x.setByName}</td>
                  <td>
                    <Badge tone={x.state === "in_force" ? "green" : x.state === "scheduled" ? "blue" : "gray"}>
                      {x.state === "in_force" ? "In force" : x.state === "scheduled" ? "Scheduled" : "Superseded"}
                    </Badge>
                  </td>
                  <td className="text-right">
                    {(x.state === "scheduled" || isOwner) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (x.state !== "scheduled" && !window.confirm("Delete this timing version? Forecasts that used it will use the version before it.")) return;
                          void onCancel(x._id);
                        }}
                        title={x.state === "scheduled" ? undefined : "Owner: delete this version (logged as an override)"}>
                        <Undo2 size={12} /> {x.state === "scheduled" ? "Withdraw" : "Delete"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function BackupCard() {
  const exportSnapshot = useApiMutation(api.backup.exportSnapshot);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<number | null>(null);

  const onExport = async () => {
    setBusy(true);
    setError("");
    try {
      const snap = await exportSnapshot({});
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `upwork-crm-snapshot-${new Date(snap.exportedAt).toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setLast(Object.values(snap.counts).reduce((s, n) => s + n, 0));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Backup & restore" className="lg:col-span-2">
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div className="text-sm text-slate-600">
          <p>
            <strong>Snapshot (this button):</strong> every business record as JSON, for offline review. PIN hashes and sign-in sessions are left out, so
            people need new PINs after a restore from it.
          </p>
          <p className="mt-2">
            <strong>Full backup:</strong> run <code className="rounded bg-slate-100 px-1">npx convex export</code> from a trusted machine, and keep it
            out of the public repo. Restore steps are in <code className="rounded bg-slate-100 px-1">docs/RUNBOOK.md</code>.
          </p>
        </div>
        <div className="flex flex-col items-start gap-2">
          <Button variant="primary" onClick={onExport} disabled={busy}>
            <DatabaseBackup size={14} /> {busy ? "Preparing…" : "Download snapshot"}
          </Button>
          {last !== null && <span className="text-xs text-brand-700">Exported {last} records. The export is in the audit trail.</span>}
          {error && <ErrorText>{error}</ErrorText>}
          <span className="text-[11px] text-slate-400">Owner only. Treat the file as confidential client and finance data.</span>
        </div>
      </div>
    </Card>
  );
}
