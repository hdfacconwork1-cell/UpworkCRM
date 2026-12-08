"use client";

import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayToMs, formatDay, money, parseCount, parseMoney, todayIso } from "@/lib/format";
import { errorMessage, useApiMutation, useApiQuery, useIsOwner } from "@/lib/session";
import { OwnerDelete } from "../OwnerActions";
import { Select, useProfiles, useTeam } from "../sales/shared";
import { Button, ErrorText, Field, Modal } from "../ui";

export const TARGET_METRICS = [
  { value: "bids", label: "Bids sent", money: false },
  { value: "new_clients", label: "New clients (new sales)", money: false },
  { value: "sales_value", label: "New-sale value", money: true },
  { value: "released", label: "Released earnings — seller", money: true },
  { value: "recurring_released", label: "Released earnings — PM recurring", money: true },
] as const;
type Metric = (typeof TARGET_METRICS)[number]["value"];

export function TargetsModal({ onClose }: { onClose: () => void }) {
  const list = useApiQuery(api.reports.targets, {}) ?? [];
  const isOwner = useIsOwner();
  const removeTarget = useApiMutation(api.admin.deleteTarget);
  const set = useApiMutation(api.reports.setTarget);
  const team = useTeam();
  const profiles = useProfiles();
  const [scope, setScope] = useState<"user" | "profile">("user");
  const [who, setWho] = useState("");
  const [metric, setMetric] = useState<Metric>("bids");
  const [period, setPeriod] = useState<"daily" | "monthly">("daily");
  const [value, setValue] = useState("");
  const [from, setFrom] = useState(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isMoney = TARGET_METRICS.find((m) => m.value === metric)!.money;

  const save = async () => {
    setError("");
    const v = isMoney ? parseMoney(value) : parseCount(value);
    if (v === null || v === undefined) return setError("Enter the target value.");
    const effectiveFrom = dayToMs(from);
    if (!effectiveFrom) return setError("Enter the start date.");
    if (!who) return setError(scope === "user" ? "Choose the bidder." : "Choose the profile.");
    setBusy(true);
    try {
      await set({
        metric,
        period,
        value: v,
        effectiveFrom,
        note,
        userId: scope === "user" ? (who as Id<"users">) : undefined,
        profileId: scope === "profile" ? (who as Id<"upworkProfiles">) : undefined,
      });
      setValue("");
      setNote("");
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };

  const label = (m: string) => TARGET_METRICS.find((x) => x.value === m)?.label ?? m;
  const fmt = (m: string, v: number) => (TARGET_METRICS.find((x) => x.value === m)?.money ? money(v) : String(v));

  return (
    <Modal open width="max-w-4xl" title="Sales targets" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="grid gap-3 rounded-xl border border-slate-200 p-4 md:grid-cols-4">
        <Field label="For">
          <Select
            value={scope}
            onChange={(v) => {
              setScope(v);
              setWho("");
            }}
            options={[
              { value: "user", label: "A bidder" },
              { value: "profile", label: "An Upwork profile" },
            ]}
          />
        </Field>
        <Field label={scope === "user" ? "Bidder" : "Profile"}>
          <Select
            value={who}
            onChange={setWho}
            placeholder="Choose…"
            options={
              scope === "user"
                ? team.filter((u) => u.status === "active" && (u.roles.includes("bidder") || u.roles.includes("pm"))).map((u) => ({ value: u._id as string, label: u.name }))
                : profiles.map((p) => ({ value: p._id as string, label: p.name }))
            }
          />
        </Field>
        <Field label="Metric">
          <Select value={metric} onChange={setMetric} options={TARGET_METRICS} />
        </Field>
        <Field label="Per">
          <Select
            value={period}
            onChange={setPeriod}
            options={[
              { value: "daily", label: "Day" },
              { value: "monthly", label: "Month" },
            ]}
          />
        </Field>
        <Field label={isMoney ? "Target (USD)" : "Target"}>
          <input className="input" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label="Effective from" hint="Replaces the current target from this date.">
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <div className="md:col-span-2">
          <Field label="Note">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <div className="flex items-end md:col-span-4">
          <Button variant="primary" onClick={save} disabled={busy}>
            Set target
          </Button>
          <span className="ml-3 text-xs text-slate-500">New-sale targets and PM recurring targets are kept separate, so nothing is credited twice.</span>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="max-h-72 overflow-y-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>For</th>
              <th>Metric</th>
              <th className="text-right">Target</th>
              <th>Effective</th>
              <th>Set by</th>
              {isOwner && <th />}
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t._id} className={t.effectiveTo ? "text-slate-400" : ""}>
                <td>{t.userName ?? t.profileName}</td>
                <td>{label(t.metric)}</td>
                <td className="text-right font-medium">
                  {fmt(t.metric, t.value)} / {t.period === "daily" ? "day" : "month"}
                </td>
                <td>
                  {formatDay(t.effectiveFrom)} → {t.effectiveTo ? formatDay(t.effectiveTo) : "now"}
                </td>
                <td>{t.setByName}</td>
                {isOwner && (
                  <td className="text-right">
                    <OwnerDelete
                      what="this target"
                      label=""
                      askReason={false}
                      description={<>This removes the target. If it replaced an earlier one, the earlier target runs on again. Progress bars update straight away.</>}
                      onDelete={() => removeTarget({ targetId: t._id })}
                    />
                  </td>
                )}
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={isOwner ? 6 : 5} className="text-center text-slate-500">
                  No targets yet. Without one, the daily bid target defaults to 10.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
