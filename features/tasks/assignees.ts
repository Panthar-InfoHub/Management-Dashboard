import { UserError } from "@/lib/errors";
// Who may be assigned work on a project: its members, its lead, and the
// members and lead of the team that owns it. Deactivated employees are excluded.
// Internal helper for Server Actions and pages; it does no auth checks itself.
import { cache } from "react";
import { db } from "@/lib/db";
import { checkPermission, getCurrentEmployee } from "@/lib/auth";
import { hasPermission, projectsWithPermission } from "@/features/access/permissions";

const assignableSelect = { id: true, firstName: true, lastName: true, avatarUrl: true } as const;
export type AssignableEmployee = { id: string; firstName: string; lastName: string; avatarUrl: string | null };

/**
 * General tasks (no project): with task:assign anyone active can be assigned;
 * otherwise yourself and the people in teams you lead.
 */
export const getGeneralAssignable = cache(async (): Promise<AssignableEmployee[]> => {
  const me = await getCurrentEmployee();
  const active = { status: { not: "INACTIVE" as const } };
  const everyone = await hasPermission(me, "task:assign");
  const people = await db.employee.findMany({
    where: everyone
      ? active
      : { ...active, OR: [{ id: me.id }, { teamMemberships: { some: { team: { leadId: me.id } } } }] },
    select: assignableSelect,
    orderBy: { firstName: "asc" },
  });
  return people;
});

export const getAssignableEmployees = cache(async (projectId: string | null): Promise<AssignableEmployee[]> => {
  if (!projectId) return getGeneralAssignable();
  const active = { status: { not: "INACTIVE" as const } };
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      lead: { select: { ...assignableSelect, status: true } },
      members: { where: { employee: active }, select: { employee: { select: assignableSelect } } },
      team: {
        select: {
          lead: { select: { ...assignableSelect, status: true } },
          memberships: { where: { employee: active }, select: { employee: { select: assignableSelect } } },
        },
      },
    },
  });
  if (!project) return [];

  const byId = new Map<string, AssignableEmployee>();
  const add = (e: (AssignableEmployee & { status?: string }) | null | undefined) => {
    if (!e || e.status === "INACTIVE") return;
    byId.set(e.id, { id: e.id, firstName: e.firstName, lastName: e.lastName, avatarUrl: e.avatarUrl });
  };
  add(project.lead);
  project.members.forEach((m) => add(m.employee));
  add(project.team?.lead);
  project.team?.memberships.forEach((m) => add(m.employee));

  return [...byId.values()].sort((a, b) => a.firstName.localeCompare(b.firstName));
});

/**
 * May the signed-in person assign people from outside the project (or, for
 * General tasks, outside their own teams)? Admins, project and team leads,
 * and anyone given task:assign or task:update there.
 */
export const canAssignOutside = cache(async (projectId: string | null): Promise<boolean> => {
  const scope = projectId ?? undefined;
  return (await checkPermission("task:assign", scope)) || (await checkPermission("task:update", scope));
});

/** Every active person: the choice list once "outside the project" is on. */
export const getAllAssignable = cache(async (): Promise<AssignableEmployee[]> =>
  db.employee.findMany({ where: { status: { not: "INACTIVE" } }, select: assignableSelect, orderBy: { firstName: "asc" } })
);

// ─── Who may add tasks to a project, and assign others there ───
// Add a task: task:create there (admins, project and team leads, a grant) or
// being a member of the project. Assign other people: task:create, task:assign
// or task:update there. A member without those adds tasks for themselves only.

/** Powers that let someone run a project's tasks, not only their own. */
const MANAGE_TASKS = ["task:create", "task:assign", "task:update"] as const;

/** Prisma `where` for the projects someone can add tasks to; {} means all. */
export async function addableProjectsWhere(me: { id: string; role: string }) {
  const managed = await projectsWithPermission(me, ["task:create"]);
  if (!managed.OR) return {}; // every project
  return { OR: [...managed.OR, { members: { some: { employeeId: me.id } } }] };
}

/** May the signed-in person add a task to this project? */
export async function canAddTaskTo(projectId: string): Promise<boolean> {
  const me = await getCurrentEmployee();
  if (await hasPermission(me, "task:create", projectId)) return true;
  return !!(await db.projectMember.findFirst({ where: { projectId, employeeId: me.id }, select: { employeeId: true } }));
}

/** May the signed-in person assign people other than themselves here? General tasks use their own pool. */
export const canAssignOthers = cache(async (projectId: string | null): Promise<boolean> => {
  if (!projectId) return true;
  const me = await getCurrentEmployee();
  for (const p of MANAGE_TASKS) if (await hasPermission(me, p, projectId)) return true;
  return false;
});

/**
 * Throw unless every id in `assigneeIds` can be assigned on the project.
 * With `outside`, anyone active can be assigned, if the caller may do that.
 * Ids in `alreadyAssigned` are allowed through, so editing a task never fails
 * because someone assigned earlier has since left the project.
 */
export async function assertAssignable(projectId: string | null, assigneeIds: string[], alreadyAssigned: string[] = [], opts: { outside?: boolean } = {}) {
  const newIds = assigneeIds.filter((id) => !alreadyAssigned.includes(id));
  if (newIds.length === 0) return;

  if (projectId && !(await canAssignOthers(projectId))) {
    const me = await getCurrentEmployee();
    if (newIds.some((id) => id !== me.id)) {
      throw new UserError("On this project you can only assign yourself. Ask the project lead to assign other people.");
    }
  }

  if (opts.outside && !(await canAssignOutside(projectId))) {
    throw new UserError("You can't assign people from outside this project. Ask its lead or an admin.");
  }
  const pool = opts.outside ? await getAllAssignable() : await getAssignableEmployees(projectId);
  const allowed = new Set(pool.map((e) => e.id));
  const rejected = newIds.filter((id) => !allowed.has(id));
  if (rejected.length > 0) {
    const people = await db.employee.findMany({ where: { id: { in: rejected } }, select: { firstName: true, lastName: true } });
    const names = people.map((p) => `${p.firstName} ${p.lastName}`).join(", ") || "Some people";
    throw new UserError(projectId
      ? `${names} can't be assigned. Only members of this project or its team can be assigned. Add them to the project first.`
      : `${names} can't be assigned to a General task by you. You can assign yourself and people in teams you lead.`);
  }
}

/** For task forms: each project's assignable employee ids, in one query. */
export async function getAssignableIdsByProject(projectIds: string[]): Promise<Record<string, string[]>> {
  if (projectIds.length === 0) return {};
  const active = { status: { not: "INACTIVE" as const } };
  const projects = await db.project.findMany({
    where: { id: { in: projectIds } },
    select: {
      id: true,
      leadId: true,
      members: { where: { employee: active }, select: { employeeId: true } },
      team: { select: { leadId: true, memberships: { where: { employee: active }, select: { employeeId: true } } } },
    },
  });
  return Object.fromEntries(
    projects.map((p) => [
      p.id,
      [...new Set([
        p.leadId,
        ...p.members.map((m) => m.employeeId),
        ...(p.team ? [p.team.leadId, ...p.team.memberships.map((m) => m.employeeId)] : []),
      ])],
    ])
  );
}

/**
 * Everything the New and Edit task forms need, by one set of rules:
 * the projects you can add to (plus `keep`, the task's own project when
 * editing), who can be assigned on each, and where only you can be.
 */
/** The ids among `ids` that match a projectsWithPermission() filter ({} = all of them). */
async function projectIdsWhere(ids: string[], where: Awaited<ReturnType<typeof projectsWithPermission>>): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  if (!where.OR) return new Set(ids);
  if (where.OR.length === 0) return new Set();
  const rows = await db.project.findMany({ where: { id: { in: ids }, OR: where.OR }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

export async function getTaskFormOptions(keep?: { id: string; name: string } | null) {
  const me = await getCurrentEmployee();
  const [projects, employees] = await Promise.all([
    db.project.findMany({
      where: { status: { not: "COMPLETED" }, ...(await addableProjectsWhere(me)) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.employee.findMany({
      where: { status: "ACTIVE" },
      select: assignableSelect,
      orderBy: { firstName: "asc" },
    }),
  ]);
  // Editing keeps the task's own project in the list, even if completed.
  if (keep && !projects.some((p) => p.id === keep.id)) projects.unshift(keep);

  const ids = projects.map((p) => p.id);
  // Which of these projects this person can run (assign others) or reach outside of.
  // One query per question for all projects, not a permission check per project.
  const [assignableByProject, general, manageable, outside, outsideGeneral] = await Promise.all([
    getAssignableIdsByProject(ids),
    getGeneralAssignable(),
    projectIdsWhere(ids, await projectsWithPermission(me, [...MANAGE_TASKS])),
    projectIdsWhere(ids, await projectsWithPermission(me, ["task:assign", "task:update"])),
    canAssignOutside(null),
  ]);
  assignableByProject.GENERAL = general.map((e) => e.id);
  const outsideAllowed: Record<string, boolean> = { GENERAL: outsideGeneral };
  const selfOnly: Record<string, boolean> = {};
  for (const id of ids) {
    outsideAllowed[id] = outside.has(id);
    // A member who can't assign others: the list is just them.
    if (!manageable.has(id)) {
      selfOnly[id] = true;
      assignableByProject[id] = [me.id];
    }
  }
  return { projects, employees, assignableByProject, outsideAllowed, selfOnly, meId: me.id };
}
