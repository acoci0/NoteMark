import { useEffect, useId, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { Eye, FileCheck2, X } from "lucide-react";
import studentApi from "../api/studentClient";
import type { StudentReadyNote, StudentRequestProgress } from "../types";
import "./StudentRequestProgress.css";

const labels = {
  Waiting: ["Not bekleniyor", "Henüz bu talebe not gönderilmedi."],
  Reviewing: ["İnceleniyor", "Bir not gönderildi. İnceleme ve PDF hazırlığı henüz tamamlanmadı."],
  WaitingForReplacement: ["Uygun not bekleniyor", "Bir not gönderildi, ancak henüz teslim edilebilir bir PDF yok."],
  Ready: ["Not hazır", "Onaylanan notların bilgilerini ve varsa ücretsiz önizlemesini görebilirsiniz."],
} as const;

const contentLabels: Record<StudentReadyNote["contentType"], string> = {
  NoteOnly: "Ders notu",
  DetailedSummary: "Detaylı özet",
  StudyQuestions: "Çalışma soruları",
  Legacy: "Ders notu",
};

const date = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" });
const price = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" });

type ProgressPanelProps = {
  requestId: string;
  progress?: StudentRequestProgress;
  failed: boolean;
  suggestion?: string;
  initiallyOpen?: boolean;
};

export default function StudentRequestProgressPanel(props: ProgressPanelProps) {
  return <RequestProgressContent key={props.requestId} {...props} />;
}

function RequestProgressContent({
  requestId, progress, failed, suggestion, initiallyOpen = false,
}: ProgressPanelProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const [notes, setNotes] = useState<StudentReadyNote[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<StudentReadyNote | null>(null);
  const [choosing, setChoosing] = useState(false);
  const previewRequested = useRef(false);
  const notesId = useId();
  const chooserId = useId();
  const readyAt = progress?.readyAt;

  useEffect(() => {
    if (!open || !readyAt) return;
    const controller = new AbortController();
    // Preserve the last successful list during same-request refreshes.
    setError(false);
    setLoading(true);
    studentApi.get<StudentReadyNote[]>(`/student/note-requests/${requestId}/ready-notes`, {
      signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) {
        setError(false);
        setNotes(data);
        if (previewRequested.current) {
          previewRequested.current = false;
          if (data.length === 1) {
            setSelected(data[0]);
            setChoosing(false);
          } else {
            setChoosing(data.length > 1);
          }
        }
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [open, requestId, readyAt, attempt]);


  if (!progress) {
    return <p className="request-progress-muted" role="status">
      {failed ? "Not durumu yüklenemedi." : "Not durumu kontrol ediliyor…"}
    </p>;
  }
  const [title, detail] = labels[progress.stage];
  return (
    <section className="request-progress" aria-label="Not hazırlık durumu">
      <span className="request-progress-muted">Notun durumu</span>
      <strong className={progress.stage === "Ready" ? "request-progress-ready" : undefined}>{title}</strong>
      <p>{detail}</p>
      {progress.stage === "Ready" && <>
        <div className="request-progress-actions">
          <button className="secondary-button" type="button"
            aria-expanded={open} aria-controls={open ? notesId : undefined}
            onClick={() => {
              if (open) {
                previewRequested.current = false;
                setChoosing(false);
              }
              setOpen(current => !current);
            }}>
            <FileCheck2 size={16} aria-hidden="true" />
            {open ? "Hazır notları gizle" : "Hazır notları gör"}
          </button>
          <button className="secondary-button" type="button"
            aria-expanded={choosing}
            aria-controls={choosing ? chooserId : undefined}
            onClick={() => {
              if (choosing) {
                setChoosing(false);
                return;
              }
              previewRequested.current = true;
              setChoosing(false);
              setOpen(true);
              setAttempt(current => current + 1);
            }}>
            <Eye size={16} aria-hidden="true" />
            Ücretsiz önizleme
          </button>
        </div>
        {choosing && notes && notes.length > 1 &&
          <div className="request-preview-chooser" id={chooserId}>
            <p>Önizlemek istediğiniz notu seçin.</p>
            {notes.map(note =>
              <button key={note.id} type="button"
                className="secondary-button"
                onClick={() => {
                  setSelected(note);
                  setChoosing(false);
                }}>
                <Eye size={16} aria-hidden="true" />
                {note.title}
              </button>
            )}
          </div>}
        {open && <div className="request-preview-list" id={notesId}>
          {loading && notes !== null &&
            <p role="status">Hazır notlar güncelleniyor…</p>}
          {error && <div role="alert">
            <p>{notes === null
              ? "Hazır notlar yüklenemedi."
              : "Hazır notlar güncellenemedi. Son başarılı sonuçlar gösteriliyor."}</p>
            <button className="secondary-button" type="button" onClick={() => {
              setError(false);
              setAttempt(current => current + 1);
            }}>Tekrar dene</button>
          </div>}
          {notes === null ? (!error && <p role="status">Notlar yükleniyor…</p>)
            : notes.length === 0 ? <p>Şu anda görüntülenebilir not yok.</p>
              : notes.map((note) => <article className="request-preview-card" key={note.id}>
                <div>
                  <h3>{note.title}</h3>
                  <p>{note.courseName}{note.topic ? ` · ${note.topic}` : ""}</p>
                  <p>{contentLabels[note.contentType]} · {date.format(new Date(note.pdfGeneratedAt))} · {price.format(note.salePrice)}</p>
                </div>
                {suggestion && <span className="request-suggestion">
                  Talebin önerilen fiyatı: <strong>{suggestion}</strong>
                </span>}
              </article>)}
        </div>}
      </>}
      {selected && <NotePreviewDialog key={selected.id} requestId={requestId} note={selected} close={() => setSelected(null)} />}
    </section>
  );
}

function NotePreviewDialog({ requestId, note, close }: {
  requestId: string;
  note: StudentReadyNote;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [preview, setPreview] = useState<{
    heading: string;
    courseName: string;
    contentType: StudentReadyNote["contentType"];
    pageCount: number;
    topics: string[];
  } | null>(null);
  const [error, setError] = useState("");
  const [retryAllowed, setRetryAllowed] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      if (element?.open) element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError("");
      setRetryAllowed(true);
      setPreview(null);
      try {
        const response = await studentApi.get<NonNullable<typeof preview>>(
          `/student/note-requests/${requestId}/ready-notes/${note.id}/preview-metadata`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        const data = response.data;
        if (!data || typeof data.heading !== "string" ||
            typeof data.courseName !== "string" ||
            !Number.isInteger(data.pageCount) || data.pageCount < 1 ||
            !Array.isArray(data.topics) ||
            !data.topics.every(topic => typeof topic === "string")) {
          throw new Error("Unexpected preview response");
        }
        setPreview(data);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isAxiosError(err) && err.response?.status === 422) {
          let reason = "Bu not için önizleme oluşturulamıyor.";
          try {
            const body = err.response.data as { pageCount?: number };
            if (body.pageCount === 1) {
              reason = "Bu not tek sayfa. Tam içeriği paylaşmamak için önizleme gösterilmiyor.";
              setRetryAllowed(false);
            }
          } catch { /* Keep the generic message if the response cannot be read. */ }
          if (!controller.signal.aborted) setError(reason);
        } else if (isAxiosError(err) && (err.response?.status === 403 || err.response?.status === 404)) {
          // Do not reveal whether a restricted note exists.
          setRetryAllowed(false);
          setError("Bu içerik görüntülenemiyor. Erişim durumunuzu kontrol edin veya destekle iletişime geçin.");
        } else if (isAxiosError(err) && err.response?.status === 429) {
          setError("Önizleme hizmeti yoğun. Kısa bir süre sonra yeniden deneyin.");
        } else if (isAxiosError(err) && err.response?.status === 503) {
          setError("Önizleme hizmetine şu anda ulaşılamıyor. Bağlantınızı kontrol edip yeniden deneyin.");
        } else {
          setError("Önizleme şu anda açılamıyor. Bağlantınızı kontrol edip yeniden deneyin.");
        }
      }
    }
    void load();
    return () => {
      controller.abort();
    };
  }, [attempt, note.id, requestId]);

  return <dialog ref={dialog} className="request-preview-dialog" aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <header>
      <div>
        <span className="section-kicker">ÜCRETSİZ ÖNİZLEME</span>
        <h2 id={titleId}>{preview?.heading || note.topic || note.courseName}</h2>
      </div>
      <button className="secondary-button" type="button" aria-label="Önizlemeyi kapat" onClick={close}><X size={20} /></button>
    </header>
    {preview ? <article className="request-preview-document">
      <span className="request-preview-brand">NotMark</span>
      <p className="request-preview-document-kicker">DERS NOTU · İÇERİK TANITIMI</p>
      <h3>{preview.courseName}</h3>
      <h4>{preview.heading}</h4>

      <div className="request-preview-metadata">
        <div>
          <span>PDF sayfa sayısı</span>
          <strong>{preview.pageCount} sayfa</strong>
        </div>
        <div>
          <span>İçerik türü</span>
          <strong>{contentLabels[preview.contentType] || "Ders notu"}</strong>
        </div>
      </div>

      <h4>İçindekiler</h4>
      {preview.topics.length > 0
        ? <ol>{preview.topics.map((topic, index) =>
            <li key={index}>{topic}</li>)}</ol>
        : <p>Bu not için doğrulanmış konu listesi bulunmuyor.</p>}

      <footer>
        Bu sayfa yalnızca içerik tanıtımıdır.
        Ders notunun tamamı satın alma sonrasında erişilebilir.
      </footer>
    </article> : error ? <>
      <p role="alert">{error}</p>
      {retryAllowed && <button className="secondary-button" type="button"
        onClick={() => { setError(""); setAttempt(attempt + 1); }}>Tekrar dene</button>}
    </> : <p role="status">İçerik önizlemesi hazırlanıyor…</p>}
  </dialog>;
}
