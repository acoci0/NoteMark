import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import api from "../api/client";

type Operation = { type: "retry" } | { type: "approve"; reviewNote: string | null; salePrice: number };
type Pending = { key: string; op: Operation; attemptId?: string; activeAttemptId?: string };
type Kind = "unknown" | "queued" | "running" | "completed" | "failed" | "conflict";
type Receipt = {
  submissionId?: string;
  idempotencyKey?: string;
  attemptId?: string;
  activeAttemptId?: string;
  attemptStatus?: Kind;
  approvalStatus?: "approved" | null;
  errorCode?: string;
  safeReplaySupported?: boolean;
};
type Feedback = { kind: Kind; message: string; approvalConfirmed?: boolean };
const uuid = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

function read(storageKey: string): Pending | "unreadable" | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const entry: Pending = JSON.parse(raw);
    if (!uuid(entry.key) ||
        (entry.attemptId !== undefined && !uuid(entry.attemptId)) ||
        (entry.activeAttemptId !== undefined && !uuid(entry.activeAttemptId)) ||
        !entry.op ||
        !(entry.op.type === "retry" || (entry.op.type === "approve" &&
          Number.isFinite(entry.op.salePrice) && entry.op.salePrice > 0 &&
          (entry.op.reviewNote === null || typeof entry.op.reviewNote === "string")))) {
      return "unreadable";
    }
    return entry;
  } catch {
    return "unreadable";
  }
}

export function useAdminPdfAttempt(id: string | undefined, adminId: string | undefined, refreshNote: () => Promise<void>) {
  const storageKey = `notmark:admin:pdf-attempt:v1:${adminId}:${id}`;
  const legacyKey = `notmark:admin:pdf-pending:${id}`;
  const note = `/admin/notes/${id}`;
  const attempts = `${note}/pdf-generation-attempts`;
  const [pending, setPending] = useState(() => read(storageKey));
  const [legacy] = useState(() => Boolean(localStorage.getItem(legacyKey)));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(() =>
    read(storageKey) || localStorage.getItem(legacyKey)
      ? { kind: "unknown", message: "Önceki işlemin sonucu henüz doğrulanmadı. İşlem durumunu kontrol edin." }
      : null);
  const [retryKey, setRetryKey] = useState<string | null>(null);
  const inProgress = useRef(false);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      const current = read(storageKey);
      setPending(current);
      setRetryKey(null);
      setFeedback(current ? {
        kind: "unknown",
        message: "Bu notun işlemi başka bir sekmede güncellendi. İşlem durumunu kontrol edin.",
      } : null);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  function save(entry: Pending) {
    localStorage.setItem(storageKey, JSON.stringify(entry));
    setPending(entry);
  }

  function clear(entry: Pending) {
    const latest = read(storageKey);
    if (latest && latest !== "unreadable" && latest.key === entry.key) localStorage.removeItem(storageKey);
    setPending(read(storageKey));
    setRetryKey(null);
  }

  function unknown(message = "İşlem sonucu henüz doğrulanmadı. İşlem durumunu kontrol edin.") {
    setFeedback({ kind: "unknown", message });
  }

  function getOwn(entry: Pending) {
    return api.get<Receipt>(`${attempts}/${entry.key}`).then(({data}) => data);
  }

  function isOwn(data: Receipt, entry: Pending) {
    return data?.submissionId === id && data.idempotencyKey === entry.key;
  }

  async function showActive(entry: Pending, activeAttemptId: string) {
    try {
      const { data } = await api.get<Receipt>(`${attempts}/by-id/${activeAttemptId}`);
      if (data?.submissionId !== id || data.attemptId !== activeAttemptId) throw new Error("Unexpected attempt");
      if (data.attemptStatus === "completed" || data.attemptStatus === "failed") {
        clear(entry);
        setFeedback({ kind: "conflict", message: data.attemptStatus === "completed"
          ? "Diğer PDF üretimi tamamlandı. Bu isteğiniz işleme alınmadı."
          : "Diğer PDF üretimi başarısız oldu. Bu isteğiniz işleme alınmadı." });
        await refreshNote();
        return;
      }
    } catch {
      // An unavailable status never grants permission to submit another operation.
    }
    setFeedback({ kind: "conflict", message: "Bu not için zaten PDF hazırlanıyor. Bu isteğiniz işleme alınmadı." });
  }

  async function applyReceipt(data: Receipt, entry: Pending) {
    if (!isOwn(data, entry)) { unknown(); return; }
    if (data.attemptStatus === "unknown") {
      if (!entry.attemptId && !entry.activeAttemptId && data.safeReplaySupported === true) {
        setRetryKey(entry.key);
      }
      unknown();
      return;
    }
    if (!uuid(data.attemptId) || (entry.attemptId && entry.attemptId !== data.attemptId)) {
      unknown();
      return;
    }
    const tracked = { ...entry, attemptId: data.attemptId };
    const approvalConfirmed = data.approvalStatus === "approved";
    if (data.errorCode === "active_attempt_exists" && uuid(data.activeAttemptId) &&
        data.activeAttemptId !== data.attemptId) {
      const conflict = { ...tracked, activeAttemptId: data.activeAttemptId };
      save(conflict);
      await showActive(conflict, data.activeAttemptId);
      return;
    }
    switch (data.attemptStatus) {
      case "queued":
      case "running":
        save(tracked);
        setFeedback({ kind: data.attemptStatus, approvalConfirmed, message: data.attemptStatus === "queued"
          ? "PDF üretimi sırada. Henüz tamamlanmadı."
          : "PDF hazırlanıyor." });
        if (approvalConfirmed) await refreshNote();
        break;
      case "completed":
      case "failed":
        clear(entry);
        setFeedback({ kind: data.attemptStatus, approvalConfirmed, message: data.attemptStatus === "completed"
          ? "Bu işleme ait PDF hazır."
          : "Bu PDF üretimi başarısız oldu. Varsa önceki PDF erişilebilir kalır." });
        await refreshNote();
        break;
      default:
        unknown();
    }
  }

  function isCurrentAdmin() {
    try {
      const raw = localStorage.getItem("notmarket_admin_profile");
      return Boolean(adminId && raw && JSON.parse(raw)?.id === adminId &&
        localStorage.getItem("notmarket_admin_token"));
    } catch {
      return false;
    }
  }

  async function post(entry: Pending) {
    if (!isCurrentAdmin()) {
      unknown("Yönetici oturumu değişti. Bu işlem yeniden gönderilmedi.");
      return;
    }
    try {
      const op = entry.op;
      const isApproval = op.type === "approve";
      const path = isApproval ? "decision" : "retry-pdf-generation";
      const body = isApproval
        ? { approve: true, reviewNote: op.reviewNote, salePrice: op.salePrice }
        : {};
      const { data } = await api.post<Receipt>(`${note}/${path}`, body, {
        headers: { "Idempotency-Key": entry.key },
      });
      await applyReceipt(data, entry);
    } catch (error) {
      const response = isAxiosError<Receipt>(error) ? error.response : undefined;
      if (response?.status === 409 && response.data?.errorCode === "idempotency_payload_mismatch") {
        unknown("İşlemin içeriği ilk istekle eşleşmiyor. Yeni istek göndermeden önce destek alın.");
      } else if (response?.status === 409 && isOwn(response.data, entry) && response.data.attemptStatus === "failed") {
        // The retry API returns the exact persisted failed attempt or active conflict.
        await applyReceipt(response.data, entry);
      } else if (response?.status === 400 ||
          (response?.status === 409 && entry.op.type === "approve" && !response.data?.errorCode)) {
        // These responses are returned before initial approval enqueues anything.
        clear(entry);
        setFeedback({ kind: "failed", message: "Sunucu isteği kabul etmedi. Notun güncel durumunu ve bilgileri kontrol edin." });
        await refreshNote();
      } else {
        unknown();
      }
    }
  }

  async function exclusive(action: () => Promise<boolean>) {
    if (!id || !isCurrentAdmin() || inProgress.current) return false;
    if (!navigator.locks) {
      unknown("Güvenli PDF işlemleri için güncel bir tarayıcı kullanın.");
      return false;
    }
    inProgress.current = true;
    setBusy(true);
    setRetryKey(null);
    try {
      return await navigator.locks.request(`notmark:admin:pdf:${id}`, { ifAvailable: true }, async lock => {
        if (!lock) {
          unknown("İşlem başka bir sekmede sürüyor. Durumunu kontrol edin.");
          return false;
        }
        return action();
      });
    } catch {
      unknown();
      return false;
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  }

  const start = (op: Operation) => exclusive(async () => {
    const existing = read(storageKey);
    if (existing || localStorage.getItem(legacyKey)) {
      setPending(existing);
      unknown();
      return false;
    }
    const entry: Pending = { key: crypto.randomUUID(), op };
    const capability = await getOwn(entry);
    if (!isOwn(capability, entry) || capability.attemptStatus !== "unknown" || capability.safeReplaySupported !== true) {
      unknown("Sunucu güvenli PDF işlem desteğini doğrulamadı. İstek gönderilmedi.");
      return false;
    }
    save(entry);
    await post(entry);
    return true;
  });

  const check = () => exclusive(async () => {
    const active = read(storageKey);
    setPending(active);
    if (active && active !== "unreadable") {
      if (active.activeAttemptId) await showActive(active, active.activeAttemptId);
      else await applyReceipt(await getOwn(active), active);
    } else if (active === "unreadable" || legacy) {
      await refreshNote();
      unknown("Önceki işlemin güvenli takip anahtarı yok. Yeniden göndermeden önce destek alın.");
    } else {
      await refreshNote();
    }
    return true;
  });

  const resend = () => exclusive(async () => {
    const active = read(storageKey);
    if (!active || active === "unreadable" || active.key !== retryKey || active.attemptId || active.activeAttemptId) return false;
    const data = await getOwn(active);
    if (!isOwn(data, active) || data.attemptStatus !== "unknown" || data.safeReplaySupported !== true) {
      await applyReceipt(data, active);
      return false;
    }
    await post(active);
    return true;
  });

  return { start, check, resend, feedback, busy, locked: pending !== null || legacy, canResend: retryKey !== null };
}
