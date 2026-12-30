"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getRoleDestination } from "@/lib/auth/role";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [imageError, setImageError] = useState(false);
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
    "mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-teal-700 focus:ring-4 focus:ring-teal-700/10";

  return (
    <main className="min-h-screen bg-[#F3F5F8] text-slate-900 lg:grid lg:grid-cols-[1.05fr_0.95fr]">
      <section className="flex flex-col justify-between px-6 py-8 sm:px-10 lg:px-16 lg:py-12">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1220] text-xs font-black text-emerald-400">
              TG
            </span>
            <span className="text-xl font-extrabold tracking-tight text-slate-900">
              Trust<span className="text-teal-700">GO</span>
            </span>
          </Link>
          <Link
            href="/"
            className="text-xs font-semibold text-slate-600 transition hover:text-teal-700"
          >
            Back to home
          </Link>
        </div>

        <div className="mx-auto my-12 w-full max-w-md lg:my-0">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
            Account access
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950">
            Welcome back
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Sign in with your TrustGO passenger, driver, or administrator account.
          </p>

          <form onSubmit={handleLogin} className="mt-8 space-y-5">
            <div>
              <label htmlFor="email" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Email address
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="you@example.com"
                className={inputClass}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="password" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-semibold text-teal-700 transition hover:text-teal-900 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  className={`${inputClass} pr-16`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 mt-[3px] -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="tg-button-primary w-full py-3.5 text-sm disabled:opacity-60"
            >
              {loading ? "Signing you in..." : "Sign in to TrustGO"}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-slate-600">
            New to TrustGO?{" "}
            <Link href="/signup" className="font-bold text-teal-700 hover:underline">
              Create an account
            </Link>
          </p>
        </div>

        <p className="text-center text-xs text-slate-500 lg:text-left">
          Protected by Supabase Authentication and role-based access control.
        </p>
      </section>

      <aside className="relative hidden overflow-hidden bg-[#0B1220] lg:block">
        {!imageError && (
          <Image
            src="/images/auth-driver.jpg"
            alt="Professional TrustGO driver beside a verified vehicle"
            fill
            priority
            unoptimized
            onError={() => setImageError(true)}
            className="object-cover opacity-80"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1220] via-[#0B1220]/45 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-12 text-white">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-400">
            Verified journeys
          </p>
          <h2 className="mt-3 max-w-md text-3xl font-extrabold leading-tight">
            Built around driver verification, transparent fares, and safer arrivals.
          </h2>
          <div className="mt-6 grid max-w-md grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-sm">
              <p className="font-bold text-white">Verified</p>
              <p className="mt-0.5 text-slate-200">Driver IDs</p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-sm">
              <p className="font-bold text-white">Two-Way</p>
              <p className="mt-0.5 text-slate-200">Fare Offers</p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-sm">
              <p className="font-bold text-white">4-Digit</p>
              <p className="mt-0.5 text-slate-200">Ride PIN</p>
            </div>
          </div>
        </div>
      </aside>
    </main>
  );
}
