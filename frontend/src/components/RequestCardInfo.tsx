import { getContentTypeLabel } from "../utils/getContentTypeLabel";
import type { ReactNode } from "react";
import { CalendarDays, FileText, ListChecks, Sparkles } from "lucide-react";
import type { StudentNoteRequest, StudentNoteSubmission } from "../types";
import { formatRequestDeadline } from "../utils/formatRequestDeadline";
import { NoteRequestPriorityBadge } from "./NoteRequestPriority";
import "../pages/StudentMarketplaceBoard.css";

export function RequestCardInfo({ item, status }: {
  item: StudentNoteRequest | StudentNoteSubmission;
  status?: ReactNode;
}) {
  const request = "contentType" in item ? item : null;
  const title = "title" in item ? item.title : item.courseName;
  const subtitle = request ? request.topic : item.courseName;
  return <>
    <div className={status ? "marketplace-listing__header student-request-card__top" : "marketplace-listing__header"}>
      <div className={status ? "student-request-card__icon" : "marketplace-card__icon"} aria-hidden="true">
        {request?.contentType === "StudyQuestions" ? <ListChecks size={21} />
          : request?.contentType === "DetailedSummary" ? <Sparkles size={21} />
            : <FileText size={21} />}
      </div>
      <div className={status ? "marketplace-listing__title student-request-card__title" : "marketplace-listing__title"}>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      {status ?? <NoteRequestPriorityBadge priority={request?.priority} />}
    </div>

    <div className="marketplace-listing__details">
      <div className="marketplace-listing__academic">
        {[item.universityName, item.departmentName, request && `${request.classLevel}. sınıf`].filter(Boolean).join(" · ")}
      </div>
      {request && <div className="marketplace-listing__requirements">
        <span className="marketplace-listing__pill">
          {getContentTypeLabel(request.contentType)}{request.questionCount ? ` · ${request.questionCount} soru` : ""}
        </span>
        {request.expiresAt && <span className="marketplace-listing__deadline">
          <CalendarDays size={14} aria-hidden="true" />
          <time dateTime={request.expiresAt}>Son Gün: {formatRequestDeadline(request.expiresAt)}</time>
        </span>}
      </div>}
    </div>

    {request?.additionalNotes && (
      <p className="marketplace-listing__note"><strong>Ek açıklama</strong> {request.additionalNotes}</p>
    )}
  </>;
}
