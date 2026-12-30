import Link from "next/link";
import { LandingImage } from "@/components/LandingImage";
import { PortalIcon } from "@/components/portal-ui";

const categories = [
  {
    name: "Standard",
    subtitle: "Everyday city rides",
    description:
      "Affordable, fuel-efficient sedans and hatchbacks for daily university commutes and errands across Lahore.",
    image: "/images/category-standard.jpg",
    badge: "Best value",
  },
  {
    name: "Premium",
    subtitle: "Executive comfort",
    description:
      "Late-model sedans with spacious seating and top-rated verified drivers for business and evening travel.",
    image: "/images/category-premium.jpg",
    badge: "Top comfort",
  },
  {
    name: "SUV",
    subtitle: "Space for groups",
    description:
      "Generous cabin and luggage room ideal for families, airport runs, and longer group journeys.",
    image: "/images/category-suv.jpg",
    badge: "Up to 6 seats",
  },
];

const safetyFeatures = [
  {
    icon: "review" as const,
    title: "Verified Drivers & Vehicles",
    description:
      "CNIC, driving licence, and vehicle documents are reviewed by administrators before any driver accepts rides.",
  },
  {
    icon: "users" as const,
    title: "Gender-Aware Matching",
    description:
      "Female passengers can choose Women Driver rides matched exclusively to verified female drivers.",
  },
  {
    icon: "shield" as const,
    title: "4-Digit Ride Start PIN",
    description:
      "Drivers cannot start a trip until they enter the passenger's private hashed start PIN.",
  },
  {
    icon: "map-pin" as const,
    title: "Live Tracking & Arrival Check",
    description:
      "Share expiring live trip links with trusted contacts and confirm arrival before completion.",
  },
];

const steps = [
  {
    number: "01",
    title: "Choose your route & vehicle",
    description:
      "Pick your pickup and drop-off on the live map, then choose Standard, Premium, SUV, or Women Driver.",
  },
  {
    number: "02",
    title: "Review & negotiate the fare",
    description:
      "See the server-calculated suggested fare. Propose your own offer or respond to driver counteroffers.",
  },
  {
    number: "03",
    title: "Verify PIN & arrive safely",
    description:
      "Match the verified driver and plate, share your 4-digit PIN to begin, and confirm arrival when you reach.",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#F3F5F8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1220] text-xs font-black text-emerald-400">
              TG
            </span>
            <span className="text-xl font-extrabold tracking-tight text-slate-900">
              Trust<span className="text-teal-700">GO</span>
            </span>
          </Link>

          <div className="hidden items-center gap-8 text-sm font-semibold text-slate-600 md:flex">
            <a href="#categories" className="transition hover:text-teal-700">
              Ride Options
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
              className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="rounded-xl bg-[#0B1220] px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Sign up
            </Link>
          </div>
        </nav>
      </header>

      {/* Hero Section */}
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-6 pb-16 pt-12 lg:grid-cols-[1.05fr_0.95fr] lg:px-10 lg:pb-24 lg:pt-16">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-emerald-800">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Verified ride-hailing in Lahore
          </p>

          <h1 className="mt-6 text-4xl font-extrabold leading-[1.08] tracking-tight text-slate-950 sm:text-5xl lg:text-6xl">
            Everyday rides built around{" "}
            <span className="text-teal-700">trust &amp; safety.</span>
          </h1>

          <p className="mt-5 max-w-lg text-base leading-7 text-slate-600 sm:text-lg">
            Book verified drivers, choose gender-aware matching, negotiate fair
            fares directly, and track every journey with PIN verification and
            live sharing.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/signup" className="tg-button-primary px-7 py-3.5 text-sm">
              Book a Ride
            </Link>
            <Link href="/signup" className="tg-button-secondary px-7 py-3.5 text-sm">
              Become a Driver
            </Link>
          </div>

          <dl className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-slate-200 pt-6">
            <div>
              <dt className="text-xs font-semibold text-slate-500">Verification</dt>
              <dd className="mt-1 text-base font-extrabold text-slate-900">100% Reviewed</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-500">Start Check</dt>
              <dd className="mt-1 text-base font-extrabold text-slate-900">4-Digit PIN</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-500">Pricing</dt>
              <dd className="mt-1 text-base font-extrabold text-slate-900">Negotiable</dd>
            </div>
          </dl>
        </div>

        <div className="relative aspect-[16/11] w-full overflow-hidden rounded-3xl border border-slate-200 bg-slate-200 shadow-2xl shadow-slate-900/15">
          <LandingImage
            src="/images/hero-ride.jpg"
            alt="TrustGO sedan arriving for a passenger on a clean city avenue"
            priority
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B1220]/90 via-[#0B1220]/40 to-transparent p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-300">
              Verified Pickup
            </p>
            <p className="mt-1 text-sm font-semibold text-white">
              Confirmed driver identity, vehicle plate, and arrival tracking on every ride.
            </p>
          </div>
        </div>
      </section>

      {/* Ride Categories */}
      <section id="categories" className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
        <div className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
              Ride categories
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
              Choose the right car for your trip
            </h2>
          </div>
          <Link
            href="/signup"
            className="text-sm font-bold text-teal-700 hover:underline"
          >
            Compare live fares →
          </Link>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {categories.map((cat) => (
            <article
              key={cat.name}
              className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                <LandingImage
                  src={cat.image}
                  alt={`${cat.name} TrustGO vehicle category`}
                  className="transition duration-500 group-hover:scale-105"
                />
                <span className="absolute left-3.5 top-3.5 rounded-full bg-[#0B1220]/85 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
                  {cat.badge}
                </span>
              </div>
              <div className="p-6">
                <h3 className="text-lg font-extrabold text-slate-900">{cat.name}</h3>
                <p className="mt-0.5 text-xs font-semibold text-teal-700">{cat.subtitle}</p>
                <p className="mt-3 text-sm leading-6 text-slate-600">{cat.description}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm sm:p-12">
          <div className="mb-10 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
              How it works
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
              Simple from booking to arrival
            </h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {steps.map((step) => (
              <div
                key={step.number}
                className="rounded-2xl border border-slate-200/80 bg-slate-50 p-6"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B1220] text-xs font-extrabold text-emerald-400">
                  {step.number}
                </span>
                <h3 className="mt-4 text-base font-bold text-slate-900">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{step.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Safety & Verification */}
      <section id="safety" className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
        <div className="mb-10 max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">
            Safety &amp; verification
          </p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
            Built-in safeguards on every journey
          </h2>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {safetyFeatures.map((item) => (
            <article key={item.title} className="tg-card p-6">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                <PortalIcon name={item.icon} className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{item.description}</p>
            </article>
          ))}
        </div>
      </section>

      {/* CTA Banner */}
      <section className="mx-auto max-w-7xl px-6 pb-16 pt-6 lg:px-10">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#0B1220] p-8 text-white sm:p-12 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Ready to travel with TrustGO?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              Create your passenger account to book immediately, or apply as a
              verified driver partner.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/signup"
              className="rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              Get started
            </Link>
            <Link
              href="/login"
              className="rounded-xl border border-white/20 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
            >
              Log in
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-6 py-10 text-sm text-slate-600 sm:flex-row sm:items-center lg:px-10">
          <div>
            <p className="font-extrabold text-slate-900">
              Trust<span className="text-teal-700">GO</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Women-centred ride-hailing &amp; journey safety platform.
            </p>
          </div>
          <nav className="flex flex-wrap gap-6 text-xs font-semibold text-slate-600">
            <a href="#categories" className="hover:text-teal-700">Ride Options</a>
            <a href="#how-it-works" className="hover:text-teal-700">How it works</a>
            <a href="#safety" className="hover:text-teal-700">Safety</a>
            <Link href="/login" className="hover:text-teal-700">Log in</Link>
            <Link href="/signup" className="hover:text-teal-700">Sign up</Link>
          </nav>
        </div>
      </footer>
    </main>
  );
}
