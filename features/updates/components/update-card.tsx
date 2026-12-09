import Link from "next/link";
import type { ReactNode } from "react";
import { Bug } from "lucide-react";
import { StatusIcon, STATUS_META } from "@/features/tasks/components/task-icons";
import { ISSUE_STATUS_LABELS, type IssueStatusValue } from "@/features/issues/rules";
import { UserAvatar } from "@/components/ui/user-avatar";
import { fromDateKey } from "@/features/attendance/calendar";
import type { UpdateIssue, UpdatePerson, UpdateTask } from "@/features/updates/queries";
import { monthTitle } from "@/features/attendance/components/month-nav";

export function formatUpdateDay(dateKey: string) {
  return fromDateKey(dateKey).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function formatEditedAt(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** "18 updates · 21 days worked in November 2026" (or without days worked when attendance-exempt). */
export function historyStat(updates: number, worked: number, month: string, exemptAttendance = false) {
  if (exemptAttendance) return `${updates} update${updates === 1 ? "" : "s"} in ${monthTitle(month)} · Attendance exempt`;
  return `${updates} update${updates === 1 ? "" : "s"} · ${worked} day${worked === 1 ? "" : "s"} worked in ${monthTitle(month)}`;
}

const chip = "flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 text-xs hover:bg-accent/50";

/**
 * Linked tasks and issues as small chips that open them. Task status shown by
 * icon and text; issues carry a bug icon and their status in the label.
 */
export function TaskChips({ tasks, issues = [] }: { tasks: UpdateTask[]; issues?: UpdateIssue[] }) {
  if (tasks.length === 0 && issues.length === 0) return null;
  return (
    // Even grid so every chip is the same size; long titles are cut with "…".
    <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Linked tasks and issues">
      {tasks.map((t) => (
        <li key={t.id} className="min-w-0">
          <Link
            href={`/tasks/${t.id}`}
            title={`${t.key ? `${t.key} ` : ""}${t.title} · ${t.project} · ${STATUS_META[t.status]?.label ?? t.status}`}
            className={chip}
          >
            <StatusIcon status={t.status} className="h-3.5 w-3.5" />
            {t.key && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{t.key}</span>}
            <span className="min-w-0 truncate">{t.title}</span>
            <span className="sr-only">({STATUS_META[t.status]?.label ?? t.status})</span>
          </Link>
        </li>
      ))}
      {issues.map((i) => {
        const status = ISSUE_STATUS_LABELS[i.status as IssueStatusValue] ?? i.status;
        return (
          <li key={i.id} className="min-w-0">
            <Link href={i.href} title={`${i.key} ${i.title} · ${i.tracker} · ${status}`} className={chip}>
              <Bug className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{i.key}</span>
              <span className="min-w-0 truncate">{i.title}</span>
              <span className="sr-only">(Issue, {status})</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** One update: an optional header (person or date), the text, and linked tasks. */
export function UpdateCard({
  header,
  body,
  tasks,
  issues,
  updatedAt,
  actions,
}: {
  header: ReactNode;
  body: string;
  tasks: UpdateTask[];
  issues?: UpdateIssue[];
  updatedAt: string;
  actions?: ReactNode;
}) {
  return (
    <article className="space-y-3 rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">{header}</div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-[11px] text-muted-foreground">Saved {formatEditedAt(updatedAt)}</span>
          {actions}
        </div>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-6">{body}</p>
      <TaskChips tasks={tasks} issues={issues} />
    </article>
  );
}

export function PersonHeader({ person, href }: { person: UpdatePerson; href?: string }) {
  const name = href ? <Link href={href} className="hover:underline">{person.name}</Link> : person.name;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <UserAvatar className="h-8 w-8" user={{ name: person.name, avatarUrl: person.avatarUrl }} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-muted-foreground">{[person.designation, person.team].filter(Boolean).join(" · ") || "No team"}</p>
      </div>
    </div>
  );
}
