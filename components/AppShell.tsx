"use client";

import { LogOut, Menu, Repeat } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ROLE_LABELS } from "@/convex/lib/permissions";
import { NAV } from "@/lib/nav";
import { useMe, useSession } from "@/lib/session";
import { AlertsBell } from "./AlertsBell";
import { Avatar, cn } from "./ui";

export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe();
  const { can, signOut } = useSession();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const sections = NAV.map((s) => ({
    ...s,
    items: s.items.filter((i) => (!i.cap || can(i.cap)) && (!i.roles || i.roles.some((r) => me?.roles.includes(r)))),
  })).filter((s) => s.items.length > 0);

  // Highlight the most specific match, so /finance/transactions doesn't
  // also light up /finance.
  const activeHref = sections
    .flatMap((s) => s.items.map((i) => i.href))
    .filter((href) => pathname === href || pathname.startsWith(href + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === activeHref;

  const sidebar = (
    <nav className="flex h-full flex-col bg-gradient-to-b from-brand-900 to-brand-950 text-brand-100">
      <div className="flex items-center gap-3 px-5 py-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-lg font-black text-white">
          U
        </span>
        <div>
          <div className="font-bold leading-tight text-white">Upwork CRM</div>
          <div className="text-[11px] text-brand-200/80">Agency Portal</div>
        </div>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {sections.map((section) => (
          <div key={section.title}>
            <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-brand-200/50">
              {section.title}
            </div>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition",
                        active
                          ? "bg-brand-600 font-semibold text-white shadow"
                          : "text-brand-100/85 hover:bg-white/10 hover:text-white",
                      )}
                    >
                      <Icon size={16} className="shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10 px-5 py-3 text-[10px] text-brand-200/50">
        Demo environment · fictional data
      </div>
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 lg:px-8">
          <button
            type="button"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={20} />
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-3">
            <AlertsBell />
            <Avatar name={me.name} />
            <div className="hidden text-right sm:block">
              <div className="text-sm font-semibold leading-tight text-slate-800">{me.name}</div>
              <div className="text-xs text-slate-500">
                {me.roles.map((r) => ROLE_LABELS[r]).join(" · ")}
              </div>
            </div>
            <button
              type="button"
              onClick={signOut}
              title="Switch user"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <Repeat size={14} />
              <span className="hidden sm:inline">Switch user</span>
            </button>
            <button
              type="button"
              onClick={signOut}
              title="Sign out"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              aria-label="Sign out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
