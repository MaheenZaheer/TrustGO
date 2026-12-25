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
    <div className="flex min-h-screen bg-gray-50">
      <aside className="flex w-64 shrink-0 flex-col border-r border-gray-200 bg-white">
        <div className="border-b border-gray-200 p-6">
          <h2 className="text-2xl font-bold text-[#0D7A66]">TrustGO Admin</h2>
        </div>
        <nav aria-label="Admin navigation" className="flex-1 space-y-2 p-4">
          <Link href="/admin" className="block rounded-lg px-4 py-2 font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900">
            Dashboard
          </Link>
          <Link href="/admin/users" className="block rounded-lg px-4 py-2 font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900">
            Manage Users
          </Link>
          <Link href="/admin/drivers" className="block rounded-lg px-4 py-2 font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900">
            Driver Review
          </Link>
          <Link href="/admin/rides" className="block rounded-lg px-4 py-2 font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900">
            Ride Records
          </Link>
        </nav>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-auto p-5 sm:p-8">{children}</main>
    </div>
  );
}