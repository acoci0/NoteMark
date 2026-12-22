import {
  AlertTriangle,
  FileText,
  GraduationCap,
  Library,
  ListChecks,
  PencilLine,
  Send,
  Sparkles,
} from "lucide-react";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  isAxiosError,
} from "axios";
import { Link } from "react-router-dom";

import studentApi from "../api/studentClient";
import { formatRequestDeadline } from "../utils/formatRequestDeadline";
import { REQUEST_PRIORITY_OPTIONS, NoteRequestPriorityBadge } from "../components/NoteRequestPriority";
import LessonDateRangePicker from "../components/LessonDateRangePicker";

import type {
  NoteRequestContentType,
  NoteRequestPriority,
  StudentNoteRequest,
  StudentVerificationItem,
} from "../types";

type ApiErrorResponse = {
  message?: string;
};

const QUESTION_QUOTE_DELAY_MS = 275;

type PriceQuote = { min: number; max: number; multiplier: number; durationDays: number };
const priceNumber = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const QUESTION_COUNTS =
  [10, 15, 20, 25, 30] as const;

const CONTENT_OPTIONS: Array<{
  value: NoteRequestContentType;
  title: string;
  description: string;
}> = [
  {
    value: "NoteOnly",
    title: "Yalnızca ders notu",
    description:
      "Seçtiğiniz konuya ait doğrudan ders notunu isteyin.",
  },
  {
    value: "DetailedSummary",
    title: "Ders notunun detaylı özeti",
    description:
      "Konunun önemli noktalarının düzenli ve detaylı özetini isteyin.",
  },
  {
    value: "StudyQuestions",
    title:
      "Ders notuyla alakalı çalışma soruları",
    description:
      "Konuya yönelik çalışma ve tekrar soruları isteyin.",
  },
];

function RequestPanelHeading({ kind }: { kind: "priority" | "price" }) {
  const priority = kind === "priority";
  return (
    <div className="note-request-panel__heading request-summary-heading">
      <div className="note-request-step" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {priority ? (
            <>
              {[5, 12, 19].map(y => <circle key={y} cx="4" cy={y} r="1.55" fill="currentColor" stroke="none" />)}
              <path d="M9 5h12M9 12h10M9 19h7" />
            </>
          ) : (
            <>
              <rect x="2" y="5" width="20" height="13" rx="2.5" />
              <path d="M2 10a5 5 0 0 0 5-5M17 18a5 5 0 0 1 5-5" />
              <circle cx="12" cy="11.5" r="2.75" />
            </>
          )}
        </svg>
      </div>
      <h2 id={priority ? "priority-title" : "price-title"}>
        {priority ? "Talep Önceliği" : "Tahmini Fiyat"}
      </h2>
    </div>
  );
}

export default function StudentNoteRequestPage() {
  // NOTMARK_PILOT_A1_C1_G1_20261207
  const submissionGate = useRef(false);
  const [
    verifications,
    setVerifications,
  ] = useState<
    StudentVerificationItem[]
  >([]);

  const [
    verificationId,
    setVerificationId,
  ] = useState("");

  const [
    classLevel,
    setClassLevel,
  ] = useState(2);

  const [
    courseName,
    setCourseName,
  ] = useState("");

  const [
    topic,
    setTopic,
  ] = useState("");

  const [scope, setScope] = useState<"topic" | "date">("topic");
  const [dateMode, setDateMode] = useState<"single" | "range">("single");
  const [singleDate, setSingleDate] = useState("");
  const [lessonRange, setLessonRange] = useState<{ from: string; to: string } | null>(null);
  const [rangeError, setRangeError] = useState("");
  const rangeFieldRef = useRef<HTMLDivElement>(null);
  const lessonDateFrom = dateMode === "single" ? singleDate : lessonRange?.from ?? "";
  const lessonDateTo = dateMode === "range" ? lessonRange?.to ?? "" : "";

  const [
    contentType,
    setContentType,
  ] =
    useState<NoteRequestContentType>(
      "NoteOnly"
    );

  const [priority, setPriority] = useState<NoteRequestPriority>("Normal");
  const [quoteRetry, setQuoteRetry] = useState(0);

  const [
    questionCount,
    setQuestionCount,
  ] = useState(10);

  const [
    additionalNotes,
    setAdditionalNotes,
  ] = useState("");

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    submitting,
    setSubmitting,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState("");

  const [
    createdRequest,
    setCreatedRequest,
  ] =
    useState<StudentNoteRequest | null>(
      null
    );

  /*
   * Kullanıcının yalnızca geçerli ve
   * onaylanmış öğrenci doğrulamalarını
   * talep formunda kullanılabilir yapar.
   */
  const approvedVerifications =
    useMemo(
      () =>
        verifications.filter(
          (item) => {
            if (
              item.status !==
              "Approved"
            ) {
              return false;
            }

            if (!item.expiresAt) {
              return true;
            }

            return (
              new Date(
                item.expiresAt
              ).getTime() >
              Date.now()
            );
          }
        ),
      [verifications]
    );

  const selectedVerification =
    approvedVerifications.find(
      (item) =>
        item.id === verificationId
    ) ?? null;

  /*
   * Kullanıcıya gösterilen fiyat yalnızca
   * tahmini ön izlemedir.
   *
   * Nihai fiyat aralığı backend tarafından
   * yeniden hesaplanır.
   */
  const quotedQuestionCount = contentType === "StudyQuestions" ? questionCount : undefined;
  // A return to the same count after another selection still needs a fresh quote.
  const quoteKey = useMemo(
    () => ({ contentType, questionCount: quotedQuestionCount, priority, retry: quoteRetry }),
    [contentType, quotedQuestionCount, priority, quoteRetry],
  );
  const [quote, setQuote] = useState<{ key: typeof quoteKey; data?: PriceQuote } | null>(null);
  const priceRange = quote?.key === quoteKey ? quote.data : undefined;
  const quoteFailed = quote?.key === quoteKey && !quote.data;

  const previousQuoteKey = useRef<typeof quoteKey | null>(null);

  useEffect(() => {
    const previous = previousQuoteKey.current;
    previousQuoteKey.current = quoteKey;

    const controller = new AbortController();
    const { contentType, questionCount, priority } = quoteKey;

    // Debounce only changes to the selected question count.
    const shouldDebounce =
      previous !== null &&
      contentType === "StudyQuestions" &&
      previous.contentType === contentType &&
      previous.questionCount !== questionCount &&
      previous.priority === priority &&
      previous.retry === quoteKey.retry;
    const loadQuote = async () => {
      try {
        const { data } = await studentApi.get<PriceQuote>("/student/note-requests/quote", {
          signal: controller.signal,
          params: { contentType, questionCount, priority },
        });
        if (!controller.signal.aborted) setQuote({ key: quoteKey, data });
      } catch {
        if (!controller.signal.aborted) setQuote({ key: quoteKey });
      }
    };
    const timer = shouldDebounce
      ? window.setTimeout(loadQuote, QUESTION_QUOTE_DELAY_MS)
      : undefined;
    if (timer === undefined) void loadQuote();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [quoteKey]);

  useEffect(() => {
    const load =
      async () => {
        setLoading(true);
        setError("");

        try {
          const { data } =
            await studentApi.get<
              StudentVerificationItem[]
            >(
              "/student/verifications"
            );

          setVerifications(
            data
          );

          const approved =
            data.filter(
              (item) => {
                if (
                  item.status !==
                  "Approved"
                ) {
                  return false;
                }

                if (
                  !item.expiresAt
                ) {
                  return true;
                }

                return (
                  new Date(
                    item.expiresAt
                  ).getTime() >
                  Date.now()
                );
              }
            );

          if (
            approved.length > 0
          ) {
            setVerificationId(
              approved[0].id
            );
          }
        } catch (requestError) {
          setError(
            getErrorMessage(
              requestError,
              "Öğrenci doğrulamaları yüklenemedi."
            )
          );
        } finally {
          setLoading(false);
        }
      };

    void load();
  }, []);

  const submit = async (
    event:
      FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    // State updates are asynchronous: a ref closes the double-click / Enter race.
    if (submissionGate.current || createdRequest) return;
    setError("");
    setRangeError("");

    if (!verificationId) {
      setError(
        "Not talebi açmak için onaylanmış bir öğrenci doğrulaması seçmelisiniz."
      );

      return;
    }

    if (
      !courseName.trim()
    ) {
      setError(
        "Ders adını girin."
      );

      return;
    }

    if (scope === "topic" && !topic.trim()) {
      setError("Dersin konusunu girin.");
      return;
    }

    if (scope === "date" && (!lessonDateFrom || (dateMode === "range" && !lessonDateTo))) {
      if (dateMode === "range") {
        setRangeError("Takvimden başlangıç ve bitiş günlerini seçin.");
        rangeFieldRef.current?.querySelector<HTMLButtonElement>(".lesson-range__trigger")?.focus();
      } else {
        setError("Ders tarihini seçin.");
      }
      return;
    }

    if (scope === "date" && dateMode === "range" && lessonDateTo <= lessonDateFrom) {
      setRangeError("Bitiş günü başlangıç gününden sonra olmalı. Tek gün için Tek gün seçin.");
      rangeFieldRef.current?.querySelector<HTMLButtonElement>(".lesson-range__trigger")?.focus();
      return;
    }

    if (!priceRange) return;
    submissionGate.current = true;
    setSubmitting(true);
    let posted = false;

    try {
      const { data } =
        await studentApi.post<
          StudentNoteRequest
        >(
          "/student/note-requests",
          {
            verificationId,
            classLevel,
            courseName:
              courseName.trim(),
            topic: scope === "topic" ? topic.trim() : null,
            lessonDateFrom: scope === "date" ? lessonDateFrom : null,
            lessonDateTo: scope === "date" && dateMode === "range" ? lessonDateTo : null,
            contentType,
            priority,

            questionCount:
              contentType ===
              "StudyQuestions"
                ? questionCount
                : null,

            additionalNotes:
              additionalNotes
                .trim() ||
              null,
          }
        );

      setCreatedRequest(data);
      posted = true;
    } catch (requestError) {
      setError(
        getErrorMessage(
          requestError,
          "Not talebi oluşturulamadı."
        )
      );
    } finally {
      setSubmitting(false);
      // Successful requests stay locked until the explicit New Request action.
      if (!posted) submissionGate.current = false;
    }
  };

  const startNewRequest = () => {
    submissionGate.current = false;
    setCreatedRequest(null);
    setError("");
    setCourseName("");
    setTopic("");
    setScope("topic");
    setDateMode("single");
    setSingleDate("");
    setLessonRange(null);
    setRangeError("");
    setContentType("NoteOnly");
    setPriority("Normal");
    setQuestionCount(10);
    setAdditionalNotes("");
  };

  if (loading) {
    return null;
  }

  return (
    <div className="note-request-page">
      <header className="note-request-header">
        <div>
          <span className="section-kicker">
            NOTMARK
          </span>

          <h1>
            Not İste
          </h1>

          <p>
            İhtiyacınız olan dersin notuna talep açarak erişin.
          </p>
        </div>

      </header>

      {error && (
        <div className="note-request-message note-request-message--error nm-feedback nm-feedback--error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {createdRequest && (
        <div
          className="note-request-success"
          role="status"
        >
          <div className="note-request-success__icon">
            <Sparkles size={22} />
          </div>

          <div>
            <strong>
              Talebiniz yayınlandı
            </strong>

            <p>
              {createdRequest.courseName}
              {" · "}
              {createdRequest.topic}
            </p>

            <span>
              Tahmini fiyat:{" "}
              {createdRequest
                .suggestedMinPrice}{" "}
              TL –{" "}
              {createdRequest
                .suggestedMaxPrice}{" "}
              TL
            </span>
            {createdRequest.expiresAt && (
              <p className="note-request-success__expiry">Yayından kalkış: <time dateTime={createdRequest.expiresAt}>
                {formatRequestDeadline(createdRequest.expiresAt)}
              </time></p>
            )}
            <div className="note-request-success__actions">
              <Link
                className="primary-button nm-action nm-action--accent"
                to={`/student/note-requests?talep=${encodeURIComponent(createdRequest.id)}`}
                state={{ createdRequestId: createdRequest.id }}
              >
                Talebi görüntüle
              </Link>
              <button type="button" className="secondary-button nm-action nm-action--green nm-new-request-action" onClick={startNewRequest}>Yeni talep aç</button>
            </div>
          </div>
        </div>
      )}

      {!createdRequest && <form
        className="note-request-form"
        onSubmit={submit}
      >
        <section className="note-request-panel">
          <div className="note-request-panel__heading">
            <div
              className="note-request-step"
              aria-hidden="true"
            >
              <Library size={20} />
            </div>

            <div>
              <h2>
                Akademik bilgiler
              </h2>
            </div>
          </div>
          <p className="request-panel-description">Talep yalnızca doğrulanmış üniversite ve bölümünüz için oluşturulabilir.</p>

          {approvedVerifications.length ===
          0 ? (
            <div className="note-request-warning nm-feedback" role="status">
              <GraduationCap
                aria-hidden="true"
                size={20}
              />

              <div>
                <strong>
                  Onaylanmış öğrenci
                  doğrulaması bulunamadı.
                </strong>

                <p>
                  Talep açabilmek için
                  önce öğrenci
                  hesabınızdan bir
                  üniversite ve bölüm
                  doğrulaması
                  tamamlamalısınız.
                </p>
              </div>
            </div>
          ) : (
            <>
              <label className="note-request-field">
                <span>
                  Üniversite / bölüm
                </span>

                <span className="request-academic-select">
                  <span aria-hidden="true">
                    {selectedVerification?.universityName} · {selectedVerification?.departmentName}
                  </span>
                  <select
                    value={
                      verificationId
                    }
                    onChange={(
                      event
                    ) =>
                      setVerificationId(
                        event.target
                          .value
                      )
                    }
                  >
                    {approvedVerifications.map(
                      (item) => (
                        <option
                          key={
                            item.id
                          }
                          value={
                            item.id
                          }
                        >
                          {
                            item.universityName
                          }{" "}
                          ·{" "}
                          {
                            item.departmentName
                          }
                        </option>
                      )
                    )}
                  </select>
                </span>
              </label>

              {selectedVerification && (
                <div className="note-request-verification">
                  <div>
                    <span>
                      Üniversite
                    </span>

                    <strong>
                      {
                        selectedVerification
                          .universityName
                      }
                    </strong>
                  </div>

                  <div>
                    <span>
                      Fakülte /
                      akademik birim
                    </span>

                    <strong>
                      {
                        selectedVerification
                          .facultyName
                      }
                    </strong>
                  </div>

                  <div>
                    <span>
                      Bölüm
                    </span>

                    <strong>
                      {
                        selectedVerification
                          .departmentName
                      }
                    </strong>
                  </div>
                </div>
              )}

              <div className="note-request-grid">
                <label className="note-request-field">
                  <span>
                    Sınıf
                  </span>

                  <select
                    value={
                      classLevel
                    }
                    onChange={(
                      event
                    ) =>
                      setClassLevel(
                        Number(
                          event
                            .target
                            .value
                        )
                      )
                    }
                  >
                    {[
                      1,
                      2,
                      3,
                      4,
                      5,
                      6,
                    ].map(
                      (
                        level
                      ) => (
                        <option
                          key={
                            level
                          }
                          value={
                            level
                          }
                        >
                          {
                            level
                          }
                          . Sınıf
                        </option>
                      )
                    )}
                  </select>
                </label>

                <label className="note-request-field">
                  <span>
                    Ders
                  </span>

                  <input
                    type="text"
                    maxLength={180}
                    value={
                      courseName
                    }
                    onChange={(
                      event
                    ) =>
                      setCourseName(
                        event.target
                          .value
                      )
                    }
                    placeholder="Örn. Analiz II"
                    required
                  />
                </label>
              </div>

              <label className="note-request-field">
                <span>Notu neye göre istiyorsunuz?</span>
                <select value={scope} onChange={(event) => { setScope(event.target.value === "date" ? "date" : "topic"); setRangeError(""); }}>
                  <option value="topic">Konuya göre</option>
                  <option value="date">Ders tarihine göre</option>
                </select>
              </label>

              {scope === "topic" ? (
                <label className="note-request-field">
                  <span>Dersin hangi konusu?</span>
                  <input type="text" maxLength={180} value={topic} onChange={(event) => setTopic(event.target.value)}
                    placeholder="Örn. İntegral Teknikleri" required />
                </label>
              ) : (
                <>
                  <label className="note-request-field">
                    <span>Tarih seçimi</span>
                    <select value={dateMode} onChange={(event) => { setDateMode(event.target.value === "range" ? "range" : "single"); setRangeError(""); }}>
                      <option value="single">Tek gün</option>
                      <option value="range">Tarih aralığı</option>
                    </select>
                  </label>
                  {dateMode === "single" ? (
                    <label className="note-request-field">
                      <span>Ders tarihi</span>
                      <input type="date" value={singleDate}
                        onChange={(event) => setSingleDate(event.target.value)} required />
                    </label>
                  ) : (
                    <div className="request-date-range" ref={rangeFieldRef}>
                      <LessonDateRangePicker
                        value={lessonRange}
                        error={rangeError}
                        onChange={(range) => { setLessonRange(range); setRangeError(""); }}
                      />
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>

        <section className="note-request-panel">
          <div className="note-request-panel__heading">
            <div
              className="note-request-step"
              aria-hidden="true"
            >
              <FileText size={20} />
            </div>

            <div>
              <h2>
                İstediğiniz içerik
              </h2>
            </div>
          </div>
          <p className="request-panel-description">Bu konu için hangi türde materyale ihtiyacınız olduğunu seçin.</p>

          <div className="note-content-options">
            {CONTENT_OPTIONS.map(
              (option) => {
                const selected =
                  contentType ===
                  option.value;

                return (
                  <button
                    key={
                      option.value
                    }
                    className={
                      selected
                        ? "note-content-option note-content-option--selected"
                        : "note-content-option"
                    }
                    type="button"
                    onClick={() =>
                      setContentType(
                        option.value
                      )
                    }
                    aria-pressed={
                      selected
                    }
                  >
                    <div className="note-content-option__icon">
                      {option.value ===
                      "NoteOnly" ? (
                        <PencilLine
                          size={20}
                        />
                      ) : option.value ===
                        "DetailedSummary" ? (
                        <Sparkles
                          size={20}
                        />
                      ) : (
                        <ListChecks
                          size={20}
                        />
                      )}
                    </div>

                    <div>
                      <strong>
                        {
                          option.title
                        }
                      </strong>

                      <span>
                        {
                          option.description
                        }
                      </span>
                    </div>

                    <div
                      className={
                        selected
                          ? "note-content-option__radio note-content-option__radio--selected"
                          : "note-content-option__radio"
                      }
                    />
                  </button>
                );
              }
            )}
          </div>

          {contentType ===
            "StudyQuestions" && (
            <div className="question-count-section">
              <span className="question-count-label">
                Kaç çalışma sorusu
                istiyorsunuz?
              </span>

              <div className="question-count-options">
                {QUESTION_COUNTS.map(
                  (count) => (
                    <button
                      key={
                        count
                      }
                      className={
                        questionCount ===
                        count
                          ? "question-count-button question-count-button--selected"
                          : "question-count-button"
                      }
                      type="button"
                      onClick={() =>
                        setQuestionCount(
                          count
                        )
                      }
                    >
                      {count}
                    </button>
                  )
                )}
              </div>

              <small>
                Soru sayısı arttıkça
                tahmini fiyat aralığı
                da artar.
              </small>
            </div>
          )}

          <label className="note-request-field">
            <span>
              Ek açıklama
              <small>
                {" "}
                (isteğe bağlı)
              </small>
            </span>

            <textarea
              maxLength={600}
              rows={5}
              value={
                additionalNotes
              }
              onChange={(
                event
              ) =>
                setAdditionalNotes(
                  event.target
                    .value
                )
              }
              placeholder="Eklemek istediğiniz ayrıntılar"
              aria-describedby="note-request-additional-example"
            />

            <small id="note-request-additional-example">
              {scope === "topic"
                ? "Örn. Kısmi integrasyon ve bir çözümlü örnek"
                : "Örn. Seçtiğim derslerde çözülen örnekler de dahil olsun"}
            </small>

            <small className="note-request-character-count">
              {
                additionalNotes.length
              }
              /600
            </small>
          </label>
        </section>

        <section className="note-request-panel request-priority-choices">
          <RequestPanelHeading kind="priority" />
          <p className="request-panel-description">Öncelik görünürlüğü artırır, teslim garantisi vermez.</p>
          <div className="request-priority-choices__grid" role="radiogroup" aria-labelledby="priority-title">
            {REQUEST_PRIORITY_OPTIONS.map((option) => (
              <label key={option.value} className="request-priority-choice">
                <input type="radio" name="request-priority" value={option.value}
                  checked={priority === option.value} onChange={() => setPriority(option.value)} />
                <span><NoteRequestPriorityBadge priority={option.value} /></span>
                <small>{option.days} gün · {option.extra}</small>
                <small>{option.visibility}</small>
              </label>
            ))}
          </div>
        </section>

        <aside className="note-request-price-card request-price-summary">
          <div aria-live="polite">
            <RequestPanelHeading kind="price" />
            <p className="request-panel-description">Bu bir tahmindir. Talep oluşturmak ücretli değildir. Yayın süresi sunucunun belirlediği kapanışta sona erer.</p>
            {priceRange && <p className="request-price-summary__details">
              {CONTENT_OPTIONS.find((option) => option.value === contentType)?.title}
              {quotedQuestionCount ? ` · ${quotedQuestionCount} soru` : ""} · {priceRange.durationDays} gün
              {priceRange.multiplier > 1 ? ` · %${Math.round((priceRange.multiplier - 1) * 100)} öncelik farkı` : ""}
            </p>}
            <strong className={quoteFailed ? "nm-feedback nm-feedback--error request-price-error" : undefined}>
              {quoteFailed && <AlertTriangle size={18} aria-hidden="true" />}
              {priceRange
              ? <>{priceNumber.format(priceRange.min)}<span className="quote-separator">–</span>{priceNumber.format(priceRange.max)} TL</>
              : quoteFailed ? "Hesaplanamadı" : "Hesaplanıyor…"}</strong>
          </div>
          {quoteFailed && <button type="button" className="secondary-button nm-action nm-action--accent request-price-retry"
            onClick={() => setQuoteRetry((previous) => previous + 1)}>Fiyatı tekrar hesapla</button>}

          <button
            className="primary-button note-request-submit nm-action nm-action--accent"
            type="submit"
            disabled={
              submitting || !priceRange ||
              approvedVerifications
                .length === 0
            }
          >
            <Send size={17} />

            {submitting
              ? "Yayınlanıyor..."
              : "Talebi Yayınla"}
          </button>
        </aside>
      </form>}
    </div>
  );
}

function getErrorMessage(
  error: unknown,
  fallback: string
) {
  if (
    isAxiosError<ApiErrorResponse>(
      error
    )
  ) {
    return (
      error.response?.data
        ?.message ??
      fallback
    );
  }

  return fallback;
}
