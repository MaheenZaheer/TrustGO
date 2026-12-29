import Link from "next/link";
import { PortalIcon } from "@/components/portal-ui";

const features = [
  {
    icon: "shield" as const,
    title: "Verified Drivers & Vehicles",
    description:
      "Every driver completes document review and vehicle verification before accepting rides.",
    accent: "bg-emerald-50 text-emerald-700 border-emerald-200/70",
  },
  {
    icon: "users" as const,
    title: "Gender-Aware Matching",
    description:
      "Choose eligible driver preferences — including verified female drivers for Women Driver rides.",
    accent: "bg-teal-50 text-teal-700 border-teal-200/70",
  },
  {
    icon: "activity" as const,
    title: "Two-Way Fare & Live Safety",
    description:
      "Negotiate fares transparently, verify start PINs, share live routes, and trigger SOS anytime.",
    accent: "bg-blue-50 text-blue-700 border-blue-200/70",
  },
];

const steps = [
  {
    number: "01",
    title: "Set pickup & destination",
    detail: "Choose your route on the live Lahore map with automatic distance and duration estimates.",
  },
  {
    number: "02",
    title: "Agree on a fair price",
    detail: "Review the calculated fare or send a custom offer. Drivers can accept or counteroffer.",
  },
  {
    number: "03",
    title: "Verify & ride safely",
    detail: "Share your 4-digit start PIN, track the trip in real time, and confirm arrival to complete.",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#F3F5F8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/85 backdrop-blur-lg">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1220] text-sm font-black text-emerald-400 shadow-sm">
              TG
            </span>
            <span className="text-xl font-extrabold tracking-tight text-slate-900">
              Trust<span className="text-teal-700">GO</span>
            </span>
          </Link>

          <div className="hidden items-center gap-8 text-sm font-semibold text-slate-600 md:flex">
            <a href="#features" className="transition hover:text-teal-700">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-teal-700">
              How it works
            </a>
            <a href="#safety" className="transition hover:text-teal-700">
              Safety
            </a>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/login"
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="rounded-xl bg-[#0B1220] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
            >
              Get started
            </Link>
          </div>
        </nav>
      </header>

      <section className="mx-auto grid max-w-7xl items-center gap-12 px-6 pb-20 pt-14 md:pt-20 lg:grid-cols-[1.08fr_0.92fr] lg:px-10 lg:pb-24">
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-emerald-800">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Built for safer everyday travel
          </div>

          <h1 className="max-w-xl text-4xl font-extrabold leading-[1.08] tracking-tight text-slate-950 sm:text-5xl lg:text-6xl">
            Ride with verified drivers and{" "}
            <span className="text-teal-700">real-time safety.</span>
          </h1>

          <p className="mt-6 max-w-lg text-base leading-7 text-slate-600 sm:text-lg">
            TrustGO combines gender-aware matching, two-way fare negotiation,
            start PIN verification, live GPS tracking, and instant SOS response
            in one calm, reliable ride-hailing platform.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/signup"
              className="tg-button-primary px-7 py-3.5 text-sm"
            >
              Book your first ride
              <span aria-hidden="true">→</span>
            </Link>
            <Link
              href="/login"
              className="tg-button-secondary px-7 py-3.5 text-sm"
            >
              Sign in to dashboard
            </Link>
          </div>

          <div className="mt-9 flex flex-wrap gap-x-6 gap-y-2.5 text-xs font-semibold text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Admin-verified drivers
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Two-way fare negotiation
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              24/7 independent SOS
            </span>
          </div>
        </div>

        {/* Live route preview graphic */}
        <div className="relative mx-auto w-full max-w-md lg:max-w-lg">
          <div className="rounded-[2rem] bg-[#0B1220] p-6 text-white shadow-2xl shadow-slate-900/20 sm:p-7">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-400">
                  Live trip preview
                </p>
                <p className="mt-1 text-lg font-bold">Safe Arrival Mode</p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Active
              </span>
            </div>

            <div className="relative my-6 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/90 p-5">
              <svg
                viewBox="0 0 360 170"
                className="h-40 w-full"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="tgRoute" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="100%" stopColor="#38bdf8" />
                  </linearGradient>
                </defs>
                <g stroke="rgba(148,163,184,0.14)" strokeWidth="1">
                  <line x1="0" y1="35" x2="360" y2="35" />
                  <line x1="0" y1="85" x2="360" y2="85" />
                  <line x1="0" y1="135" x2="360" y2="135" />
                  <line x1="70" y1="0" x2="70" y2="170" />
                  <line x1="180" y1="0" x2="180" y2="170" />
                  <line x1="290" y1="0" x2="290" y2="170" />
                </g>
                <path
                  d="M42 130 C 110 120, 125 45, 200 62 S 265 110, 318 42"
                  fill="none"
                  stroke="url(#tgRoute)"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
                <circle cx="42" cy="130" r="10" fill="#10b981" fillOpacity="0.25" />
                <circle cx="42" cy="130" r="5" fill="#10b981" />
                <circle cx="200" cy="62" r="12" fill="#38bdf8" fillOpacity="0.25" />
                <circle cx="200" cy="62" r="5" fill="#ffffff" />
                <circle cx="318" cy="42" r="10" fill="#f43f5e" fillOpacity="0.25" />
                <circle cx="318" cy="42" r="5" fill="#f43f5e" />
              </svg>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-300">
                <span>Pickup verified</span>
                <span>PIN confirmed</span>
                <span>Geofenced drop</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  PIN check
                </p>
                <p className="mt-1 text-sm font-bold text-white">4-Digit</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Geofence
                </p>
                <p className="mt-1 text-sm font-bold text-white">300m</p>
              </div>
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-200">
                  SOS Alert
                </p>
                <p className="mt-1 text-sm font-bold text-rose-100">Always On</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
        <div className="mb-10 max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
            Why TrustGO
          </p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
            Designed around safety and clarity at every step
          </h2>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {features.map((feature) => (
            <article key={feature.title} className="tg-card p-6 sm:p-7">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-2xl border ${feature.accent}`}
              >
                <PortalIcon name={feature.icon} className="h-6 w-6" />
              </div>
              <h3 className="mt-5 text-lg font-bold text-slate-900">
                {feature.title}
              </h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                {feature.description}
              </p>
            </article>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
        <div className="rounded-[2rem] border border-slate-200 bg-white p-8 shadow-sm sm:p-12">
          <div className="mb-10 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
              How it works
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
              Three simple steps from pickup to safe arrival
            </h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {steps.map((step) => (
              <div
                key={step.number}
                className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-6"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B1220] text-xs font-extrabold text-emerald-400">
                  {step.number}
                </span>
                <h3 className="mt-4 text-base font-bold text-slate-900">
                  {step.title}
                </h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  {step.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="safety" className="mx-auto max-w-7xl px-6 pb-20 pt-8 lg:px-10">
        <div className="flex flex-col items-start justify-between gap-6 rounded-[2rem] bg-[#0B1220] p-8 text-white sm:p-12 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-rose-400">
              Safety guarantee
            </p>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
              SOS is available with or without an active ride.
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Both passengers and drivers can trigger an emergency alert anytime.
              Incidents persist directly to our admin safety console with
              available GPS coordinates and real-time notifications.
            </p>
          </div>
          <Link
            href="/signup"
            className="shrink-0 rounded-xl bg-emerald-500 px-6 py-3.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
          >
            Create your account
          </Link>
        </div>
      </section>
    </main>
  );
}
