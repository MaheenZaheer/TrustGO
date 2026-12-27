"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
        }
      );

      if (resetError) {
        setError(resetError.message);
        return;
      }

      setSuccess("If an account exists for this email, a password reset link will be sent. Check your inbox.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "mt-2 w-full rounded-xl border border-[#D7E3E5] bg-white px-4 py-3 text-[#010202] placeholder:text-[#91a7a0] outline-none transition focus:border-[#1B554B] focus:ring-4 focus:ring-[#1B554B]/10";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7FAF9] px-4 py-10 text-[#010202]">
      <section className="w-full max-w-md rounded-[2rem] border border-white bg-white p-7 shadow-2xl shadow-[#164f44]/10 sm:p-10">
        <Link href="/login" className="text-sm font-semibold text-[#52645F] hover:text-[#1B554B]">← Back to login</Link>
        <div className="mt-8 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e0f4ed] text-3xl">✉️</div>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight">Forgot your password?</h1>
        <p className="mt-3 leading-7 text-[#52645F]">Enter the email address you used for TrustGO and we’ll send you a password reset link.</p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <div>
            <label htmlFor="email" className="text-sm font-semibold text-[#1B554B]">Email address</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" className={inputClass} />
          </div>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {success && <p role="status" className="rounded-xl border border-[#CDEFE5] bg-[#f0faf5] p-3 text-sm leading-6 text-[#176b5e]">{success}</p>}
          <button type="submit" disabled={loading} className="w-full rounded-xl bg-[#1B554B] px-5 py-3.5 font-bold text-white shadow-lg shadow-[#1B554B]/20 transition hover:bg-[#123F37] disabled:opacity-60">
            {loading ? "Sending link..." : "Send reset link"}
          </button>
        </form>
      </section>
    </main>
  );
}
