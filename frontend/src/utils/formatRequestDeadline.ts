const deadlineFormatter = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

/** Display the persisted deadline; never recalculate or extend it. */
export function formatRequestDeadline(expiresAt: string): string {
  return `${deadlineFormatter.format(new Date(expiresAt))} TSİ`;
}
