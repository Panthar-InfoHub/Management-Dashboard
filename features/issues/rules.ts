// Issue tracking: statuses, severities and labels. Client-safe (no server imports).

export const ISSUE_STATUSES = ["OPEN", "IN_PROGRESS", "TESTING", "CLOSED", "WONT_FIX"] as const;
export type IssueStatusValue = (typeof ISSUE_STATUSES)[number];

/** The board's columns, in order. Won't Fix stays off the board, like cancelled tasks. */
export const BOARD_STATUSES = ["OPEN", "IN_PROGRESS", "TESTING", "CLOSED"] as const satisfies readonly IssueStatusValue[];

export const ISSUE_STATUS_LABELS: Record<IssueStatusValue, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In Progress",
  TESTING: "Testing",
  CLOSED: "Closed",
  WONT_FIX: "Won't Fix",
};

/** Finished: closing either way needs a short note on why. */
export const FINISHED_STATUSES: readonly IssueStatusValue[] = ["CLOSED", "WONT_FIX"];
export const isFinished = (s: string) => FINISHED_STATUSES.includes(s as IssueStatusValue);

export const ISSUE_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export type IssueSeverityValue = (typeof ISSUE_SEVERITIES)[number];

export const SEVERITY_LABELS: Record<IssueSeverityValue, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
/** Sort order: most severe first. */
export const SEVERITY_RANK: Record<IssueSeverityValue, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

export type TrackerAccessValue = "PROJECT" | "TEAM" | "PEOPLE";
export const ACCESS_LABELS: Record<TrackerAccessValue, string> = {
  PROJECT: "The project's people",
  TEAM: "Everyone in a team",
  PEOPLE: "Only chosen people",
};

/** "JPB" + 12 → "JPB-12". */
export const issueKey = (trackerKey: string, number: number) => `${trackerKey}-${number}`;

/** A resolution note must say something. */
export const RESOLUTION_MIN = 3;
