"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      setSuccess("Your password has been updated. Redirecting you to login...");
      window.setTimeout(() => router.replace("/login"), 1200);
    } catch {
      setError("Something went wrong. Please open the reset link from your email and try again.");
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "mt-2 w-full rounded-xl border border-[#d7e6df] bg-white px-4 py-3 text-[#183b38] placeholder:text-[#91a7a0] outline-none transition focus:border-[#078879] focus:ring-4 focus:ring-[#078879]/10";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7fbf9] px-4 py-10 text-[#183b38]">
      <section className="w-full max-w-md rounded-[2rem] border border-white bg-white p-7 shadow-2xl shadow-[#164f44]/10 sm:p-10">
        <Link href="/login" className="text-sm font-semibold text-[#52716c] hover:text-[#078879]">← Back to login</Link>
        <div className="mt-8 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e0f4ed] text-3xl">🔐</div>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight">Set a new password</h1>
        <p className="mt-3 leading-7 text-[#607a75]">Choose a strong password you haven’t used for TrustGO before.</p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <div>
            <label htmlFor="password" className="text-sm font-semibold text-[#315b55]">New password</label>
            <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" placeholder="At least 8 characters" className={inputClass} />
          </div>
          <div>
            <label htmlFor="confirmPassword" className="text-sm font-semibold text-[#315b55]">Confirm new password</label>
            <input id="confirmPassword" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} autoComplete="new-password" placeholder="Enter it again" className={inputClass} />
          </div>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {success && <p role="status" className="rounded-xl border border-[#cce8df] bg-[#f0faf5] p-3 text-sm text-[#176b5e]">{success}</p>}
          <button type="submit" disabled={loading} className="w-full rounded-xl bg-[#078879] px-5 py-3.5 font-bold text-white shadow-lg shadow-[#078879]/20 transition hover:bg-[#066e62] disabled:opacity-60">
            {loading ? "Updating password..." : "Update password"}
          </button>
        </form>
      </section>
    </main>
  );
}
