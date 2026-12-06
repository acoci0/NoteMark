import {
  LayoutGrid,
  CheckCircle2,
  AlertTriangle,
  FileText,
  FileUp,
  ListChecks,
  Sparkles,
  X,
} from "lucide-react";

import {
  useEffect,
  useState,
  type FormEvent,
} from "react";

import {
  isAxiosError,
} from "axios";

import studentApi from "../api/studentClient";
import { REQUEST_PRIORITY_OPTIONS, NoteRequestPriorityBadge } from "../components/NoteRequestPriority";

import type {
  MarketplaceNoteRequest,
  NoteRequestPriority,
  StudentNoteSubmissionCreated,
} from "../types";

type ApiErrorResponse = {
  message?: string;
};

export default function StudentMarketplacePage() {
  const [
    requests,
    setRequests,
  ] = useState<
    MarketplaceNoteRequest[]
  >([]);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    error,
    setError,
  ] = useState("");

  const [
    success,
    setSuccess,
  ] = useState("");

  const [
    selectedRequest,
    setSelectedRequest,
  ] =
    useState<MarketplaceNoteRequest | null>(
      null
    );

  const [
    title,
    setTitle,
  ] = useState("");

  const [
    pdfFile,
    setPdfFile,
  ] = useState<File | null>(
    null
  );

  const [
    submitting,
    setSubmitting,
  ] = useState(false);

  const [priorityFilter, setPriorityFilter] = useState<NoteRequestPriority | "All">("All");

  useEffect(() => {
    const controller = new AbortController();
    let loadingNow = false;
    const load = async (first = false) => {
      if (loadingNow) return;
      loadingNow = true;
      if (first) {
        setLoading(true);
        setRequests([]);
      }
      try {
        const { data } = await studentApi.get<MarketplaceNoteRequest[]>("/student/note-requests/marketplace", {
          signal: controller.signal,
          params: priorityFilter === "All" ? undefined : { priority: priorityFilter },
        });
        if (!controller.signal.aborted) {
          setRequests(data);
          setError("");
        }
      } catch (requestError) {
        if (!controller.signal.aborted) setError(getErrorMessage(requestError, "Talep panosu yüklenemedi."));
      } finally {
        loadingNow = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load(true);
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const interval = window.setInterval(refresh, 45_000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [priorityFilter]);

  // Remove expired cards from an already-open board at the deadline, independent of polling.
  const [boardTime, setBoardTime] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const next = requests.reduce((earliest, request) => {
      const deadline = request.expiresAt ? Date.parse(request.expiresAt) : Number.NaN;
      return deadline > now ? Math.min(earliest, deadline) : earliest;
    }, Number.POSITIVE_INFINITY);
    if (!Number.isFinite(next)) return;
    const timeout = window.setTimeout(() => setBoardTime(Date.now()), Math.min(next - now, 2_147_483_647));
    return () => window.clearTimeout(timeout);
  }, [requests, boardTime]);
  const currentTime = Math.max(boardTime, Date.now());
  const activeRequests = requests.filter((request) =>
    (priorityFilter === "All" || (request.priority ?? "Normal") === priorityFilter) &&
    (!request.expiresAt || Date.parse(request.expiresAt) > currentTime));

  // NOTMARK_UNIFIED_NOTIFICATIONS_V17
  // 5 sn görünür + 1,4 sn kaybolma.
  useEffect(() => {
    if (!success) return;

    const timer = window.setTimeout(() => {
      setSuccess((current) =>
        current === success ? "" : current
      );
    }, 6400);

    return () => window.clearTimeout(timer);
  }, [success]);

  const openUpload = (
    request:
      MarketplaceNoteRequest
  ) => {
    if (
      request.hasActiveSubmission
    ) {
      return;
    }

    setSelectedRequest(
      request
    );

    setTitle(
      `${request.courseName} - ${request.topic}`
    );

    setPdfFile(null);
    setError("");
    setSuccess("");
  };

  const closeUpload = () => {
    if (submitting) {
      return;
    }

    setSelectedRequest(null);
    setTitle("");
    setPdfFile(null);
  };

  const submit = async (
    event:
      FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (!selectedRequest) {
      return;
    }

    if (!title.trim()) {
      setError(
        "Not başlığını girin."
      );

      return;
    }

    if (!pdfFile) {
      setError(
        "Göndereceğiniz PDF dosyasını seçin."
      );

      return;
    }

    setSubmitting(true);
    setError("");
    setSuccess("");

    try {
      const formData =
        new FormData();

      formData.append(
        "RequestId",
        selectedRequest.id
      );

      formData.append(
        "Title",
        title.trim()
      );

      formData.append(
        "Document",
        pdfFile
      );

      const { data } =
        await studentApi.post<
          StudentNoteSubmissionCreated
        >(
          "/student/note-submissions",
          formData
        );

      setRequests(
        (current) =>
          current.map(
            (request) =>
              request.id ===
              selectedRequest.id
                ? {
                    ...request,
                    hasActiveSubmission:
                      true,
                  }
                : request
          )
      );

      setSuccess(
        `${selectedRequest.courseName} talebi için not gönderildi. Durum: ${data.status}. AI incelemesi arka planda başlayacak.`
      );

      setSelectedRequest(
        null
      );

      setTitle("");
      setPdfFile(null);
    } catch (requestError) {
      setError(
        getErrorMessage(
          requestError,
          "Not gönderilemedi."
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return null;
  }

  return (
    <div className="marketplace-page">
      <header className="marketplace-header">
        <div>
          <span className="section-kicker">
            NOTMARK
          </span>

          <div className="marketplace-title-row">
            <h1>
              Talep Panosu
            </h1>

            {!loading && (
              <span className="marketplace-request-count">
                {activeRequests.length} talep
              </span>
            )}
          </div>

          <p>
            Doğrulanmış üniversite
            ve bölümünüzle eşleşen
            öğrencilerin not
            taleplerini görüntüleyin.
          </p>
        </div>

      </header>

      <div className="request-priority-filter" role="group" aria-label="Talepleri önceliğe göre filtrele">
        {([{ value: "All", label: "Tümü" }, ...[...REQUEST_PRIORITY_OPTIONS].reverse()] as const).map((option) =>
          <button key={option.value} type="button" aria-pressed={priorityFilter === option.value}
            onClick={() => setPriorityFilter(option.value)}>{option.label}</button>)}
      </div>

      {error && (
        <div
          className="note-request-message note-request-message--error nm-feedback nm-feedback--error"
          role="alert"
        >
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div
          className="marketplace-success nm-feedback nm-feedback--success"
          role="status"
        >
          <CheckCircle2
            size={18}
            aria-hidden="true"
          />

          {success}
        </div>
      )}

      {loading ? <p role="status">Talepler yükleniyor…</p> : activeRequests.length === 0 ? (
        <section className="marketplace-empty">
          <LayoutGrid size={30} />

          <h2>
            {priorityFilter === "All" ? "Şu anda uygun talep yok" : "Bu öncelikte açık talep yok"}
          </h2>

          <p>
            Onaylı üniversite ve
            bölümünüzle eşleşen yeni
            talepler burada
            görünecek.
          </p>
        </section>
      ) : (
        <section className="marketplace-grid">
          {activeRequests.map(
            (request) => (
              <article
                className={`marketplace-card${request.spotlightUntil && Date.parse(request.spotlightUntil) > currentTime
                  ? " marketplace-card--spotlight" : ""}`}
                key={request.id}
              >
                <div className="marketplace-card__header">
                  <div className="marketplace-card__icon">
                    {request.contentType ===
                    "StudyQuestions" ? (
                      <ListChecks
                        size={20}
                      />
                    ) : request.contentType ===
                      "DetailedSummary" ? (
                      <Sparkles
                        size={20}
                      />
                    ) : (
                      <FileText
                        size={20}
                      />
                    )}
                  </div>

                  <div>
                    <h2>
                      {
                        request.courseName
                      }
                    </h2>

                    <p>
                      {request.topic}
                    </p>
                  </div>
                </div>

                <div className="marketplace-card__academic">
                  <NoteRequestPriorityBadge priority={request.priority} />
                  {request.expiresAt && <span>Son gün: {new Date(request.expiresAt).toLocaleDateString("tr-TR")}</span>}
                  <span>
                    {
                      request.universityName
                    }
                  </span>

                  <span>
                    {
                      request.departmentName
                    }
                  </span>

                  <span>
                    {
                      request.classLevel
                    }
                    . Sınıf
                  </span>
                </div>

                <div className="marketplace-card__content">
                  <span>
                    İstenen içerik
                  </span>

                  <strong>
                    {getContentTypeLabel(
                      request.contentType
                    )}
                  </strong>

                  {request.questionCount && (
                    <small>
                      {
                        request.questionCount
                      }{" "}
                      çalışma sorusu
                    </small>
                  )}
                </div>

                {request.additionalNotes && (
                  <div className="marketplace-card__note">
                    <span>
                      Ek açıklama
                    </span>

                    <p>
                      {
                        request.additionalNotes
                      }
                    </p>
                  </div>
                )}

                <div className="marketplace-card__footer">
                  <div>
                    <span>
                      Tahmini fiyat
                    </span>

                    <strong>
                      {
                        request.suggestedMinPrice
                      }{" "}
                      –{" "}
                      {
                        request.suggestedMaxPrice
                      }{" "}
                      TL
                    </strong>
                  </div>

                  <button
                    className={
                      request.hasActiveSubmission
                        ? "secondary-button marketplace-submit-button nm-action nm-action--accent"
                        : "primary-button marketplace-submit-button nm-action nm-action--accent"
                    }
                    type="button"
                    disabled={
                      request.hasActiveSubmission
                    }
                    onClick={() =>
                      openUpload(
                        request
                      )
                    }
                  >
                    {request.hasActiveSubmission ? (
                      <>
                        <CheckCircle2
                          size={17}
                        />
                        Not gönderildi
                      </>
                    ) : (
                      <>
                        <FileUp
                          size={17}
                        />
                        Not Gönder
                      </>
                    )}
                  </button>
                </div>
              </article>
            )
          )}
        </section>
      )}

      {selectedRequest && (
        <div
          className="marketplace-modal-backdrop"
          role="presentation"
          onMouseDown={(
            event
          ) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              closeUpload();
            }
          }}
        >
          <form
            className="marketplace-upload-modal"
            onSubmit={submit}
          >
            <div className="marketplace-upload-modal__header">
              <div>
                <span className="section-kicker">
                  NOT GÖNDER
                </span>

                <h2>
                  {
                    selectedRequest.courseName
                  }
                </h2>

                <p>
                  {
                    selectedRequest.topic
                  }
                </p>
              </div>

              <button
                className="marketplace-modal-close"
                type="button"
                onClick={
                  closeUpload
                }
                disabled={
                  submitting
                }
                aria-label="Kapat"
              >
                <X size={19} />
              </button>
            </div>

            <div className="marketplace-upload-summary">
              <div>
                <span>
                  İçerik
                </span>

                <strong>
                  {getContentTypeLabel(
                    selectedRequest
                      .contentType
                  )}
                </strong>
              </div>

              {selectedRequest
                .questionCount && (
                <div>
                  <span>
                    Soru sayısı
                  </span>

                  <strong>
                    {
                      selectedRequest
                        .questionCount
                    }
                  </strong>
                </div>
              )}

              <div>
                <span>
                  Fiyat aralığı
                </span>

                <strong>
                  {
                    selectedRequest
                      .suggestedMinPrice
                  }{" "}
                  –{" "}
                  {
                    selectedRequest
                      .suggestedMaxPrice
                  }{" "}
                  TL
                </strong>
              </div>
            </div>

            <label className="note-request-field">
              <span>
                Not başlığı
              </span>

              <input
                type="text"
                maxLength={220}
                value={title}
                onChange={(
                  event
                ) =>
                  setTitle(
                    event.target
                      .value
                  )
                }
                required
              />
            </label>

            <label className="marketplace-file-field">
              <span>
                PDF dosyası
              </span>

              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(
                  event
                ) =>
                  setPdfFile(
                    event.target
                      .files?.[0] ??
                      null
                  )
                }
                required
              />

              <small>
                Yalnızca gerçek PDF
                dosyaları kabul edilir.
                Dosya private storage
                alanına yüklenir.
              </small>
            </label>

            {pdfFile && (
              <div className="marketplace-selected-file">
                <FileText
                  size={18}
                />

                <div>
                  <strong>
                    {pdfFile.name}
                  </strong>

                  <span>
                    {formatFileSize(
                      pdfFile.size
                    )}
                  </span>
                </div>
              </div>
            )}

            <div className="marketplace-upload-actions">
              <button
                className="secondary-button"
                type="button"
                onClick={
                  closeUpload
                }
                disabled={
                  submitting
                }
              >
                Vazgeç
              </button>

              <button
                className="primary-button"
                type="submit"
                disabled={
                  submitting
                }
              >
                <FileUp size={17} />

                {submitting
                  ? "Gönderiliyor..."
                  : "PDF'yi Gönder"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function getContentTypeLabel(
  contentType: string
) {
  switch (contentType) {
    case "NoteOnly":
      return "Yalnızca ders notu";

    case "DetailedSummary":
      return "Ders notunun detaylı özeti";

    case "StudyQuestions":
      return "Çalışma soruları";

    default:
      return contentType;
  }
}

function formatFileSize(
  bytes: number
) {
  if (
    bytes <
    1024 * 1024
  ) {
    return `${(
      bytes / 1024
    ).toFixed(1)} KB`;
  }

  return `${(
    bytes /
    1024 /
    1024
  ).toFixed(1)} MB`;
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
