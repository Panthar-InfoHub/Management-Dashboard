"use client";

// A project's tasks on the timeline, grouped by where they are in the work.
// Subtasks sit under their main task. Cancelled tasks are left out.

import { Timeline, dayKey, type TimelineGroup, type TimelineRow, type TimelineTone } from "@/features/projects/components/timeline";
import type { ProjectDetail, ProjectTaskRow } from "@/features/projects/queries";

/** Groups in the order a lead reads them: what's moving, what's waiting, what's finished. */
const GROUPS = [
  { id: "IN_PROGRESS", label: "In Progress" },
  { id: "REVIEW", label: "Review" },
  { id: "TESTING", label: "Testing" },
  { id: "TODO", label: "To Do" },
  { id: "DONE", label: "Done" },
  { id: "ON_HOLD", label: "On Hold" },
] as const;
const STATUS_LABEL: Record<string, string> = { TODO: "To Do", IN_PROGRESS: "In Progress", REVIEW: "Review", TESTING: "Testing", DONE: "Done", ON_HOLD: "On Hold" };

export function ProjectTaskTimeline({ project }: { project: ProjectDetail }) {
  const today = dayKey(new Date())!;
  const live = project.tasks.filter((t) => t.status !== "CANCELLED");
  const subtasksOf = new Map<string, ProjectTaskRow[]>();
  for (const t of live) if (t.parentId) subtasksOf.set(t.parentId, [...(subtasksOf.get(t.parentId) ?? []), t]);

  const row = (t: ProjectTaskRow, indent = false): TimelineRow => {
    const end = dayKey(t.dueDate);
    const late = t.status !== "DONE" && t.status !== "ON_HOLD" && !!end && end < today;
    const tone: TimelineTone = t.status === "DONE" ? "done" : late ? "late" : t.status === "TODO" || t.status === "ON_HOLD" ? "todo" : "active";
    const who = t.owner ?? t.assignees[0];
    return {
      id: t.id,
      href: `/tasks/${t.id}`,
      title: t.title,
      code: project.key && t.number ? `${project.key}-${t.number}` : null,
      start: dayKey(t.startDate),
      end,
      tone,
      statusLabel: late ? `Overdue · ${STATUS_LABEL[t.status]}` : STATUS_LABEL[t.status] ?? t.status,
      who: who ? `${who.firstName} ${who.lastName}`.trim() + (t.assignees.length > 1 ? ` +${t.assignees.length - 1}` : "") : null,
      indent,
    };
  };
  const byStart = (a: ProjectTaskRow, b: ProjectTaskRow) =>
    (dayKey(a.startDate ?? a.dueDate) ?? "9999").localeCompare(dayKey(b.startDate ?? b.dueDate) ?? "9999");

  // Main tasks by their own status; each one's subtasks follow it.
  const groups: TimelineGroup[] = GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    rows: live
      .filter((t) => !t.parentId && t.status === g.id)
      .sort(byStart)
      .flatMap((t) => [row(t), ...(subtasksOf.get(t.id) ?? []).sort(byStart).map((s) => row(s, true))]),
  }));
  // A subtask whose main task is cancelled still shows, on its own.
  const orphans = live.filter((t) => t.parentId && !live.some((p) => p.id === t.parentId));
  if (orphans.length) groups.push({ id: "OTHER", label: "Other", rows: orphans.sort(byStart).map((t) => row(t)) });

  const markers = [
    ...(project.startDate ? [{ day: dayKey(project.startDate)!, label: "Start" }] : []),
    ...(project.endDate ? [{ day: dayKey(project.endDate)!, label: "Deadline" }] : []),
  ];

  return <Timeline groups={groups} markers={markers} emptyText="No tasks yet. Add one to see it here." openEndLabel="No due date" />;
}
