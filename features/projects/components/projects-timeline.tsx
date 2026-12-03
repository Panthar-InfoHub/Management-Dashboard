"use client";

// Every project on one timeline, grouped by team: start to deadline, with how
// much is done. "Behind" means less done than the time already used.


import { ProjectGlance } from "@/features/projects/components/project-glance";
import { Timeline, dayKey, type TimelineGroup, type TimelineRow, type TimelineTone } from "@/features/projects/components/timeline";

/** What a project row needs: the Projects page list and the dashboard query both fit. */
type Project = {
  id: string; name: string; key: string | null; status: string;
  startDate: Date | string | null; endDate: Date | string | null; createdAt: Date | string;
  team: { id: string; name: string } | null;
  lead: { firstName: string; lastName: string } | null;
  computedProgress: number; totalTasks: number; openTasks: number; overdueTasks: number;
};

const STATUS_LABEL: Record<string, string> = { ACTIVE: "Active", PLANNING: "Planning", PAUSED: "Paused", COMPLETED: "Completed", ARCHIVED: "Archived" };
/** How far progress may trail the time used before a project counts as behind. */
const BEHIND_BY = 15;

export function ProjectsTimeline({ projects }: { projects: Project[] }) {
  const today = dayKey(new Date())!;

  const row = (p: Project): TimelineRow => {
    const start = dayKey(p.startDate ?? p.createdAt);
    const end = dayKey(p.endDate);
    const finished = ["COMPLETED", "ARCHIVED"].includes(p.status) || (p.totalTasks > 0 && p.openTasks === 0);
    const late = !finished && !!end && end < today;
    // Share of the planned time already used, against share of tasks done.
    const used = start && end && end > start
      ? Math.min(100, Math.max(0, ((Date.parse(today) - Date.parse(start)) / (Date.parse(end) - Date.parse(start))) * 100))
      : 0;
    const behind = !finished && !late && p.status === "ACTIVE" && p.computedProgress + BEHIND_BY < used;
    const tone: TimelineTone = finished ? "done" : late ? "late" : behind ? "warn" : p.status === "ACTIVE" ? "active" : "todo";
    const status = STATUS_LABEL[p.status] ?? p.status;
    return {
      id: p.id,
      href: `/projects/${p.id}`,
      title: p.name,
      code: p.key,
      start,
      end,
      tone,
      // Overdue tasks are the most useful thing to see at a glance, so they go in the label.
      statusLabel: [late ? "Past deadline" : behind ? "Behind" : null, status, !finished && p.overdueTasks ? `${p.overdueTasks} overdue` : null].filter(Boolean).join(" · "),
      who: p.lead ? `${p.lead.firstName} ${p.lead.lastName}`.trim() : null,
      progress: p.computedProgress,
    };
  };

  // Teams A–Z, projects in each by start date; projects without a team last.
  const byTeam = new Map<string, { label: string; rows: TimelineRow[] }>();
  for (const p of projects) {
    const id = p.team?.id ?? "none";
    if (!byTeam.has(id)) byTeam.set(id, { label: p.team?.name ?? "No Team", rows: [] });
    byTeam.get(id)!.rows.push(row(p));
  }
  const groups: TimelineGroup[] = [...byTeam.entries()]
    .sort(([a, x], [b, y]) => (a === "none" ? 1 : b === "none" ? -1 : x.label.localeCompare(y.label)))
    .map(([id, g]) => ({ id, label: g.label, rows: g.rows.sort((r1, r2) => (r1.start ?? "").localeCompare(r2.start ?? "")) }));

  return <Timeline groups={groups} emptyText="No projects to show." doneLabel="completed" openEndLabel="No deadline" peek={(r) => <ProjectGlance projectId={r.id} />} />;
}
