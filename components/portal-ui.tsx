import type { ReactNode } from "react";

export type PortalIconName =
  | "map-pin"
  | "history"
  | "shield"
  | "users"
  | "user"
  | "logout"
  | "overview"
  | "car"
  | "review"
  | "receipt"
  | "settings"
  | "activity"
  | "audit"
  | "bell";

const PORTAL_ICON_PATHS: Record<PortalIconName, ReactNode> = {
  "map-pin": (
    <>
      <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5m4-1v5l3 2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="10" cy="7" r="4" />
      <path d="M20 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  logout: (
    <>
      <path d="M10 17l5-5-5-5m5 5H3" />
      <path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
    </>
  ),
  overview: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="2" />
      <rect x="13" y="3" width="8" height="5" rx="2" />
      <rect x="13" y="10" width="8" height="11" rx="2" />
      <rect x="3" y="13" width="8" height="8" rx="2" />
    </>
  ),
  car: (
    <>
      <path d="m5 11 1.5-5h11L19 11" />
      <path d="M3 11h18v7H3zM6 18v2m12-2v2" />
      <circle cx="7" cy="14.5" r=".8" />
      <circle cx="17" cy="14.5" r=".8" />
    </>
  ),
  review: (
    <>
      <path d="m9 12 2 2 4-4" />
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
    </>
  ),
  receipt: (
    <>
      <path d="M4 3h16v18l-4-2-4 2-4-2-4 2z" />
      <path d="M8 8h8m-8 4h8m-8 4h4" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.6-1.4-2.4L7.3 15a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z" />
    </>
  ),
  activity: (
    <>
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </>
  ),
  audit: (
    <>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4" />
    </>
  ),
};

export function PortalIcon({
  name,
  className = "",
}: {
  name: PortalIconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {PORTAL_ICON_PATHS[name]}
    </svg>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-col gap-4 border-b border-slate-200/80 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-2 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-teal-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2.5">{action}</div>}
    </header>
  );
}

export function MetricCard({
  label,
  value,
  caption,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  caption?: string;
  tone?: "default" | "positive" | "warning" | "danger";
}) {
  const valueTone = {
    default: "text-slate-900",
    positive: "text-teal-700",
    warning: "text-amber-700",
    danger: "text-rose-600",
  }[tone];

  const barTone = {
    default: "bg-slate-200",
    positive: "bg-emerald-500",
    warning: "bg-amber-400",
    danger: "bg-rose-500",
  }[tone];

  return (
    <article className="tg-card relative min-w-0 overflow-hidden p-5 sm:p-6">
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-1 ${barTone}`}
      />
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
        {label}
      </p>
      <p className={`mt-3 text-3xl font-extrabold tracking-tight tabular-nums ${valueTone}`}>
        {value}
      </p>
      {caption && (
        <p className="mt-2 text-xs leading-5 text-slate-500">{caption}</p>
      )}
    </article>
  );
}

export function PaginationControls({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col gap-3 border-t border-slate-100 px-4 py-3.5 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <p aria-live="polite">
        Showing <span className="font-semibold text-slate-900">{start}–{end}</span> of {total}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="tg-button-secondary px-3.5 py-1.5 text-xs"
        >
          Previous
        </button>
        <span className="min-w-16 text-center font-bold text-teal-700">
          {page} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(pageCount, page + 1))}
          disabled={page >= pageCount}
          className="tg-button-secondary px-3.5 py-1.5 text-xs"
        >
          Next
        </button>
      </div>
    </nav>
  );
}
