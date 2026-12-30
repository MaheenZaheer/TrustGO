"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

export default function SignupPage() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("passenger");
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
            ? "Your account has been created. Driver access must be enabled by a TrustGO administrator before you can use driver services."
            : "Your account has been created successfully. You can now log in."
        );
      } else {
        setSuccess(
          role === "driver"
            ? "Your account was created. Confirm your email, then contact a TrustGO administrator to enable driver access."
            : "Your account request was successful. Please check your email and confirm your email address before logging in."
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
    "mt-2 w-full rounded-xl border border-[#D7E3E5] bg-white px-4 py-3 text-[#010202] placeholder:text-[#91a7a0] outline-none transition focus:border-[#1B554B] focus:ring-4 focus:ring-[#1B554B]/10";

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#F7FAF9] px-4 py-8 text-[#010202]">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[#DDF5EE] blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-20 h-80 w-80 rounded-full bg-[#E7F7F2] blur-3xl" />

      <div className="relative grid w-full max-w-6xl overflow-hidden rounded-[2rem] border border-white bg-white shadow-2xl shadow-[#164f44]/10 lg:grid-cols-[0.85fr_1fr]">
        <aside className="relative hidden overflow-hidden bg-[#E7F7F2] p-10 lg:flex lg:flex-col lg:justify-between">
          <div aria-hidden="true" className="absolute -right-16 -top-16 h-64 w-64 rounded-full border-[36px] border-white/40" />
          <div aria-hidden="true" className="absolute -bottom-20 -left-12 h-72 w-72 rounded-full bg-[#bce4d8]" />
          <div className="relative">
            <Link href="/" className="inline-flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B554B] text-2xl text-white shadow-lg shadow-[#1B554B]/20">↗</span>
              <span className="text-2xl font-extrabold tracking-tight">Trust<span className="text-[#1B554B]">GO</span></span>
            </Link>
            <p className="mt-12 text-sm font-bold uppercase tracking-[0.2em] text-[#1B554B]">The journey starts here</p>
            <h2 className="mt-4 max-w-sm text-4xl font-extrabold leading-tight">Make room for journeys that feel <span className="text-[#1B554B]">more confident.</span></h2>
            <p className="mt-5 max-w-sm leading-7 text-[#52645F]">Join a women-focused ride-hailing experience built around verification, choice, and thoughtful design.</p>
          </div>

          <div className="relative mt-10 rounded-3xl border border-white/80 bg-white/85 p-6 shadow-xl shadow-[#164f44]/5 backdrop-blur">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#DDF5EE] text-3xl">🚘</div>
              <div>
                <p className="font-bold">Your journey, your way</p>
                <p className="mt-1 text-sm leading-6 text-[#687A75]">Start with the details that help make your ride experience yours.</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2 text-xs font-semibold text-[#52645F]">
              <span className="rounded-full bg-[#F1F8F7] px-3 py-2">Driver verification</span>
              <span className="rounded-full bg-[#F1F8F7] px-3 py-2">Ride updates</span>
              <span className="rounded-full bg-[#F1F8F7] px-3 py-2">Informed choices</span>
            </div>
          </div>
        </aside>

        <section className="p-6 sm:p-10 lg:p-12">
          <Link href="/" className="inline-flex items-center gap-2 rounded-full text-sm font-semibold text-[#52645F] transition hover:text-[#1B554B]">
            <span aria-hidden="true">←</span> Back to TrustGO
          </Link>

          <h1 className="mt-8 text-3xl font-extrabold tracking-tight sm:text-4xl">Create your account</h1>
          <p className="mt-3 leading-7 text-[#52645F]">A few details to get your TrustGO journey started.</p>

          <form onSubmit={handleSignup} className="mt-7 space-y-4">
            <div>
              <label htmlFor="fullName" className="text-sm font-semibold text-[#1B554B]">Full name</label>
              <input id="fullName" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoComplete="name" placeholder="Enter your full name" className={inputClass} />
            </div>

            <div>
              <label htmlFor="email" className="text-sm font-semibold text-[#1B554B]">Email address</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" className={inputClass} />
            </div>

            <div>
              <label htmlFor="phone" className="text-sm font-semibold text-[#1B554B]">Phone number</label>
              <input id="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required autoComplete="tel" placeholder="+92..." className={inputClass} />
            </div>

            <div>
              <label htmlFor="role" className="text-sm font-semibold text-[#1B554B]">I want to join as</label>
              <select id="role" value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>
                <option value="passenger">Passenger</option>
                <option value="driver">Driver</option>
              </select>
              <p className="mt-2 text-xs leading-5 text-[#7B8C88]">Driver access must be enabled by a TrustGO administrator before verification and ride services are available. This selection does not grant driver permissions.</p>
            </div>

            <div>
              <label htmlFor="password" className="text-sm font-semibold text-[#1B554B]">Password</label>
              <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" placeholder="Create a password" className={inputClass} />
              <p className="mt-2 text-xs text-[#7B8C88]">Use at least 8 characters.</p>
            </div>

            {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {success && <p role="status" className="rounded-xl border border-[#CDEFE5] bg-[#f0faf5] p-3 text-sm leading-6 text-[#176b5e]">{success}</p>}

            <button type="submit" disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1B554B] px-5 py-3.5 font-bold text-white shadow-lg shadow-[#1B554B]/20 transition duration-200 hover:-translate-y-0.5 hover:bg-[#123F37] disabled:cursor-not-allowed disabled:opacity-60">
              {loading ? "Creating your account..." : "Create account"} {!loading && <span aria-hidden="true">→</span>}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-[#52645F]">Already have an account?{" "}
            <Link href="/login" className="font-bold text-[#1B554B] hover:underline">Log in</Link>
          </p>
        </section>
      </div>
    </main>
  );
}
