import { useEffect, useState } from "react";
import { AlertTriangle, Info, CheckCircle2 } from "lucide-react";
import studentApi from "../api/studentClient";
import { useStudentAuth } from "../auth/StudentAuthContext";
import "./StudentAccountStatus.css";

type AccountStatus =
  | "Active"
  | "Suspended"
  | "Closed"
  | "loading"
  | "unavailable";

export default function StudentAccountStatus() {
  const { student, isStudentAuthenticated } = useStudentAuth();

  const [result, setResult] = useState<{
    owner: string;
    status: AccountStatus;
  } | null>(null);

  const owner = student?.id;

  useEffect(() => {
    if (!owner || !isStudentAuthenticated) return;

    let disposed = false;
    let controller: AbortController | undefined;

    async function refresh() {
      controller?.abort();

      const request = new AbortController();
      controller = request;

      try {
        const { data } = await studentApi.get<{
          accountStatus: unknown;
        }>("/student/verifications/account-status", {
          signal: request.signal,
        });

        if (disposed || request.signal.aborted) return;

        const status = data?.accountStatus;

        setResult({
          owner: owner!,
          status:
            status === "Active" ||
            status === "Suspended" ||
            status === "Closed"
              ? status
              : "unavailable",
        });
      } catch {
        if (!disposed && !request.signal.aborted) {
          setResult({
            owner: owner!,
            status: "unavailable",
          });
        }
      }
    }

    void refresh();

    const timer = window.setInterval(() => {
      void refresh();
    }, 30_000);

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }

    document.addEventListener(
      "visibilitychange",
      onVisibilityChange
    );

    return () => {
      disposed = true;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener(
        "visibilitychange",
        onVisibilityChange
      );
    };
  }, [owner, isStudentAuthenticated]);

  if (!owner || !isStudentAuthenticated) return null;

  const status =
    result?.owner === owner ? result.status : "loading";

  if (status === "Active") return (
<div className="student-profile-hero-status">
            <span className="student-profile-hero-status__icon">
              <CheckCircle2 size={14} />
            </span>

            <span className="student-profile-hero-status__badge">
              DOĞRULANDI
            </span>

            <span className="nm-mobile-account-label">
              Erişim Aktif
            </span>
            <span className="student-profile-hero-status__label">
              Akademik Erişiminiz Aktif
            </span>
          </div>
  );

  const labels = {
    Suspended: "Erişim Askıya Alındı",
    Closed: "Hesap Kapatıldı",
    loading: "Hesap durumu kontrol ediliyor…",
    unavailable: "Hesap durumu doğrulanamadı.",
  };

  const warning = status === "Suspended" || status === "Closed";
  const Icon = warning ? AlertTriangle : Info;

  return (
    <div
      className={`nm-account-status nm-account-status--${status.toLowerCase()}`}
      role="status"
      aria-live="polite"
      data-account-status={status}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{labels[status]}</span>
    </div>
  );
}
