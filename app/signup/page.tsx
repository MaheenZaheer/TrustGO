"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

export default function SignupPage() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<"passenger" | "driver">("passenger");
  const [imageError, setImageError] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSignup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      const supabase = createClient();
      const { data, error: signupError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/login`,
          data: {
            full_name: fullName.trim(),
            phone: phone.trim(),
            ...(gender ? { gender } : {}),
          },
        },
      });

      if (signupError) {
        setError(signupError.message);
        return;
      }

      if (data.session) {
        setSuccess(
          role === "driver"
            ? "Account created. Next step: an administrator enables driver access, then you complete vehicle & document verification in the Verification Centre."
            : "Your passenger account is ready. You can now sign in to book a ride."
        );
      } else {
        setSuccess(
          role === "driver"
            ? "Account created. Confirm your email first, then an administrator will enable driver access so you can complete document & vehicle verification."
            : "Account created. Please check your email and confirm your address before signing in."
        );
      }
    } catch (err) {
      console.error("Signup failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while creating your account. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-teal-700 focus:ring-4 focus:ring-teal-700/10";

  return (
    <main className="min-h-screen bg-[#F3F5F8] text-slate-900 lg:grid lg:grid-cols-[0.9fr_1.1fr]">
      <aside className="relative hidden overflow-hidden bg-[#0B1220] lg:block">
        {!imageError && (
          <Image
            src="/images/auth-driver.jpg"
            alt="TrustGO driver onboarding"
            fill
            priority
            unoptimized
            onError={() => setImageError(true)}
            className="object-cover opacity-75"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1220] via-[#0B1220]/50 to-[#0B1220]/20" />
        <div className="absolute inset-0 flex flex-col justify-between p-12 text-white">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-xs font-black text-slate-950">
              TG
            </span>
            <span className="text-xl font-extrabold tracking-tight">
              Trust<span className="text-emerald-400">GO</span>
            </span>
          </Link>

          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-400">
              {role === "driver" ? "Driver onboarding" : "Passenger signup"}
            </p>
            <h2 className="mt-3 max-w-sm text-3xl font-extrabold leading-tight">
              {role === "driver"
                ? "Join TrustGO as a verified driver partner."
                : "Travel across Lahore with confidence and clarity."}
            </h2>

            {role === "driver" ? (
              <ol className="mt-6 max-w-sm space-y-2.5 text-xs text-slate-200">
                <li className="rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
                  <strong className="text-white">Step 1:</strong> Create your account and confirm email
                </li>
                <li className="rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
                  <strong className="text-white">Step 2:</strong> Add vehicle details &amp; upload CNIC / licence
                </li>
                <li className="rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 backdrop-blur-sm">
                  <strong className="text-white">Step 3:</strong> Administrator approves your verification
                </li>
              </ol>
            ) : (
              <p className="mt-3 max-w-sm text-sm leading-6 text-slate-200">
                Compare Standard, Premium, and SUV rides, negotiate fares fairly,
                and ride with verified drivers.
              </p>
            )}
          </div>
        </div>
      </aside>

      <section className="flex flex-col justify-center px-6 py-8 sm:px-10 lg:px-16 lg:py-10">
        <div className="mb-6 flex items-center justify-between lg:hidden">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B1220] text-xs font-black text-emerald-400">
              TG
            </span>
            <span className="text-lg font-extrabold tracking-tight">
              Trust<span className="text-teal-700">GO</span>
            </span>
          </Link>
          <Link href="/" className="text-xs font-semibold text-slate-600 hover:text-teal-700">
            Back to home
          </Link>
        </div>

        <div className="mx-auto w-full max-w-lg">
          <div className="hidden justify-end lg:mb-4 lg:flex">
            <Link href="/" className="text-xs font-semibold text-slate-600 hover:text-teal-700">
              Back to home
            </Link>
          </div>

          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
            Get started
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950">
            Create your account
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Choose how you want to use TrustGO.
          </p>

          <div className="mt-6 grid grid-cols-2 gap-3" role="radiogroup" aria-label="Account type">
            {(
              [
                {
                  id: "passenger",
                  title: "Passenger",
                  desc: "Book & track rides",
                },
                {
                  id: "driver",
                  title: "Driver",
                  desc: "Complete verification later",
                },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={role === option.id}
                onClick={() => setRole(option.id)}
                className={`rounded-xl border p-3.5 text-left transition ${
                  role === option.id
                    ? "border-teal-700 bg-teal-50 ring-2 ring-teal-700/20"
                    : "border-slate-300 bg-white hover:border-slate-400"
                }`}
              >
                <span className="block text-sm font-bold text-slate-900">
                  {option.title}
                </span>
                <span className="mt-0.5 block text-xs text-slate-600">
                  {option.desc}
                </span>
              </button>
            ))}
          </div>

          <form onSubmit={handleSignup} className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fullName" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Full name
                </label>
                <input
                  id="fullName"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  autoComplete="name"
                  placeholder="Your full name"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="phone" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Phone number
                </label>
                <input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                  autoComplete="tel"
                  placeholder="+92 300 0000000"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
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
                <label htmlFor="gender" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Gender (safety matching)
                </label>
                <select
                  id="gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select later</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="password" className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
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

            {role === "driver" && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                Driver access must be enabled by a TrustGO administrator before
                vehicle and document verification opens. This selection does not
                automatically grant driver permissions.
              </p>
            )}

            {error && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                {error}
              </p>
            )}
            {success && (
              <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800">
                {success}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="tg-button-primary w-full py-3.5 text-sm disabled:opacity-60"
            >
              {loading ? "Creating account..." : `Create ${role} account`}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-600">
            Already have an account?{" "}
            <Link href="/login" className="font-bold text-teal-700 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
