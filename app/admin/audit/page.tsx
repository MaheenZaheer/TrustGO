"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeading, PaginationControls } from "@/components/portal-ui";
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

const PAGE_SIZE = 15;

export default function AdminAuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return logs;
    return logs.filter((log) =>
      [log.adminName, log.action, log.target_type, log.target_id].some((v) =>
        v.toLocaleLowerCase().includes(query)
      )
    );
  }, [logs, search]);

  const visibleLogs = filteredLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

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
      <PageHeading
        eyebrow="Accountability"
        title="Admin audit history"
        description="Traceable records of administrative verification, account, and safety actions."
      />

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}

      <section aria-label="Audit log filter" className="tg-card p-4">
        <label className="block text-sm font-semibold text-[#315b55]">
          Filter by admin, action, or target ID
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
            maxLength={100}
            placeholder="e.g. driver_decision, approve, ride..."
            className="mt-1 block w-full rounded-xl border border-[#d7e6df] px-3 py-2 text-sm font-normal outline-none focus:border-[#078879]"
          />
        </label>
      </section>

      <div className="tg-card overflow-hidden">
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
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#607a75]">
                    No matching administrative actions recorded.
                  </td>
                </tr>
              ) : (
                visibleLogs.map((log) => (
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
        <PaginationControls
          page={page}
          pageSize={PAGE_SIZE}
          total={filteredLogs.length}
          onPageChange={setPage}
        />
      </div>
    </div>
  );
}
