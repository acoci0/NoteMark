import { Clock3, Flame, Sparkles } from "lucide-react";
import type { NoteRequestPriority } from "../types";
import "./NoteRequestPriority.css";

export const REQUEST_PRIORITY_OPTIONS = [
  { value: "Normal", label: "Normal", days: 14, extra: "Ek ücret yok", visibility: "Standart görünürlük", icon: Clock3 },
  { value: "Urgent", label: "Acil", days: 7, extra: "+%25", visibility: "Listede daha üst sırada", icon: Flame },
  { value: "Priority", label: "Öncelikli", days: 3, extra: "+%50", visibility: "72 saat boyunca öne çıkar", icon: Sparkles },
] as const;

export function NoteRequestPriorityBadge({ priority = "Normal" }: { priority?: NoteRequestPriority }) {
  const info = REQUEST_PRIORITY_OPTIONS.find((item) => item.value === priority) ?? REQUEST_PRIORITY_OPTIONS[0];
  const Icon = info.icon;
  return <strong className={`request-priority-badge request-priority-badge--${info.value.toLowerCase()}`}>
    <Icon size={14} aria-hidden="true" /> {info.label}
  </strong>;
}
