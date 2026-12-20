import {
  BookOpen,
  PauseCircle,
  ChevronDown,
  FileText,
  LayoutGrid,
  LogOut,
  Plus,
  Settings,
  ShoppingBag,
  UserRound,
  WalletCards,
} from "lucide-react";

import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  NavLink,
  Outlet,
  useLocation,
} from "react-router-dom";

import {
  useStudentAuth,
} from "../auth/StudentAuthContext";


import {
  useStudentAppearance,
} from "../auth/StudentAppearanceContext";

import StudentNotificationCenter from "../components/StudentNotificationCenter";

export default function StudentLayout() {
  const location = useLocation();
  const mainContentRef = useRef<HTMLElement>(null);
  const [panoMenuOpen, setPanoMenuOpen] = useState(false);
  const panoTriggerRef = useRef<HTMLButtonElement>(null);
  const panoMenuRef = useRef<HTMLDivElement>(null);
  const panoDropdownRef = useRef<HTMLDivElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const dropdown = panoDropdownRef.current;
    const trigger = panoTriggerRef.current;
    const nav = mobileNavRef.current;

    if (!dropdown || !trigger || !nav) return;

    const mobile = window.matchMedia("(max-width: 650px)");

    function syncDropdown() {
      if (!dropdown || !trigger) return;

      const supported =
        typeof dropdown.showPopover === "function";

      if (!supported) return;

      if (mobile.matches) {
        dropdown.setAttribute("popover", "manual");

        if (panoMenuOpen) {
          const rect = trigger.getBoundingClientRect();
          const width = Math.min(235, window.innerWidth - 24);
          const left = Math.max(
            12,
            Math.min(
              rect.left + rect.width / 2 - width / 2,
              window.innerWidth - width - 12
            )
          );

          dropdown.style.setProperty(
            "--nm-pano-left", `${left}px`
          );
          dropdown.style.setProperty(
            "--nm-pano-top", `${rect.bottom + 8}px`
          );
          dropdown.style.setProperty(
            "--nm-pano-width", `${width}px`
          );

          if (!dropdown.matches(":popover-open")) {
            dropdown.showPopover();
          }
        } else if (dropdown.matches(":popover-open")) {
          dropdown.hidePopover();
        }
      } else {
        if (dropdown.matches(":popover-open")) {
          dropdown.hidePopover();
        }

        dropdown.removeAttribute("popover");
      }
    }

    function closeOnScroll() {
      if (mobile.matches && panoMenuOpen) {
        setPanoMenuOpen(false);
      }
    }

    syncDropdown();

    mobile.addEventListener("change", syncDropdown);
    window.addEventListener("resize", syncDropdown);
    nav.addEventListener("scroll", closeOnScroll, {
      passive: true
    });

    return () => {
      mobile.removeEventListener("change", syncDropdown);
      window.removeEventListener("resize", syncDropdown);
      nav.removeEventListener("scroll", closeOnScroll);

      if (
        typeof dropdown.hidePopover === "function" &&
        dropdown.matches(":popover-open")
      ) {
        dropdown.hidePopover();
      }

      dropdown.removeAttribute("popover");
    };
  }, [panoMenuOpen]);

  useEffect(() => {
    if (!panoMenuOpen) return;

    const closeOutside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panoMenuRef.current?.contains(event.target)
      ) {
        setPanoMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", closeOutside);

    return () => {
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [panoMenuOpen]);

  const pointerGlowRef =
    useRef<HTMLDivElement | null>(null);

  const {
    student,
    logout,
  } = useStudentAuth();

  const {
    resolvedTheme,
    accent,
    motion,
  } = useStudentAppearance();


  /*
   * NOTMARK GLOBAL POINTER GLOW V23
   *
   * Tek event listener sistemi.
   * React state güncellemesi yok.
   * GPU transform kullanılır.
   * Kare başına en fazla bir DOM güncellemesi.
   */

  useEffect(() => {
    const glow = pointerGlowRef.current;
    const main = glow?.parentElement;

    if (!glow || !main || motion === "off") {
      return;
    }

    const finePointer = window.matchMedia(
      "(hover: hover) and (pointer: fine)"
    );

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    );

    if (!finePointer.matches) {
      return;
    }

    let frame: number | null = null;

    let targetX = 0;
    let targetY = 0;

    let currentX = 0;
    let currentY = 0;

    let hasPosition = false;
    let visible = false;

    /*
     * Sadece transform değiştirilir.
     * top, left ve background güncellenmez.
     */

    const render = () => {
      frame = null;

      const factor =
        motion === "reduced" ||
        reducedMotion.matches
          ? 1
          : 0.28;

      const deltaX =
        targetX - currentX;

      const deltaY =
        targetY - currentY;

      currentX += deltaX * factor;
      currentY += deltaY * factor;

      glow.style.transform =
        `translate3d(${currentX}px, ${currentY}px, 0) ` +
        "translate3d(-50%, -50%, 0)";

      /*
       * Hedefe ulaşınca RAF durur.
       * Gereksiz sürekli animasyon yoktur.
       */

      if (
        Math.abs(targetX - currentX) > 0.4 ||
        Math.abs(targetY - currentY) > 0.4
      ) {
        frame = window.requestAnimationFrame(
          render
        );
      }
    };

    const handlePointerMove = (
      event: PointerEvent
    ) => {
      if (
        event.pointerType !== "mouse" ||
        !finePointer.matches
      ) {
        return;
      }

      targetX = event.clientX;
      targetY = event.clientY;

      /*
       * İlk hareket sırasında ışık doğrudan
       * imleç konumunda oluşturulur.
       */

      if (!hasPosition) {
        currentX = targetX;
        currentY = targetY;

        hasPosition = true;
      }

      if (!visible) {
        visible = true;
        glow.style.opacity = "1";
      }

      /*
       * Aynı karede ikinci RAF oluşturulmaz.
       */

      if (frame === null) {
        frame = window.requestAnimationFrame(
          render
        );
      }
    };

    const stopGlow = () => {
      visible = false;
      hasPosition = false;

      glow.style.opacity = "0";

      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
    };

    main.addEventListener(
      "pointermove",
      handlePointerMove,
      { passive: true }
    );

    main.addEventListener(
      "pointerleave",
      stopGlow
    );

    main.addEventListener(
      "pointercancel",
      stopGlow
    );

    window.addEventListener(
      "blur",
      stopGlow
    );

    return () => {
      stopGlow();

      main.removeEventListener(
        "pointermove",
        handlePointerMove
      );

      main.removeEventListener(
        "pointerleave",
        stopGlow
      );

      main.removeEventListener(
        "pointercancel",
        stopGlow
      );

      window.removeEventListener(
        "blur",
        stopGlow
      );
    };
  }, [motion]);

  const panoActive =
    location.pathname.startsWith(
      "/student/marketplace"
    ) ||
    (
      location.pathname.startsWith(
        "/student/note-requests"
      ) &&
      !location.pathname.startsWith(
        "/student/note-requests/new"
      )
    ) ||
    location.pathname.startsWith(
      "/student/note-submissions"
    ) ||
    location.pathname.startsWith(
      "/student/purchases"
    );

  const initials =
    student?.displayName
      ?.split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) =>
        part[0]?.toUpperCase()
      )
      .join("") || "Ö";

  return (
    <div
      className="student-app-shell"
      data-theme={resolvedTheme}
      data-accent={accent}
      data-motion={motion}
    >
      <a
        className="student-skip-link"
        href="#student-main-content"
        onClick={(event) => {
          const main = mainContentRef.current;

          if (!main) return;

          event.preventDefault();
          main.focus();
        }}
      >
        Ana içeriğe geç
      </a>

      <header className="student-appbar">
        <div className="student-appbar__inner">
          <NavLink
            to="/student/profile"
            className="student-brand"
          >
            <div className="student-brand__mark">
              <img
                src="/brand/notmark-logo.png"
                alt="NotMark"
                className="notmark-logo-img"
              />
            </div>

            <div className="student-brand__text">
              <strong className="student-brand__name">
                Not<span>Mark</span>
              </strong>

              <span className="student-brand__subtitle">
                Öğrenci
              </span>
            </div>
          </NavLink>
          <nav
            ref={mobileNavRef}
            className="student-main-nav"
            aria-label="Öğrenci menüsü"
          >
            <NavLink
              to="/student/profile"
              end
              className={
                getNavClassName
              }
            >
              <UserRound size={17} />

              Hesabım
            </NavLink>

            <div
              ref={panoMenuRef}
              className={[
                "student-nav-menu",
                panoActive ? "student-nav-menu--active" : "",
                panoMenuOpen ? "student-nav-menu--open" : "",
              ].filter(Boolean).join(" ")}
              onKeyDown={(event) => {
                if (event.key === "Escape" && panoMenuOpen) {
                  event.preventDefault();
                  event.stopPropagation();
                  setPanoMenuOpen(false);
                  panoTriggerRef.current?.focus();
                }
              }}
              onBlur={(event) => {
                if (
                  event.relatedTarget &&
                  !event.currentTarget.contains(event.relatedTarget)
                ) {
                  setPanoMenuOpen(false);
                }
              }}
            >
              <button
                type="button"
                className={
                  panoActive
                    ? "student-nav-link student-nav-link--active student-nav-menu__trigger"
                    : "student-nav-link student-nav-menu__trigger"
                }
                ref={panoTriggerRef}
                aria-expanded={panoMenuOpen}
                aria-controls="student-pano-dropdown"
                onClick={() => setPanoMenuOpen(open => !open)}
              >
                <LayoutGrid size={17} />

                Pano

                <ChevronDown
                  size={14}
                  className="student-nav-menu__chevron"
                />
              </button>

              <div
                ref={panoDropdownRef}
                id="student-pano-dropdown"
                className="student-nav-menu__dropdown"
                hidden={!panoMenuOpen}
              >
                <NavLink
                  onClick={() => setPanoMenuOpen(false)}
                  to="/student/marketplace"
                  end
                  className={({ isActive }) =>
                    isActive
                      ? "student-nav-menu__item student-nav-menu__item--active"
                      : "student-nav-menu__item"
                  }
                >
                  <LayoutGrid size={17} />
                  <span>Talep Panosu</span>
                </NavLink>

                <NavLink
                  onClick={() => setPanoMenuOpen(false)}
                  to="/student/note-requests"
                  end
                  className={({ isActive }) =>
                    isActive
                      ? "student-nav-menu__item student-nav-menu__item--active"
                      : "student-nav-menu__item"
                  }
                >
                  <BookOpen size={17} />
                  <span>Taleplerim</span>
                </NavLink>

                <NavLink
                  onClick={() => setPanoMenuOpen(false)}
                  to="/student/note-requests/paused"
                  end
                  className={({ isActive }) =>
                    isActive
                      ? "student-nav-menu__item student-nav-menu__item--active"
                      : "student-nav-menu__item"
                  }
                >
                  <PauseCircle size={17} />
                  <span>Beklemeye Aldıklarım</span>
                </NavLink>

                <NavLink
                  onClick={() => setPanoMenuOpen(false)}
                  to="/student/note-submissions"
                  end
                  className={({ isActive }) =>
                    isActive
                      ? "student-nav-menu__item student-nav-menu__item--active"
                      : "student-nav-menu__item"
                  }
                >
                  <FileText size={17} />
                  <span>Gönderdiğim Notlar</span>
                </NavLink>

                <NavLink
                  onClick={() => setPanoMenuOpen(false)}
                  to="/student/purchases"
                  end
                  className={({ isActive }) =>
                    isActive
                      ? "student-nav-menu__item student-nav-menu__item--active"
                      : "student-nav-menu__item"
                  }
                >
                  <ShoppingBag size={17} />
                  <span>Aldığım Notlar</span>
                </NavLink>
              </div>
            </div>

            <NavLink
              to="/student/earnings"
              end
              className={
                getNavClassName
              }
            >
              <WalletCards size={17} />

              Finans
            </NavLink>

            <NavLink
              to="/student/note-requests/new"
              end
              className={
                getNavClassName
              }
            >
              <Plus size={17} />

              Not İste
            </NavLink>
          </nav>

          <div className="student-account-area">
            <StudentNotificationCenter
              key={student?.id ?? "anonymous"}
              studentId={student?.id ?? ""}
            />

            <NavLink
              to="/student/profile"
              className="student-account-chip"
              title="Hesabıma git"
            >
              <div className="student-account-chip__avatar">
                {initials}
              </div>

              <div className="student-account-chip__text">
                <strong>
                  {student?.displayName}
                </strong>

                <span>
                  Öğrenci hesabı
                </span>
              </div>
            </NavLink>

            <NavLink
              to="/student/settings"
              className={({ isActive }) =>
                isActive
                  ? "student-settings-button student-settings-button--active"
                  : "student-settings-button"
              }
              title="Ayarlar"
              aria-label="Ayarlar"
            >
              <Settings size={18} />
            </NavLink>

            <button
              className="student-logout-button"
              type="button"
              onClick={logout}
              title="Çıkış yap"
              aria-label="Çıkış yap"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <main
        id="student-main-content"
        ref={mainContentRef}
        className="student-app-content"
        tabIndex={-1}
      >
        <div
          ref={pointerGlowRef}
          className="notmark-global-pointer-glow"
          aria-hidden="true"
        />

        <div
          key={location.pathname}
          className="student-route-transition"
        >
          <Outlet />
        </div>
      </main>
    </div>
  );
}

function getNavClassName({
  isActive,
}: {
  isActive: boolean;
}) {
  return isActive
    ? "student-nav-link student-nav-link--active"
    : "student-nav-link";
}
