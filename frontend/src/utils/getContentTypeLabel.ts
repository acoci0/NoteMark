export function getContentTypeLabel(
  contentType: string
) {
  switch (contentType) {
    case "NoteOnly":
      return "Yalnızca ders notu";

    case "DetailedSummary":
      return "Ders notunun detaylı özeti";

    case "StudyQuestions":
      return "Çalışma soruları";

    case "Legacy":
      return "Eski talep";

    default:
      return contentType;
  }
}
