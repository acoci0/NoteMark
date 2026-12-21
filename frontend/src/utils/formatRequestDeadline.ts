const deadlineFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul",
  day: "2-digit", month: "2-digit", year: "numeric",
});

export function formatRequestDeadline(expiresAt: string): string {
  return deadlineFormatter.format(new Date(expiresAt));
}
