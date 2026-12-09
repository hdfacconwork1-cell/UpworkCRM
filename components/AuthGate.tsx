"use client";

import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, Delete, Lock } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ROLE_LABELS, type Role } from "@/convex/lib/permissions";
import { errorMessage, useSession } from "@/lib/session";
import { Avatar, Button, ErrorText, Field, Loading } from "./ui";

const PIN_LENGTH = 6;

type Roster = FunctionReturnType<typeof api.auth.loginRoster>;

// The sign-in list is public (names and roles only), so the last one seen is
// kept on the device and shown at once; the live list replaces it on arrival.
const ROSTER_KEY = `upworkcrm.roster:${process.env.NEXT_PUBLIC_CONVEX_URL ?? ""}`;

function readCachedRoster(): Roster | null {
  try {
    const raw = window.localStorage.getItem(ROSTER_KEY);
    return raw ? (JSON.parse(raw) as Roster) : null;
  } catch {
    return null;
  }
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { token, me } = useSession();
  // A saved session needs only the session lookup; the sign-in data (one
  // round trip: setup state + roster) is fetched only when signed out.
  const signedOut = token === null || (Boolean(token) && me === null);
  const screen = useQuery(api.auth.signInScreen, signedOut ? {} : "skip");
  const [cached, setCached] = useState<Roster | null>(null);

  useEffect(() => setCached(readCachedRoster()), []);
  useEffect(() => {
    if (!screen) return;
    try {
      window.localStorage.setItem(ROSTER_KEY, JSON.stringify(screen.roster));
    } catch {
      // Storage full or blocked: the live list still works.
    }
  }, [screen]);

  if (token === undefined || (token && me === undefined)) {
    return (
      <Frame>
        <Loading />
      </Frame>
    );
  }
  if (me) return <>{children}</>;
  if (screen?.needsSetup) return <SetupOwner />;
  return <SignIn roster={screen?.roster ?? cached ?? undefined} />;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-brand-950 via-brand-900 to-brand-800 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3 text-white">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-xl font-black">
            U
          </span>
          <div>
            <div className="text-lg font-bold leading-tight">Upwork CRM</div>
            <div className="text-xs text-brand-200">Agency Portal</div>
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl bg-white shadow-2xl">{children}</div>
        <p className="mt-4 text-center text-xs text-brand-200/70">
          Demo environment — use fictional data only.
        </p>
      </div>
    </div>
  );
}

function PinPad({
  value,
  onChange,
  onSubmit,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: (v: string) => void;
  disabled?: boolean;
}) {
  const press = (digit: string) => {
    if (disabled || value.length >= PIN_LENGTH) return;
    const next = value + digit;
    onChange(next);
    if (next.length === PIN_LENGTH) onSubmit?.(next);
  };
  return (
    <div
      className="space-y-4 outline-none"
      tabIndex={0}
      autoFocus
      onKeyDown={(e) => {
        if (/^\d$/.test(e.key)) press(e.key);
        else if (e.key === "Backspace") onChange(value.slice(0, -1));
      }}
    >
      <div className="flex justify-center gap-2.5">
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span
            key={i}
            className={`h-3.5 w-3.5 rounded-full border-2 ${
              i < value.length ? "border-brand-700 bg-brand-700" : "border-slate-300"
            }`}
          />
        ))}
      </div>
      <div className="mx-auto grid max-w-[260px] grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <PadKey key={d} onClick={() => press(d)} disabled={disabled}>
            {d}
          </PadKey>
        ))}
        <span />
        <PadKey onClick={() => press("0")} disabled={disabled}>
          0
        </PadKey>
        <PadKey
          onClick={() => onChange(value.slice(0, -1))}
          disabled={disabled}
          label="Delete"
        >
          <Delete size={20} />
        </PadKey>
      </div>
    </div>
  );
}

function PadKey({
  children,
  onClick,
  disabled,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-14 items-center justify-center rounded-xl bg-slate-100 text-xl font-semibold text-slate-800 transition hover:bg-brand-100 active:scale-95 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function SignIn({ roster }: { roster: Roster | undefined }) {
  const signIn = useMutation(api.auth.signIn);
  const { setToken } = useSession();
  const [userId, setUserId] = useState<Id<"users"> | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const selected = roster?.find((u) => u._id === userId);

  const submit = async (value: string) => {
    if (!userId) return;
    setBusy(true);
    setError("");
    try {
      const result = await signIn({ userId, pin: value, device: deviceLabel() });
      if (result.ok) setToken(result.token);
      else {
        setError(result.error);
        setPin("");
      }
    } catch (e) {
      setError(errorMessage(e));
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  if (roster === undefined) {
    return (
      <Frame>
        <Loading />
      </Frame>
    );
  }

  if (!selected) {
    return (
      <Frame>
        <div className="border-b border-slate-100 px-6 py-5">
          <h1 className="text-lg font-bold text-brand-950">Who's signing in?</h1>
          <p className="text-sm text-slate-500">Choose your name, then enter your PIN.</p>
        </div>
        <ul className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto">
          {roster.map((u) => (
            <li key={u._id}>
              <button
                type="button"
                onClick={() => {
                  setUserId(u._id);
                  setPin("");
                  setError("");
                }}
                className="flex w-full items-center gap-3 px-6 py-3 text-left hover:bg-brand-50"
              >
                <Avatar name={u.name} />
                <span className="min-w-0">
                  <span className="block font-medium text-slate-800">{u.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {u.roles.map((r) => ROLE_LABELS[r as Role]).join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {roster.length === 0 && (
            <li className="px-6 py-8 text-center text-sm text-slate-500">
              No one has a PIN yet.
            </li>
          )}
        </ul>
      </Frame>
    );
  }

  return (
    <Frame>
      <div className="flex items-center gap-3 border-b border-slate-100 px-6 py-4">
        <button
          type="button"
          onClick={() => setUserId(null)}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </button>
        <Avatar name={selected.name} />
        <div>
          <div className="font-semibold text-slate-800">{selected.name}</div>
          <div className="text-xs text-slate-500">
            {selected.roles.map((r) => ROLE_LABELS[r as Role]).join(" · ")}
          </div>
        </div>
      </div>
      <div className="space-y-4 px-6 py-6">
        <p className="flex items-center justify-center gap-1.5 text-sm text-slate-500">
          <Lock size={14} /> Enter your 6-digit PIN
        </p>
        <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy} />
        <ErrorText>{error}</ErrorText>
      </div>
    </Frame>
  );
}

function SetupOwner() {
  const setupOwner = useMutation(api.auth.setupOwner);
  const { setToken } = useSession();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [step, setStep] = useState<"name" | "pin" | "confirm">("name");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const finish = async (confirmed: string) => {
    if (confirmed !== pin) {
      setError("PINs don't match. Start again.");
      setPin("");
      setConfirm("");
      setStep("pin");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { token } = await setupOwner({ name, pin });
      setToken(token);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Frame>
      <div className="border-b border-slate-100 px-6 py-5">
        <h1 className="text-lg font-bold text-brand-950">Set up the Owner account</h1>
        <p className="text-sm text-slate-500">
          First run. The Owner can then add the team and set their PINs.
        </p>
      </div>
      <div className="space-y-4 px-6 py-6">
        {step === "name" && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) setStep("pin");
            }}
          >
            <Field label="Your name" required>
              <input
                className="input"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Agency Owner"
              />
            </Field>
            <Button variant="primary" type="submit" className="w-full" disabled={!name.trim()}>
              Continue
            </Button>
          </form>
        )}
        {step === "pin" && (
          <>
            <p className="text-center text-sm text-slate-500">Choose a 6-digit PIN</p>
            <PinPad
              key="pin"
              value={pin}
              onChange={setPin}
              onSubmit={() => {
                setError("");
                setStep("confirm");
              }}
            />
          </>
        )}
        {step === "confirm" && (
          <>
            <p className="text-center text-sm text-slate-500">Enter the PIN again</p>
            <PinPad
              key="confirm"
              value={confirm}
              onChange={setConfirm}
              onSubmit={finish}
              disabled={busy}
            />
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
    </Frame>
  );
}

// Coarse "Chrome on macOS" label for the session list. No fingerprinting.
function deviceLabel() {
  if (typeof navigator === "undefined") return undefined;
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "unknown OS";
  return `${browser} on ${os}`;
}
