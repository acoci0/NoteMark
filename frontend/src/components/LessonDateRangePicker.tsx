import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import "./LessonDateRangePicker.css";

type DateRange = { from: string; to: string };
const monthFormat = new Intl.DateTimeFormat("tr-TR", { month: "long", year: "numeric" });
const dayFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "full" });
const shortFormat = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });
const fullFormat = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", year: "numeric" });
const week = [
  ["Pzt", "Pazartesi"], ["Sal", "Salı"], ["Çar", "Çarşamba"], ["Per", "Perşembe"],
  ["Cum", "Cuma"], ["Cmt", "Cumartesi"], ["Paz", "Pazar"],
];

function dateAt(year: number, month: number, day: number) {
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month, day);
  return date;
}

function iso(date: Date) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

function parse(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return dateAt(year, month - 1, day);
}

function moveDays(date: Date, days: number) {
  return dateAt(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function moveMonths(date: Date, months: number) {
  const target = dateAt(date.getFullYear(), date.getMonth() + months, 1);
  const last = dateAt(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return dateAt(target.getFullYear(), target.getMonth(), Math.min(last, date.getDate()));
}

function display(range: DateRange) {
  const from = parse(range.from), to = parse(range.to);
  const first = from.getFullYear() === to.getFullYear() ? shortFormat : fullFormat;
  return `${first.format(from)} – ${fullFormat.format(to)}`;
}

export default function LessonDateRangePicker({ value, onChange }: {
  value: DateRange | null;
  onChange: (value: DateRange) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cursorButton = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(false);
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState("");
  const [cursor, setCursor] = useState(() => new Date());

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [open]);

  useEffect(() => {
    if (open && focusDay.current) {
      focusDay.current = false;
      cursorButton.current?.focus({ preventScroll: true });
    }
  }, [cursor, open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  const focusDate = (next: Date) => {
    if (next.getFullYear() < 1 || next.getFullYear() > 9999) return;
    focusDay.current = true;
    setCursor(next);
  };

  const choose = (date: Date) => {
    const selected = iso(date);
    if (!first) {
      setFirst(selected);
      focusDate(moveDays(date, 1));
    } else if (selected > first) {
      onChange({ from: first, to: selected });
      close();
    }
  };

  const onDayKey = (event: KeyboardEvent<HTMLButtonElement>, date: Date) => {
    const dayOffset = (date.getDay() + 6) % 7;
    let next: Date;
    switch (event.key) {
      case "ArrowLeft": next = moveDays(date, -1); break;
      case "ArrowRight": next = moveDays(date, 1); break;
      case "ArrowUp": next = moveDays(date, -7); break;
      case "ArrowDown": next = moveDays(date, 7); break;
      case "Home": next = moveDays(date, -dayOffset); break;
      case "End": next = moveDays(date, 6 - dayOffset); break;
      case "PageUp": next = moveMonths(date, event.shiftKey ? -12 : -1); break;
      case "PageDown": next = moveMonths(date, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    focusDate(next);
  };

  const year = cursor.getFullYear(), month = cursor.getMonth();
  const offset = (dateAt(year, month, 1).getDay() + 6) % 7;
  const days = dateAt(year, month + 1, 0).getDate();
  const shownStart = first || value?.from;
  const shownEnd = first ? undefined : value?.to;
  const updateMonth = (step: number) => {
    const next = moveMonths(cursor, step);
    if (next.getFullYear() >= 1 && next.getFullYear() <= 9999) setCursor(next);
  };

  return <div className="lesson-range" ref={root}
    onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}
    onBlur={(event) => {
      if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
    <button ref={trigger} className="lesson-range__trigger" type="button" aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => {
        if (open) close();
        else {
          setFirst("");
          focusDay.current = true;
          setCursor(value ? parse(value.from) : new Date());
          setOpen(true);
        }
      }}>
      <CalendarDays aria-hidden="true" size={18} />
      <span>{value ? display(value) : "Aralığı belirle"}</span>
      <ChevronDown className="lesson-range__chevron" aria-hidden="true" size={16} />
    </button>
    {open && <section className="lesson-range__calendar" role="dialog" id={id} aria-label="Ders tarihi aralığı">
      <div className="lesson-range__month">
        <button type="button" aria-label="Önceki ay" onClick={() => updateMonth(-1)}><ChevronLeft aria-hidden="true" size={18} /></button>
        <strong aria-live="polite">{monthFormat.format(cursor)}</strong>
        <button type="button" aria-label="Sonraki ay" onClick={() => updateMonth(1)}><ChevronRight aria-hidden="true" size={18} /></button>
      </div>
      <div className="lesson-range__grid">
        {week.map(([abbr, label]) => <abbr key={abbr} title={label} aria-label={label}>{abbr}</abbr>)}
        {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} aria-hidden="true" />)}
        {Array.from({ length: days }, (_, index) => {
          const date = dateAt(year, month, index + 1), key = iso(date);
          const active = key === iso(cursor);
          const endpoint = key === shownStart || key === shownEnd;
          const inside = !!shownStart && !!shownEnd && key > shownStart && key < shownEnd;
          const blocked = !!first && key <= first;
          return <button key={key} ref={active ? cursorButton : undefined} type="button"
            tabIndex={active ? 0 : -1} aria-label={dayFormat.format(date)}
            aria-current={key === iso(new Date()) ? "date" : undefined}
            aria-pressed={endpoint} aria-disabled={blocked}
            data-range={endpoint ? "edge" : inside ? "inside" : undefined}
            onKeyDown={(event) => onDayKey(event, date)} onClick={() => choose(date)}>
            {index + 1}
          </button>;
        })}
      </div>
      <div className="lesson-range__footer">
        <span role="status">{first ? "Daha sonraki bir günü seç." : "Aralık için iki gün seç."}</span>
        {first && <button type="button" onClick={() => {
          setFirst("");
          focusDate(parse(first));
        }}>Yeniden seç</button>}
      </div>
    </section>}
  </div>;
}
