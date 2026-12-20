import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  GraduationCap,
  Info,
  Plus,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

import {
  useCallback,
  useId,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { createPortal } from "react-dom";
import { isAxiosError } from "axios";

import studentApi from "../api/studentClient";
import StudentAccountStatus from "../components/StudentAccountStatus";
import { playStudentVerificationGenie } from "../utils/studentVerificationGenie";

import StudentComplaintDialog from "../components/StudentComplaintDialog";

import { useStudentAuth } from "../auth/StudentAuthContext";

import type {
  AcademicProgram,
  AcademicUnit,
  AcademicUniversity,
  StudentVerificationItem,
} from "../types";

type ApiErrorResponse = {
  code?: string;
  message?: string;
};

type VerificationField = "university" | "unit" | "program" | "date" | "file";

const VERIFICATION_FIELDS: Record<VerificationField, string> = {
  university: "#notmarket-university-search",
  unit: "#notmarket-academic-unit-search",
  program: "#notmarket-academic-program-search",
  date: 'input[name="notmarket-document-issue-date"]',
  file: 'input[name="notmarket-student-document"]',
};

const UNCERTAIN_NOTICE = "Gönderimin sonucu henüz doğrulanamadı. Listede bir başvuru görünmesi veya görünmemesi, bu PDF'nin sonucunu kanıtlamaz. Yeniden belge göndermeden önce durumu tekrar kontrol edin.";

// Only the uncertainty flag is persisted, not the PDF or form contents.
function readPendingVerification(key: string): boolean {
  try { return window.sessionStorage.getItem(key) === "1"; }
  catch { return false; }
}

function isDefiniteVerificationRejection(error: unknown): boolean {
  if (!isAxiosError<ApiErrorResponse>(error) || !error.response) return false;
  const { status, data } = error.response;
  return (status === 400 && (data?.code === "INVALID_DOCUMENT" || data?.code === "INVALID_DOCUMENT_DATE")) ||
    (status === 409 && (data?.code === "DUPLICATE_DOCUMENT" || data?.code === "PENDING_VERIFICATION" || data?.code === "ACTIVE_VERIFICATION"));
}

type ActiveStudentResponse = {
  activeCount: number;
  windowSeconds: number;
};

const MAX_FILE_SIZE =
  10 * 1024 * 1024;


const profileMathSymbols = [
  "∑",
  "∫",
  "π",
  "√",
  "Δ",
  "λ",
  "∞",
  "θ",
  "α",
  "β",
  "∂",
  "≈",
  "∇",
  "μ",
  "φ",
  "×",
  "σ",
  "∈",
  "∀",
  "ℝ",
  "⊂",
  "⊆",
  "≠",
  "≡",
  "∝",
  "⊕",
  "∴",
  "∵",
  "∪",
  "∩",
  "⊥",
  "∮",
  "∅",
] as const;

export default function StudentProfilePage() {

  const mathLayerRef =
    useRef<HTMLDivElement | null>(null);

  const {
    student,
  } = useStudentAuth();

  const [items, setItems] =
    useState<StudentVerificationItem[]>([]);

  const [loading, setLoading] =
    useState(true);


  const [showForm, setShowForm] =
    useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const pendingVerificationKey = `notmark-verification-uncertain:${student?.id ?? "unknown"}`;
  const [pendingAttempt, setPendingAttempt] = useState(() => readPendingVerification(pendingVerificationKey));
  const [fieldError, setFieldError] = useState<{ field: VerificationField; text: string } | null>(null);
  const [submissionError, setSubmissionError] = useState(pendingAttempt ? UNCERTAIN_NOTICE : "");
  const formLocked = submitting || pendingAttempt;

  const [deletingId, setDeletingId] =
    useState<string | null>(null);

  const [message, setMessage] =
    useState("");

  // NOTMARK_PROFILE_NOTICE_V2
  const successNotice =
    message === "Öğrenci belgeniz incelemeye gönderildi." ||
    message === "Doğrulama başvurunuz başarıyla silindi." ||
    message === "Reddedilen doğrulama listenizden kaldırıldı.";

  useEffect(() => {
    if (!successNotice) return;

    const timer = window.setTimeout(() => {
      setMessage((current) =>
        current === message ? "" : current
      );
    }, 6400);

    return () => window.clearTimeout(timer);
  }, [message, successNotice]);

  const [
    activeStudentCount,
    setActiveStudentCount,
  ] = useState(1);

  /*
   * Üniversite autocomplete state'leri.
   */
  const [
    universityQuery,
    setUniversityQuery,
  ] = useState("");

  const [
    selectedUniversity,
    setSelectedUniversity,
  ] = useState<AcademicUniversity | null>(
    null
  );

  const [
    universityResults,
    setUniversityResults,
  ] = useState<AcademicUniversity[]>([]);

  const [
    universitySearching,
    setUniversitySearching,
  ] = useState(false);

  const [
    universityDropdownOpen,
    setUniversityDropdownOpen,
  ] = useState(false);

  const [
    highlightedUniversityIndex,
    setHighlightedUniversityIndex,
  ] = useState(-1);

  const universityInputFocusedRef =
    useRef(false);

  const universityEditorRef =
    useRef<HTMLDivElement | null>(null);

  /*
   * Akademik birim autocomplete state'leri.
   */
  const [
    academicUnitQuery,
    setAcademicUnitQuery,
  ] = useState("");

  const [
    selectedAcademicUnit,
    setSelectedAcademicUnit,
  ] = useState<AcademicUnit | null>(
    null
  );

  const [
    academicUnitResults,
    setAcademicUnitResults,
  ] = useState<AcademicUnit[]>([]);

  const [
    academicUnitSearching,
    setAcademicUnitSearching,
  ] = useState(false);

  const [
    academicUnitDropdownOpen,
    setAcademicUnitDropdownOpen,
  ] = useState(false);

  const [
    highlightedAcademicUnitIndex,
    setHighlightedAcademicUnitIndex,
  ] = useState(-1);

  const academicUnitInputFocusedRef =
    useRef(false);

  const academicUnitEditorRef =
    useRef<HTMLDivElement | null>(null);

  /*
   * Bölüm / program autocomplete state'leri.
   */
  const [
    academicProgramQuery,
    setAcademicProgramQuery,
  ] = useState("");

  const [
    selectedAcademicProgram,
    setSelectedAcademicProgram,
  ] = useState<AcademicProgram | null>(
    null
  );

  const [
    academicProgramResults,
    setAcademicProgramResults,
  ] = useState<AcademicProgram[]>([]);

  const [
    academicProgramSearching,
    setAcademicProgramSearching,
  ] = useState(false);

  const [
    academicProgramDropdownOpen,
    setAcademicProgramDropdownOpen,
  ] = useState(false);

  const [
    highlightedAcademicProgramIndex,
    setHighlightedAcademicProgramIndex,
  ] = useState(-1);

  const academicProgramInputFocusedRef =
    useRef(false);

  const academicProgramEditorRef =
    useRef<HTMLDivElement | null>(null);

  /*
   * Belge alanları.
   */
  const [
    documentIssueDate,
    setDocumentIssueDate,
  ] = useState("");

  const [document, setDocument] =
    useState<File | null>(null);

  /*
   * Öğrencinin doğrulamalarını getirir.
   */
  const load = useCallback(async () => {
    setLoading(true);

    try {
      const { data } =
        await studentApi.get<
          StudentVerificationItem[]
        >(
          "/student/verifications"
        );

      setItems(data);
    } catch (error: unknown) {
      setMessage(
        getErrorMessage(
          error,
          "Doğrulamalar yüklenirken bir hata oluştu."
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /*
   * Öğrenci panelindeki aktif oturum
   * sayısını periyodik olarak yeniler.
   */
  useEffect(() => {
    let cancelled =
      false;

    const loadActiveStudents =
      async () => {
        try {
          const { data } =
            await studentApi.get<
              ActiveStudentResponse
            >(
              "/analytics/active-students"
            );

          const count = data?.activeCount;

          if (
            !cancelled &&
            typeof count === "number" &&
            Number.isSafeInteger(count) &&
            count >= 0
          ) {
            setActiveStudentCount(
              Math.max(1, count)
            );
          }
        } catch {
          /*
           * Sayaç hatası profil ekranını
           * etkilememelidir.
           */
        }
      };

    void loadActiveStudents();

    const timer =
      window.setInterval(
        () => {
          void loadActiveStudents();
        },
        30_000
      );

    return () => {
      cancelled =
        true;

      window.clearInterval(
        timer
      );
    };
  }, []);

  /*
   * contentEditable alanların görünen
   * metinlerini React state'leriyle
   * senkronize eder.
   */
  useEffect(() => {
    const editor =
      universityEditorRef.current;

    if (
      editor &&
      editor.textContent !== universityQuery
    ) {
      editor.textContent =
        universityQuery;
    }
  }, [universityQuery]);

  useEffect(() => {
    const editor =
      academicUnitEditorRef.current;

    if (
      editor &&
      editor.textContent !== academicUnitQuery
    ) {
      editor.textContent =
        academicUnitQuery;
    }
  }, [academicUnitQuery]);

  useEffect(() => {
    const editor =
      academicProgramEditorRef.current;

    if (
      editor &&
      editor.textContent !==
        academicProgramQuery
    ) {
      editor.textContent =
        academicProgramQuery;
    }
  }, [academicProgramQuery]);

  /*
   * Üniversite araması.
   */
  useEffect(() => {
    const query =
      universityQuery.trim();

    if (
      selectedUniversity &&
      query === selectedUniversity.name
    ) {
      setUniversityResults([]);
      setUniversityDropdownOpen(false);
      setUniversitySearching(false);
      setHighlightedUniversityIndex(-1);

      return;
    }

    if (query.length < 2) {
      setUniversityResults([]);
      setUniversityDropdownOpen(false);
      setUniversitySearching(false);
      setHighlightedUniversityIndex(-1);

      return;
    }

    const controller =
      new AbortController();

    const timer =
      window.setTimeout(
        async () => {
          setUniversitySearching(true);

          setUniversityDropdownOpen(
            universityInputFocusedRef.current
          );

          try {
            const { data } =
              await studentApi.get<
                AcademicUniversity[]
              >(
                "/academic/universities",
                {
                  params: {
                    search: query,
                  },
                  signal:
                    controller.signal,
                }
              );

            setUniversityResults(data);

            setHighlightedUniversityIndex(
              data.length > 0
                ? 0
                : -1
            );

            setUniversityDropdownOpen(
              universityInputFocusedRef.current
            );
          } catch (error: unknown) {
            if (!controller.signal.aborted) {
              console.error(
                "Üniversite arama hatası:",
                error
              );

              setUniversityResults([]);
              setHighlightedUniversityIndex(-1);

              setUniversityDropdownOpen(
                universityInputFocusedRef.current
              );
            }
          } finally {
            if (!controller.signal.aborted) {
              setUniversitySearching(false);
            }
          }
        },
        300
      );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    universityQuery,
    selectedUniversity,
  ]);

  /*
   * Seçili üniversiteye bağlı akademik
   * birimlerin aranması.
   */
  useEffect(() => {
    const query =
      academicUnitQuery.trim();

    if (!selectedUniversity) {
      setAcademicUnitResults([]);
      setAcademicUnitDropdownOpen(false);
      setAcademicUnitSearching(false);
      setHighlightedAcademicUnitIndex(-1);

      return;
    }

    if (
      selectedAcademicUnit &&
      query === selectedAcademicUnit.name
    ) {
      setAcademicUnitResults([]);
      setAcademicUnitDropdownOpen(false);
      setAcademicUnitSearching(false);
      setHighlightedAcademicUnitIndex(-1);

      return;
    }

    if (query.length < 2) {
      setAcademicUnitResults([]);
      setAcademicUnitDropdownOpen(false);
      setAcademicUnitSearching(false);
      setHighlightedAcademicUnitIndex(-1);

      return;
    }

    const controller =
      new AbortController();

    const timer =
      window.setTimeout(
        async () => {
          setAcademicUnitSearching(true);

          setAcademicUnitDropdownOpen(
            academicUnitInputFocusedRef.current
          );

          try {
            const { data } =
              await studentApi.get<
                AcademicUnit[]
              >(
                "/academic/units",
                {
                  params: {
                    universityId:
                      selectedUniversity.id,
                    search: query,
                  },
                  signal:
                    controller.signal,
                }
              );

            setAcademicUnitResults(data);

            setHighlightedAcademicUnitIndex(
              data.length > 0
                ? 0
                : -1
            );

            setAcademicUnitDropdownOpen(
              academicUnitInputFocusedRef.current
            );
          } catch (error: unknown) {
            if (!controller.signal.aborted) {
              console.error(
                "Akademik birim arama hatası:",
                error
              );

              setAcademicUnitResults([]);
              setHighlightedAcademicUnitIndex(-1);

              setAcademicUnitDropdownOpen(
                academicUnitInputFocusedRef.current
              );
            }
          } finally {
            if (!controller.signal.aborted) {
              setAcademicUnitSearching(false);
            }
          }
        },
        300
      );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    academicUnitQuery,
    selectedAcademicUnit,
    selectedUniversity,
  ]);

  /*
   * Seçili akademik birime bağlı bölüm
   * ve programların aranması.
   */
  useEffect(() => {
    const query =
      academicProgramQuery.trim();

    if (!selectedAcademicUnit) {
      setAcademicProgramResults([]);
      setAcademicProgramDropdownOpen(false);
      setAcademicProgramSearching(false);
      setHighlightedAcademicProgramIndex(-1);

      return;
    }

    if (
      selectedAcademicProgram &&
      query === selectedAcademicProgram.name
    ) {
      setAcademicProgramResults([]);
      setAcademicProgramDropdownOpen(false);
      setAcademicProgramSearching(false);
      setHighlightedAcademicProgramIndex(-1);

      return;
    }

    if (query.length < 2) {
      setAcademicProgramResults([]);
      setAcademicProgramDropdownOpen(false);
      setAcademicProgramSearching(false);
      setHighlightedAcademicProgramIndex(-1);

      return;
    }

    const controller =
      new AbortController();

    const timer =
      window.setTimeout(
        async () => {
          setAcademicProgramSearching(true);

          setAcademicProgramDropdownOpen(
            academicProgramInputFocusedRef.current
          );

          try {
            const { data } =
              await studentApi.get<
                AcademicProgram[]
              >(
                "/academic/programs",
                {
                  params: {
                    academicUnitId:
                      selectedAcademicUnit.id,
                    search: query,
                  },
                  signal:
                    controller.signal,
                }
              );

            setAcademicProgramResults(data);

            setHighlightedAcademicProgramIndex(
              data.length > 0
                ? 0
                : -1
            );

            setAcademicProgramDropdownOpen(
              academicProgramInputFocusedRef.current
            );
          } catch (error: unknown) {
            if (!controller.signal.aborted) {
              console.error(
                "Bölüm/program arama hatası:",
                error
              );

              setAcademicProgramResults([]);
              setHighlightedAcademicProgramIndex(-1);

              setAcademicProgramDropdownOpen(
                academicProgramInputFocusedRef.current
              );
            }
          } finally {
            if (!controller.signal.aborted) {
              setAcademicProgramSearching(false);
            }
          }
        },
        300
      );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    academicProgramQuery,
    selectedAcademicProgram,
    selectedAcademicUnit,
  ]);

  /*
   * Program alanını temizler.
   */
  const resetAcademicProgramSelection = () => {
    academicProgramInputFocusedRef.current =
      false;

    if (academicProgramEditorRef.current) {
      academicProgramEditorRef.current
        .replaceChildren();
    }

    setAcademicProgramQuery("");
    setSelectedAcademicProgram(null);
    setAcademicProgramResults([]);
    setAcademicProgramDropdownOpen(false);
    setAcademicProgramSearching(false);
    setHighlightedAcademicProgramIndex(-1);
  };

  /*
   * Akademik birim ve program alanlarını
   * birlikte temizler.
   */
  const resetAcademicUnitAndProgramSelections =
    () => {
      academicUnitInputFocusedRef.current =
        false;

      if (academicUnitEditorRef.current) {
        academicUnitEditorRef.current
          .replaceChildren();
      }

      setAcademicUnitQuery("");
      setSelectedAcademicUnit(null);
      setAcademicUnitResults([]);
      setAcademicUnitDropdownOpen(false);
      setAcademicUnitSearching(false);
      setHighlightedAcademicUnitIndex(-1);

      resetAcademicProgramSelection();
    };

  /*
   * Üniversite alanındaki metin değişimi.
   */
  const handleUniversityQueryChange = (
    value: string
  ) => {
    setUniversityQuery(value);
    setMessage("");

    if (
      selectedUniversity &&
      value !== selectedUniversity.name
    ) {
      setSelectedUniversity(null);

      resetAcademicUnitAndProgramSelections();
    }

    if (value.trim().length < 2) {
      setUniversityResults([]);
      setUniversityDropdownOpen(false);
      setUniversitySearching(false);
      setHighlightedUniversityIndex(-1);
    }
  };

  /*
   * Üniversite seçimi.
   *
   * Üniversite değiştiğinde önceki akademik
   * birim ve program seçimleri geçersiz olur.
   */
  const selectUniversity = (
    university: AcademicUniversity
  ) => {
    const universityChanged =
      selectedUniversity?.id !==
      university.id;

    setSelectedUniversity(university);
    setUniversityQuery(university.name);
    setUniversityResults([]);
    setUniversityDropdownOpen(false);
    setUniversitySearching(false);
    setHighlightedUniversityIndex(-1);
    setMessage("");

    if (universityChanged) {
      resetAcademicUnitAndProgramSelections();
    }
  };

  /*
   * Akademik birim alanındaki metin değişimi.
   */
  const handleAcademicUnitQueryChange = (
    value: string
  ) => {
    setAcademicUnitQuery(value);
    setMessage("");

    if (
      selectedAcademicUnit &&
      value !== selectedAcademicUnit.name
    ) {
      setSelectedAcademicUnit(null);

      resetAcademicProgramSelection();
    }

    if (value.trim().length < 2) {
      setAcademicUnitResults([]);
      setAcademicUnitDropdownOpen(false);
      setAcademicUnitSearching(false);
      setHighlightedAcademicUnitIndex(-1);
    }
  };

  /*
   * Akademik birim seçimi.
   */
  const selectAcademicUnit = (
    academicUnit: AcademicUnit
  ) => {
    const academicUnitChanged =
      selectedAcademicUnit?.id !==
      academicUnit.id;

    setSelectedAcademicUnit(academicUnit);
    setAcademicUnitQuery(academicUnit.name);
    setAcademicUnitResults([]);
    setAcademicUnitDropdownOpen(false);
    setAcademicUnitSearching(false);
    setHighlightedAcademicUnitIndex(-1);
    setMessage("");

    if (academicUnitChanged) {
      resetAcademicProgramSelection();
    }
  };

  /*
   * Program alanındaki metin değişimi.
   */
  const handleAcademicProgramQueryChange = (
    value: string
  ) => {
    setAcademicProgramQuery(value);
    setMessage("");

    if (
      selectedAcademicProgram &&
      value !== selectedAcademicProgram.name
    ) {
      setSelectedAcademicProgram(null);
    }

    if (value.trim().length < 2) {
      setAcademicProgramResults([]);
      setAcademicProgramDropdownOpen(false);
      setAcademicProgramSearching(false);
      setHighlightedAcademicProgramIndex(-1);
    }
  };

  /*
   * Bölüm / program seçimi.
   */
  const selectAcademicProgram = (
    academicProgram: AcademicProgram
  ) => {
    setSelectedAcademicProgram(
      academicProgram
    );

    setAcademicProgramQuery(
      academicProgram.name
    );

    setAcademicProgramResults([]);
    setAcademicProgramDropdownOpen(false);
    setAcademicProgramSearching(false);
    setHighlightedAcademicProgramIndex(-1);
    setMessage("");
  };

  /*
   * Üniversite klavye navigasyonu.
   */
  const handleUniversityKeyDown = (
    event: KeyboardEvent<HTMLDivElement>
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();

      if (
        universityDropdownOpen &&
        highlightedUniversityIndex >= 0
      ) {
        const university =
          universityResults[
            highlightedUniversityIndex
          ];

        if (university) {
          selectUniversity(university);
        }
      }

      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();

      setUniversityDropdownOpen(false);
      setHighlightedUniversityIndex(-1);

      return;
    }

    if (
      !universityDropdownOpen ||
      universityResults.length === 0
    ) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();

      setHighlightedUniversityIndex(
        (currentIndex) =>
          currentIndex >=
          universityResults.length - 1
            ? 0
            : currentIndex + 1
      );

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      setHighlightedUniversityIndex(
        (currentIndex) =>
          currentIndex <= 0
            ? universityResults.length - 1
            : currentIndex - 1
      );
    }
  };

  /*
   * Akademik birim klavye navigasyonu.
   */
  const handleAcademicUnitKeyDown = (
    event: KeyboardEvent<HTMLDivElement>
  ) => {
    if (!selectedUniversity) {
      event.preventDefault();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();

      if (
        academicUnitDropdownOpen &&
        highlightedAcademicUnitIndex >= 0
      ) {
        const academicUnit =
          academicUnitResults[
            highlightedAcademicUnitIndex
          ];

        if (academicUnit) {
          selectAcademicUnit(
            academicUnit
          );
        }
      }

      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();

      setAcademicUnitDropdownOpen(false);
      setHighlightedAcademicUnitIndex(-1);

      return;
    }

    if (
      !academicUnitDropdownOpen ||
      academicUnitResults.length === 0
    ) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();

      setHighlightedAcademicUnitIndex(
        (currentIndex) =>
          currentIndex >=
          academicUnitResults.length - 1
            ? 0
            : currentIndex + 1
      );

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      setHighlightedAcademicUnitIndex(
        (currentIndex) =>
          currentIndex <= 0
            ? academicUnitResults.length - 1
            : currentIndex - 1
      );
    }
  };

  /*
   * Bölüm / program klavye navigasyonu.
   */
  const handleAcademicProgramKeyDown = (
    event: KeyboardEvent<HTMLDivElement>
  ) => {
    if (!selectedAcademicUnit) {
      event.preventDefault();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();

      if (
        academicProgramDropdownOpen &&
        highlightedAcademicProgramIndex >= 0
      ) {
        const academicProgram =
          academicProgramResults[
            highlightedAcademicProgramIndex
          ];

        if (academicProgram) {
          selectAcademicProgram(
            academicProgram
          );
        }
      }

      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();

      setAcademicProgramDropdownOpen(false);
      setHighlightedAcademicProgramIndex(-1);

      return;
    }

    if (
      !academicProgramDropdownOpen ||
      academicProgramResults.length === 0
    ) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();

      setHighlightedAcademicProgramIndex(
        (currentIndex) =>
          currentIndex >=
          academicProgramResults.length - 1
            ? 0
            : currentIndex + 1
      );

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();

      setHighlightedAcademicProgramIndex(
        (currentIndex) =>
          currentIndex <= 0
            ? academicProgramResults.length - 1
            : currentIndex - 1
      );
    }
  };

  /*
   * Formu tamamen temizler.
   */
  const resetForm = () => {
    universityInputFocusedRef.current =
      false;

    if (universityEditorRef.current) {
      universityEditorRef.current
        .replaceChildren();
    }

    setUniversityQuery("");
    setSelectedUniversity(null);
    setUniversityResults([]);
    setUniversityDropdownOpen(false);
    setUniversitySearching(false);
    setHighlightedUniversityIndex(-1);

    resetAcademicUnitAndProgramSelections();

    setDocumentIssueDate("");
    setDocument(null);
    setFieldError(null);
    setSubmissionError("");
  };

  /*
   * Yeni doğrulama gönderimi.
   */
  const showFieldError = (field: VerificationField, text: string) => {
    setFieldError({ field, text });
    window.document.querySelector<HTMLElement>(VERIFICATION_FIELDS[field])?.focus();
  };

  const readVerificationList = async () => {
    const { data } = await studentApi.get<StudentVerificationItem[]>("/student/verifications");
    if (!Array.isArray(data)) throw new Error("Invalid verification list");
    setItems(data);
    return data;
  };

  const clearPendingSubmission = () => {
    window.sessionStorage.removeItem(pendingVerificationKey);
    setPendingAttempt(false);
  };

  const completeSubmission = (notice: string) => {
    clearPendingSubmission();
    resetForm();
    setShowForm(false);
    setMessage(notice);
  };

  // The list exposes neither a request correlation ID nor the PDF hash.
  // A matching row could be from another tab. GET can refresh the list but
  // cannot determine this upload's result, even when the list is empty.
  const reconcileSubmission = async () => {
    try {
      await readVerificationList();
    } catch {
      // A failed read is also inconclusive.
    }
    setSubmissionError(UNCERTAIN_NOTICE);
  };

  const checkSubmissionStatus = async () => {
    if (!pendingAttempt || submissionLock.current) return;
    submissionLock.current = true;
    setSubmitting(true);
    setSubmissionError("");
    try {
      await reconcileSubmission();
    } finally {
      submissionLock.current = false;
      setSubmitting(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionLock.current || pendingAttempt) return;
    setFieldError(null);
    setSubmissionError("");
    setMessage("");

    if (!selectedUniversity || universityQuery.trim() !== selectedUniversity.name) {
      showFieldError("university", "Arama sonuçlarından geçerli bir Türkiye üniversitesi seçin.");
      return;
    }
    if (!selectedAcademicUnit || academicUnitQuery.trim() !== selectedAcademicUnit.name) {
      showFieldError("unit", "Üniversiteye bağlı geçerli bir akademik birim seçin.");
      return;
    }
    if (!selectedAcademicProgram || academicProgramQuery.trim() !== selectedAcademicProgram.name) {
      showFieldError("program", "Akademik birime bağlı geçerli bir bölüm veya program seçin.");
      return;
    }
    if (!documentIssueDate) {
      showFieldError("date", "Belge tarihini seçmelisiniz.");
      return;
    }
    if (documentIssueDate > getTodayInputValue()) {
      showFieldError("date", "Belge tarihi gelecekte olamaz.");
      return;
    }
    if (documentIssueDate < getMinimumDocumentDateInputValue()) {
      showFieldError("date", "Öğrenci belgesi son 30 gün içinde alınmış olmalıdır.");
      return;
    }
    if (!document) {
      showFieldError("file", "Öğrenci belgesi PDF dosyasını seçmelisiniz.");
      return;
    }
    if (!document.name.toLowerCase().endsWith(".pdf")) {
      showFieldError("file", "Öğrenci belgesi PDF formatında olmalıdır.");
      return;
    }
    if (document.size === 0 || document.size > MAX_FILE_SIZE) {
      showFieldError("file", document.size === 0
        ? "Öğrenci belgesi dosyası boş olamaz."
        : "Öğrenci belgesi en fazla 10 MB olabilir.");
      return;
    }

    // Lock synchronously before the first await; React's disabled state alone
    // is not a sufficient guard against two submit events in the same tick.
    submissionLock.current = true;
    setSubmitting(true);
    let postStarted = false;
    try {
      // Establish a fresh baseline. If this read fails, no POST has started.
      const previous = await readVerificationList();
      const previousIds = new Set(previous.map((record) => record.id));
      const formData = new FormData();
      formData.append("UniversityId", selectedUniversity.id);
      formData.append("AcademicUnitId", selectedAcademicUnit.id);
      formData.append("AcademicProgramId", selectedAcademicProgram.id);
      formData.append("DocumentIssueDate", documentIssueDate);
      formData.append("Document", document);

      // Persist before invoking POST so even a reload during transmission
      // cannot turn an uncertain outcome into a new upload in this tab.
      window.sessionStorage.setItem(pendingVerificationKey, "1");
      postStarted = true;
      const response = await studentApi.post<StudentVerificationItem>("/student/verifications", formData);
      const created = response.data;
      if (response.status === 201 && typeof created?.id === "string" && created.id &&
          !previousIds.has(created.id) && created.status === "Pending") {
        setItems((current) => [created, ...current.filter((record) => record.id !== created.id)]);
        completeSubmission("Öğrenci belgeniz incelemeye gönderildi.");
      } else {
        setPendingAttempt(true);
        await reconcileSubmission();
      }
    } catch (error: unknown) {
      if (!postStarted) {
        setSubmissionError("Başvuru durumu alınamadı. Belgeniz gönderilmedi. Bağlantınızı kontrol edip tekrar deneyin.");
      } else if (isDefiniteVerificationRejection(error) && isAxiosError<ApiErrorResponse>(error) && error.response) {
        clearPendingSubmission();
        const code = error.response.data?.code;
        const text = getErrorMessage(error, "Belge gönderilemedi. Bilgileri kontrol edip tekrar deneyin.");
        if (code === "INVALID_DOCUMENT") {
          setFieldError({ field: "file", text });
        } else if (code === "INVALID_DOCUMENT_DATE") {
          setFieldError({ field: "date", text });
        } else {
          setSubmissionError(text);
        }
        if (error.response.status === 409) {
          try { await readVerificationList(); } catch { /* preserve the server rejection */ }
        }
      } else {
        // Timeout, lost response, 5xx or other ambiguous transport outcome.
        // Never retry the POST automatically, even if GET returns an empty list.
        setPendingAttempt(true);
        await reconcileSubmission();
      }
    } finally {
      submissionLock.current = false;
      setSubmitting(false);
    }
  };

  /*
   * Pending doğrulama başvurusunu siler.
   */
  // NOTMARK_GENIE_EFFECT_V6
  const [verificationToDelete, setVerificationToDelete] =
    useState<StudentVerificationItem | null>(null);
  const [deleteDialogBusy, setDeleteDialogBusy] = useState(false);
  const [deleteDialogError, setDeleteDialogError] = useState("");
  const deleteDialogCancelRef = useRef<HTMLButtonElement>(null);
  const deleteDialogPanelRef = useRef<HTMLDivElement>(null);
  const deleteDialogIconRef = useRef<HTMLDivElement>(null);
  const deleteInFlightRef = useRef(false);
  const deleteAbortRef = useRef<AbortController | null>(null);
  const deleteMountedRef = useRef(true);

  useEffect(() => {
    deleteMountedRef.current = true;
    return () => {
      deleteMountedRef.current = false;
      deleteAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!verificationToDelete) return;
    const body = window.document.body;
    const previousOverflow = body.style.overflow;
    const priorFocus = window.document.activeElement;
    body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => {
      deleteDialogCancelRef.current?.focus({ preventScroll: true });
    }, 0);

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!deleteDialogBusy) setVerificationToDelete(null);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = deleteDialogPanelRef.current;
      if (!dialog) return;
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      if (!buttons.length) { event.preventDefault(); return; }
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      const active = window.document.activeElement;
      if (!dialog.contains(active)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    window.document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      body.style.overflow = previousOverflow;
      window.document.removeEventListener("keydown", onKeyDown, true);
      if (priorFocus instanceof HTMLElement && priorFocus.isConnected) {
        priorFocus.focus({ preventScroll: true });
      }
    };
  }, [verificationToDelete, deleteDialogBusy]);

  const deleteVerification = async (item: StudentVerificationItem) => {
    if (item.status !== "Pending" && item.status !== "Rejected") {
      setMessage("Yalnızca incelemedeki veya reddedilen doğrulamalar silinebilir.");
      return;
    }
    if (deleteInFlightRef.current) return;
    setDeleteDialogError("");
    setVerificationToDelete(item);
  };

  const confirmDeleteVerification = async () => {
    const item = verificationToDelete;
    if (!item || deleteInFlightRef.current) return;
    if (item.status !== "Pending" && item.status !== "Rejected") return;

    deleteInFlightRef.current = true;
    setDeleteDialogBusy(true);
    setDeletingId(item.id);
    setDeleteDialogError("");
    setMessage("");
    const controller = new AbortController();
    deleteAbortRef.current = controller;
    let deleted = false;

    // NOTMARK_DELETE_NOTICE_AFTER_GENIE_V1
    const successMessage = item.status === "Rejected"
      ? "Reddedilen doğrulama listenizden kaldırıldı."
      : "Doğrulama başvurunuz başarıyla silindi.";

    const finish = () => {
      if (!deleteMountedRef.current) return;
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setVerificationToDelete(null);
    };
    try {
      await studentApi.delete(`/student/verifications/${item.id}`);
      deleted = true;

      const motionOff = window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        window.document.querySelector(".student-app-shell")?.getAttribute("data-motion") === "off";
      if (motionOff) finish();
      else await playStudentVerificationGenie({
        panel: deleteDialogPanelRef.current,
        icon: deleteDialogIconRef.current,
        onCovered: finish,
        signal: controller.signal,
      });

      // Genie Effect tamamen bitti.
      // Panel yeniden göründü.
      // Bildirimin 5 + 1,4 saniyelik süresi şimdi başlar.
      if (
        deleteMountedRef.current &&
        !controller.signal.aborted
      ) {
        setMessage(successMessage);
      }
    } catch (error: unknown) {
      if (deleted) {
        finish();

        if (
          deleteMountedRef.current &&
          !controller.signal.aborted
        ) {
          setMessage(successMessage);
        }
      } else {
        const errorMessage = getErrorMessage(error, "Doğrulama silinirken hata oluştu.");
        if (deleteMountedRef.current) {
          setDeleteDialogError(errorMessage);
          setMessage(errorMessage);
        }
      }
    } finally {
      deleteAbortRef.current = null;
      deleteInFlightRef.current = false;
      if (deleteMountedRef.current) {
        setDeleteDialogBusy(false);
        setDeletingId(null);
      }
    }
  };

  const toggleForm = () => {
    if (submissionLock.current || pendingAttempt) return;
    const nextValue =
      !showForm;

    if (!nextValue) {
      resetForm();
    }

    setShowForm(nextValue);
    setMessage("");
  };




  // NOTMARK MATH POINTER ENGINE V34
  // Serbest süzülme: CSS iç katman / Savrulma: JS dış katman.
  useEffect(() => {
    if (loading) return;

    const layer = mathLayerRef.current;
    const page = layer?.parentElement;
    if (!layer || !page) return;

    const shell = page.closest<HTMLElement>(".student-app-shell");
    const finePointer = window.matchMedia(
      "(hover: hover) and (pointer: fine)"
    );
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    );

    type Particle = {
      element: HTMLElement;
      homeX: number;
      homeY: number;
      x: number;
      y: number;
      vx: number;
      vy: number;
      angle: number;
      va: number;
    };

    const particles: Particle[] = Array.from(
      layer.querySelectorAll<HTMLElement>(
        ".notmark-profile-math-particle"
      )
    ).map((element) => ({
      element,
      homeX: 0,
      homeY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: 0,
      va: 0,
    }));

    if (particles.length !== 33) return;

    let frame = 0;
    let previousTime = 0;
    let pointerInside = false;
    let pointerX = 0;
    let pointerY = 0;

    const motionEnabled = () =>
      finePointer.matches &&
      !reduced.matches &&
      shell?.getAttribute("data-motion") !== "off" &&
      shell?.getAttribute("data-motion") !== "reduced";

    // NOTMARK DYNAMIC DISTRIBUTION V36
    // Her bölge için dengeli kota ve minimum mesafeli nokta seçimi.
    // V34 fizik/animasyon motoruna dokunulmaz.
    const measure = () => {
      const width = page.clientWidth;
      const height = page.clientHeight;
      if (width < 80 || height < 120) return;

      const visible = particles.filter(
        (p) => window.getComputedStyle(p.element).display !== "none"
      );
      if (!visible.length) return;

      const pageRect = page.getBoundingClientRect();
      const section = page.querySelector<HTMLElement>(
        ".student-profile-section"
      );
      const header = page.querySelector<HTMLElement>(
        ".student-profile-header"
      );
      const sectionRect = section?.getBoundingClientRect();
      const headerRect = header?.getBoundingClientRect();

      const panel = sectionRect ? {
        left: sectionRect.left - pageRect.left,
        right: sectionRect.right - pageRect.left,
        top: sectionRect.top - pageRect.top,
        bottom: sectionRect.bottom - pageRect.top,
      } : {
        left: width * 0.18,
        right: width * 0.82,
        top: height * 0.36,
        bottom: height * 0.76,
      };

      const heroBottom = headerRect
        ? headerRect.bottom - pageRect.top
        : Math.min(370, height * 0.35);
      const edge = Math.min(28, width * 0.045);
      const gap = width < 760 ? 24 : 64;
      const usableBottom = height - edge;

      type Zone = {
        name: "upperLeft" | "upperRight" | "left" | "right" | "bottom" | "fallback";
        left: number;
        right: number;
        top: number;
        bottom: number;
        weight: number;
      };
      const zones: Zone[] = [];
      const addZone = (
        name: Zone["name"],
        left: number,
        top: number,
        right: number,
        bottom: number,
        weight: number
      ) => {
        const z: Zone = {
          name,
          left: Math.max(edge, left),
          right: Math.min(width - edge, right),
          top: Math.max(edge, top),
          bottom: Math.min(usableBottom, bottom),
          weight,
        };
        if (z.right - z.left >= 32 && z.bottom - z.top >= 55) {
          zones.push(z);
        }
      };

      // Üstteki karşılama metninin önüne sembol yerleştirmiyoruz.
      addZone("upperLeft", edge, edge, panel.left - gap, heroBottom - 14, 0.2);
      addZone("upperRight", panel.right + gap, edge, width - edge, heroBottom - 14, 0.2);
      // Panelin iki yanındaki dikey şeritler.
      addZone("left", edge, heroBottom + 14, panel.left - gap, panel.bottom + 20, 1.35);
      addZone("right", panel.right + gap, heroBottom + 14, width - edge, panel.bottom + 20, 1.35);
      // Panel uzadıkça alt şerit de beraber aşağı iner.
      addZone("bottom", edge, panel.bottom + gap, width - edge, usableBottom, 1.0);
      if (!zones.length) {
        addZone("fallback", edge, Math.min(heroBottom + 8, height * 0.55),
          width - edge, usableBottom, 1);
      }
      if (!zones.length) return;

      const find = (name: Zone["name"]) => zones.find((z) => z.name === name);
      const quota = new Map<Zone, number>(zones.map((z) => [z, 0]));
      let remaining = visible.length;

      // Karşılama bandında toplam en fazla 2 sembol.
      const upper = [find("upperLeft"), find("upperRight")].filter(
        (z): z is Zone => Boolean(z)
      );
      if (width >= 1000) {
        for (const z of upper) {
          if (remaining <= 0) break;
          quota.set(z, 1);
          remaining--;
        }
      }

      const mainZones = zones.filter((z) =>
        z.name === "left" || z.name === "right" ||
        z.name === "bottom" || z.name === "fallback"
      );
      const active = mainZones.length ? mainZones : zones;
      const area = (z: Zone) =>
        Math.max(1, (z.right - z.left) * (z.bottom - z.top));

      // Alt alan boş kalmasın; panel altı varsa asgari pay ayır.
      const bottom = find("bottom");
      if (bottom && remaining > 0) {
        const base = Math.min(remaining,
          Math.min(12, Math.max(5, Math.round(visible.length * 0.26))));
        quota.set(bottom, base);
        remaining -= base;
      }

      // Artan sembolleri alan ve ağırlıkla birlikte dengeli paylaştır.
      // Her atamada mevcut kotaya göre en düşük doluluk seçilir.
      for (let i = 0; i < remaining; i++) {
        let winner = active[0];
        let best = -Infinity;
        for (const z of active) {
          const capacity = Math.pow(area(z), 0.72) * z.weight;
          const score = capacity / (quota.get(z)! + 1);
          if (score > best) {
            best = score;
            winner = z;
          }
        }
        quota.set(winner, quota.get(winner)! + 1);
      }

      const fractional = (v: number) => v - Math.floor(v);
      const halton = (n: number, base: number) => {
        let result = 0;
        let scale = 1 / base;
        while (n > 0) {
          result += (n % base) * scale;
          n = Math.floor(n / base);
          scale /= base;
        }
        return result;
      };

      type Point = { x: number; y: number };
      const placed: Point[] = [];
      const destinations: Point[] = [];
      const padded = (a: number, b: number, pad: number) =>
        b - a > pad * 2 ? pad : Math.max(1, (b - a) * 0.12);
      const pick = (z: Zone, ordinal: number): Point => {
        const px = padded(z.left, z.right, 13);
        const py = padded(z.top, z.bottom, 15);
        const left = z.left + px;
        const top = z.top + py;
        const dx = Math.max(1, z.right - z.left - 2 * px);
        const dy = Math.max(1, z.bottom - z.top - 2 * py);
        let best: Point = { x: left + dx / 2, y: top + dy / 2 };
        let bestDistance = -1;

        // Blue-noise / best-candidate: adaylardan diğer sembollere
        // en uzak olanı seç. Sabit tohum -> yeniden ölçümde sıçrama yok.
        for (let candidate = 0; candidate < 96; candidate++) {
          const seed = 1 + ordinal * 131 + candidate * 7 + zones.indexOf(z) * 401;
          const x = left + fractional(halton(seed, 2) + 0.127) * dx;
          const y = top + fractional(halton(seed, 3) + 0.319) * dy;
          let closest = Infinity;
          for (const p of placed) {
            const distance = (x - p.x) ** 2 + (y - p.y) ** 2;
            if (distance < closest) closest = distance;
          }
          if (closest > bestDistance) {
            bestDistance = closest;
            best = { x, y };
          }
        }
        placed.push(best);
        return best;
      };

      // Önce kenarlar arasında dönüşümlü ilerle; sonra alt boşluğu doldur.
      const slots = zones.map((zone) => ({zone, remaining: quota.get(zone) ?? 0}));
      let ordinal = 0;
      while (destinations.length < visible.length) {
        const item = slots
          .filter((s) => s.remaining > 0)
          .sort((a, b) => {
            const usedA = (quota.get(a.zone) ?? 0) - a.remaining;
            const usedB = (quota.get(b.zone) ?? 0) - b.remaining;
            const fractionA = usedA / Math.max(1, quota.get(a.zone) ?? 1);
            const fractionB = usedB / Math.max(1, quota.get(b.zone) ?? 1);
            return fractionA - fractionB;
          })[0];
        if (!item) break;
        destinations.push(pick(item.zone, ordinal++));
        item.remaining--;
      }

      visible.forEach((p, index) => {
        const point = destinations[index];
        if (!point) return;
        p.element.style.setProperty("left", `${point.x.toFixed(2)}px`, "important");
        p.element.style.setProperty("top", `${point.y.toFixed(2)}px`, "important");
        p.homeX = point.x + p.element.offsetWidth / 2;
        p.homeY = point.y + p.element.offsetHeight / 2;
      });
    };

    const stopAndReset = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
      pointerInside = false;
      for (const p of particles) {
        p.x = p.y = p.vx = p.vy = p.angle = p.va = 0;
        p.element.style.transform = "";
      }
    };

    const render = (now: number) => {
      frame = 0;
      if (!motionEnabled() || window.document.hidden) {
        stopAndReset();
        return;
      }

      const step = previousTime
        ? Math.min(1.7, Math.max(0.5, (now - previousTime) / 16.667))
        : 1;
      previousTime = now;
      let moving = false;

      particles.forEach((p, index) => {
        let targetX = 0;
        let targetY = 0;
        let targetAngle = 0;

        if (pointerInside) {
          // Sembolün fiziksel merkezi; CSS'teki iç süzülme bağımsızdır.
          const dx = p.homeX + p.x - pointerX;
          const dy = p.homeY + p.y - pointerY;
          const distance = Math.max(1, Math.hypot(dx, dy));
          const radius = 205;

          if (distance < radius) {
            const t = 1 - distance / radius;
            const falloff = t * t * (3 - 2 * t);
            const strength = (70 / (1 + (index % 5) * 0.09)) * falloff;
            targetX = (dx / distance) * strength;
            targetY = (dy / distance) * strength;
            targetAngle = (targetX / 70) * 11;
          }
        }

        const damp = Math.pow(0.79, step);
        p.vx = (p.vx + (targetX - p.x) * 0.105 * step) * damp;
        p.vy = (p.vy + (targetY - p.y) * 0.105 * step) * damp;
        p.va = (p.va + (targetAngle - p.angle) * 0.09 * step) * damp;
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.angle += p.va * step;

        if (
          Math.abs(p.x - targetX) > 0.15 ||
          Math.abs(p.y - targetY) > 0.15 ||
          Math.abs(p.vx) > 0.08 ||
          Math.abs(p.vy) > 0.08 ||
          Math.abs(p.angle - targetAngle) > 0.12 ||
          Math.abs(p.va) > 0.07
        ) moving = true;

        // Yalnızca transform güncellenir; top/left veya layout ölçümü yok.
        if (moving || Math.abs(p.x) > 0.1 || Math.abs(p.y) > 0.1) {
          p.element.style.transform =
            `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0) ` +
            `rotate(${p.angle.toFixed(2)}deg)`;
        }
      });

      if (moving) frame = window.requestAnimationFrame(render);
      else previousTime = 0;
    };

    const schedule = () => {
      if (!frame && motionEnabled() && !window.document.hidden) {
        frame = window.requestAnimationFrame(render);
      }
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !motionEnabled()) return;
      const rect = page.getBoundingClientRect();
      pointerX = event.clientX - rect.left;
      pointerY = event.clientY - rect.top;
      pointerInside = true;
      schedule();
    };

    const onLeave = () => {
      pointerInside = false;
      schedule();
    };

    const onPreferenceChange = () => {
      if (!motionEnabled()) stopAndReset();
      else {
        measure();
        schedule();
      }
    };

    let layoutFrame = 0;

    const scheduleMeasure = () => {
      if (layoutFrame) {
        window.cancelAnimationFrame(layoutFrame);
      }

      layoutFrame = window.requestAnimationFrame(() => {
        layoutFrame = 0;
        measure();
      });
    };

    const observer = new ResizeObserver(scheduleMeasure);

    observer.observe(page);

    const profileSection = page.querySelector(
      ".student-profile-section"
    );

    const profileHeader = page.querySelector(
      ".student-profile-header"
    );

    if (profileSection) observer.observe(profileSection);
    if (profileHeader) observer.observe(profileHeader);

    window.addEventListener("resize", scheduleMeasure);

    scheduleMeasure();

    const appearanceObserver = shell
      ? new MutationObserver(onPreferenceChange)
      : null;
    if (shell && appearanceObserver) {
      appearanceObserver.observe(shell, {
        attributes: true,
        attributeFilter: ["data-motion"],
      });
    }

    page.addEventListener("pointermove", onMove, { passive: true });
    page.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    window.document.addEventListener("visibilitychange", onPreferenceChange);
    finePointer.addEventListener("change", onPreferenceChange);
    reduced.addEventListener("change", onPreferenceChange);

    return () => {
      stopAndReset();
      observer.disconnect();
      window.removeEventListener("resize", scheduleMeasure);

      if (layoutFrame) {
        window.cancelAnimationFrame(layoutFrame);
      }

      appearanceObserver?.disconnect();
      page.removeEventListener("pointermove", onMove);
      page.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.document.removeEventListener("visibilitychange", onPreferenceChange);
      finePointer.removeEventListener("change", onPreferenceChange);
      reduced.removeEventListener("change", onPreferenceChange);
    };
  }, [loading]);

  if (loading) {
    return null;
  }

  const approvedCount =
    items.filter(
      (item) =>
        item.status === "Approved"
    ).length;

  const pendingCount =
    items.filter(
      (item) =>
        item.status === "Pending"
    ).length;

  const activeUniversityCount =
    new Set(
      items
        .filter(
          (item) =>
            item.status === "Approved"
        )
        .map(
          (item) =>
            item.universityName
        )
    ).size;

  return (
    <div
      className="student-profile-page"
      >
        <div
          ref={mathLayerRef}
          className="notmark-profile-math-layer"
          aria-hidden="true"
        >
          {profileMathSymbols.map((symbol, index) => (
            <span
              key={`profile-math-${index}`}
              className="notmark-profile-math-particle"
            >
              <span className="notmark-profile-math-symbol">
                {symbol}
              </span>
            </span>
          ))}
        </div>
      <header className="student-profile-header">
        <div
          className="student-profile-live-users nm-online-desktop"
          title="Son 90 saniyede aktif öğrenci oturumları"
          aria-live="polite"
        >
          <span
            className="student-profile-live-users__dot"
            aria-hidden="true"
          />

          <span className="student-profile-live-users__live">
            CANLI
          </span>

          <span className="student-profile-live-users__label">
            Çevrimiçi Kullanıcı:
          </span>

          <strong
            key={activeStudentCount}
            className="student-profile-live-users__count"
          >
            {activeStudentCount}
          </strong>
        </div>

        <div className="student-profile-header__content">
          <span className="student-profile-eyebrow">
            <span className="student-profile-eyebrow__dot" />
            ÖĞRENCİ HESABI
          </span>

          <h1>
            Hoş geldin,{" "}
            <span>
              {student?.displayName}
            </span>
          </h1>

          <p>
            Akademik kimliğinizi,
            doğrulamalarınızı ve NotMark
            içerisindeki yetkilerinizi tek
            merkezden yönetin.
          </p>

          <div className="nm-profile-status-group">
            <div
          className="student-profile-live-users nm-online-mobile"
          title="Son 90 saniyede aktif öğrenci oturumları"
          aria-live="polite"
        >
          <span
            className="student-profile-live-users__dot"
            aria-hidden="true"
          />

          <span className="student-profile-live-users__live">
            CANLI
          </span>

          <span className="student-profile-live-users__label">
            Çevrimiçi Kullanıcı:
          </span>

          <strong
            key={activeStudentCount}
            className="student-profile-live-users__count"
          >
            {activeStudentCount}
          </strong>
        </div>
            <StudentAccountStatus />
          </div>

        </div>

        <div className="student-profile-stats">
          <div className="student-profile-stat-card">
            <div className="student-profile-stat-card__icon">
              <CheckCircle2 size={19} />
            </div>

            <div>
              <strong>
                {approvedCount}
              </strong>

              <span>
                Doğrulanmış bölüm
              </span>
            </div>
          </div>

          <div className="student-profile-stat-card">
            <div className="student-profile-stat-card__icon">
              <GraduationCap size={19} />
            </div>

            <div>
              <strong>
                {activeUniversityCount}
              </strong>

              <span>
                Aktif üniversite
              </span>
            </div>
          </div>

          <div className="student-profile-stat-card">
            <div className="student-profile-stat-card__icon">
              <Clock3 size={19} />
            </div>

            <div>
              <strong>
                {pendingCount}
              </strong>

              <span>
                Bekleyen başvuru
              </span>
            </div>
          </div>
        </div>
      </header>

      {message && (
        <div
          className={`student-message notmark-profile-notice ${
            successNotice
              ? "notmark-profile-notice--success nm-feedback nm-feedback--success"
              : "notmark-profile-notice--error nm-feedback nm-feedback--error"
          }`}
          role={successNotice ? "status" : "alert"}
          aria-live={successNotice ? "polite" : "assertive"}
        >
          <span className="notmark-profile-notice__icon" aria-hidden="true">
            {successNotice
              ? <CheckCircle2 size={20} />
              : <AlertTriangle size={20} />}
          </span>

          <span className="notmark-profile-notice__text">
            {message}
          </span>

        </div>
      )}

      <section className="student-profile-section">
        <div className="student-section-heading">
          <div>
            <h2>
              Üniversite Doğrulamalarım
            </h2>

            <p>
              <span className="nm-university-guidance-desktop">Onaylanan her bölüm
              NotMark içerisinde ayrı
              akademik yetki sağlar.</span>
<span className="nm-university-guidance-mobile">Her onaylı bölüm ayrı akademik yetki sağlar.</span>
            </p>
          </div>

          <button
            className="primary-button nm-action nm-action--accent"
            type="button"
            onClick={toggleForm}
            disabled={formLocked}
          >
            <Plus size={17} />

            {showForm
              ? "Formu kapat"
              : "Yeni üniversite ekle"}
          </button>
        </div>

        {!showForm && pendingAttempt && (
          <div className="student-verification-form" aria-busy={submitting}>
            <p id="i13-submission-error" role="alert" className="nm-feedback nm-feedback--error">
              {submissionError || UNCERTAIN_NOTICE}
            </p>
            <p>Sayfa yenilendiği için seçili dosya artık tarayıcıda bulunmuyor. Başvuru listenizi kontrol edebilirsiniz.</p>
            <button type="button" className="primary-button nm-action nm-action--green" disabled={submitting} onClick={() => void checkSubmissionStatus()}>
              {submitting ? "Durum kontrol ediliyor…" : "Durumu tekrar kontrol et"}
            </button>
          </div>
        )}

        {showForm && (
          <form
            className="student-verification-form"
            onSubmit={submit}
            noValidate
            aria-busy={submitting}
            autoComplete="off"
          >
            <h3>
              Yeni öğrenci doğrulaması
            </h3>

            <fieldset disabled={formLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="student-form-grid">
              <label className="university-autocomplete">
                <span id="university-field-label">
                  Üniversite
                </span>

                <div className="university-autocomplete__control">
                  <div
                    ref={universityEditorRef}
                    id="notmarket-university-search"
                    className="university-autocomplete__editor"
                    contentEditable={!formLocked}
                    suppressContentEditableWarning
                    tabIndex={formLocked ? -1 : 0}
                    data-placeholder="Üniversite adını yazın"
                    role="combobox"
                    aria-labelledby="university-field-label"
                    aria-required="true"
                    aria-invalid={fieldError?.field === "university"}
                    aria-describedby={fieldError?.field === "university" ? "i13-academic-error" : undefined}
                    aria-autocomplete="list"
                    aria-haspopup="listbox"
                    aria-expanded={
                      universityDropdownOpen
                    }
                    aria-controls={
                      universityDropdownOpen
                        ? "university-search-results"
                        : undefined
                    }
                    aria-activedescendant={
                      universityDropdownOpen &&
                      highlightedUniversityIndex >= 0
                        ? `university-option-${highlightedUniversityIndex}`
                        : undefined
                    }
                    spellCheck={false}
                    onInput={(event) => {
                      const rawValue =
                        event.currentTarget
                          .textContent ?? "";

                      const value =
                        normalizeEditableText(
                          rawValue
                        );

                      if (rawValue !== value) {
                        event.currentTarget
                          .textContent =
                            value;
                      }

                      handleUniversityQueryChange(
                        value
                      );
                    }}
                    onPaste={(event) => {
                      event.preventDefault();

                      const text =
                        normalizeEditableText(
                          event.clipboardData
                            .getData("text/plain")
                        );

                      insertPlainTextAtCursor(
                        text
                      );

                      const currentValue =
                        event.currentTarget
                          .textContent ?? "";

                      handleUniversityQueryChange(
                        currentValue
                      );
                    }}
                    onKeyDown={
                      handleUniversityKeyDown
                    }
                    onFocus={() => {
                      universityInputFocusedRef.current =
                        true;

                      if (
                        universityQuery
                          .trim()
                          .length >= 2 &&
                        !selectedUniversity
                      ) {
                        setUniversityDropdownOpen(
                          true
                        );
                      }
                    }}
                    onBlur={() => {
                      universityInputFocusedRef.current =
                        false;

                      window.setTimeout(
                        () => {
                          setUniversityDropdownOpen(
                            false
                          );

                          setHighlightedUniversityIndex(
                            -1
                          );
                        },
                        150
                      );
                    }}
                  />

                  <input
                    type="hidden"
                    name="UniversityId"
                    value={
                      selectedUniversity?.id ??
                      ""
                    }
                  />

                  {selectedUniversity && (
                    <span className="university-selected-indicator">
                      Seçildi
                    </span>
                  )}
                </div>

                {universityDropdownOpen && (
                  <div
                    id="university-search-results"
                    className="university-autocomplete__dropdown"
                    role="listbox"
                    aria-label="Üniversite arama sonuçları"
                    aria-busy={
                      universitySearching
                    }
                  >
                    {universitySearching && (
                      <div className="university-autocomplete__state">
                        Üniversiteler aranıyor...
                      </div>
                    )}

                    {!universitySearching &&
                      universityResults.length ===
                        0 && (
                        <div className="university-autocomplete__state">
                          Eşleşen üniversite
                          bulunamadı.
                        </div>
                      )}

                    {!universitySearching &&
                      universityResults.map(
                        (
                          university,
                          index
                        ) => (
                          <button
                            id={`university-option-${index}`}
                            key={
                              university.id
                            }
                            type="button"
                            role="option"
                            aria-selected={
                              index ===
                              highlightedUniversityIndex
                            }
                            className={
                              index ===
                              highlightedUniversityIndex
                                ? "university-autocomplete__option university-autocomplete__option--active"
                                : "university-autocomplete__option"
                            }
                            onMouseEnter={() =>
                              setHighlightedUniversityIndex(
                                index
                              )
                            }
                            onPointerDown={(
                              event
                            ) => {
                              event.preventDefault();
                            }}
                            onClick={() =>
                              selectUniversity(
                                university
                              )
                            }
                          >
                            {
                              university.name
                            }
                          </button>
                        )
                      )}
                  </div>
                )}

                <small>
                  En az iki karakter yazın ve
                  listeden bir Türkiye
                  üniversitesi seçin.
                </small>
              </label>

              <label className="university-autocomplete">
                <span id="academic-unit-field-label">
                  Fakülte / Akademik birim
                </span>

                <div className="university-autocomplete__control">
                  <div
                    ref={academicUnitEditorRef}
                    id="notmarket-academic-unit-search"
                    className="university-autocomplete__editor"
                    contentEditable={!formLocked && Boolean(selectedUniversity)}
                    suppressContentEditableWarning
                    tabIndex={!formLocked && selectedUniversity ? 0 : -1}
                    data-placeholder={
                      selectedUniversity
                        ? "Fakülte veya akademik birim yazın"
                        : "Önce üniversite seçin"
                    }
                    role="combobox"
                    aria-labelledby="academic-unit-field-label"
                    aria-required="true"
                    aria-invalid={fieldError?.field === "unit"}
                    aria-describedby={fieldError?.field === "unit" ? "i13-academic-error" : undefined}
                    aria-disabled={
                      !selectedUniversity
                    }
                    aria-autocomplete="list"
                    aria-haspopup="listbox"
                    aria-expanded={
                      academicUnitDropdownOpen
                    }
                    aria-controls={
                      academicUnitDropdownOpen
                        ? "academic-unit-search-results"
                        : undefined
                    }
                    aria-activedescendant={
                      academicUnitDropdownOpen &&
                      highlightedAcademicUnitIndex >=
                        0
                        ? `academic-unit-option-${highlightedAcademicUnitIndex}`
                        : undefined
                    }
                    spellCheck={false}
                    onInput={(event) => {
                      if (!selectedUniversity) {
                        return;
                      }

                      const rawValue =
                        event.currentTarget
                          .textContent ?? "";

                      const value =
                        normalizeEditableText(
                          rawValue
                        );

                      if (rawValue !== value) {
                        event.currentTarget
                          .textContent =
                            value;
                      }

                      handleAcademicUnitQueryChange(
                        value
                      );
                    }}
                    onPaste={(event) => {
                      if (!selectedUniversity) {
                        event.preventDefault();
                        return;
                      }

                      event.preventDefault();

                      const text =
                        normalizeEditableText(
                          event.clipboardData
                            .getData("text/plain")
                        );

                      insertPlainTextAtCursor(
                        text
                      );

                      const currentValue =
                        event.currentTarget
                          .textContent ?? "";

                      handleAcademicUnitQueryChange(
                        currentValue
                      );
                    }}
                    onKeyDown={
                      handleAcademicUnitKeyDown
                    }
                    onFocus={() => {
                      if (!selectedUniversity) {
                        return;
                      }

                      academicUnitInputFocusedRef.current =
                        true;

                      if (
                        academicUnitQuery
                          .trim()
                          .length >= 2 &&
                        !selectedAcademicUnit
                      ) {
                        setAcademicUnitDropdownOpen(
                          true
                        );
                      }
                    }}
                    onBlur={() => {
                      academicUnitInputFocusedRef.current =
                        false;

                      window.setTimeout(
                        () => {
                          setAcademicUnitDropdownOpen(
                            false
                          );

                          setHighlightedAcademicUnitIndex(
                            -1
                          );
                        },
                        150
                      );
                    }}
                  />

                  <input
                    type="hidden"
                    name="AcademicUnitId"
                    value={
                      selectedAcademicUnit?.id ??
                      ""
                    }
                  />

                  {selectedAcademicUnit && (
                    <span className="university-selected-indicator">
                      Seçildi
                    </span>
                  )}
                </div>

                {academicUnitDropdownOpen && (
                  <div
                    id="academic-unit-search-results"
                    className="university-autocomplete__dropdown"
                    role="listbox"
                    aria-label="Akademik birim arama sonuçları"
                    aria-busy={
                      academicUnitSearching
                    }
                  >
                    {academicUnitSearching && (
                      <div className="university-autocomplete__state">
                        Akademik birimler
                        aranıyor...
                      </div>
                    )}

                    {!academicUnitSearching &&
                      academicUnitResults.length ===
                        0 && (
                        <div className="university-autocomplete__state">
                          Eşleşen akademik birim
                          bulunamadı.
                        </div>
                      )}

                    {!academicUnitSearching &&
                      academicUnitResults.map(
                        (
                          academicUnit,
                          index
                        ) => (
                          <button
                            id={`academic-unit-option-${index}`}
                            key={
                              academicUnit.id
                            }
                            type="button"
                            role="option"
                            aria-selected={
                              index ===
                              highlightedAcademicUnitIndex
                            }
                            className={
                              index ===
                              highlightedAcademicUnitIndex
                                ? "university-autocomplete__option university-autocomplete__option--active"
                                : "university-autocomplete__option"
                            }
                            onMouseEnter={() =>
                              setHighlightedAcademicUnitIndex(
                                index
                              )
                            }
                            onPointerDown={(
                              event
                            ) => {
                              event.preventDefault();
                            }}
                            onClick={() =>
                              selectAcademicUnit(
                                academicUnit
                              )
                            }
                          >
                            <span>
                              {
                                academicUnit.name
                              }
                            </span>
                          </button>
                        )
                      )}
                  </div>
                )}

                <small>
                  Üniversiteyi seçtikten sonra
                  en az iki karakter yazın.
                </small>
              </label>

              <label className="university-autocomplete">
                <span id="academic-program-field-label">
                  Bölüm / Program
                </span>

                <div className="university-autocomplete__control">
                  <div
                    ref={academicProgramEditorRef}
                    id="notmarket-academic-program-search"
                    className="university-autocomplete__editor"
                    contentEditable={!formLocked && Boolean(selectedAcademicUnit)}
                    suppressContentEditableWarning
                    tabIndex={!formLocked && selectedAcademicUnit ? 0 : -1}
                    data-placeholder={
                      selectedAcademicUnit
                        ? "Bölüm veya program yazın"
                        : "Önce akademik birim seçin"
                    }
                    role="combobox"
                    aria-labelledby="academic-program-field-label"
                    aria-required="true"
                    aria-invalid={fieldError?.field === "program"}
                    aria-describedby={fieldError?.field === "program" ? "i13-academic-error" : undefined}
                    aria-disabled={
                      !selectedAcademicUnit
                    }
                    aria-autocomplete="list"
                    aria-haspopup="listbox"
                    aria-expanded={
                      academicProgramDropdownOpen
                    }
                    aria-controls={
                      academicProgramDropdownOpen
                        ? "academic-program-search-results"
                        : undefined
                    }
                    aria-activedescendant={
                      academicProgramDropdownOpen &&
                      highlightedAcademicProgramIndex >=
                        0
                        ? `academic-program-option-${highlightedAcademicProgramIndex}`
                        : undefined
                    }
                    spellCheck={false}
                    onInput={(event) => {
                      if (
                        !selectedAcademicUnit
                      ) {
                        return;
                      }

                      const rawValue =
                        event.currentTarget
                          .textContent ?? "";

                      const value =
                        normalizeEditableText(
                          rawValue
                        );

                      if (rawValue !== value) {
                        event.currentTarget
                          .textContent =
                            value;
                      }

                      handleAcademicProgramQueryChange(
                        value
                      );
                    }}
                    onPaste={(event) => {
                      if (
                        !selectedAcademicUnit
                      ) {
                        event.preventDefault();
                        return;
                      }

                      event.preventDefault();

                      const text =
                        normalizeEditableText(
                          event.clipboardData
                            .getData("text/plain")
                        );

                      insertPlainTextAtCursor(
                        text
                      );

                      const currentValue =
                        event.currentTarget
                          .textContent ?? "";

                      handleAcademicProgramQueryChange(
                        currentValue
                      );
                    }}
                    onKeyDown={
                      handleAcademicProgramKeyDown
                    }
                    onFocus={() => {
                      if (
                        !selectedAcademicUnit
                      ) {
                        return;
                      }

                      academicProgramInputFocusedRef.current =
                        true;

                      if (
                        academicProgramQuery
                          .trim()
                          .length >= 2 &&
                        !selectedAcademicProgram
                      ) {
                        setAcademicProgramDropdownOpen(
                          true
                        );
                      }
                    }}
                    onBlur={() => {
                      academicProgramInputFocusedRef.current =
                        false;

                      window.setTimeout(
                        () => {
                          setAcademicProgramDropdownOpen(
                            false
                          );

                          setHighlightedAcademicProgramIndex(
                            -1
                          );
                        },
                        150
                      );
                    }}
                  />

                  <input
                    type="hidden"
                    name="AcademicProgramId"
                    value={
                      selectedAcademicProgram?.id ??
                      ""
                    }
                  />

                  {selectedAcademicProgram && (
                    <span className="university-selected-indicator">
                      Seçildi
                    </span>
                  )}
                </div>

                {academicProgramDropdownOpen && (
                  <div
                    id="academic-program-search-results"
                    className="university-autocomplete__dropdown"
                    role="listbox"
                    aria-label="Bölüm ve program arama sonuçları"
                    aria-busy={
                      academicProgramSearching
                    }
                  >
                    {academicProgramSearching && (
                      <div className="university-autocomplete__state">
                        Bölüm ve programlar
                        aranıyor...
                      </div>
                    )}

                    {!academicProgramSearching &&
                      academicProgramResults.length ===
                        0 && (
                        <div className="university-autocomplete__state">
                          Eşleşen bölüm veya
                          program bulunamadı.
                        </div>
                      )}

                    {!academicProgramSearching &&
                      academicProgramResults.map(
                        (
                          academicProgram,
                          index
                        ) => (
                          <button
                            id={`academic-program-option-${index}`}
                            key={
                              academicProgram.id
                            }
                            type="button"
                            role="option"
                            aria-selected={
                              index ===
                              highlightedAcademicProgramIndex
                            }
                            className={
                              index ===
                              highlightedAcademicProgramIndex
                                ? "university-autocomplete__option university-autocomplete__option--active"
                                : "university-autocomplete__option"
                            }
                            onMouseEnter={() =>
                              setHighlightedAcademicProgramIndex(
                                index
                              )
                            }
                            onPointerDown={(
                              event
                            ) => {
                              event.preventDefault();
                            }}
                            onClick={() =>
                              selectAcademicProgram(
                                academicProgram
                              )
                            }
                          >
                            {
                              academicProgram.name
                            }
                          </button>
                        )
                      )}
                  </div>
                )}

                <small>
                  Akademik birimi seçtikten
                  sonra en az iki karakter
                  yazın.
                </small>
              </label>

              <label>
                Belge tarihi

                <input
                  name="notmarket-document-issue-date"
                  aria-describedby={fieldError?.field === "date" ? "i13-date-help i13-date-error" : "i13-date-help"}
                  aria-invalid={fieldError?.field === "date"}
                  type="date"
                  value={documentIssueDate}
                  min={
                    getMinimumDocumentDateInputValue()
                  }
                  max={
                    getTodayInputValue()
                  }
                  autoComplete="off"
                  onChange={(event) => {
                    setDocumentIssueDate(event.target.value);
                    setFieldError((current) => current?.field === "date" ? null : current);
                  }}
                  required
                />
                <small id="i13-date-help">Belgenin üzerinde yazan düzenlenme / veriliş tarihini seçin. Bugün ve önceki 30 gün (İstanbul saati) kabul edilir.</small>
                {fieldError?.field === "date" && <small id="i13-date-error" role="alert" className="nm-feedback nm-feedback--error">{fieldError.text}</small>}
              </label>
            </div>

            <label className="student-file-field">
              Öğrenci belgesi

              <input
                name="notmarket-student-document"
                aria-describedby={fieldError?.field === "file" ? "i13-file-help i13-file-error" : "i13-file-help"}
                aria-invalid={fieldError?.field === "file"}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(event) => {
                  setDocument(event.target.files?.[0] ?? null);
                  setFieldError((current) => current?.field === "file" ? null : current);
                }}
                required
              />
              <small id="i13-file-help">Geçerli, şifresiz PDF seçin. En fazla 10 MB. Dosya seçimi gönderimi başlatmaz.</small>
              {fieldError?.field === "file" && <small id="i13-file-error" role="alert" className="nm-feedback nm-feedback--error">{fieldError.text}</small>}
            </label>
            </fieldset>
            {fieldError && fieldError.field !== "date" && fieldError.field !== "file" && (
              <p id="i13-academic-error" role="alert" className="nm-feedback nm-feedback--error">{fieldError.text}</p>
            )}
            {submissionError && <p id="i13-submission-error" role="alert" className="nm-feedback nm-feedback--error">{submissionError}</p>}
            {submitting && <p role="status" aria-live="polite">{pendingAttempt ? "Başvuru durumu kontrol ediliyor…" : "Gönderiliyor…"}</p>}

            <div className="student-form-actions">
              <button
                type="button"
                className="secondary-button nm-action nm-action--amber"
                disabled={formLocked}
                onClick={() => {
                  if (submissionLock.current || pendingAttempt) return;
                  resetForm();
                  setShowForm(false);
                  setMessage("");
                }}
              >
                Vazgeç
              </button>

              {pendingAttempt ? (
                <button type="button" className="primary-button nm-action nm-action--green" disabled={submitting} onClick={() => void checkSubmissionStatus()}>
                  {submitting ? "Durum kontrol ediliyor…" : "Durumu tekrar kontrol et"}
                </button>
              ) : (
                <button type="submit" className="primary-button nm-action nm-action--green" disabled={submitting}>
                  {submitting ? "Gönderiliyor…" : "İncelemeye gönder"}
                </button>
              )}
            </div>
          </form>
        )}

        <div className="student-verification-list">
          {items.length === 0 && (
              <div className="empty-state">
                Henüz öğrenci
                doğrulamanız yok.
              </div>
            )}

          {items.map((item) => (
              <VerificationCard
                key={item.id}
                item={item}
                deleting={
                  deletingId === item.id
                }
                onDelete={
                  deleteVerification
                }
              />
            ))}
        </div>

        {verificationToDelete && (
          <div
            className="notmark-delete-overlay"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deleteDialogBusy) {
                setVerificationToDelete(null);
              }
            }}
          >
            <div
              ref={deleteDialogPanelRef}
              className="notmark-delete-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="notmark-delete-title"
              aria-describedby="notmark-delete-description"
              aria-busy={deleteDialogBusy}
            >
              <div ref={deleteDialogIconRef} className="notmark-delete-dialog__icon" aria-hidden="true">
                <Trash2 size={24} strokeWidth={1.9} className="notmark-trash-animated-svg" />
              </div>
              <h2 id="notmark-delete-title">Doğrulamayı Sil</h2>
              <p id="notmark-delete-description">
                <strong>{verificationToDelete.universityName}</strong>
                {" — "}{verificationToDelete.departmentName}{" "}
                doğrulamasını silmek istiyor musunuz?
              </p>
              {deleteDialogError && (
                <p className="notmark-delete-dialog__error" role="alert">{deleteDialogError}</p>
              )}
              <div className="notmark-delete-dialog__actions">
                <button ref={deleteDialogCancelRef} type="button" className="notmark-delete-dialog__cancel nm-action nm-action--amber"
                  disabled={deleteDialogBusy} onClick={() => setVerificationToDelete(null)}>
                  Vazgeç
                </button>
                <button type="button" className="notmark-delete-dialog__confirm nm-action nm-action--red"
                  disabled={deleteDialogBusy} onClick={() => void confirmDeleteVerification()}>
                  <Trash2 size={15} />{deleteDialogBusy ? "Siliniyor..." : "Sil"}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function VerificationCard({
  item,
  deleting,
  onDelete,
}: {
  item: StudentVerificationItem;
  deleting: boolean;
  onDelete: (
    item: StudentVerificationItem
  ) => Promise<void>;
}) {
  const [
    appealOpen,
    setAppealOpen,
  ] = useState(false);

  const [expanded, setExpanded] = useState(false);
  const descriptionId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const pointerIntent = useRef<boolean | null>(null);
  const keyboardOpen = useRef(false);
  const approved = item.status === "Approved";
  const rejected = item.status === "Rejected";
  const Icon = approved ? CheckCircle2 : rejected ? XCircle : Info;
  const label = approved ? "Doğrulandı" : rejected ? "Reddedildi" : "İncelemede";

  const bubble = useRef<HTMLButtonElement>(null);
  const description = approved ? "Doğrulanmış Belge"
    : rejected ? "Reddedilmiş Belge" : "Belgeniz Kontrol Ediliyor";

  const dismiss = useCallback(() => {
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const tip = bubble.current;
    const card = anchor?.closest("article");
    if (!expanded || !anchor || !tip || !card) return;

    // Anchor the portal bubble directly to the status icon.
    const position = () => {
      const button = anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;

      if (
        !button.width ||
        button.bottom < top ||
        button.top > top + height
      ) {
        setExpanded(false);
        return;
      }

      const margin = 8;
      const gap = 7;

      tip.style.maxWidth =
        Math.max(1, width - margin * 2) + "px";

      const center = button.left + button.width / 2;
      const tipWidth = tip.offsetWidth;
      const tipHeight = tip.offsetHeight;

      const x = Math.max(
        left + margin,
        Math.min(
          center - tipWidth / 2,
          left + width - margin - tipWidth
        )
      );

      const above = button.top - tipHeight - gap;
      const below = button.bottom + gap;

      const placeAbove =
        above >= top + margin ||
        below + tipHeight > top + height - margin;

      const y = placeAbove ? above : below;

      tip.dataset.placement = placeAbove ? "above" : "below";
      tip.style.left = x + "px";
      tip.style.top = Math.max(
        top + margin,
        Math.min(y, top + height - tipHeight - margin)
      ) + "px";

      tip.style.setProperty(
        "--verification-arrow-x",
        Math.max(8, Math.min(center - x, tipWidth - 8)) + "px"
      );
    };

    const outside = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(anchor) && !path.includes(tip)) {
        setExpanded(false);
      }
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
      if (event.key === "Tab") setExpanded(false);
    };
    tip.dataset.appearance = anchor.closest(".student-app-shell")?.getAttribute("data-theme") ?? "light";
    position();
    if (keyboardOpen.current) tip.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(card);
    observer.observe(tip);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded, dismiss]);

  return (
    <article className="student-verification-card">
      <div className="student-verification-icon">
        <GraduationCap size={22} />
      </div>

      <div className="student-verification-main">
        <div className="student-verification-title">
          <div>
            <h3>
              {item.universityName}
            </h3>

            <p>
              {item.facultyName}
              {" • "}
              {item.departmentName}
            </p>
          </div>

          <StudentVerificationStatus
            status={item.status}
          />
        </div>

        <button
          ref={trigger}
          type="button"
          className="verification-toggle"
          data-status={item.status}
          aria-label={`${label} · ${item.universityName}`}
          aria-expanded={expanded}
          aria-controls={expanded ? descriptionId : undefined}
          onPointerDown={() => {
            // Keep the intended action stable across WebKit focus changes.
            pointerIntent.current = !expanded;
          }}
          onPointerCancel={() => { pointerIntent.current = null; }}
          onClick={(event) => {
            keyboardOpen.current = event.detail === 0;
            const next = keyboardOpen.current ? !expanded : (pointerIntent.current ?? !expanded);
            pointerIntent.current = null;
            setExpanded(next);
          }}
        >
          <Icon size={23} strokeWidth={2.25} aria-hidden="true" />
        </button>
        {expanded && createPortal(
          <button
            type="button"
            id={descriptionId}
            ref={bubble}
            className="verification-bubble"
            aria-label={`${description} · Açıklamayı kapat`}
            onClick={dismiss}
          >
            {description}
            <X size={16} aria-hidden="true" />
          </button>,
          document.body
        )}
        <p className="student-verification-next-step">
          {approved
            ? "Doğrulama onaylandı. Geçerlilik durumunuz aşağıda gösterilir."
            : rejected
              ? "Başvuru reddedildi. Varsa ret gerekçesini inceleyin; itiraz edebilir veya yeni belge için kaydı kaldırabilirsiniz."
              : "Başvurunuz incelemede. Yeniden belge göndermeniz gerekmiyor."}
        </p>
        <div className="student-verification-meta">
          <span>
            Belge tarihi:{" "}
            <strong>
              {formatDate(
                item.documentIssueDate
              )}
            </strong>
          </span>

          <span>
            Geçerlilik:{" "}
            <strong>
              {item.expiresAt
                ? formatDate(
                    item.expiresAt
                  )
                : "Henüz yok"}
            </strong>
          </span>
        </div>

        {item.status === "Pending" && (
          <div className="student-verification-card__actions">
            <button
              type="button"
              className="student-delete-button nm-action nm-action--red"
              disabled={deleting}
              onClick={() =>
                void onDelete(item)
              }
            >
              <Trash2 size={16} />

              {deleting
                ? "Siliniyor..."
                : "Doğrulamayı sil"}
            </button>
          </div>
        )}

        {item.status === "Rejected" &&
          item.reviewNote && (
            <div className="student-rejection-note">
              <strong>
                Ret gerekçesi
              </strong>

              <p>
                {item.reviewNote}
              </p>
            </div>
          )}

        {item.status === "Rejected" && (
          <div className="student-verification-card__actions">
            <button
              type="button"
              className="student-appeal-button nm-action nm-action--amber"
              onClick={() =>
                setAppealOpen(true)
              }
            >
              <AlertTriangle size={16} />
              Karara İtiraz Et
            </button>

            <button
              type="button"
              className="student-delete-button nm-action nm-action--red"
              disabled={deleting}
              onClick={() => void onDelete(item)}
            >
              <Trash2 size={16} />

              {deleting
                ? "Siliniyor..."
                : "Doğrulamayı sil"}
            </button>
          </div>
        )}

        <StudentComplaintDialog
          open={appealOpen}
          category="Verification"
          relatedEntityId={item.id}
          title="Doğrulama Kararına İtiraz"
          description={`${item.universityName} doğrulaması için verilen ret kararının yeniden incelenmesini talep edebilirsiniz.`}
          defaultSubject={`${item.universityName} doğrulama ret kararına itiraz`}
          onClose={() =>
            setAppealOpen(false)
          }
        />
      </div>
    </article>
  );
}

function StudentVerificationStatus({
  status,
}: {
  status: string;
}) {
  if (status === "Approved") {
    return (
      <span className="student-status student-status--approved nm-compact-status nm-compact-status--verified">
        <CheckCircle2 size={15} />
        Doğrulandı
      </span>
    );
  }

  if (status === "Rejected") {
    return (
      <span className="student-status student-status--rejected">
        <XCircle size={15} />
        Reddedildi
      </span>
    );
  }

  return (
    <span className="student-status student-status--pending">
      <Clock3 size={15} />
      İncelemede
    </span>
  );
}

function formatDate(
  value: string
): string {
  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return value;
  }

  return date.toLocaleDateString(
    "tr-TR"
  );
}

function getTodayInputValue(): string {
  // Match VerificationClock.GetIstanbulDate; do not use the device's local day.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function getMinimumDocumentDateInputValue(): string {
  const minimum = new Date(`${getTodayInputValue()}T00:00:00Z`);
  minimum.setUTCDate(minimum.getUTCDate() - 30);
  return minimum.toISOString().slice(0, 10);
}

/*
 * contentEditable metnini tek satıra
 * ve düz boşluklara dönüştürür.
 */
function normalizeEditableText(
  value: string
): string {
  return value
    .replace(
      /[\r\n]+/g,
      " "
    )
    .replace(
      /\u00a0/g,
      " "
    );
}

/*
 * Clipboard içeriğini contentEditable alana
 * yalnızca düz metin olarak ekler.
 */
function insertPlainTextAtCursor(
  text: string
) {
  const selection =
    window.getSelection();

  if (
    !selection ||
    selection.rangeCount === 0
  ) {
    return;
  }

  const range =
    selection.getRangeAt(0);

  range.deleteContents();

  const textNode =
    document.createTextNode(text);

  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);

  selection.removeAllRanges();
  selection.addRange(range);
}

function getErrorMessage(
  error: unknown,
  fallback: string
): string {
  if (
    isAxiosError<ApiErrorResponse>(
      error
    )
  ) {
    const message = error.response?.data?.message;
    return typeof message === "string" && message.trim() ? message : fallback;
  }

  return fallback;
}
