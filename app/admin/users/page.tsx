"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/clients"; // Adjust to client.ts if needed

// Defining the shape of our user data
type UserProfile = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  role: string;
  created_at: string;
};

export default function ManageUsers() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchUsers() {
      // TODO: Replace this mock data with actual Supabase fetching
      // const supabase = createClient();
      // const { data, error } = await supabase.from('profiles').select('*');
      // if (data) setUsers(data);
      
      // Temporary Mock Data for UI testing
      const mockUsers = [
        {
          id: "1",
          full_name: "Sarah Jenkins",
          email: "sarah.j@example.com",
          phone: "+1 234 567 8900",
          role: "passenger",
          created_at: "2026-10-31T10:00:00Z",
        },
        {
          id: "2",
          full_name: "Aisha Khan",
          email: "akhan@example.com",
          phone: "+1 987 654 3210",
          role: "driver",
          created_at: "2026-10-30T14:30:00Z",
        },
      ];
      
      setUsers(mockUsers);
      setLoading(false);
    }

    fetchUsers();
  }, []);

  return (
    <div className="max-w-6xl mx-auto">
      <header className="mb-8 flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Manage Users</h1>
          <p className="text-gray-500 mt-1">View and manage passenger and driver accounts.</p>
        </div>
        <button className="bg-[#0D7A66] text-white px-4 py-2 rounded-lg font-medium hover:bg-[#0a6152] transition-colors">
          Export Data
        </button>
      </header>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/50 border-b border-gray-100 text-sm text-gray-500">
                <th className="px-6 py-4 font-medium">Name</th>
                <th className="px-6 py-4 font-medium">Email</th>
                <th className="px-6 py-4 font-medium">Phone</th>
                <th className="px-6 py-4 font-medium">Role</th>
                <th className="px-6 py-4 font-medium">Joined Date</th>
                <th className="px-6 py-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-gray-500">
                    Loading users...
                  </td>
                </tr>
              ) : (
                users.map((user) => (
                  <tr key={user.id} className="hover:bg-gray-50/50 transition-colors">
                    <td className="px-6 py-4 font-medium text-gray-900">{user.full_name}</td>
                    <td className="px-6 py-4 text-gray-500">{user.email}</td>
                    <td className="px-6 py-4 text-gray-500">{user.phone}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium capitalize ${
                        user.role === 'driver' 
                          ? 'bg-blue-50 text-blue-700' 
                          : 'bg-green-50 text-green-700'
                      }`}>
                        {user.role}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-gray-500">
                      {new Date(user.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button className="text-[#0D7A66] hover:underline text-sm font-medium">
                        View
                      </button>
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