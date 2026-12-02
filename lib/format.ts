// Money is stored as integer cents (USD). Date-only values are stored as UTC
// midnight and always formatted in UTC so they never shift a day.

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

export function money(cents: number | undefined | null, opts: { exact?: boolean } = {}) {
  if (cents === undefined || cents === null) return "—";
  const dollars = cents / 100;
  return opts.exact || !Number.isInteger(dollars) ? usd2.format(dollars) : usd0.format(dollars);
}

/** "1,500.50" → 150050. Empty → undefined. NaN → null (invalid). */
export function parseMoney(input: string): number | undefined | null {
  const clean = input.replace(/[$,\s]/g, "");
  if (!clean) return undefined;
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export function centsToInput(cents: number | undefined) {
  return cents === undefined ? "" : String(cents / 100);
}

/** Integer input: "" → undefined, invalid → null. */
export function parseCount(input: string): number | undefined | null {
  const clean = input.trim();
  if (!clean) return undefined;
  return /^\d+$/.test(clean) ? Number(clean) : null;
}

export function dayToMs(iso: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function msToDay(ms: number | undefined | null): string {
  if (!ms) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatDay(ms: number | undefined | null) {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Today's calendar date for the user, as YYYY-MM-DD. */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function percent(ratio: number) {
  return `${(ratio * 100).toFixed(1)}%`;
}

export type RangeKey =
  | "all"
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "this_year"
  | "custom";

export const RANGE_LABELS: Record<RangeKey, string> = {
  all: "All dates",
  today: "Today",
  yesterday: "Yesterday",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  this_quarter: "This quarter",
  this_year: "This year",
  custom: "Custom range",
};

/** Inclusive day range (UTC-midnight ms) for a preset, using the user's calendar. Weeks start Monday. */
export function rangeFor(
  key: RangeKey,
  custom?: { from: string; to: string },
): { from?: number; to?: number } {
  const now = new Date();
  const day = (y: number, m: number, d: number) => Date.UTC(y, m, d);
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const dow = (now.getDay() + 6) % 7; // Monday = 0
  switch (key) {
    case "all":
      return {};
    case "today":
      return { from: day(y, m, d), to: day(y, m, d) };
    case "yesterday":
      return { from: day(y, m, d - 1), to: day(y, m, d - 1) };
    case "this_week":
      return { from: day(y, m, d - dow), to: day(y, m, d - dow + 6) };
    case "last_week":
      return { from: day(y, m, d - dow - 7), to: day(y, m, d - dow - 1) };
    case "this_month":
      return { from: day(y, m, 1), to: day(y, m + 1, 0) };
    case "last_month":
      return { from: day(y, m - 1, 1), to: day(y, m, 0) };
    case "this_quarter": {
      const q = Math.floor(m / 3) * 3;
      return { from: day(y, q, 1), to: day(y, q + 3, 0) };
    }
    case "this_year":
      return { from: day(y, 0, 1), to: day(y, 11, 31) };
    case "custom":
      return { from: custom?.from ? dayToMs(custom.from) : undefined, to: custom?.to ? dayToMs(custom.to) : undefined };
  }
}

export function downloadCsv(filename: string, rows: (string | number | undefined | null)[][]) {
  const escape = (v: string | number | undefined | null) => {
    const s = v === undefined || v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
