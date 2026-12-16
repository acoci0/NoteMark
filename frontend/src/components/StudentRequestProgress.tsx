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
  initiallyOpen?: boolean;
};

export default function StudentRequestProgressPanel(props: ProgressPanelProps) {
  return <RequestProgressContent key={props.requestId} {...props} />;
}

function RequestProgressContent({
  requestId, progress, failed, initiallyOpen = false,
}: ProgressPanelProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const [notes, setNotes] = useState<StudentReadyNote[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<StudentReadyNote | null>(null);
  const notesId = useId();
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
        <button className="secondary-button" type="button" aria-expanded={open} aria-controls={open ? notesId : undefined}
          onClick={() => setOpen(current => !current)}>
          <FileCheck2 size={16} aria-hidden="true" /> {open ? "Hazır notları gizle" : "Hazır notları gör"}
        </button>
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
          {notes !== null && !error &&
            <button className="secondary-button" type="button"
              disabled={loading}
              onClick={() => setAttempt(current => current + 1)}>
              Hazır notları yenile
            </button>}
          {notes === null ? (!error && <p role="status">Notlar yükleniyor…</p>)
            : notes.length === 0 ? <p>Şu anda görüntülenebilir not yok.</p>
              : notes.map((note) => <article className="request-preview-card" key={note.id}>
                <div>
                  <h3>{note.title}</h3>
                  <p>{note.courseName}{note.topic ? ` · ${note.topic}` : ""}</p>
                  <p>{contentLabels[note.contentType]} · {date.format(new Date(note.pdfGeneratedAt))} · {price.format(note.salePrice)}</p>
                </div>
                <button className="secondary-button" type="button" onClick={() => setSelected(note)}>
                  <Eye size={16} aria-hidden="true" /> Ücretsiz önizleme
                </button>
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
  const [preview, setPreview] = useState<{ url: string; count: number } | null>(null);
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
    let url: string | undefined;
    async function load() {
      setError("");
      setRetryAllowed(true);
      setPreview(null);
      try {
        const response = await studentApi.get<Blob>(
          `/student/note-requests/${requestId}/ready-notes/${note.id}/preview`,
          { responseType: "blob", signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (response.data.type !== "application/pdf") throw new Error("Unexpected preview type");
        url = URL.createObjectURL(response.data);
        setPreview({ url, count: Number(response.headers["x-note-page-count"]) });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isAxiosError(err) && err.response?.status === 422) {
          let reason = "Bu not için önizleme oluşturulamıyor.";
          try {
            const body = JSON.parse(await (err.response.data as Blob).text()) as { pageCount?: number };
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
      if (url) URL.revokeObjectURL(url);
    };
  }, [attempt, note.id, requestId]);

  return <dialog ref={dialog} className="request-preview-dialog" aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <header>
      <div>
        <span className="section-kicker">ÜCRETSİZ ÖNİZLEME</span>
        <h2 id={titleId}>{note.title}</h2>
      </div>
      <button className="secondary-button" type="button" aria-label="Önizlemeyi kapat" onClick={close}><X size={20} /></button>
    </header>
    {preview ? <>
      <p>{preview.count > 1 ? `PDF toplam ${preview.count} sayfa. ` : ""}Burada yalnızca bir örnek sayfa gösterilir.</p>
      <a className="request-preview-external" href={preview.url} target="_blank" rel="noopener noreferrer">Örnek sayfayı yeni sekmede aç</a>
      <iframe src={preview.url + "#toolbar=0"} title={`${note.title}: örnek PDF sayfası`} />
    </> : error ? <>
      <p role="alert">{error}</p>
      {retryAllowed && <button className="secondary-button" type="button"
        onClick={() => { setError(""); setAttempt(attempt + 1); }}>Tekrar dene</button>}
    </> : <p role="status">Örnek PDF sayfası hazırlanıyor…</p>}
  </dialog>;
}
