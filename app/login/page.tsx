"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getRoleDestination } from "@/lib/auth/role";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const supabase = createClient();
      const { data: loginData, error: loginError } =
        await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

      if (loginError) {
        setError(loginError.message);
        return;
      }

      if (!loginData.user) {
        setError("Your account could not be loaded. Please try signing in again.");
        return;
      }

      const { data: userRow, error: profileError } = await supabase
        .from("users")
        .select("role")
        .eq("id", loginData.user.id)
        .maybeSingle();

      if (profileError) {
        console.error("Login profile lookup failed:", profileError);
        setError("We couldn't load your TrustGO profile. Please try again or contact support.");
        return;
      }

      if (!userRow) {
        setError("Your TrustGO user profile is missing and needs attention. Please contact support to restore access.");
        return;
      }

      const destination = getRoleDestination(userRow.role);
      if (!destination) {
        setError("Your TrustGO profile has no supported account role. Please contact support.");
        return;
      }

      router.replace(destination);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "mt-2 w-full rounded-xl border border-[#d7e6df] bg-white px-4 py-3 text-[#183b38] placeholder:text-[#91a7a0] outline-none transition focus:border-[#078879] focus:ring-4 focus:ring-[#078879]/10";

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#f7fbf9] px-4 py-10 text-[#183b38]">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[#d9f0e9] blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-20 h-80 w-80 rounded-full bg-[#e0f2eb] blur-3xl" />

      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[2rem] border border-white bg-white shadow-2xl shadow-[#164f44]/10 lg:grid-cols-[1fr_0.9fr]">
        <section className="p-6 sm:p-10 lg:p-12">
          <Link href="/" className="inline-flex items-center gap-2 rounded-full text-sm font-semibold text-[#52716c] transition hover:text-[#078879]">
            <span aria-hidden="true">←</span> Back to TrustGO
          </Link>

          <div className="mt-9 flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#078879] text-2xl text-white shadow-lg shadow-[#078879]/20">↗</span>
            <span className="text-2xl font-extrabold tracking-tight">Trust<span className="text-[#078879]">GO</span></span>
          </div>

          <h1 className="mt-8 text-3xl font-extrabold tracking-tight sm:text-4xl">Welcome back</h1>
          <p className="mt-3 max-w-sm leading-7 text-[#607a75]">Sign in to continue your journey with a little more confidence.</p>

          <form onSubmit={handleLogin} className="mt-8 space-y-5">
            <div>
              <label htmlFor="email" className="text-sm font-semibold text-[#315b55]">Email address</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" className={inputClass} />
            </div>

            <div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="password" className="text-sm font-semibold text-[#315b55]">Password</label>
                <Link href="/forgot-password" className="text-sm font-semibold text-[#078879] transition hover:text-[#066e62] hover:underline">Forgot password?</Link>
              </div>
              <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="Enter your password" className={inputClass} />
            </div>

            {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

            <button type="submit" disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#078879] px-5 py-3.5 font-bold text-white shadow-lg shadow-[#078879]/20 transition duration-200 hover:-translate-y-0.5 hover:bg-[#066e62] disabled:cursor-not-allowed disabled:opacity-60">
              {loading ? "Signing you in..." : "Log in to TrustGO"} {!loading && <span aria-hidden="true">→</span>}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-[#607a75]">New to TrustGO?{" "}
            <Link href="/signup" className="font-bold text-[#078879] hover:underline">Create an account</Link>
          </p>
          <p className="mt-8 text-center text-xs leading-5 text-[#8aa099]">By continuing, you agree to use TrustGO responsibly and respectfully.</p>
        </section>

        <aside className="relative hidden overflow-hidden bg-[#e0f2eb] p-10 lg:flex lg:flex-col lg:justify-between">
          <div aria-hidden="true" className="absolute -right-16 -top-16 h-64 w-64 rounded-full border-[36px] border-white/40" />
          <div aria-hidden="true" className="absolute -bottom-20 -left-12 h-72 w-72 rounded-full bg-[#bce4d8]" />
          <div className="relative">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/80 bg-white/70 px-4 py-2 text-sm font-semibold text-[#087f70]">
              <span className="h-2 w-2 rounded-full bg-[#079982]" /> A more thoughtful way to travel
            </span>
            <h2 className="mt-8 max-w-sm text-4xl font-extrabold leading-tight">Your journey.<br />Your <span className="text-[#078879]">trust.</span><br />Your way.</h2>
            <p className="mt-5 max-w-sm leading-7 text-[#607a75]">A women-focused ride-hailing experience built around verification, informed choices, and confidence.</p>
          </div>

          <div className="relative mt-10 rounded-3xl border border-white/80 bg-white/85 p-6 shadow-xl shadow-[#164f44]/5 backdrop-blur">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e0f4ed] text-3xl">🛡️</div>
              <div>
                <p className="font-bold">Safety starts with trust</p>
                <p className="mt-1 text-sm leading-6 text-[#718c85]">Verification-focused journeys, designed with care.</p>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-3 gap-2 text-center text-xs font-semibold text-[#52716c]">
              <div className="rounded-xl bg-[#f2f9f6] p-3">Verified drivers</div>
              <div className="rounded-xl bg-[#f2f9f6] p-3">Ride updates</div>
              <div className="rounded-xl bg-[#f2f9f6] p-3">Your choices</div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
