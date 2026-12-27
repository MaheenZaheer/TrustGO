import Link from "next/link";
import { redirect } from "next/navigation";
import { ReactNode } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/response";
export const instant = false;
import { unstable_rethrow } from "next/navigation";


export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  await connection();
  try {
    await requireAdmin();
  } catch (error) {
    unstable_rethrow(error); // add this line first
    if (error instanceof ApiError && error.status === 403) {
      redirect("/login?error=unauthorized");
    }
    if (error instanceof ApiError && error.status === 401) {
      redirect("/login");
    }
    throw error;
  }

  return (
    <div className="min-h-screen bg-[#f7fbf9] text-[#183b38] md:flex">
      <aside className="flex w-full shrink-0 flex-col border-b border-[#dcece5] bg-white md:w-64 md:border-b-0 md:border-r">
        <div className="border-b border-[#dcece5] p-6">
          <Link href="/" className="text-2xl font-extrabold tracking-tight text-[#183b38]">
            Trust<span className="text-[#078879]">GO</span>
          </Link>
          <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-[#078879]">
            Enterprise Admin
          </p>
        </div>
        <nav aria-label="Admin navigation" className="flex flex-1 gap-1 overflow-x-auto p-4 md:flex-col md:space-y-1">
          <Link href="/admin" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Dashboard
          </Link>
          <Link href="/admin/users" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Manage Users
          </Link>
          <Link href="/admin/fare-config" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Fare Configuration
          </Link>
          <Link href="/admin/drivers" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Driver Review
          </Link>
          <Link href="/admin/rides" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Ride Records
          </Link>
          <Link href="/admin/safety" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Safety & SOS
          </Link>
          <Link href="/admin/audit" className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#315b55] transition hover:bg-[#e0f2eb] hover:text-[#078879]">
            Audit Log
          </Link>
        </nav>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-auto p-5 sm:p-8">{children}</main>
    </div>
  );
}