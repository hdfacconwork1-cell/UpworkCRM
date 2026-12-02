// Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF) for Upwork exports.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** "$1,234.56", "-12.00", "(12.00)" → signed cents. */
export function parseAmount(input: string | undefined): number | undefined {
  if (!input) return undefined;
  let s = input.trim();
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$,\s]|USD/gi, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined;
  const cents = Math.round(Number(s) * 100);
  return negative ? -cents : cents;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Upwork dates ("Nov 22, 2026", "2026-11-22", "11/22/2026") → UTC midnight. */
export function parseDate(input: string | undefined): number | undefined {
  if (!input) return undefined;
  const s = input.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return Date.UTC(+m[3]!, +m[1]! - 1, +m[2]!);
  m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/);
  if (m) {
    const month = MONTHS.indexOf(m[1]!.toLowerCase());
    if (month >= 0) return Date.UTC(+m[3]!, month, +m[2]!);
  }
  return undefined;
}

const COLUMNS = {
  date: ["date", "transaction date"],
  ref: ["ref id", "reference id", "transaction id", "ref", "id"],
  type: ["type", "transaction type"],
  description: ["description", "memo", "details"],
  client: ["client", "team", "account name"],
  amount: ["amount", "amount $", "amount (usd)", "net amount"],
  currency: ["currency"],
} as const;

export type ParsedRow = {
  line: number;
  raw: Record<string, string>;
  sourceRef?: string;
  date?: number;
  upworkType?: string;
  description?: string;
  amountCents?: number;
  currency?: string;
  problem?: string;
};

/** Maps an Upwork transaction-history export by header name. */
export function mapUpworkCsv(text: string): { rows: ParsedRow[]; missing: string[] } {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], missing: ["header row"] };
  const header = table[0]!.map((h) => h.trim().toLowerCase());
  const col = (names: readonly string[]) => header.findIndex((h) => names.includes(h));
  const idx = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, col(names)])) as Record<keyof typeof COLUMNS, number>;
  const missing = (["date", "amount"] as const).filter((k) => idx[k] < 0);
  const rows = table.slice(1).map((cells, i) => {
    const get = (k: keyof typeof COLUMNS) => (idx[k] >= 0 ? cells[idx[k]]?.trim() || undefined : undefined);
    const raw = Object.fromEntries(table[0]!.map((h, j) => [h.trim() || `col${j + 1}`, cells[j] ?? ""]));
    const date = parseDate(get("date"));
    const amountCents = parseAmount(get("amount"));
    const description = [get("description"), get("client")].filter(Boolean).join(" — ") || undefined;
    return {
      line: i + 2,
      raw,
      sourceRef: get("ref"),
      date,
      upworkType: get("type"),
      description,
      amountCents,
      currency: get("currency") ?? "USD",
      problem: date === undefined ? "Unreadable date." : amountCents === undefined ? "Unreadable amount." : undefined,
    };
  });
  return { rows, missing };
}

export async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const CSV_TEMPLATE =
  'Date,Ref ID,Type,Description,Client,Amount,Currency\n"Nov 22, 2026",1234567890,Fixed Price,"Milestone 1: Video batch",Jack Miller,400.00,USD\n"Nov 22, 2026",1234567891,Service Fee,"Service fee for milestone 1",Jack Miller,-40.00,USD\n"Nov 25, 2026",1234567892,Connects,"80 Connects",,-12.00,USD\n';
