import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  FileText,
  GraduationCap,
  ListChecks,
  MessageSquareText,
  Plus,
  Sparkles,
  PauseCircle,
  PlayCircle,
  Trash2,
} from "lucide-react";

import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Link,
  useSearchParams,
} from "react-router-dom";

import {
  isAxiosError,
} from "axios";

import studentApi from "../api/studentClient";
import { formatRequestDeadline } from "../utils/formatRequestDeadline";
import { NoteRequestPriorityBadge } from "../components/NoteRequestPriority";
import StudentEmptyAction from "../components/StudentEmptyAction";
import StudentRequestProgressPanel from "../components/StudentRequestProgress";
import { playStudentVerificationGenie } from "../utils/studentVerificationGenie";
import { playStudentRequestLifecycleMotion } from "../utils/studentRequestLifecycleMotion";

import type {
  StudentNoteRequest,
  StudentRequestProgress,
} from "../types";

type ApiErrorResponse = {
  message?: string;
};

type RequestAction = "pause" | "resume";

const shortDeadline = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export default function StudentNoteRequestsPage({
  view = "all",
}: {
  view?: "all" | "paused";
}) {
  const [
    requests,
    setRequests,
  ] =
    useState<StudentNoteRequest[]>([]);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    error,
    setError,
  ] = useState("");

  const [searchParams] = useSearchParams();
  const requestedId = searchParams.get("talep");
  const [progressById, setProgressById] = useState<Record<string, StudentRequestProgress>>({});
  const [progressFailed, setProgressFailed] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  // NOTMARK_REQUEST_GENIE_V3
  const [confirmation, setConfirmation] =
    useState<StudentNoteRequest | null>(null);

  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");

  // NOTMARK_LIFECYCLE_SPOTLIGHT_V10
  // Son kart kaybolduktan sonra 500 ms; ardından Finans fade efekti.
  const [emptyStatePhase, setEmptyStatePhase] = useState<
    "ready" | "waiting" | "reveal"
  >("ready");

  const deletePanelRef = useRef<HTMLDivElement>(null);
  const deleteIconRef = useRef<HTMLDivElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);

  const deleteInFlightRef = useRef(false);
  const deleteAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  // NOTMARK_REQUEST_MICRO_MOTION_V8
  // Çift tıklama ve eşzamanlı işlemleri engeller.
  const lifecycleInFlightRef = useRef(false);

  const lifecycleAbortRef =
    useRef<AbortController | null>(null);

  const lifecycleCardRefs =
    useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Sayaç, son kart DOM'dan kalktıktan sonra başlar.
  useEffect(() => {
    if (
      loading ||
      requests.length !== 0 ||
      emptyStatePhase !== "waiting"
    ) return;

    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        setEmptyStatePhase("reveal");
      }
    }, 500);

    return () => window.clearTimeout(timer);
  }, [loading, requests.length, emptyStatePhase]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      deleteAbortRef.current?.abort();
      lifecycleAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!confirmation) return;

    const body = window.document.body;
    const previousOverflow = body.style.overflow;
    const previousFocus = window.document.activeElement;

    body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      deleteCancelRef.current?.focus({ preventScroll: true });
    }, 0);

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busyId) setConfirmation(null);
        return;
      }

      if (event.key !== "Tab") return;

      const panel = deletePanelRef.current;
      if (!panel) return;

      const buttons = Array.from(
        panel.querySelectorAll<HTMLButtonElement>(
          "button:not(:disabled)"
        )
      );

      if (!buttons.length) {
        event.preventDefault();
        return;
      }

      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      const active = window.document.activeElement;

      if (!panel.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.document.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.document.removeEventListener(
        "keydown", onKeyDown, true
      );

      body.style.overflow = previousOverflow;

      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [confirmation, busyId]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const load = async () => {
      setLoading(true);
      setError("");
      setEmptyStatePhase("ready");
      setRequests([]);

      try {
        const records = requestedId
          ? [(await studentApi.get<StudentNoteRequest>(
            `/student/note-requests/${encodeURIComponent(requestedId)}`, options,
          )).data]
          : (await studentApi.get<StudentNoteRequest[]>(
            view === "paused" ? "/student/note-requests/mine?status=Paused" : "/student/note-requests/mine",
            options,
          )).data;
        if (!controller.signal.aborted) setRequests(records);
      } catch (requestError) {
        if (!controller.signal.aborted) setError(
          getErrorMessage(requestError, "Not talepleri yüklenemedi."),
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [view, requestedId]);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const { data } = await studentApi.get<StudentRequestProgress[]>("/student/note-requests/progress", {
          signal: controller.signal, params: requestedId ? { requestId: requestedId } : undefined,
        });
        if (!controller.signal.aborted) {
          setProgressById(Object.fromEntries(data.map((item) => [item.id, item])));
          setProgressFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setProgressFailed(true);
      } finally {
        inFlight = false;
      }
    };
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [requestedId]);

  const changeRequest = async (
    request: StudentNoteRequest,
    action: RequestAction
  ) => {
    if (
      busyId ||
      deleteInFlightRef.current ||
      lifecycleInFlightRef.current
    ) {
      return;
    }

    lifecycleInFlightRef.current = true;

    const controller = new AbortController();
    lifecycleAbortRef.current = controller;

    setBusyId(request.id);
    setError("");
    setNotice("");

    try {
      const nextStatus:
        StudentNoteRequest["lifecycleStatus"] =
        action === "pause" ? "Paused" : "Active";

      // 1. Önce backend işlemi başarılı olmalı.
      await studentApi.put(
        `/student/note-requests/${request.id}/lifecycle`,
        { status: nextStatus }
      );

      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      // 2. API başarılıysa 1500 ms çerçeve+ikon+çıkış animasyonu.
      await playStudentRequestLifecycleMotion({
        card: lifecycleCardRefs.current.get(
          request.id
        ),
        action,
        signal: controller.signal,
        motion: window.document.querySelector(
          ".student-app-shell"
        )?.getAttribute("data-motion"),
      });

      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      // 3. Son kart kalkınca bekleme ve boş durum fade'i başlar.
      if (requests.length === 1) {
        setEmptyStatePhase("waiting");
      }

      setRequests((current) => current
        .map((entry) =>
          entry.id === request.id
            ? {
                ...entry,
                lifecycleStatus: nextStatus,
              }
            : entry
        )
        .filter((entry) =>
          view === "paused"
            ? entry.lifecycleStatus === "Paused"
            : entry.lifecycleStatus !== "Paused"
        )
      );

      // 4. Bildirim süresi şimdi başlar.
      setNotice(
        action === "pause"
          ? "Talebiniz beklemeye alındı. Beklemeye Aldıklarım bölümünden yönetebilirsiniz."
          : "Talebiniz yeniden aktif edildi."
      );
    } catch (requestError) {
      if (
        mountedRef.current &&
        !controller.signal.aborted
      ) {
        setError(getErrorMessage(
          requestError,
          "Talep güncellenemedi. Listeyi yenileyin."
        ));
      }
    } finally {
      lifecycleAbortRef.current = null;
      lifecycleInFlightRef.current = false;

      if (mountedRef.current) {
        setBusyId(null);
      }
    }
  };

  const openDeleteDialog = (request: StudentNoteRequest) => {
    if (
      busyId ||
      deleteInFlightRef.current ||
      lifecycleInFlightRef.current
    ) return;

    setDeleteError("");
    setConfirmation(request);
  };

  const confirmDeleteRequest = async () => {
    const request = confirmation;

    if (
      !request ||
      busyId ||
      deleteInFlightRef.current ||
      lifecycleInFlightRef.current
    ) return;

    deleteInFlightRef.current = true;

    setBusyId(request.id);
    setDeleteError("");
    setError("");
    setNotice("");

    const controller = new AbortController();
    deleteAbortRef.current = controller;

    let deleted = false;

    const finish = () => {
      if (!mountedRef.current) return;

      // Silme Genie Effect'i değişmez; son kartta aynı boş geçiş.
      if (requests.length === 1) {
        setEmptyStatePhase("waiting");
      }

      setRequests((current) =>
        current.filter((entry) => entry.id !== request.id)
      );

      setConfirmation(null);
    };

    try {
      await studentApi.delete(
        `/student/note-requests/${request.id}`
      );

      deleted = true;

      const motionOff =
        window.matchMedia(
          "(prefers-reduced-motion: reduce)"
        ).matches ||
        window.document.querySelector(
          ".student-app-shell"
        )?.getAttribute("data-motion") === "off";

      if (motionOff) {
        finish();
      } else {
        await playStudentVerificationGenie({
          panel: deletePanelRef.current,
          icon: deleteIconRef.current,
          onCovered: finish,
          signal: controller.signal,
        });
      }

      if (
        mountedRef.current &&
        !controller.signal.aborted
      ) {
        setNotice(
          "Talebiniz silindi. Geçmiş gönderimler ve satış kayıtları korundu."
        );
      }
    } catch (requestError) {
      if (deleted) {
        finish();

        if (
          mountedRef.current &&
          !controller.signal.aborted
        ) {
          setNotice(
            "Talebiniz silindi. Geçmiş gönderimler ve satış kayıtları korundu."
          );
        }
      } else if (mountedRef.current) {
        setDeleteError(getErrorMessage(
          requestError,
          "Talep silinemedi. Lütfen tekrar deneyin."
        ));
      }
    } finally {
      deleteAbortRef.current = null;
      deleteInFlightRef.current = false;

      if (mountedRef.current) {
        setBusyId(null);
      }
    }
  };

  if (loading) {
    return null;
  }

  const visibleRequests = requests.map((request) => {
    const expiredAt = progressById[request.id]?.expiredAt;
    return expiredAt ? { ...request, expiredAt, lifecycleStatus: "Closed" as const } : request;
  }).filter((request) => view !== "paused" || !!requestedId || request.lifecycleStatus === "Paused");

  return (
    <div className="student-requests-page" data-view={view}>
      <header className="student-requests-header">
        <div>
          <span className="section-kicker">
            NOTMARK
          </span>

          <div className="student-requests-title-row">
            <h1>
              {requestedId ? "Talep Detayı" : view === "paused" ? "Beklemeye Aldıklarım" : "Taleplerim"}
            </h1>

            {!loading && (!error || visibleRequests.length > 0) && (
              <span className="student-request-count">
                {visibleRequests.length} talep
              </span>
            )}
          </div>

          <p>
            {view === "paused"
              ? "Beklemeye aldığınız talepleri yeniden etkinleştirin veya kaldırın."
              : "Not taleplerinizi yönetin; beklemeye alın veya ihtiyaç kalmadığında silin."}
          </p>
        </div>

        {requestedId && <Link className="secondary-button nm-action nm-return-requests-action" to="/student/note-requests">Tüm taleplerime dön</Link>}
      </header>

      {notice && (
        <div role="status" className="notmark-request-notice" key={notice}>
          {notice}
        </div>
      )}

      {error && (
        <div className="note-request-message note-request-message--error nm-feedback nm-feedback--error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading ? <p role="status">Talepler yükleniyor…</p> : visibleRequests.length === 0 ? error ? null : (
        emptyStatePhase === "waiting" ? null : (
        <section
          className={`marketplace-empty notmark-request-board-empty${
            emptyStatePhase === "reveal"
              ? " notmark-request-board-empty--reveal"
              : ""
          }`}
        >
          {view === "paused" ? (
            <PauseCircle size={30} aria-hidden="true" />
          ) : (
            <BookOpen size={30} aria-hidden="true" />
          )}

          <h2>
            {view === "paused" ? "Beklemede talebiniz yok" : "Şu anda listelenecek talebiniz yok"}
          </h2>

          <p>
            {view === "paused"
              ? "Beklemeye aldığınız talep bulunmuyor. Aktif taleplerinizi Taleplerim bölümünden yönetebilirsiniz."
              : "İhtiyacınız olan ders ve konuyu belirleyerek ilk talebinizi yayınlayabilirsiniz."}
          </p>

          {view === "paused" ? (
            <StudentEmptyAction to="/student/note-requests">
              Taleplerime Git
            </StudentEmptyAction>
          ) : (
            <Link
              className="primary-button nm-action nm-action--accent"
              to="/student/note-requests/new"
            >
              <Plus size={17} />
              Not İste
            </Link>
          )}
        </section>
        )
      ) : (
        <div className="student-request-list">
          {visibleRequests.map(
            (request) => (
              <article
                className="student-request-card"
                key={request.id}
                aria-busy={busyId === request.id}
                ref={(node) => {
                  if (node) {
                    lifecycleCardRefs.current.set(
                      request.id,
                      node
                    );
                  } else {
                    lifecycleCardRefs.current.delete(
                      request.id
                    );
                  }
                }}
              >
                <div className="student-request-card__accent" />

                <div className="student-request-card__top">
                  <div className="student-request-card__icon">
                    {request.contentType ===
                    "StudyQuestions" ? (
                      <ListChecks
                        size={22}
                      />
                    ) : request.contentType ===
                      "DetailedSummary" ? (
                      <Sparkles
                        size={22}
                      />
                    ) : (
                      <FileText
                        size={22}
                      />
                    )}
                  </div>

                  <div className="student-request-card__title">
                    <h2>
                      {request.courseName}
                    </h2>

                    <p>
                      {request.topic}
                    </p>
                    <span className={`notmark-request-state notmark-request-state--${view === "all" && request.lifecycleStatus === "Closed" && request.expiredAt ? "expired" : request.lifecycleStatus.toLowerCase()}`}>
                      {request.lifecycleStatus === "Active" ? "Aktif"
                        : request.lifecycleStatus === "Paused" ? "Beklemede" : request.expiredAt ? "Süresi doldu" : "Kapalı"}
                    </span>
                  </div>

                  {view === "paused" && <div className="student-request-card__price">
                    <span>
                      Önerilen fiyat
                    </span>

                    <strong>
                      {request.suggestedMinPrice}
                      {" – "}
                      {request.suggestedMaxPrice}
                      {" TL"}
                    </strong>
                  </div>}
                </div>

                <div className="student-request-card__academic">
                  <NoteRequestPriorityBadge priority={request.priority} />
                  {request.expiresAt && <span>Son gün: <time dateTime={request.expiresAt}>{view === "all" && !requestedId
                    ? shortDeadline.format(new Date(request.expiresAt)).replace(", ", " ").replace(":", ".")
                    : formatRequestDeadline(request.expiresAt)}</time></span>}
                  <span>
                    <GraduationCap size={14} />
                    {request.universityName}
                  </span>

                  <span>
                    {request.departmentName}
                  </span>

                  <span>
                    {request.classLevel}. Sınıf
                  </span>
                </div>

                <div className="student-request-card__details">
                  <div>
                    <span>
                      <FileText size={15} />
                      İçerik türü
                    </span>

                    <strong>
                      {getContentTypeLabel(
                        request.contentType
                      )}
                    </strong>
                  </div>

                  <div>
                    <span>
                      <ListChecks size={15} />
                      Soru sayısı
                    </span>

                    <strong>
                      {request.questionCount
                        ? `${request.questionCount} soru`
                        : "—"}
                    </strong>
                  </div>

                  <div>
                    <span>
                      <CalendarDays size={15} />
                      Yayın tarihi
                    </span>

                    <strong>
                      {formatDate(
                        request.createdAt
                      )}
                    </strong>
                  </div>
                </div>

                {request.additionalNotes && (
                  <div className="student-request-card__note">
                    <div className="student-request-card__note-icon">
                      <MessageSquareText
                        size={17}
                      />
                    </div>

                    <div>
                      <span>
                        Ek açıklama
                      </span>

                      <p>
                        {
                          request.additionalNotes
                        }
                      </p>
                    </div>
                  </div>
                )}

                <StudentRequestProgressPanel
                  key={`${request.id}:${requestedId ?? "list"}`}
                  requestId={request.id}
                  suggestion={view === "all" ? `${request.suggestedMinPrice}–${request.suggestedMaxPrice} TL` : undefined}
                  progress={progressById[request.id]}
                  failed={progressFailed || (Object.keys(progressById).length > 0 && !progressById[request.id])}
                  initiallyOpen={requestedId === request.id}
                />

                <div className="notmark-request-actions">
                  {request.lifecycleStatus === "Active" && (
                    <>
                      <button
                        type="button"
                        className="secondary-button notmark-request-action notmark-request-action--pause nm-action nm-action--amber"
                        disabled={busyId !== null}
                        onClick={() => void changeRequest(request, "pause")}
                      >
                        <PauseCircle size={17} />
                        {busyId === request.id
                          ? "Beklemeye alınıyor..."
                          : "Beklemeye Al"}
                      </button>
                      {request.expiresAt && (
                        <small className="notmark-pause-expiry-hint">Beklemede de yayın süresi işlemeye devam eder.</small>
                      )}

                      <button
                        type="button"
                        className="student-delete-button notmark-request-delete nm-action nm-action--red"
                        disabled={busyId !== null}
                        onClick={() => openDeleteDialog(request)}
                      >
                        <Trash2 size={17} />
                        Talebi Sil
                      </button>
                    </>
                  )}

                  {request.lifecycleStatus === "Paused" && (
                    <>
                      <button
                        type="button"
                        className="notmark-request-action notmark-request-action--resume nm-action nm-action--green"
                        disabled={busyId !== null}
                        onClick={() => void changeRequest(request, "resume")}
                      >
                        <PlayCircle size={17} />
                        {busyId === request.id
                          ? "Etkinleştiriliyor..."
                          : "Yeniden Aktif Et"}
                      </button>

                      <button
                        type="button"
                        className="student-delete-button notmark-request-delete nm-action nm-action--red"
                        disabled={busyId !== null}
                        onClick={() => openDeleteDialog(request)}
                      >
                        <Trash2 size={17} />
                        Talebi Sil
                      </button>
                    </>
                  )}

                  {request.lifecycleStatus === "Closed" && (
                    <button
                      type="button"
                      className="student-delete-button notmark-request-delete nm-action nm-action--red"
                      disabled={busyId !== null}
                      onClick={() => openDeleteDialog(request)}
                    >
                      <Trash2 size={17} />
                      Talebi Sil
                    </button>
                  )}
                </div>
              </article>
            )
          )}
        </div>
      )}

      {confirmation && (
        <div
          className="notmark-delete-overlay"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !busyId
            ) {
              setConfirmation(null);
            }
          }}
        >
          <div
            ref={deletePanelRef}
            className="notmark-delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="notmark-request-delete-title"
            aria-describedby="notmark-request-delete-description"
            aria-busy={busyId !== null}
          >
            <div
              ref={deleteIconRef}
              className="notmark-delete-dialog__icon"
              aria-hidden="true"
            >
              <Trash2
                size={24}
                strokeWidth={1.9}
                className="notmark-trash-animated-svg"
              />
            </div>

            <h2 id="notmark-request-delete-title">
              Talebi Sil
            </h2>

            <p id="notmark-request-delete-description">
              <strong>{confirmation.courseName}</strong>
              {" — "}
              {confirmation.topic}
              {" "}
              talebini silmek istiyor musunuz?
              Daha önce gönderilen notlar ve satış kayıtları korunur.
            </p>

            {deleteError && (
              <p
                className="notmark-delete-dialog__error"
                role="alert"
              >
                {deleteError}
              </p>
            )}

            <div className="notmark-delete-dialog__actions">
              <button
                ref={deleteCancelRef}
                type="button"
                className="notmark-delete-dialog__cancel nm-action nm-action--amber"
                disabled={busyId !== null}
                onClick={() => setConfirmation(null)}
              >
                Vazgeç
              </button>

              <button
                type="button"
                className="notmark-delete-dialog__confirm nm-action nm-action--red"
                disabled={busyId !== null}
                onClick={() => void confirmDeleteRequest()}
              >
                <Trash2 size={15} />
                {busyId ? "Siliniyor..." : "Sil"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function getContentTypeLabel(
  contentType:
    StudentNoteRequest["contentType"]
) {
  switch (contentType) {
    case "NoteOnly":
      return "Yalnızca ders notu";

    case "DetailedSummary":
      return "Detaylı özet";

    case "StudyQuestions":
      return "Çalışma soruları";

    default:
      return "Eski talep";
  }
}

function formatDate(
  value: string
) {
  return new Intl.DateTimeFormat(
    "tr-TR",
    {
      dateStyle: "medium",
      timeStyle: "short",
    }
  ).format(
    new Date(value)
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
