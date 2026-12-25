"use client";

import { useEffect, useState } from "react";
import { readApiResponse } from "@/lib/api/client";

type AuditLog = {
  id: string;
  admin_id: string;
  adminName: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: string;
};

export default function AdminAuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadLogs() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/admin/audit", { cache: "no-store" });
        const data = await readApiResponse<{ logs: AuditLog[] }>(response);
        if (!cancelled) setLogs(data.logs);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Audit logs could not be loaded."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadLogs();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-3xl font-extrabold text-[#183b38]">
          Admin Audit Log
        </h1>
        <p className="mt-1 text-sm text-[#607a75]">
          Traceable history of administrative verification, account, and safety actions.
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#dcece5] bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#e3eee9] bg-[#f7fbf9] text-xs uppercase text-[#607a75]">
                <th className="px-5 py-3.5 font-semibold">Time</th>
                <th className="px-5 py-3.5 font-semibold">Admin</th>
                <th className="px-5 py-3.5 font-semibold">Action</th>
                <th className="px-5 py-3.5 font-semibold">Target</th>
                <th className="px-5 py-3.5 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef5f2]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#607a75]">
                    Loading audit logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#607a75]">
                    No administrative actions recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3.5 text-xs text-[#607a75]">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-[#183b38]">
                      {log.adminName}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#078879]">
                      {log.action}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-[#52716c]">
                      {log.target_type}: {log.target_id}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#607a75]">
                      {Object.keys(log.details ?? {}).length > 0
                        ? JSON.stringify(log.details)
                        : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
