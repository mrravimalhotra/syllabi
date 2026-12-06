"use client";

import { StatusBadge, ViewPagesLink } from "@/app/dashboard/library/_parts/BookParts";
import { ScanQuality } from "@/app/dashboard/library/_parts/ScanQuality";
import type { DocumentRowView } from "@/app/dashboard/library/_parts/upload-helpers";
import { EditBookDetails, type BookLabels } from "@/app/dashboard/library/_parts/EditBookDetails";
import { EditableName } from "@/components/EditableName";
import { BookIcon, DownloadIcon, TrashIcon } from "@/components/icons";
import { Alert, Badge, EmptyState, Spinner, button, card, cx, link } from "@/components/ui";
import { sourceTypeLabel } from "@/lib/format";

interface Props {
  documents: DocumentRowView[];
  loadFailed: boolean;
  /** Books being deleted right now. */
  deleting: string[];
  /** Books being made into a PDF to download right now. */
  downloading: string[];
  /** Books whose scan quality is being worked out right now. */
  checking: string[];
  /** Book id → why the last action on it failed. */
  errors: Record<string, string>;
  /** An upload that stopped part-way, or a book whose pages never arrived. */
  isUnfinished: (d: DocumentRowView) => boolean;
  onRename: (id: string, title: string) => Promise<void>;
  onSaveLabels: (id: string, labels: BookLabels) => Promise<void>;
  onDelete: (d: DocumentRowView) => void;
  onDownload: (d: DocumentRowView) => void;
  onCheckScan: (d: DocumentRowView) => void;
  onRetry: (id: string) => void;
  onRemoveUnfinished: () => void;
}

/** "Your books": each book with its reading progress, and the ways to rename, label, retry or delete it. */
export function BookList({
  documents,
  loadFailed,
  deleting,
  downloading,
  checking,
  errors,
  isUnfinished,
  onRename,
  onSaveLabels,
  onDelete,
  onDownload,
  onCheckScan,
  onRetry,
  onRemoveUnfinished,
}: Props) {
  const unfinishedCount = documents.filter(isUnfinished).length;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">Your books</h2>
        <div className="flex items-baseline gap-3">
          {unfinishedCount > 0 && (
            <button type="button" onClick={onRemoveUnfinished} className={cx(link, "text-xs text-red-600")}>
              Delete {unfinishedCount} unfinished upload{unfinishedCount === 1 ? "" : "s"}
            </button>
          )}
          {documents.length > 0 && <span className="text-xs text-slate-400">{documents.length} in total</span>}
        </div>
      </div>
      {loadFailed ? (
        <Alert tone="error">Couldn&apos;t load your books. Check your connection and reload the page.</Alert>
      ) : documents.length === 0 ? (
        <EmptyState
          icon={<BookIcon className="h-6 w-6" />}
          title="No books yet"
          description="Add your first book above. Answers will then come from its pages."
        />
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
          {documents.map((d) => (
            <li key={d.id} className={cx(card, "flex min-w-0 items-start gap-3 p-4")}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <BookIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <BookHeading d={d} unfinished={isUnfinished(d)} onRename={onRename} onSaveLabels={onSaveLabels} />
                <ScanQuality scan={d.scan ?? null} />
                <ViewPagesLink doc={d} />
                {d.status === "ready" && !d.scan && !d.shared && (
                  <button type="button" onClick={() => onCheckScan(d)} disabled={checking.includes(d.id)} className={cx(link, "text-xs")}>
                    {checking.includes(d.id) ? "Checking the scan..." : "Check scan quality"}
                  </button>
                )}
                {d.pages && d.pages.failed > 0 && d.status !== "processing" && (
                  <p className="text-xs text-red-600">
                    {d.pages.failed} page{d.pages.failed === 1 ? "" : "s"} couldn&apos;t be read: {d.pages.problems.join(" ")}{" "}
                    <button type="button" onClick={() => onRetry(d.id)} className={cx(link, "text-xs")}>
                      Try {d.pages.failed === 1 ? "it" : "them"} again
                    </button>
                  </p>
                )}
                {d.pages && d.status === "processing" && d.pages.problems.length > 0 && !d.pages.waitingUntil && !d.pages.allowancePaused && (
                  <p className="text-xs text-amber-700">
                    Some pages are taking longer and will be tried again shortly. Reason: {d.pages.problems[0]}
                  </p>
                )}
                {errors[d.id] && <p className="text-xs text-red-600">{errors[d.id]}</p>}
              </div>
              <button
                onClick={() => onDownload(d)}
                disabled={downloading.includes(d.id) || d.status === "failed"}
                className={button.icon}
                aria-label={`Download "${d.title}" as a PDF`}
                title="Download as PDF"
              >
                {downloading.includes(d.id) ? <Spinner className="h-4.5 w-4.5" /> : <DownloadIcon className="h-4.5 w-4.5" />}
              </button>
              {!d.shared && (
              <button
                onClick={() => onDelete(d)}
                disabled={deleting.includes(d.id)}
                className={button.iconDanger}
                aria-label={`Delete "${d.title}"`}
                title="Delete"
              >
                {deleting.includes(d.id) ? <Spinner className="h-4.5 w-4.5" /> : <TrashIcon className="h-4.5 w-4.5" />}
              </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A book's name, labels and status; a shared book's can't be changed, so they are shown plain. */
function BookHeading({
  d,
  unfinished,
  onRename,
  onSaveLabels,
}: {
  d: DocumentRowView;
  unfinished: boolean;
  onRename: Props["onRename"];
  onSaveLabels: Props["onSaveLabels"];
}) {
  const labels = (
    <p className="truncate text-xs text-slate-500">{[d.grade, d.subject, d.chapter, sourceTypeLabel(d.source_type)].filter(Boolean).join(" · ")}</p>
  );
  if (d.shared) {
    return (
      <>
        <p className="truncate text-sm font-medium text-slate-900">{d.title}</p>
        {labels}
        <Badge tone="brand">Shared with you: use it, but it can&apos;t be changed</Badge>
      </>
    );
  }
  return (
    <>
      <EditableName value={d.title} onSave={(title) => onRename(d.id, title)} className="text-sm font-medium text-slate-900" />
      {labels}
      <EditBookDetails id={d.id} labels={{ subject: d.subject, grade: d.grade, chapter: d.chapter ?? null }} onSave={(labels) => onSaveLabels(d.id, labels)} />
      <StatusBadge status={d.status} unfinished={unfinished} pages={d.pages} />
    </>
  );
}
