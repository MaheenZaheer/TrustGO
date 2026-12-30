"use client";

import { useEffect, useState } from "react";
import { PageHeading, PaginationControls } from "@/components/portal-ui";

type UserProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  is_active: boolean;
};

type UserResponse = {
  users: UserProfile[];
  currentAdminId: string;
};

const PAGE_SIZE = 12;

export default function ManageUsers() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [currentAdminId, setCurrentAdminId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [role, setRole] = useState("all");
  const [active, setActive] = useState("all");
  const [busyUserId, setBusyUserId] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [page, setPage] = useState(1);
  const visibleUsers = users.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;

    async function loadUsers() {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ q: debouncedSearch, role, active });
      try {
        const response = await fetch(`/api/admin/users?${params}`, {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          if (response.status === 401 || response.status === 403) {
            throw new Error(
              "Administrator access is required. If you signed into a passenger or driver account in another tab, sign back in with your admin account in a separate browser profile or Incognito window."
            );
          }
          throw new Error(result.error?.message ?? "Users could not be loaded.");
        }
        if (!cancelled) {
          const data = result.data as UserResponse;
          setUsers(data.users);
          setCurrentAdminId(data.currentAdminId);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : "Users could not be loaded."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadUsers();
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, role, active, refreshKey]);

  async function changeAccountStatus(profile: UserProfile) {
    setBusyUserId(profile.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/users/status", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: profile.id,
          isActive: !profile.is_active,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error?.message ?? "The account status could not be updated.");
      }
      setMessage(`Account ${profile.is_active ? "deactivated" : "activated"}.`);
      setRefreshKey((key) => key + 1);
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "The account status could not be updated."
      );
    } finally {
      setBusyUserId("");
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeading
        eyebrow="Accounts"
        title="Manage users"
        description="Search TrustGO accounts, review their roles, and manage account availability."
      />

      <section aria-label="User filters" className="tg-card mb-5 grid gap-3 p-4 sm:grid-cols-3">
        <label className="text-sm font-semibold text-[#1B554B]">
          Search name or email
          <input
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
            maxLength={100}
            className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal outline-none focus:border-[#1B554B]"
            placeholder="Search users"
          />
        </label>
        <label className="text-sm font-semibold text-[#1B554B]">
          Role
          <select
            value={role}
            onChange={(event) => {
              setPage(1);
              setRole(event.target.value);
            }}
            className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal outline-none focus:border-[#1B554B]"
          >
            <option value="all">All roles</option>
            <option value="passenger">Passenger</option>
            <option value="driver">Driver</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <label className="text-sm font-semibold text-[#1B554B]">
          Account status
          <select
            value={active}
            onChange={(event) => {
              setPage(1);
              setActive(event.target.value);
            }}
            className="mt-1 block w-full rounded-xl border border-[#D7E3E5] px-3 py-2 font-normal outline-none focus:border-[#1B554B]"
          >
            <option value="all">All statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
      </section>

      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 p-4 text-sm text-green-800">
          {message}
        </p>
      )}

      <div className="tg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50 text-sm text-gray-500">
                <th className="px-5 py-4 font-medium">Name</th>
                <th className="px-5 py-4 font-medium">Email</th>
                <th className="px-5 py-4 font-medium">Role</th>
                <th className="px-5 py-4 font-medium">Status</th>
                <th className="px-5 py-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-gray-500">
                    Loading users…
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-gray-500">
                    No matching users found.
                  </td>
                </tr>
              ) : (
                visibleUsers.map((profile) => {
                  const isSelf = profile.id === currentAdminId;
                  return (
                    <tr key={profile.id}>
                      <td className="px-5 py-4 font-medium text-gray-900">
                        {profile.full_name || "Name unavailable"}
                      </td>
                      <td className="px-5 py-4 text-gray-600">{profile.email || "—"}</td>
                      <td className="px-5 py-4 capitalize text-gray-600">{profile.role}</td>
                      <td className="px-5 py-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-medium ${
                            profile.is_active
                              ? "bg-green-50 text-green-700"
                              : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          {profile.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-right">
                        {isSelf ? (
                          <span className="text-xs text-gray-400">Current admin</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void changeAccountStatus(profile)}
                            disabled={busyUserId === profile.id}
                            className="tg-button-secondary px-3 py-2 text-sm disabled:opacity-50"
                          >
                            {busyUserId === profile.id
                              ? "Saving…"
                              : profile.is_active
                                ? "Deactivate"
                                : "Activate"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      <PaginationControls
        page={page}
        pageSize={PAGE_SIZE}
        total={users.length}
        onPageChange={setPage}
      />
      <p className="mt-3 text-xs text-gray-500">
        Only account status can be changed here. Roles and credentials are not exposed.
      </p>
    </div>
  );
}
