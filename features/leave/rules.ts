// Leave and request rules as pure functions (no database, no clock).
import type { DayKindValue } from "@/features/attendance/calendar";

export type RequestKindValue = "LEAVE" | "WFH" | "ATTENDANCE_FIX" | "LATE_ARRIVAL" | "TIMELINE_EDIT";
export type RequestStatusValue = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export const REQUEST_KIND_LABELS: Record<RequestKindValue, string> = {
  LEAVE: "Leave",
  WFH: "Work From Home",
  ATTENDANCE_FIX: "Time Correction",
  LATE_ARRIVAL: "Late Arrival",
  TIMELINE_EDIT: "Timeline Edit",
};

export const REQUEST_STATUS_LABELS: Record<RequestStatusValue, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** Longest request range, in calendar days. */
export const MAX_REQUEST_SPAN_DAYS = 60;

/**
 * Days a request counts.
 * - Leave: working days (office or WFH) in the range; a half day is 0.5.
 * - WFH: office days in the range (WFH and off days are already not office).
 * - Attendance fix: 0.
 */
export function requestDays(kind: RequestKindValue, days: { dayKind: DayKindValue }[], halfDay: boolean): number {
  if (kind === "ATTENDANCE_FIX" || kind === "LATE_ARRIVAL" || kind === "TIMELINE_EDIT") return 0;
  if (kind === "WFH") return days.filter((d) => d.dayKind === "OFFICE").length;
  const working = days.filter((d) => d.dayKind === "OFFICE" || d.dayKind === "WFH").length;
  return halfDay ? Math.min(working, 1) * 0.5 : working;
}

/**
 * Yearly allowance for a person in a year, reduced for the months already gone
 * when they (or leave tracking) started that year. Rounded down to half days.
 * `startKey` is the later of their join date and the tracking start date.
 */
export function proratedAllowance(yearlyDays: number, year: number, startKey: string): number {
  const startYear = Number(startKey.slice(0, 4));
  if (startYear < year) return yearlyDays;
  if (startYear > year) return 0;
  const monthsLeft = 12 - (Number(startKey.slice(5, 7)) - 1);
  return Math.floor(((yearlyDays * monthsLeft) / 12) * 2) / 2;
}

/** Days still free: allowance + adjustments − used − pending. Unused days don't carry into the next year. */
export function availableDays(b: { allowed: number; adjusted: number; used: number }, pending = 0): number {
  return b.allowed + b.adjusted - b.used - pending;
}

