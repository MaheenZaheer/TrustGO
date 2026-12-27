import Link from "next/link";

const features = [
  {
    icon: "🛡️",
    title: "Verified Drivers",
    description:
      "Driver verification helps passengers make more informed choices before booking.",
  },
  {
    icon: "👩",
    title: "Your Preferences",
    description:
      "Choose eligible driver preferences, including female drivers when available.",
  },
  {
    icon: "📍",
    title: "Ride Updates",
    description:
      "View your ride details and follow status updates throughout your journey.",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#f7fbf9] text-[#183b38]">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5 lg:px-10">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#078879] text-2xl text-white">
            ↗
          </span>
          <span className="text-2xl font-extrabold tracking-tight">
            Trust<span className="text-[#078879]">GO</span>
          </span>
        </Link>

        <div className="hidden items-center gap-8 text-sm font-medium text-[#52716c] md:flex">
          <a href="#features" className="transition hover:text-[#078879]">
            Why TrustGO?
          </a>
          <a href="#how-it-works" className="transition hover:text-[#078879]">
            How it works
          </a>
          <a href="#safety" className="transition hover:text-[#078879]">
            Safety
          </a>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/login"
            className="hidden rounded-full px-4 py-3 text-sm font-semibold text-[#315b55] transition hover:bg-[#e8f5ef] sm:inline-flex"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-full bg-[#078879] px-5 py-3 text-sm font-semibold text-white shadow-md shadow-[#078879]/15 transition duration-200 hover:-translate-y-0.5 hover:bg-[#066e62] hover:shadow-lg"
          >
            Sign up <span aria-hidden="true">→</span>
          </Link>
        </div>
      </nav>

      <section className="relative mx-auto grid max-w-7xl items-center gap-12 px-6 pb-20 pt-12 md:pt-20 lg:grid-cols-2 lg:px-10 lg:pb-28">
        <div className="relative z-10 animate-[fadeIn_.7s_ease-out_both]">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#cce8df] bg-white px-4 py-2 text-sm font-medium text-[#087f70]">
            <span className="h-2 w-2 rounded-full bg-[#079982]" />
            A more thoughtful way to travel
          </div>

          <h1 className="max-w-xl text-5xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl lg:text-7xl">
            Your journey.
            <br />
            Your <span className="text-[#078879]">trust.</span>
            <br />
            Your way.
          </h1>

          <p className="mt-6 max-w-lg text-lg leading-8 text-[#607a75]">
            Meet TrustGO — a women-focused ride-hailing experience designed
            around verified drivers, informed choices, and more confident
            journeys.
          </p>

          <div
            id="get-started"
            className="mt-9 flex flex-col gap-3 sm:flex-row"
          >
            <a
              href="#how-it-works"
              className="rounded-xl bg-[#078879] px-7 py-4 text-center font-semibold text-white shadow-lg shadow-[#078879]/20 transition hover:-translate-y-0.5 hover:bg-[#066e62]"
            >
              Explore TrustGO <span aria-hidden="true">→</span>
            </a>
            <a
              href="#features"
              className="rounded-xl border border-[#d6e7e1] bg-white px-7 py-4 text-center font-semibold text-[#315b55] transition hover:border-[#078879]"
            >
              Discover our features
            </a>
          </div>

          <div className="mt-9 flex flex-wrap gap-x-6 gap-y-3 text-sm text-[#52716c]">
            <span>✓ Driver verification</span>
            <span>✓ Choice-focused rides</span>
            <span>✓ Safety-minded design</span>
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-lg">
          <div className="absolute inset-5 rounded-[3rem] bg-[#ccebe2] blur-2xl" />
          <div className="relative overflow-hidden rounded-[2.5rem] border border-white/80 bg-[#d9f0e9] p-5 shadow-2xl shadow-[#164f44]/10 transition duration-300 hover:shadow-[#164f44]/15 sm:p-8">
            <div className="absolute -right-12 -top-12 h-48 w-48 rounded-full border-[28px] border-white/30" />
            <div className="absolute -bottom-16 -left-12 h-56 w-56 rounded-full bg-[#bce4d8]" />

            <div className="relative rounded-[2rem] bg-white p-5 shadow-lg sm:p-7">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-[#829892]">
                    TRUSTGO RIDE
                  </p>
                  <h2 className="mt-1 text-lg font-bold">Where to today?</h2>
                </div>
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e0f4ed] text-xl">
                  📍
                </div>
              </div>

              <div className="mt-6 space-y-4">
                <div className="flex items-center gap-3 rounded-xl border border-[#e3eee9] p-3">
                  <span className="h-3 w-3 rounded-full bg-[#078879]" />
                  <div>
                    <p className="text-xs text-[#829892]">PICK-UP LOCATION</p>
                    <p className="mt-1 text-sm font-semibold">
                      Your current location
                    </p>
                  </div>
                </div>
                <div className="ml-[17px] h-4 border-l-2 border-dashed border-[#b8d9cf]" />
                <div className="flex items-center gap-3 rounded-xl border border-[#e3eee9] p-3">
                  <span className="h-3 w-3 rounded-sm bg-[#e5a45c]" />
                  <div>
                    <p className="text-xs text-[#829892]">DESTINATION</p>
                    <p className="mt-1 text-sm font-semibold">
                      Where would you like to go?
                    </p>
                  </div>
                </div>
              </div>

              <div className="my-7 flex h-48 items-center justify-center overflow-hidden rounded-2xl bg-[#e9f5ef]">
                <div className="relative flex h-full w-full items-center justify-center">
                  <div className="absolute h-40 w-40 rounded-full border border-[#c8e5d9]" />
                  <div className="absolute h-28 w-28 rounded-full border border-[#c8e5d9]" />
                  <div className="absolute h-16 w-16 rounded-full bg-[#d0eee2]" />
                  <span className="relative text-7xl drop-shadow-sm">🚘</span>
                  <span className="absolute right-[20%] top-[22%] text-2xl">
                    📍
                  </span>
                  <span className="absolute bottom-5 left-5 rounded-full bg-white px-3 py-2 text-xs font-semibold text-[#078879] shadow-sm">
                    Your ride, your choice
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-[#f2f9f6] p-4">
                <div>
                  <p className="text-sm font-bold">Travel with confidence</p>
                  <p className="mt-1 text-xs text-[#718c85]">
                    Start with TrustGO
                  </p>
                </div>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#078879] text-xl text-white">
                  →
                </span>
              </div>
            </div>

            <div className="relative mt-4 flex items-center gap-3 rounded-2xl border border-white/70 bg-white/80 p-4 backdrop-blur">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#d9f0e9] text-xl">
                🛡️
              </div>
              <div>
                <p className="text-sm font-bold">Safety starts with trust</p>
                <p className="mt-1 text-xs text-[#718c85]">
                  Verification-focused ride experience
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section
        id="features"
        className="border-t border-[#e3eee9] bg-white px-6 py-20 lg:px-10"
      >
        <div className="mx-auto max-w-7xl">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-[#078879]">
              The TrustGO difference
            </p>
            <h2 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
              More thought behind every journey
            </h2>
            <p className="mt-4 leading-7 text-[#718780]">
              We are building a ride-hailing experience where verification,
              choice, and transparency are part of the journey.
            </p>
          </div>

          <div className="mt-12 grid gap-5 md:grid-cols-3">
            {features.map((feature) => (
              <article
                key={feature.title}
                className="group rounded-3xl border border-[#e2eee8] bg-[#fbfdfc] p-7 transition duration-300 hover:-translate-y-1.5 hover:border-[#b8ddd0] hover:shadow-xl hover:shadow-[#164f44]/8"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e0f4ed] text-2xl transition duration-300 group-hover:scale-105 group-hover:bg-[#d2eee3]">
                  {feature.icon}
                </div>
                <h3 className="mt-5 text-xl font-bold">{feature.title}</h3>
                <p className="mt-3 leading-7 text-[#718780]">
                  {feature.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="how-it-works" className="px-6 py-16 lg:px-10">
        <div
          id="safety"
          className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 rounded-[2rem] bg-[#e0f2eb] p-8 sm:p-12 md:flex-row md:items-center"
        >
          <div className="max-w-2xl">
            <p className="text-sm font-bold uppercase tracking-widest text-[#078879]">
              The journey starts here
            </p>
            <h2 className="mt-3 text-3xl font-extrabold sm:text-4xl">
              A little more trust goes a long way.
            </h2>
            <p className="mt-4 leading-7 text-[#607a75]">
            Explore a new approach to ride-hailing, designed with women&apos;s
            transportation needs in mind.
            </p>
          </div>
          <a
            href="#get-started"
            className="shrink-0 rounded-xl bg-[#078879] px-7 py-4 font-semibold text-white transition hover:bg-[#066e62]"
          >
            Get to know us →
          </a>
        </div>
      </section>

      <footer className="border-t border-[#e3eee9] bg-white px-6 py-7 lg:px-10">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-3 text-sm text-[#718780] sm:flex-row">
          <p>
            <span className="font-extrabold text-[#183b38]">TrustGO</span>
            {" "}— Your Journey. Your Trust.
          </p>
          <p>Built with care. Designed around trust.</p>
        </div>
      </footer>
    </main>
  );
}
