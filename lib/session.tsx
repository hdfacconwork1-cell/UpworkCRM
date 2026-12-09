"use client";

import { ConvexError } from "convex/values";
import {
  useMutation,
  useQueries,
  useQuery,
} from "convex/react";
import {
  getFunctionName,
  makeFunctionReference,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/convex/_generated/api";
import type { Capability } from "@/convex/lib/permissions";

const STORAGE_KEY = "upwork-crm.session";

type Me = NonNullable<FunctionReturnType<typeof api.auth.me>>;

type SessionState = {
  /** undefined while reading storage, null when signed out */
  token: string | null | undefined;
  me: Me | null | undefined;
  setToken: (token: string | null) => void;
  signOut: () => Promise<void>;
  can: (cap: Capability) => boolean;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setTokenState(window.localStorage.getItem(STORAGE_KEY));
  }, []);

  const setToken = useCallback((next: string | null) => {
    if (next) window.localStorage.setItem(STORAGE_KEY, next);
    else window.localStorage.removeItem(STORAGE_KEY);
    setTokenState(next);
  }, []);

  const me = useQuery(api.auth.me, token ? { sessionToken: token } : "skip");
  const signOutMutation = useMutation(api.auth.signOut);

  // Expired, revoked or suspended: forget the token and show sign-in.
  useEffect(() => {
    if (token && me === null) setToken(null);
  }, [token, me, setToken]);

  const signOut = useCallback(async () => {
    if (token) await signOutMutation({ sessionToken: token }).catch(() => {});
    setToken(null);
  }, [token, signOutMutation, setToken]);

  const value = useMemo<SessionState>(() => {
    const caps = new Set(me?.capabilities ?? []);
    return {
      token,
      me: token === null ? null : me,
      setToken,
      signOut,
      can: (cap) => caps.has(cap),
    };
  }, [token, me, setToken, signOut]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}

/** The signed-in user. Only use below the auth gate. */
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error("useMe used while signed out");
  return me;
}

type SessionArgs<F extends FunctionReference<any>> = Omit<
  FunctionArgs<F>,
  "sessionToken"
>;

/** useQuery that adds the session token automatically. */
export function useApiQuery<F extends FunctionReference<"query">>(
  fn: F,
  args: SessionArgs<F> | "skip",
): FunctionReturnType<F> | undefined {
  const { token } = useSession();
  return useQuery(
    fn,
    (args === "skip" || !token ? "skip" : { ...args, sessionToken: token }) as any,
  );
}

/**
 * Like useApiQuery for a single record's page: returns null instead of
 * throwing when the record no longer exists (e.g. the Owner just deleted it),
 * so the page can step away cleanly. Other errors still throw.
 */
export function useApiQueryOrGone<F extends FunctionReference<"query">>(
  fn: F,
  args: SessionArgs<F> | "skip",
): FunctionReturnType<F> | undefined | null {
  const { token } = useSession();
  const key = args === "skip" || !token ? null : JSON.stringify(args);
  // `api.x.y` is a fresh proxy on every render, so memoise on the function's
  // name (as Convex's own useQuery does); otherwise the subscription is rebuilt
  // each render and React loops ("Too many re-renders").
  const name = getFunctionName(fn);
  const queries = useMemo(
    (): Parameters<typeof useQueries>[0] =>
      key === null ? {} : { q: { query: makeFunctionReference<"query">(name), args: { ...JSON.parse(key), sessionToken: token } } },
    [name, key, token],
  );
  const result = (useQueries(queries) as Record<string, unknown>).q;
  if (result instanceof Error) {
    if (isGoneError(result)) return null;
    throw result;
  }
  return result as FunctionReturnType<F> | undefined;
}

export function isGoneError(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "string" && /not found/i.test(error.data);
}

/** A refusal by role, as opposed to a validation message. */
export function isPermissionError(error: unknown) {
  if (!(error instanceof ConvexError) || typeof error.data !== "string") return false;
  return /permission|^Only (an?|the) /i.test(error.data);
}

/** Logs a refused action or blocked page to the audit trail (best effort). */
export function useReportDenied() {
  const { token } = useSession();
  const report = useMutation(api.security.reportDenied);
  return useCallback(
    (where: string) => {
      if (token) report({ sessionToken: token, where }).catch(() => {});
    },
    [report, token],
  );
}

/** useMutation that adds the session token automatically. */
export function useApiMutation<F extends FunctionReference<"mutation">>(fn: F) {
  const { token } = useSession();
  const mutate = useMutation(fn);
  const reportDenied = useReportDenied();
  return useCallback(
    (args: SessionArgs<F>): Promise<FunctionReturnType<F>> =>
      mutate({ ...args, sessionToken: token ?? "" } as any).catch((error: unknown) => {
        if (isPermissionError(error)) reportDenied(getFunctionName(fn));
        throw error;
      }),
    [mutate, token, fn, reportDenied],
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    return typeof error.data === "string" ? error.data : "Something went wrong.";
  }
  return "Something went wrong. Please try again.";
}

/** The Business Owner has full control: locks step aside and Owner-only actions appear. */
export function useIsOwner(): boolean {
  const { me } = useSession();
  return Boolean(me?.roles.includes("owner"));
}
