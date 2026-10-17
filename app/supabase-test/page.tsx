
"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function SupabaseTestPage() {
  const [message, setMessage] = useState("");

  async function testConnection() {
    setMessage("Testing connection...");

    const supabase = createClient();

    const { error } = await supabase
      .from("users")
      .select("id")
      .limit(1);

    if (error) {
      setMessage("Connection test failed: " + error.message);
      return;
    }

    setMessage("Connected! Supabase responded successfully.");
  }

  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">TrustGO Supabase Test</h1>

      <button
        onClick={testConnection}
        className="mt-4 rounded bg-blue-600 px-4 py-2 text-white"
      >
        Test Connection
      </button>

      <p className="mt-4">{message}</p>
    </main>
  );
}

