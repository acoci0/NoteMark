import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import {
  LayoutGrid,
  CheckCircle2,
  AlertTriangle,
  FileText,
  CalendarDays,
  ArrowUpDown,
  Check,
  ChevronDown,
  Search,
  FileUp,
  ListChecks,
  Sparkles,
  X,
} from "lucide-react";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  isAxiosError,
} from "axios";

import studentApi from "../api/studentClient";
import { formatRequestDeadline } from "../utils/formatRequestDeadline";
import { useStudentAuth } from "../auth/StudentAuthContext";
import { REQUEST_PRIORITY_OPTIONS, NoteRequestPriorityBadge } from "../components/NoteRequestPriority";

import StudentEmptyAction from "../components/StudentEmptyAction";
import "./StudentMarketplaceBoard.css";

import type {
  MarketplaceNoteRequest,
  NoteRequestPriority,
  StudentNoteSubmissionCreated,
} from "../types";

const priceRangeFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

const boardSorts = {
  recommended: "Önerilen",
  newest: "En yeni",
  oldest: "En eski",
  highest: "En yüksek fiyat",
  lowest: "En düşük fiyat",
  deadline: "Son günü yaklaşan",
  course: "Ders adı (A–Z)",
} as const;
type BoardSort = keyof typeof boardSorts;

const courseOrder = new Intl.Collator("tr-TR", { sensitivity: "base", numeric: true });

// Older API versions only provide an exact expiry instant.
function closingTime(item: MarketplaceNoteRequest) {
  const timestamp = item.closesAt ?? item.expiresAt;
  return timestamp ? Date.parse(timestamp) : Number.POSITIVE_INFINITY;
}

function sortBoard(items: MarketplaceNoteRequest[], order: BoardSort) {
  if (order === "recommended") return items;
  return [...items].sort((a, b) => {
    switch (order) {
      case "newest": return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      case "oldest": return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      case "highest": return b.suggestedMaxPrice - a.suggestedMaxPrice;
      case "lowest": return a.suggestedMinPrice - b.suggestedMinPrice;
      case "deadline": return closingTime(a) - closingTime(b);
      case "course": return courseOrder.compare(a.courseName, b.courseName);
    }
  });
}

function BoardSortPicker({ value, onChange }: {
  value: BoardSort;
  onChange: (next: BoardSort) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const node = menu.current;
      if (node?.open && event.target instanceof Node && !node.contains(event.target)) {
        node.open = false;
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function close() {
    const node = menu.current;
    if (!node) return;
    node.open = false;
    node.querySelector("summary")?.focus({ preventScroll: true });
  }

  return (
    <details ref={menu} className="board-sort"
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.preventDefault();
          close();
        }
      }}>
      <summary aria-label={`Sırala: ${boardSorts[value]}`}>
        <ArrowUpDown size={16} aria-hidden="true" />
        {boardSorts[value]}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="board-sort-options" role="group" aria-label="Sıralama seçenekleri">
        {(Object.keys(boardSorts) as BoardSort[]).map(key => (
          <button type="button" key={key} aria-pressed={key === value}
            onClick={() => { onChange(key); close(); }}>
            {boardSorts[key]}
            {key === value && <Check size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </details>
  );
}

type ApiErrorResponse = {
  message?: string;
};

type UploadAttemptStatus =
  | { state: "saved"; submission: StudentNoteSubmissionCreated }
  | { state: "failed" | "unknown" };

function pendingKey(studentId: string, requestId: string) {
  return `notmark:pdf-attempt:${studentId}:${requestId}`;
}

function readAttempt(scope: string) {
  return localStorage.getItem(scope) || sessionStorage.getItem(scope);
}

function clearAttempt(scope: string, key: string) {
  for (const storage of [localStorage, sessionStorage]) {
    if (storage.getItem(scope) === key) storage.removeItem(scope);
  }
}

function newAttemptKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function UploadRequestNote({ text }: { text: string }) {
  const id = useId();
  const note = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const node = note.current;
    if (!node || expanded) return;
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className="upload-request-note">
      <p id={id} ref={note} className="marketplace-listing__note" data-collapsed={!expanded}>
        <strong>Ek istek</strong>{" "}{text}
      </p>
      {(overflow || expanded) && (
        <button type="button" aria-controls={id} aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? "Daha az göster" : "Tamamını göster"}
        </button>
      )}
    </div>
  );
}

export default function StudentMarketplacePage() {
  // NOTMARK_PILOT_D1_E1_E2_D3_20261207
  const { student } = useStudentAuth();
  const location = useLocation();
  const notificationRequestId =
    new URLSearchParams(location.search).get("talep");
  const notificationNavigation = notificationRequestId
    ? `${student?.id ?? ""}:${location.key}`
    : "";
  const handledNotification = useRef("");
  const [loadedNavigation, setLoadedNavigation] = useState("");
  const [unavailableNavigation, setUnavailableNavigation] = useState("");
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<string | null>(null);
  const [confirmedRequests, setConfirmedRequests] = useState<ReadonlyMap<string, number>>(() => new Map());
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

  const [, setPendingRevision] = useState(0);

  useEffect(() => {
    const refreshPending = (event: StorageEvent) => {
      if (event.key?.startsWith("notmark:pdf-attempt:")) {
        setPendingRevision((value) => value + 1);
      }
    };
    window.addEventListener("storage", refreshPending);
    return () => window.removeEventListener("storage", refreshPending);
  }, []);

  const storedAttempt = (requestId: string) =>
    student
      ? readAttempt(pendingKey(student.id, requestId))
      : null;

  useEffect(() => {
    if (!student || !navigator.locks) return;

    const prefix = `notmark:pdf-attempt:${student.id}:`;
    const scopes = Object.keys(sessionStorage)
      .filter((scope) => scope.startsWith(prefix));

    for (const scope of scopes) {
      void navigator.locks.request(
        scope, { ifAvailable: true }, (lock) => {
          if (!lock) return;
          const legacy = sessionStorage.getItem(scope);
          const current = localStorage.getItem(scope);

          if (legacy && (!current || current === legacy)) {
            localStorage.setItem(scope, legacy);
            sessionStorage.removeItem(scope);
            setPendingRevision((value) => value + 1);
          }
        }
      ).catch(() => {
        // Keep the legacy key if migration cannot complete.
      });
    }
  }, [student]);

  const [sortOrder, setSortOrder] = useState<BoardSort>("recommended");
  const grid = useRef<HTMLElement>(null);
  const positions = useRef(new Map<Element, DOMRect>());

  function changeSort(next: BoardSort) {
    if (next === sortOrder) return;
    const list = grid.current;
    if (list && !list.closest('[data-motion="off"]') &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const card of list.children) positions.current.set(card, card.getBoundingClientRect());
    }
    setSortOrder(next);
  }

  useLayoutEffect(() => {
    const effects: Animation[] = [];
    positions.current.forEach((before, card) => {
      if (!card.isConnected) return;
      const after = card.getBoundingClientRect();
      const x = before.left - after.left;
      const y = before.top - after.top;
      if (x || y) effects.push(card.animate([
        { translate: `${x}px ${y}px` }, { translate: "0px 0px" },
      ], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" }));
    });
    positions.current.clear();
    return () => effects.forEach(effect => effect.cancel());
  }, [sortOrder]);

  const [priorityFilter, setPriorityFilter] = useState<NoteRequestPriority | "All">("All");
  const searchInput = useRef<HTMLInputElement>(null);
  const [boardSearch, setBoardSearch] = useState("");
  const [boardError, setBoardError] = useState("");
  const [boardRetry, setBoardRetry] = useState(0);

  // H1: A notification must not be hidden by previous board filters.
  useEffect(() => {
    if (!notificationNavigation) return;
    setPriorityFilter("All");
    setBoardSearch("");
  }, [notificationNavigation]);

  // A File lives only in component memory, never in local/session storage.
  // Cancel an upload if the authenticated account changes or this page unmounts.
  useEffect(() => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setSubmitting(false);
    setPendingAttempt(null);
    setConfirmedRequests(new Map());
    setBoardSearch("");
    setSelectedRequest(null);
    setTitle("");
    setPdfFile(null);
    setError("");
    return () => uploadAbortRef.current?.abort();
  }, [student?.id]);

  useEffect(() => {
    const controller = new AbortController();
    let loadingNow = false;
    const load = async (first = false) => {
      if (loadingNow) return;
      loadingNow = true;
      if (first) {
        setLoading(true);
        setRequests([]);
        setBoardError("");
      }
      try {
        const { data } = await studentApi.get<MarketplaceNoteRequest[]>("/student/note-requests/marketplace", {
          signal: controller.signal,
          params: priorityFilter === "All" ? undefined : { priority: priorityFilter },
        });
        if (!controller.signal.aborted) {
          setRequests(data);
          setLoadedNavigation(notificationNavigation);
          const acknowledged = new Set(data.filter((item) => item.hasActiveSubmission).map((item) => item.id));
          const now = Date.now();
          setConfirmedRequests((current) => current.size
            ? new Map([...current].filter(([id, until]) => !acknowledged.has(id) && until > now))
            : current);
          setBoardError("");
        }
      } catch (requestError) {
        if (!controller.signal.aborted) setBoardError(getErrorMessage(requestError, "Talep panosu yüklenemedi."));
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
  }, [priorityFilter, boardRetry, student?.id, notificationNavigation]);

  // Remove expired cards from an already-open board at the deadline, independent of polling.
  const [boardTime, setBoardTime] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const next = requests.reduce((earliest, request) => {
      const deadline = closingTime(request);
      const spotlight = request.spotlightUntil ? Date.parse(request.spotlightUntil) : 0;
      return Math.min(earliest, deadline > now ? deadline : Infinity, spotlight > now ? spotlight : Infinity);
    }, Number.POSITIVE_INFINITY);
    if (!Number.isFinite(next)) return;
    const timeout = window.setTimeout(() => setBoardTime(Date.now()), Math.min(next - now, 2_147_483_647));
    return () => window.clearTimeout(timeout);
  }, [requests, boardTime]);
  const currentTime = Math.max(boardTime, Date.now());
  const activeRequests = requests.map((request) => confirmedRequests.has(request.id)
    ? { ...request, hasActiveSubmission: true } : request).filter((request) =>
    (priorityFilter === "All" || (request.priority ?? "Normal") === priorityFilter) &&
    closingTime(request) > currentTime);

  const normalizeBoardSearch = (value: string) =>
    value.normalize("NFC").toLocaleLowerCase("tr-TR");

  const searchQuery = normalizeBoardSearch(boardSearch.trim());

  const matchingRequests = searchQuery
    ? activeRequests.filter((request) =>
        [request.courseName, request.topic ?? ""].some(
          (value) => normalizeBoardSearch(value).includes(searchQuery)
        )
      )
    : activeRequests;
  const displayedRequests = sortBoard(matchingRequests, sortOrder);

  // H1: Resolve only against the current authorized marketplace response.
  useEffect(() => {
    if (!notificationRequestId || !notificationNavigation ||
        loading || boardError || selectedRequest ||
        priorityFilter !== "All" || boardSearch ||
        loadedNavigation !== notificationNavigation ||
        handledNotification.current === notificationNavigation) return;

    const target = activeRequests.find(
      request => request.id === notificationRequestId
    );

    if (!target) {
      handledNotification.current = notificationNavigation;
      setUnavailableNavigation(notificationNavigation);
      return;
    }

    const card = Array.from(
      grid.current?.querySelectorAll<HTMLElement>("[data-request-id]") ?? []
    ).find(node => node.dataset.requestId === target.id);

    if (!card) return;

    handledNotification.current = notificationNavigation;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "center", behavior: "instant" });
  }, [
    notificationRequestId, notificationNavigation,
    loadedNavigation, loading, boardError, selectedRequest,
    priorityFilter, boardSearch, activeRequests
  ]);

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

  const openUpload = (request: MarketplaceNoteRequest) => {
    if (!student || uploadAbortRef.current) return;
    const key = readAttempt(pendingKey(student.id, request.id));
    if (request.hasActiveSubmission && !key) return;
    setPendingAttempt(key);
    setSelectedRequest(request);
    setTitle(`${request.courseName} - ${request.topic}`);
    setPdfFile(null);
    setError(key
      ? "Önceki gönderimin sonucu henüz doğrulanmadı. Yeniden yüklemeden önce durumu kontrol edin. Gerekirse PDF dosyasını yeniden seçmeniz istenecektir."
      : "");
    setSuccess("");
  };

  const closeUpload = () => {
    if (uploadAbortRef.current) return;
    if (pdfFile && !window.confirm("Seçili PDF ve not başlığı silinsin mi?")) return;
    setSelectedRequest(null);
    setPendingAttempt(null);
    setTitle("");
    setPdfFile(null);
    setError("");
  };

  const beginUploadAction = () => {
    const action = new AbortController();
    uploadAbortRef.current = action;
    setSubmitting(true);
    setError("");
    return action;
  };

  const finishUploadAction = (action: AbortController) => {
    if (uploadAbortRef.current === action) {
      uploadAbortRef.current = null;
      setSubmitting(false);
    }
  };

  const pendingOutsideBoard = student
    ? [...new Set([
        ...Object.keys(localStorage),
        ...Object.keys(sessionStorage),
      ])]
        .filter((scope) =>
          scope.startsWith(`notmark:pdf-attempt:${student.id}:`))
        .flatMap((scope) => {
          const requestId = scope.slice(
            `notmark:pdf-attempt:${student.id}:`.length);
          const visible = activeRequests.some(
            (request) => request.id === requestId);
          const keys = [...new Set([
            localStorage.getItem(scope),
            sessionStorage.getItem(scope),
          ].filter((key): key is string => Boolean(key)))];

          return keys
            .filter((key) => !visible || key !== readAttempt(scope))
            .map((key) => ({ requestId, key }));
        })
    : [];

  const [recoveryMessage, setRecoveryMessage] = useState("");

  useEffect(() => {
    setRecoveryMessage("");
  }, [student?.id]);

  const recoverOutsideBoard = async (
    requestId: string, key: string,
  ) => {
    if (!student || uploadAbortRef.current || !navigator.locks) return;

    const scope = pendingKey(student.id, requestId);
    const action = beginUploadAction();

    try {
      await navigator.locks.request(
        scope, { ifAvailable: true }, async (lock) => {
          if (action.signal.aborted) return;

          if (!lock) {
            setRecoveryMessage("Gönderim işleniyor. Daha sonra tekrar kontrol edin.");
            return;
          }

          if (![localStorage.getItem(scope),
                sessionStorage.getItem(scope)].includes(key)) {
            setPendingRevision((value) => value + 1);
            return;
          }

          const { data } = await studentApi.get<UploadAttemptStatus>(
            `/student/note-submissions/attempts/${requestId}/${key}`,
            { signal: action.signal }
          );

          if (action.signal.aborted) return;

          if (data.state === "saved" && data.submission?.id &&
              data.submission.requestId === requestId) {
            clearAttempt(scope, key);
            setRecoveryMessage("Bekleyen gönderimin kaydedildiği doğrulandı.");
          } else if (data.state === "failed") {
            clearAttempt(scope, key);
            setRecoveryMessage("Bekleyen gönderimin kaydedilmediği doğrulandı.");
          } else {
            setRecoveryMessage("Gönderimin sonucu henüz doğrulanmadı.");
          }

          setPendingRevision((value) => value + 1);
        }
      );
    } catch {
      if (!action.signal.aborted) {
        setRecoveryMessage("Durum doğrulanamadı. Tekrar kontrol edin.");
      }
    } finally {
      finishUploadAction(action);
    }
  };

  const reconcile = async (
    request: MarketplaceNoteRequest, studentId: string, key: string,
    action: AbortController, close: boolean, failureMessage?: string,
  ) => {
    try {
      const url = `/student/note-submissions/attempts/${request.id}/${key}`;
      const config = { signal: action.signal };
      const { data } = close
        ? await studentApi.post<UploadAttemptStatus>(`${url}/close`, null, config)
        : await studentApi.get<UploadAttemptStatus>(url, config);
      if (action.signal.aborted) return;
      if (data.state === "saved" && data.submission?.id && data.submission.requestId === request.id) {
        confirmUpload(request, studentId, key, data.submission);
        return;
      }
      if (data.state === "failed") {
        if (readAttempt(pendingKey(studentId, request.id)) === key) {
          clearAttempt(pendingKey(studentId, request.id), key);
        }
        setPendingAttempt(null);
        setError(failureMessage || "Önceki deneme kaydedilmedi. Dosyanızla yeniden gönderebilirsiniz.");
        return;
      }
    } catch {
      // A failed status lookup is still unknown, never permission to resend.
    }
    if (!action.signal.aborted) {
      setError("Gönderimin sonucu henüz doğrulanmadı. Biraz sonra durumu tekrar kontrol edin.");
    }
  };

  const confirmUpload = (
    request: MarketplaceNoteRequest, studentId: string, key: string,
    submission: StudentNoteSubmissionCreated,
  ) => {
    if (readAttempt(pendingKey(studentId, request.id)) === key) {
      clearAttempt(pendingKey(studentId, request.id), key);
    }
    setPendingAttempt(null);
    setConfirmedRequests((current) => new Map(current).set(request.id, Date.now() + 45_000));
    setSuccess(`${request.courseName} talebi için not gönderildi. Durum: ${submission.status}.`);
    setSelectedRequest(null);
    setTitle("");
    setPdfFile(null);
    setError("");
  };

  const checkAttempt = async (close = false) => {
    if (!selectedRequest || !student || !pendingAttempt || uploadAbortRef.current) return;
    const action = beginUploadAction();
    try {
      if (!navigator.locks) {
        setError("Güvenli durum kontrolü için güncel bir tarayıcı kullanın.");
        return;
      }

      const request = selectedRequest;
      const studentId = student.id;
      const key = pendingAttempt;
      const scope = pendingKey(studentId, request.id);

      await navigator.locks.request(
        scope,
        { ifAvailable: true },
        async (lock) => {
          if (action.signal.aborted) return;

          if (!lock) {
            setError("Gönderim başka bir sekmede işleniyor. Durumu daha sonra kontrol edin.");
            return;
          }

          const current = readAttempt(scope);

          if (current && current !== key) {
            setPendingAttempt(current);
            setError("Bekleyen deneme değişti. Güncel denemenin durumunu kontrol edin.");
            return;
          }

          await reconcile(request, studentId, key, action, close);
        }
      );
    } finally {
      finishUploadAction(action);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedRequest || !student || uploadAbortRef.current || pendingAttempt) return;
    const request = selectedRequest;
    const studentId = student.id;
    const existingKey = readAttempt(pendingKey(studentId, request.id));
    if (existingKey) {
      setPendingAttempt(existingKey);
      setError("Bekleyen gönderimin sonucu henüz doğrulanmadı. Durumu tekrar kontrol edin.");
      return;
    }
    if (!title.trim()) { setError("Not başlığını girin."); return; }
    const fileError = validateUploadPdf(pdfFile);
    if (fileError) { setError(fileError); return; }
    if (!pdfFile) return;

    const action = beginUploadAction();
    let key = "";
    try {
      if (!navigator.locks) {
        setError("Güvenli gönderim için güncel bir tarayıcı kullanın.");
        return;
      }

      const scope = pendingKey(studentId, request.id);

      await navigator.locks.request(
        scope,
        { ifAvailable: true },
        async (lock) => {
          if (action.signal.aborted) return;

          const existing = readAttempt(scope);

          if (existing) {
            setPendingAttempt(existing);
            setSuccess("");
            setError("Bekleyen gönderimin sonucu henüz doğrulanmadı. Durumu tekrar kontrol edin.");
            return;
          }

          if (!lock) {
            setError("Bu talep başka bir sekmede işleniyor. Tekrar göndermeden önce durumu kontrol edin.");
            return;
          }

          const { data: latest } =
            await studentApi.get<MarketplaceNoteRequest[]>(
              "/student/note-requests/marketplace",
              { signal: action.signal }
            );

          if (action.signal.aborted) return;

          const current = latest.find((item) => item.id === request.id);

          if (!current ||
              closingTime(current) <= Date.now()) {
            setError("Bu talep artık gönderime açık değil.");
            return;
          }

          if (current.hasActiveSubmission) {
            setRequests((items) => items.map((item) =>
              item.id === current.id ? current : item
            ));
            setError("Bu talep için mevcut bir gönderiminiz bulunuyor. Yeni PDF yüklenmedi.");
            return;
          }

          key = newAttemptKey();
          localStorage.setItem(scope, key);
          setPendingAttempt(key);
          setSuccess("");

          try {
            const form = new FormData();
            form.append("RequestId", request.id);
            form.append("Title", title.trim());
            form.append("Document", pdfFile);

            const { data } = await studentApi.post<StudentNoteSubmissionCreated>(
              "/student/note-submissions", form, {
                timeout: 60_000,
                signal: action.signal,
                headers: { "Idempotency-Key": key },
              },
            );

            if (action.signal.aborted) return;

            if (data?.id && data.requestId === request.id) {
              confirmUpload(request, studentId, key, data);
            } else {
              await reconcile(request, studentId, key, action, false);
            }
          } catch (requestError) {
            if (action.signal.aborted) return;

            const status = isAxiosError(requestError)
              ? requestError.response?.status : undefined;

            if (status && [400, 403, 404, 413, 415, 422].includes(status)) {
              if (readAttempt(scope) === key) {
                clearAttempt(scope, key);
              }
              setPendingAttempt(null);
              setError(getErrorMessage(requestError,
                "PDF reddedildi. Dosyanızı kontrol edip yeniden deneyin."));
            } else {
              await reconcile(request, studentId, key, action, false);
            }
          }
        }
      );
    } catch {
      if (!action.signal.aborted) {
        setError("Güvenli gönderim başlatılamadı. Durumu kontrol edip tekrar deneyin.");
      }
    } finally {
      finishUploadAction(action);
    }
  };

  return (
    <div className="marketplace-page">
      <header className="marketplace-header marketplace-board-header">
        <span className="section-kicker">NOTMARK</span>
        <h1>Talep Panosu</h1>
        <p>Bölümünüzdeki öğrencilerin açık not taleplerini keşfedin.</p>

        <div className="marketplace-board-toolbar"
          onPointerMove={event => {
            if (event.pointerType !== "mouse") return;
            const bar = event.currentTarget;
            const bounds = bar.getBoundingClientRect();
            bar.style.setProperty("--spot-x", `${event.clientX - bounds.left}px`);
            bar.style.setProperty("--spot-y", `${event.clientY - bounds.top}px`);
          }}>
          <div className="request-priority-filter" role="group" aria-label="Talepleri önceliğe göre filtrele">
            {([{ value: "All", label: "Tümü" }, ...[...REQUEST_PRIORITY_OPTIONS].reverse()] as const).map((option) =>
              <button key={option.value} type="button" aria-pressed={priorityFilter === option.value}
                onClick={() => setPriorityFilter(option.value)}>{option.label}</button>)}
          </div>
          <BoardSortPicker value={sortOrder} onChange={changeSort} />
          <div className="marketplace-board-search">
            <Search size={17} aria-hidden="true" />
            <input
              ref={searchInput}
              type="search"
              aria-label="Gösterilen taleplerde ara"
              aria-describedby="marketplace-search-help"
              placeholder="Ders veya konu ara..."
              autoComplete="off"
              value={boardSearch}
              onChange={event => setBoardSearch(event.target.value)}
            />
            {boardSearch && (
              <button type="button" className="board-search-clear nm-action--accent"
                aria-label="Aramayı temizle"
                onClick={() => {
                  setBoardSearch("");
                  searchInput.current?.focus();
                }}>
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <span id="marketplace-search-help" hidden>Yalnızca panoda yüklenen taleplerde arama yapar.</span>
        <span className="board-result-status" role="status" aria-atomic="true">
          {loading ? "Yükleniyor…" : boardError ? "Pano yüklenemedi" : `Gösterilen talep: ${displayedRequests.length}`}
        </span>
      </header>

      {!loading && boardError && (
        <section className="note-request-message note-request-message--error nm-feedback nm-feedback--error marketplace-board-error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <h2>Pano yüklenemedi</h2>
            <p>{boardError}</p>
            <button className="secondary-button nm-action nm-action--accent" type="button" onClick={() => setBoardRetry((value) => value + 1)}>Tekrar dene</button>
          </div>
        </section>
      )}

      {notificationNavigation &&
        unavailableNavigation === notificationNavigation &&
        !loading && !boardError && (
          <section
            className="note-request-message nm-feedback marketplace-board-error"
            role="status"
          >
            <AlertTriangle size={18} aria-hidden="true" />
            <p>Bu talep artık görüntülenemiyor. Süresi dolmuş veya erişiminiz dışında olabilir.</p>
          </section>
        )}

      {pendingOutsideBoard.length > 0 && (
        <section className="marketplace-board-error">
          <h2>Bekleyen PDF gönderimleri</h2>
          <p>Panoda görünmeyen veya eski gönderim denemelerinizi kontrol edin.</p>
          {pendingOutsideBoard.map(({ requestId, key }, index) => (
            <button
              key={`${requestId}:${key}`}
              type="button"
              className="secondary-button"
              disabled={submitting || Boolean(selectedRequest)}
              onClick={() => void recoverOutsideBoard(requestId, key)}
            >
              Bekleyen gönderim {index + 1}: Durumu tekrar kontrol et
            </button>
          ))}
        </section>
      )}

      {recoveryMessage && <p role="status">{recoveryMessage}</p>}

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

      {loading || boardError ? null : activeRequests.length === 0 ? (
        <section className="marketplace-empty">
          <LayoutGrid size={30} />

          <h2>
            {priorityFilter === "All" ? "Henüz talep yok" : "Bu filtrelere uygun talep yok"}
          </h2>

          <p>
            Onaylı üniversite ve
            bölümünüzle eşleşen yeni
            talepler burada
            görünecek.
          </p>
          {priorityFilter !== "All" && (
            <StudentEmptyAction onClick={() => setPriorityFilter("All")}>
              Filtreleri temizle
            </StudentEmptyAction>
          )}
        </section>
      ) : displayedRequests.length === 0 ? (
        <section className="marketplace-empty" role="status">
          <LayoutGrid size={30} aria-hidden="true" />
          <h2>Gösterilen kartlarda eşleşme yok</h2>
          <p>Başka bir ders veya konu adıyla aramayı deneyin.</p>
        </section>
      ) : (
        <section ref={grid} className="marketplace-grid">
          {displayedRequests.map(
            (request) => (
              <article
                className={`marketplace-card${request.spotlightUntil && Date.parse(request.spotlightUntil) > currentTime
                  ? " marketplace-card--spotlight" : ""}`}
                key={request.id}
                data-request-id={request.id}
                tabIndex={-1}
                aria-label={`${request.courseName} · ${request.topic}`}
              >
                <div className="marketplace-listing__header">
                  <div className="marketplace-card__icon" aria-hidden="true">
                    {request.contentType === "StudyQuestions" ? <ListChecks size={21} />
                      : request.contentType === "DetailedSummary" ? <Sparkles size={21} />
                        : <FileText size={21} />}
                  </div>
                  <div className="marketplace-listing__title">
                    <h2>{request.courseName}</h2>
                    <p>{request.topic}</p>
                  </div>
                  <NoteRequestPriorityBadge priority={request.priority} />
                </div>

                <div className="marketplace-listing__details">
                  <div className="marketplace-listing__academic">
                    {[request.universityName, request.departmentName, `${request.classLevel}. sınıf`].join(" · ")}
                  </div>
                  <div className="marketplace-listing__requirements">
                    <span className="marketplace-listing__pill">
                      {getContentTypeLabel(request.contentType)}{request.questionCount ? ` · ${request.questionCount} soru` : ""}
                    </span>
                    {request.expiresAt && <span className="marketplace-listing__deadline">
                      <CalendarDays size={14} aria-hidden="true" />
                      <time dateTime={request.expiresAt}>
                        Son Gün: {formatRequestDeadline(request.expiresAt)}
                      </time>
                    </span>}
                  </div>
                </div>

                {request.additionalNotes && (
                  <p className="marketplace-listing__note"><strong>Ek açıklama</strong> {request.additionalNotes}</p>
                )}

                <div className="marketplace-listing__footer">
                  <div className="marketplace-listing__price">
                    <span>Tahmini fiyat</span>
                    <strong>{priceRangeFormat.format(request.suggestedMinPrice)}–{priceRangeFormat.format(request.suggestedMaxPrice)} TL</strong>
                  </div>
                  {storedAttempt(request.id) ? (
                    <button
                      className="secondary-button marketplace-submit-button"
                      type="button"
                      onClick={() => openUpload(request)}
                    >
                      Bekleyen gönderimin durumunu kontrol et
                    </button>
                  ) : request.hasActiveSubmission ? (
                    <span className="marketplace-listing__submitted"><CheckCircle2 size={16} aria-hidden="true" /> Not gönderildi</span>
                  ) : (
                    <button className="primary-button marketplace-submit-button nm-action nm-action--accent"
                      type="button" onClick={() => openUpload(request)}>
                      <FileUp size={17} aria-hidden="true" /> Not Gönder
                    </button>
                  )}
                </div>
              </article>
            )
          )}
        </section>
      )}

      {selectedRequest && createPortal(
        <div
          className="marketplace-modal-backdrop"
          role="presentation"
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

              {selectedRequest.contentType === "StudyQuestions" &&
                selectedRequest.questionCount != null && (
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

            {selectedRequest.additionalNotes?.trim() && (
              <UploadRequestNote key={selectedRequest.id} text={selectedRequest.additionalNotes.trim()} />
            )}

            <label className="note-request-field">
              <span>
                Not başlığı
              </span>

              <input
                type="text"
                maxLength={220}
                disabled={Boolean(pendingAttempt)}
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

            <aside
              className="marketplace-upload-checklist"
              aria-label="PDF yükleme öncesi kontrol"
            >
              <strong>PDF yüklemeden önce kontrol edin</strong>
              <ul>
                <li>Ders ve konu/tarih taleple eşleşiyor mu?</li>
                <li>Sayfalar okunuyor mu?</li>
                <li>İlgisiz kişisel bilgi var mı?</li>
              </ul>
            </aside>

            <label className="marketplace-file-field">
              <span>
                PDF dosyası
              </span>

              <input
                type="file"
                accept=".pdf,application/pdf"
                disabled={Boolean(pendingAttempt)}
                aria-invalid={Boolean(error) && !pendingAttempt}
                onChange={(
                  event
                ) =>
                  {
                    const file = event.target.files?.[0] ?? null;
                    setPdfFile(file);
                    setError(file ? validateUploadPdf(file) : "");
                  }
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

            {error && <p role="alert" className="marketplace-upload-file-error">{error}</p>}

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

              {pendingAttempt ? (
                <>
                  <button className="secondary-button" type="button" disabled={submitting}
                    onClick={() => void checkAttempt(true)}
                    title="Kayıt bulunursa gönderim gösterilir; yoksa eski deneme kapatılır.">
                    Bekleyen denemeyi kapat
                  </button>
                  <button className="primary-button" type="button" disabled={submitting}
                    onClick={() => void checkAttempt()}>
                    {submitting ? "Kontrol ediliyor…" : "Durumu tekrar kontrol et"}
                  </button>
                </>
              ) : (
                <button className="primary-button" type="submit" disabled={submitting}>
                  <FileUp size={17} /> PDF'yi Gönder
                </button>
              )}
            </div>
          </form>
        </div>,
        document.querySelector(".student-app-shell") ?? document.body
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

/** E3: client preflight; actual PDF bytes remain server-validated. */
function validateUploadPdf(file: File | null): string {
  if (!file) return "Göndereceğiniz PDF dosyasını seçin.";
  if (file.size === 0) return "Seçilen dosya boş. Dolu bir PDF dosyası seçin.";
  if (!/\.pdf$/i.test(file.name)) return "Yalnızca .pdf uzantılı dosyalar yüklenebilir.";
  return "";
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
