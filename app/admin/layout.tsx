import { redirect } from "next/navigation";
import { ReactNode } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/response";
import AdminNavigation from "./AdminNavigation";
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
    <div className="min-h-screen bg-[#f5f9f7] text-[#183b38] md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
      <AdminNavigation />
      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-9 lg:py-8">{children}</main>
    </div>
  );
}
