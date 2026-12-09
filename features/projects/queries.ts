import { Prisma } from "@/lib/generated/prisma";
import { UserError } from "@/lib/errors";
import { computeProgress } from "@/features/projects/progress";
import { db } from "@/lib/db";
import { getCurrentEmployee, checkPermission } from "@/lib/auth";
import { activeGrantWhere, projectsWithPermission } from "@/features/access/permissions";

export async function getProjectsList() {
  // Admins and managers see all projects; others the ones they lead or are on.
  const projects = await db.project.findMany({
    where: await visibleProjectsWhere(),
    include: {
      team: { select: { id: true, name: true } },
      lead: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
      members: {
        include: { employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } }
      },
    },
    orderBy: { updatedAt: "desc" }
  });

  return withTaskCounts(projects);
}

/** Projects the signed-in person can see: all with project:update, else led/granted/member. */
async function visibleProjectsWhere() {
  const employee = await getCurrentEmployee();
  const managed = await projectsWithPermission(employee, ["project:update"]);
  if (!managed.OR) return {};
  return { OR: [...managed.OR, { members: { some: { employeeId: employee.id } } }] };
}

/** Adds task counts and progress: one grouped query for all the projects, not one per project. */
async function withTaskCounts<P extends { id: string }>(projects: P[]) {
  const now = new Date();
  const ids = projects.map((p) => p.id);
  const counts = ids.length
    ? await db.$queryRaw<{ projectId: string; total: number; done: number; open: number; overdue: number }[]>`
        SELECT t."projectId",
          COUNT(*) FILTER (WHERE t.status <> 'CANCELLED')::int AS total,
          COUNT(*) FILTER (WHERE t.status = 'DONE')::int AS done,
          COUNT(*) FILTER (WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING'))::int AS open,
          COUNT(*) FILTER (WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING') AND t."dueDate" < ${now})::int AS overdue
        FROM "Task" t WHERE t."projectId" IN (${Prisma.join(ids)}) GROUP BY t."projectId"`
    : [];
  const byId = new Map(counts.map((c) => [c.projectId, c]));

  return projects.map((p) => {
    const c = byId.get(p.id);
    const totalTasks = Number(c?.total ?? 0);
    const completedTasks = Number(c?.done ?? 0);
    return {
      ...p,
      totalTasks,
      completedTasks,
      openTasks: Number(c?.open ?? 0),
      overdueTasks: Number(c?.overdue ?? 0),
      computedProgress: computeProgress(completedTasks, totalTasks),
    };
  });
}

/**
 * Projects still in flight, with only what a timeline draws (no member lists):
 * the dashboard's timeline. Same visibility as the Projects page.
 */
export async function getTimelineProjects() {
  const projects = await db.project.findMany({
    where: { status: { in: ["ACTIVE", "PLANNING", "PAUSED"] }, ...(await visibleProjectsWhere()) },
    select: {
      id: true, name: true, key: true, status: true, startDate: true, endDate: true, createdAt: true,
      team: { select: { id: true, name: true } },
      lead: { select: { firstName: true, lastName: true } },
    },
  });
  return withTaskCounts(projects);
}

export async function getProjectById(projectId: string) {
  const employee = await getCurrentEmployee();

  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      team: true,
      lead: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
      members: { 
        include: { employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, role: true } } } 
      },
      tasks: {
        include: {
          assignees: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
          owner: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        },
        orderBy: { updatedAt: "desc" }
      },
      delegatedPerms: {
        where: activeGrantWhere(),
        select: { id: true, employeeId: true, permission: true, grantedBy: true }
      },
      timelineRequests: {
        where: { kind: "TIMELINE_EDIT", status: "PENDING" },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          employeeId: true,
          requestedStartDate: true,
          requestedEndDate: true,
          reason: true,
          createdAt: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      },
    }
  });

  if (!project) return null;

  // Verify access
  if (project.leadId !== employee.id && !(await checkPermission("project:update", project.id))) {
    const isMember = project.members.some(m => m.employeeId === employee.id);
    if (!isMember) {
      throw new UserError("FORBIDDEN: Requires higher permission level");
    }
  }

  const totalTasks = project.tasks.length;
  const completedTasks = project.tasks.filter((t) => t.status === "DONE").length;
  const computedProgress = computeProgress(completedTasks, totalTasks);

  return {
    ...project,
    computedProgress
  };
}

export type ProjectDetail = NonNullable<Awaited<ReturnType<typeof getProjectById>>>;
export type ProjectMemberRow = ProjectDetail["members"][number];
export type ProjectTaskRow = ProjectDetail["tasks"][number];

const indiaDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** How many tasks per section the at-a-glance modal lists. */
const GLANCE_LIMIT = 4;

/**
 * One project at a glance, for the timeline modal: counts, deadline, and its
 * most urgent open tasks (overdue, then due in the next 7 days). Loaded only
 * when the modal opens. Same visibility as the project page.
 */
export async function getProjectGlance(projectId: string) {
  const where = await visibleProjectsWhere();
  const project = await db.project.findFirst({
    where: { id: projectId, ...where },
    select: {
      id: true, name: true, key: true, status: true, endDate: true,
      lead: { select: { firstName: true, lastName: true } },
      team: { select: { name: true } },
    },
  });
  if (!project) throw new UserError("You can't see this project.");

  const now = new Date();
  const weekEnd = new Date(now.getTime() + 7 * 86_400_000);
  const open = { projectId, status: { in: ["TODO", "IN_PROGRESS", "REVIEW", "TESTING"] as ("TODO" | "IN_PROGRESS" | "REVIEW" | "TESTING")[] } };
  const taskSelect = { id: true, title: true, number: true, dueDate: true, owner: { select: { firstName: true } } } as const;
  const [[counts], overdue, dueSoon] = await Promise.all([
    withTaskCounts([{ id: projectId }]),
    db.task.findMany({ where: { ...open, dueDate: { lt: now } }, select: taskSelect, orderBy: { dueDate: "asc" }, take: GLANCE_LIMIT }),
    db.task.findMany({ where: { ...open, dueDate: { gte: now, lte: weekEnd } }, select: taskSelect, orderBy: { dueDate: "asc" }, take: GLANCE_LIMIT }),
  ]);
  const present = (t: (typeof overdue)[number]) => ({
    id: t.id,
    title: t.title,
    code: project.key && t.number ? `${project.key}-${t.number}` : null,
    due: t.dueDate ? t.dueDate.toISOString() : null,
    owner: t.owner?.firstName ?? null,
  });
  return {
    id: project.id,
    name: project.name,
    key: project.key,
    status: project.status,
    endDate: project.endDate ? project.endDate.toISOString() : null,
    // Calendar days in India from today to the deadline (negative: past it).
    daysLeft: project.endDate ? Math.round((Date.parse(indiaDay(project.endDate)) - Date.parse(indiaDay(now))) / 86_400_000) : null,
    lead: project.lead ? `${project.lead.firstName} ${project.lead.lastName}`.trim() : null,
    team: project.team?.name ?? null,
    total: counts.totalTasks,
    done: counts.completedTasks,
    open: counts.openTasks,
    overdueCount: counts.overdueTasks,
    progress: counts.computedProgress,
    overdue: overdue.map(present),
    dueSoon: dueSoon.map(present),
  };
}

export type ProjectGlance = Awaited<ReturnType<typeof getProjectGlance>>;
