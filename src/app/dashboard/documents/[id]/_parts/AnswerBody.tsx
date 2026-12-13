"use client";

import { AnswerView, type Answer } from "@/components/AnswerView";
import { TrashIcon } from "@/components/icons";
import { PdfButton } from "@/components/PdfButton";
import { StudyPackView } from "@/components/study-pack/StudyPackView";
import { WorkedExampleView } from "@/components/worked/WorkedExampleView";
import { Alert, button } from "@/components/ui";
import { formatDate, taskLabel } from "@/lib/format";
import type { StudyPack } from "@/lib/study-pack/types";
import { solve } from "@/lib/worked/detect";
import type { WorkedProblem } from "@/lib/worked/types";

export type SavedAnswer = Answer & {
  id: string;
  taskType: string;
  createdAt: string;
  text: string | null;
  pack: StudyPack | null;
  worked: WorkedProblem | null;
  /** From a library shared while testing: shown and downloadable, but not deleted, followed up or edited. */
  shared?: boolean;
  /** How to ask it again afresh; null when it can't be (made from photos, or a shared answer). */
  again?: { task: string; solveAll: boolean } | null;
};

/** The saved answer as it should be shown: a worked example, a study pack, an old PDF-only answer, or a written answer. */
export function AnswerBody({ answer, onDelete }: { answer: SavedAnswer; onDelete: () => void }) {
  const remove = (label: string) =>
    answer.shared ? undefined : (
      <button type="button" onClick={onDelete} className={button.smallDanger} aria-label={`Delete this ${label}`}>
        <TrashIcon className="h-4 w-4" /> Delete
      </button>
    );
  return (
    <>
      {answer.worked && solve(answer.worked) ? (
        <WorkedExampleView
          example={solve(answer.worked)!}
          pdfUrl={answer.pdfUrl}
          actions={remove("worked example")}
        />
      ) : answer.pack ? (
        <StudyPackView
          pack={answer.pack}
          answerId={answer.shared ? null : answer.id}
          pdfUrl={answer.pdfUrl}
          meta={formatDate(answer.createdAt)}
          actions={remove("study pack")}
        />
      ) : answer.text === null ? (
        <Alert tone="info">
          This older answer was saved as a PDF only.{" "}
          {answer.pdfUrl && (
            <PdfButton url={answer.pdfUrl} name={answer.title} className="font-medium underline">
              Open the PDF
            </PdfButton>
          )}
          .
        </Alert>
      ) : (
        <AnswerView
          answer={{ ...answer, text: answer.text, id: answer.shared ? null : answer.id }}
          meta={`${taskLabel(answer.taskType)} · ${formatDate(answer.createdAt)}`}
          actions={remove("answer")}
        />
      )}
    </>
  );
}
