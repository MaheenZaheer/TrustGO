import type { ReactNode } from "react";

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
    <header className="mb-7 flex flex-col gap-4 border-b border-[#dce9e4] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#078879]">
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-[#163b36] sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#607a75]">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2">{action}</div>}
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
    default: "text-[#163b36]",
    positive: "text-[#078879]",
    warning: "text-amber-700",
    danger: "text-rose-700",
  }[tone];

  return (
    <article className="tg-card min-w-0 p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#71877f]">
        {label}
      </p>
      <p className={`mt-3 text-3xl font-bold tracking-tight ${valueTone}`}>{value}</p>
      {caption && <p className="mt-2 text-xs leading-5 text-[#71877f]">{caption}</p>}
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
      className="flex flex-col gap-3 border-t border-[#eaf1ed] px-4 py-3 text-xs text-[#607a75] sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <p aria-live="polite">
        Showing <span className="font-semibold text-[#183b38]">{start}–{end}</span> of {total}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="tg-button-secondary px-3 py-2 text-xs"
        >
          Previous
        </button>
        <span className="min-w-16 text-center font-semibold text-[#315b55]">
          {page} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(pageCount, page + 1))}
          disabled={page >= pageCount}
          className="tg-button-secondary px-3 py-2 text-xs"
        >
          Next
        </button>
      </div>
    </nav>
  );
}
