import {
  AlertTriangle,
  Download,
  FileText,
  ReceiptText,
} from "lucide-react";

import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  isAxiosError,
} from "axios";

import studentApi from "../api/studentClient";

import StudentOrderIssueDialog from "../components/StudentOrderIssueDialog";

type ApiErrorResponse = {
  message?: string;
};

type Order = {
  id: string;
  noteSubmissionId: string;
  noteTitle: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
};

export default function StudentPurchasesPage() {
  const [
    orders,
    setOrders,
  ] = useState<Order[]>([]);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    error,
    setError,
  ] = useState("");

  const [
    downloadingId,
    setDownloadingId,
  ] = useState<string | null>(
    null
  );

  const [
    issueOrderId,
    setIssueOrderId,
  ] = useState<string | null>(
    null
  );

  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
  const [cancelRefreshError, setCancelRefreshError] = useState<string | null>(null);
  const [confirmedCancelled, setConfirmedCancelled] = useState<Record<string, true>>({});
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const operationRef = useRef(false);

  // K2: successful cancellation must never be mistaken for a failed POST.
  // The GET retry below never calls the cancellation endpoint.
  const refreshOrders = async () => {
    setRefreshingOrders(true);
    try {
      const response = await studentApi.get<Order[]>("/orders");
      setOrders(response.data);
      setCancelRefreshError(null);
      setError("");
    } catch {
      setCancelRefreshError("İptal gerçekleşti ancak liste güncellenemedi. Yalnızca listeyi yeniden yükleyebilirsiniz.");
    } finally {
      setRefreshingOrders(false);
    }
  };

  const cancelOrder = async (order: Order) => {
    if (operationRef.current || cancelRefreshError ||
        cancellingId || confirmedCancelled[order.id]) return;
    if (!window.confirm("Bu siparişi iptal etmek istiyor musunuz?")) return;
    operationRef.current = true;
    setCancelConfirmed(false);
    setCancellingId(order.id);
    setError("");
    setCancelRefreshError(null);
    try {
      await studentApi.post(`/orders/${order.id}/cancel`);
    } catch (requestError) {
      // POST failed: no success message and do not mutate local status.
      setError(getErrorMessage(requestError, "Sipariş iptali tamamlanamadı."));
      setCancellingId(null);
      operationRef.current = false;
      return;
    }
    setCancelConfirmed(true);
    setConfirmedCancelled((current) => ({ ...current, [order.id]: true }));
    // Optimistically reflect the successful POST even if the subsequent GET fails.
    setOrders((current) => current.map((entry) => entry.id === order.id
      ? { ...entry, status: "Cancelled" }
      : entry));
    try {
      await refreshOrders();
    } finally {
      setCancellingId(null);
      operationRef.current = false;
    }
  };

  const retryRefresh = async () => {
    if (operationRef.current) return;
    operationRef.current = true;
    try {
      await refreshOrders();
    } finally {
      operationRef.current = false;
    }
  };

  useEffect(() => {
    const load = async () => {
      try {
        const response =
          await studentApi.get<Order[]>(
            "/orders"
          );

        setOrders(
          response.data
        );
      } catch (requestError) {
        setError(
          getErrorMessage(
            requestError,
            "Satın almalar yüklenemedi."
          )
        );
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const download = async (
    order: Order
  ) => {
    setDownloadingId(order.id);
    // A failed download is scoped to its order, never to the whole purchases page.
    setDownloadErrors((current) => {
      const next = { ...current };
      delete next[order.id];
      return next;
    });

    try {
      const response =
        await studentApi.get(
          `/orders/${order.id}/download`,
          {
            responseType:
              "blob",
          }
        );

      const received = response.data as Blob;
      if (!(received instanceof Blob) || !(await isDownloadablePdf(received))) {
        throw new Error("INVALID_PDF_RESPONSE");
      }
      // Do not re-label HTML/JSON as application/pdf.
      // PDF bytes are authoritative: older backends may emit application/octet-stream.
      const url = URL.createObjectURL(received);

      const link =
        document.createElement(
          "a"
        );

      link.href = url;

      link.download =
        `notmark-${order.noteSubmissionId}.pdf`;

      document.body.appendChild(
        link
      );

      link.click();
      link.remove();

      // Safari can cancel a synthetic download if its blob URL is revoked immediately.
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (requestError) {
      const message = requestError instanceof Error && requestError.message === "INVALID_PDF_RESPONSE"
        ? "Bu sipariş için geçerli bir PDF alınamadı. Dosyayı indirmeden tekrar deneyin."
        : getErrorMessage(requestError, "PDF indirilemedi. Tekrar deneyin.");
      setDownloadErrors((current) => ({ ...current, [order.id]: message }));
    } finally {
      setDownloadingId(
        null
      );
    }
  };

  if (loading) {
    return null;
  }

  return (
    <div className="student-purchases-page">
      <header className="student-purchases-header">
        <div>
          <span className="section-kicker">
            NOTMARK
          </span>

          <div className="student-purchases-title-row">
            <h1>
              Satın Aldıklarım
            </h1>

            {!loading && (!error || orders.length > 0) && (
              <span className="student-purchases-count">
                <ReceiptText size={14} />

                {orders.length} sipariş
              </span>
            )}
          </div>

          <p>
            Satın aldığınız notlara erişin
            ve yalnızca sistem kaynaklı
            sorunları bildirin.
          </p>
        </div>
      </header>

      {error && (
        <div className="note-request-message note-request-message--error nm-feedback nm-feedback--error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {cancelConfirmed && (
        <div className="note-request-message" role="status">
          Sipariş iptali sunucu tarafından onaylandı.
          {cancelRefreshError && (
            <>
              <p>{cancelRefreshError}</p>
              <button type="button" className="secondary-button nm-action nm-action--accent"
                disabled={refreshingOrders}
                onClick={() => void retryRefresh()}>
                {refreshingOrders ? "Liste yenileniyor..." : "Listeyi yeniden dene"}
              </button>
            </>
          )}
        </div>
      )}

      {orders.length === 0 ? error ? null : (
        <section className="student-purchases-empty">
          <FileText size={30} />

          <h2>
            Henüz satın alma yok
          </h2>

          <p>
            Satın aldığınız notlar
            burada görüntülenecek.
          </p>
        </section>
      ) : (
        <div className="student-purchases-list">
          {orders.map(
            order => (
              <article
                className="student-purchase-card"
                key={order.id}
              >
                <div className="student-purchase-card__icon">
                  <FileText
                    size={21}
                  />
                </div>

                <div className="student-purchase-card__content">
                  <div className="student-purchase-card__top">
                    <div>
                      <h2>
                        {
                          order.noteTitle
                        }
                      </h2>

                      <span>
                        Sipariş:{" "}
                        {order.id}
                      </span>
                    </div>

                    <OrderStatus
                      status={
                        order.status
                      }
                    />
                  </div>

                  <div className="student-purchase-card__meta">
                    <div>
                      <span>
                        Tutar
                      </span>

                      <strong>
                        {formatMoney(
                          order.amount,
                          order.currency
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>
                        Sipariş tarihi
                      </span>

                      <strong>
                        {formatDate(
                          order.createdAt
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>
                        Ödeme tarihi
                      </span>

                      <strong>
                        {order.paidAt
                          ? formatDate(
                              order.paidAt
                            )
                          : "—"}
                      </strong>
                    </div>
                  </div>

                  {downloadErrors[order.id] && (
                    <div className="note-request-message note-request-message--error" role="alert">
                      <p>{downloadErrors[order.id]}</p>
                      <button type="button" className="secondary-button"
                        disabled={downloadingId === order.id}
                        onClick={() => void download(order)}>
                        Tekrar dene
                      </button>
                    </div>
                  )}

                  {order.status === "PendingPayment" && (
                    <footer className="student-purchase-card__actions">
                      <button
                        type="button"
                        className="secondary-button nm-action"
                        disabled={cancellingId !== null ||
                          refreshingOrders ||
                          Boolean(cancelRefreshError) ||
                          Boolean(confirmedCancelled[order.id])}
                        onClick={() => void cancelOrder(order)}
                      >
                        {cancellingId === order.id ? "İptal ediliyor..." : "Siparişi İptal Et"}
                      </button>
                    </footer>
                  )}

                  {(order.status === "Paid" ||
                    order.status === "Demo") && (
                    <footer className="student-purchase-card__actions">
                      <button
                        type="button"
                        className="secondary-button nm-action nm-action--accent"
                        disabled={
                          downloadingId ===
                          order.id
                        }
                        onClick={() =>
                          void download(
                            order
                          )
                        }
                      >
                        <Download
                          size={16}
                        />

                        {downloadingId ===
                        order.id
                          ? "İndiriliyor..."
                          : "PDF'i İndir"}
                      </button>

                      {order.status === "Paid" && (
                      <button
                        type="button"
                        className="student-report-problem-button nm-action nm-action--orange"
                        onClick={() =>
                          setIssueOrderId(
                            order.id
                          )
                        }
                      >
                        <AlertTriangle
                          size={16}
                        />

                        Sorun Bildir
                      </button>
                      )}
                    </footer>
                  )}
                </div>
              </article>
            )
          )}
        </div>
      )}

      <StudentOrderIssueDialog
        open={
          issueOrderId !==
          null
        }
        orderId={
          issueOrderId ?? ""
        }
        onClose={() =>
          setIssueOrderId(
            null
          )
        }
      />
    </div>
  );
}

/** K1: require PDF header and a trailing EOF marker, independent of Content-Type. */
async function isDownloadablePdf(file: Blob): Promise<boolean> {
  if (file.size < 16) return false;
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const trailer = new Uint8Array(await file.slice(Math.max(0, file.size - 4096)).arrayBuffer());
  const decode = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
  return /^%PDF-[0-9]\.[0-9]/.test(decode(header)) && decode(trailer).includes("%%EOF");
}

function OrderStatus({
  status,
}: {
  status: string;
}) {
  const labels:
    Record<
      string,
      string
    > = {
      PendingPayment:
        "Ödeme bekliyor",
      Paid:
        "Tamamlandı",
      Demo:
        "Demo satın alma",
      PaymentFailed:
        "Ödeme başarısız",
      Cancelled:
        "İptal edildi",
      Refunded:
        "İade edildi",
    };

  return (
    <span
      className={`student-purchase-status student-purchase-status--${status.toLowerCase()}`}
    >
      {labels[status] ??
        status}
    </span>
  );
}

function formatMoney(
  value: number,
  currency: string
) {
  return new Intl.NumberFormat(
    "tr-TR",
    {
      style: "currency",
      currency,
    }
  ).format(value);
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
      error.response?.data?.message ??
      fallback
    );
  }

  return fallback;
}
