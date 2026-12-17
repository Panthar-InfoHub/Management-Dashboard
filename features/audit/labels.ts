// Client-safe labels, presets, and formatting helpers for the Audit Log.

export const AREA_LABELS: Record<string, string> = {
  Request: "Leave & Requests",
  Attendance: "Attendance",
  Task: "Tasks",
  Comment: "Comments",
  Project: "Projects",
  Team: "Teams",
  Employee: "People",
  EmployeePermission: "Access",
  AccessPreset: "Access Presets",
  LeaveBalance: "Leave Balances",
  LeaveType: "Leave Types",
  CalendarDay: "Holidays & Calendar",
  Office: "Office Settings",
  Announcement: "Announcements",
  DailyUpdate: "Daily Updates",
  AuditLog: "Audit Log",
  IssueTracker: "Issue Trackers",
  Issue: "Issues",
  WeeklyReport: "Weekly Reports",
};

export const ACTION_LABELS: Record<string, string> = {
  create: "Created",
  update: "Edited",
  delete: "Deleted",
  approved: "Approved",
  rejected: "Rejected",
  cancel: "Cancelled",
  undo: "Reopened",
  restore: "Restored",
  hold: "Put On Hold",
  resume: "Resumed",
  edit: "Edited Day",
  "make-full-day": "Made Full Day",
  "keep-half-day": "Kept Half Day",
  grant: "Granted",
  revoke: "Revoked",
  presets: "Presets Changed",
  set: "Permissions Set",
  assign: "Assigned",
  owner: "Owner Changed",
  status: "Status Changed",
  members: "Members Changed",
  blocker: "Blocker Changed",
  export: "Exported",
  import: "Imported",
  adjust: "Balance Adjusted",
  code: "Code Updated",
  promotion: "Promoted",
  offboard: "Offboarded",
  prune: "Cleared",
};

export function auditLabel(map: Record<string, string>, value: string): string {
  return map[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replace(/[-_]/g, " ");
}

export type ActionTone = "positive" | "destructive" | "neutral";

const POSITIVE_ACTIONS = new Set(["create", "approved", "restore", "grant", "make-full-day", "import", "promotion"]);
const DESTRUCTIVE_ACTIONS = new Set(["delete", "rejected", "cancel", "revoke", "offboard", "prune"]);

export function actionTone(action: string): ActionTone {
  if (POSITIVE_ACTIONS.has(action)) return "positive";
  if (DESTRUCTIVE_ACTIONS.has(action)) return "destructive";
  return "neutral";
}

export const TIME_PRESETS = [
  { value: "", label: "All time", short: "All time" },
  { value: "1h", label: "Last 1 hour", short: "Last 1h" },
  { value: "24h", label: "Last 24 hours", short: "Last 24h" },
  { value: "today", label: "Today", short: "Today" },
  { value: "yesterday", label: "Yesterday", short: "Yesterday" },
  { value: "7d", label: "Last 7 days", short: "Last 7d" },
  { value: "30d", label: "Last 30 days", short: "Last 30d" },
  { value: "month", label: "This month", short: "This month" },
  { value: "custom", label: "Custom date & time…", short: "Custom" },
] as const;

export type TimePresetValue = (typeof TIME_PRESETS)[number]["value"];

export function isTimePreset(value?: string): value is TimePresetValue {
  return TIME_PRESETS.some((p) => p.value === value);
}

export function timePresetShortLabel(value?: string): string | null {
  if (!value) return null;
  return TIME_PRESETS.find((p) => p.value === value)?.short ?? null;
}
