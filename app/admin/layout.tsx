import { redirect, unstable_rethrow } from "next/navigation";
import { ReactNode, Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/response";
import AdminNavigation from "./AdminNavigation";

async function AdminGuard({ children }: { children: ReactNode }) {
  await connection();
  try {
    await requireAdmin();
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ApiError && error.status === 403) {
      redirect("/login?error=unauthorized");
    }
    if (error instanceof ApiError && error.status === 401) {
      redirect("/login");
    }
    throw error;
  }

  return <>{children}</>;
}

export default function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#F3F5F8] text-slate-900 md:grid md:grid-cols-[16.5rem_minmax(0,1fr)]">
      <AdminNavigation />
      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <Suspense
          fallback={
            <div className="tg-card p-6 text-sm text-slate-600">
              Verifying administrator session...
            </div>
          }
        >
          <AdminGuard>{children}</AdminGuard>
        </Suspense>
      </main>
    </div>
  );
}
