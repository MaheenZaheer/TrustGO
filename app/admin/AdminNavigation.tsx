"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/admin", label: "Overview", mark: "OV" },
  { href: "/admin/users", label: "Users", mark: "US" },
  { href: "/admin/drivers", label: "Driver review", mark: "DR" },
  { href: "/admin/rides", label: "Ride records", mark: "RI" },
  { href: "/admin/fare-config", label: "Fare settings", mark: "FA" },
  { href: "/admin/safety", label: "Safety & SOS", mark: "SA" },
  { href: "/admin/audit", label: "Audit history", mark: "AU" },
];

export default function AdminNavigation() {
  const pathname = usePathname();

  return (
    <aside className="tg-admin-nav sticky top-0 z-30 border-b border-[#dce9e4] bg-white/95 backdrop-blur md:h-screen md:border-b-0 md:border-r">
      <div className="flex min-h-16 items-center justify-between gap-4 border-b border-[#edf2ef] px-4 py-3 md:block md:px-6 md:py-7">
        <Link href="/admin" className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#087f70] text-xs font-bold tracking-tight text-white shadow-sm">
            TG
          </span>
          <span>
            <span className="block text-lg font-bold tracking-tight text-[#163b36]">
              Trust<span className="text-[#078879]">GO</span>
            </span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-[0.14em] text-[#71877f] md:block">
              Operations console
            </span>
          </span>
        </Link>
        <span className="rounded-full border border-[#dce9e4] bg-[#f5f9f7] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#52716c]">
          Admin
        </span>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex gap-1 overflow-x-auto px-2 py-2 md:flex-col md:overflow-visible md:px-3 md:py-5"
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
              className={`group inline-flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#078879] focus-visible:ring-offset-2 md:w-full ${
                isCurrent
                  ? "bg-[#e7f4ef] text-[#087f70]"
                  : "text-[#607a75] hover:bg-[#f4f8f6] hover:text-[#183b38]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-7 items-center justify-center rounded-lg text-[9px] font-bold tracking-wide ${
                  isCurrent
                    ? "bg-white text-[#087f70] shadow-sm"
                    : "bg-[#f3f7f5] text-[#82958e] group-hover:text-[#315b55]"
                }`}
              >
                {item.mark}
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="hidden border-t border-[#edf2ef] p-5 text-xs leading-5 text-[#81938c] md:block">
        TrustGO platform management
      </div>
    </aside>
  );
}
