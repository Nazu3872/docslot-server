export const TIME_SLOTS = [
  "09:00 AM",
  "10:00 AM",
  "11:00 AM",
  "12:00 PM",
  "02:00 PM",
  "03:00 PM",
  "04:00 PM",
  "05:00 PM",
] as const;

export const MAX_ADVANCE_DAYS = 30;
export const PENDING_HOLD_MINUTES = 30;

/** YYYY-MM-DD in Bangladesh time, so "today" is consistent for users and the server. */
export function todayStr(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isSlot(value: string): boolean {
  return (TIME_SLOTS as readonly string[]).includes(value);
}

export function isBookableDate(value: string): boolean {
  if (!isValidDateStr(value)) return false;
  const today = todayStr();
  const max = addDaysStr(today, MAX_ADVANCE_DAYS);
  return value >= today && value <= max;
}

export const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending payment",
  PAID: "Awaiting doctor confirmation",
  CONFIRMED: "Confirmed",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  DECLINED: "Declined",
};
