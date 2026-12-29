"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { PortalIcon, type PortalIconName } from "@/components/portal-ui";
import { createClient } from "@/lib/supabase/client";

const LINKS = [
  { href: "/admin", label: "Overview", icon: "overview" },
  { href: "/admin/users", label: "Users", icon: "users" },
  { href: "/admin/drivers", label: "Driver review", icon: "review" },
  { href: "/admin/rides", label: "Ride records", icon: "receipt" },
  { href: "/admin/fare-config", label: "Fare settings", icon: "settings" },
  { href: "/admin/safety", label: "Safety & SOS", icon: "shield" },
  { href: "/admin/audit", label: "Audit history", icon: "audit" },
];

export default function AdminNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.replace("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <aside className="tg-admin-nav sticky top-0 z-30 border-b border-white/10 bg-[#0B1220] text-white shadow-xl md:flex md:h-screen md:flex-col md:border-b-0 md:border-r md:border-white/10">
      <div className="flex min-h-16 items-center justify-between gap-4 border-b border-white/10 px-4 py-3 md:block md:px-6 md:py-6">
        <Link
          href="/admin"
          className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-xs font-black tracking-tight text-slate-950 shadow-md shadow-emerald-500/20">
            TG
          </span>
          <span>
            <span className="block text-lg font-extrabold tracking-tight text-white">
              Trust<span className="text-emerald-400">GO</span>
            </span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400 md:block">
              Command Console
            </span>
          </span>
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-300 md:mt-4">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Admin
        </span>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex gap-1 overflow-x-auto px-2 py-2.5 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:px-3 md:py-5"
      >
        {LINKS.map((item) => {
          const isCurrent =
            pathname === item.href ||
            (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isCurrent ? "page" : undefined}
              className={`group inline-flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 md:w-full ${
                isCurrent
                  ? "bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                  isCurrent
                    ? "bg-slate-950/15 text-slate-950"
                    : "bg-white/8 text-slate-400 group-hover:text-white"
                }`}
              >
                <PortalIcon
                  name={item.icon as PortalIconName}
                  className="h-[17px] w-[17px]"
                />
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="hidden border-t border-white/10 p-4 md:block">
        <button
          type="button"
          onClick={() => void handleLogout()}
          disabled={signingOut}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
        >
          <PortalIcon name="logout" className="h-4 w-4" />
          {signingOut ? "Signing out..." : "Log out"}
        </button>
        <p className="mt-3 text-center text-[11px] text-slate-500">
          TrustGO safety &amp; ops console
        </p>
      </div>
    </aside>
  );
}
