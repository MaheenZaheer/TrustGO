"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PortalIcon, type PortalIconName } from "@/components/portal-ui";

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

  return (
    <aside className="tg-admin-nav sticky top-0 z-30 border-b border-white/10 bg-[#123F37] text-white shadow-xl md:flex md:h-screen md:flex-col md:border-b-0 md:border-r md:border-white/10">
      <div className="flex min-h-16 items-center justify-between gap-4 border-b border-white/10 px-4 py-3 md:block md:px-6 md:py-7">
        <Link href="/admin" className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#24B491] text-xs font-bold tracking-tight text-[#010202] shadow-sm">
            TG
          </span>
          <span>
            <span className="block text-lg font-bold tracking-tight text-white">
              Trust<span className="text-[#24B491]">GO</span>
            </span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55 md:block">
              Operations console
            </span>
          </span>
        </Link>
        <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/80">
          Admin
        </span>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex gap-1 overflow-x-auto px-2 py-2 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:px-3 md:py-5"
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
              className={`group inline-flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B554B] focus-visible:ring-offset-2 md:w-full ${
                isCurrent
                  ? "bg-[#24B491] text-[#010202] shadow-lg shadow-black/10"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-lg text-[9px] font-bold tracking-wide ${
                  isCurrent
                    ? "bg-white/85 text-[#123F37] shadow-sm"
                    : "bg-white/10 text-white/50 group-hover:text-white"
                }`}
              >
                <PortalIcon name={item.icon as PortalIconName} className="h-[17px] w-[17px]" />
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="hidden border-t border-white/10 p-5 text-xs leading-5 text-white/45 md:block">
        TrustGO platform management
      </div>
    </aside>
  );
}
