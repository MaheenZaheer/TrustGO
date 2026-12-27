import Image from "next/image";
import { useEffect } from "react";

type DocumentPreviewDialogProps = {
  title: string;
  contentType: string;
  signedUrl: string;
  onClose: () => void;
  onDownload: () => void;
  downloading?: boolean;
};

export function DocumentPreviewDialog({
  title,
  contentType,
  signedUrl,
  onClose,
  onDownload,
  downloading = false,
}: DocumentPreviewDialogProps) {
  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/75 p-3 sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-preview-title"
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="document-preview-title" className="truncate text-sm font-bold text-slate-900">
              {title}
            </h2>
            <p className="text-xs text-slate-500">Secure preview · link expires shortly</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onDownload}
              disabled={downloading}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {downloading ? "Preparing…" : "Download copy"}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document preview"
              className="rounded-lg px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100"
            >
              Close
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-2 sm:p-4">
          {contentType.startsWith("image/") ? (
            <div className="flex min-h-[55vh] items-center justify-center">
              <Image
                src={signedUrl}
                alt={title}
                width={1600}
                height={1200}
                unoptimized
                className="max-h-[76vh] w-auto max-w-full rounded-lg object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
          ) : contentType === "application/pdf" ? (
            <iframe
              src={signedUrl}
              title={title}
              className="h-[76vh] min-h-[480px] w-full rounded-lg bg-white"
              referrerPolicy="no-referrer"
            />
          ) : (
            <p className="p-8 text-center text-sm text-slate-600">
              This document type cannot be previewed in the browser. Use Download copy.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
