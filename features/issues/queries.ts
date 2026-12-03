// Issue trackers: who can see them and what the pages read. Every page is a
// few grouped queries; filtering and sorting happen in the browser (trackers
// are small), so switching views and filters is instant.
import { cache } from "react";
import { db } from "@/lib/db";
import { getCurrentEmployee, type AuthEmployee } from "@/lib/auth";
import { hasPermission, projectsWithPermission } from "@/features/access/permissions";
import type { Prisma } from "@/lib/generated/prisma";
import { isFinished } from "@/features/issues/rules";

const personSelect = { id: true, firstName: true, lastName: true, avatarUrl: true } as const;

/** Trackers this person can open: managers see all; others by the tracker's access rule or as a listed person. */
export async function trackerAccessWhere(me: AuthEmployee): Promise<Prisma.IssueTrackerWhereInput> {
  if (await hasPermission(me, "tracker:manage")) return {};
  const id = me.id;
  return {
    OR: [
      { createdById: id },
      { members: { some: { employeeId: id } } },
      { access: "PROJECT", project: { OR: [{ leadId: id }, { members: { some: { employeeId: id } } }, { team: { leadId: id } }] } },
      { access: "TEAM", team: { OR: [{ leadId: id }, { memberships: { some: { employeeId: id } } }] } },
    ],
  };
}

/** Who has access to a tracker (and so can be assigned its issues). */
export function trackerPeopleWhere(t: { id: string; access: string; createdById: string; projectId: string | null; teamId: string | null }): Prisma.EmployeeWhereInput {
  const or: Prisma.EmployeeWhereInput[] = [{ id: t.createdById }, { issueTrackerAccess: { some: { trackerId: t.id } } }];
  if (t.access === "PROJECT" && t.projectId) {
    or.push({ projectLead: { some: { id: t.projectId } } }, { projectMember: { some: { projectId: t.projectId } } }, { leadOfTeams: { some: { projects: { some: { id: t.projectId } } } } });
  }
  if (t.access === "TEAM" && t.teamId) {
    or.push({ leadOfTeams: { some: { id: t.teamId } } }, { teamMemberships: { some: { teamId: t.teamId } } });
  }
  return { status: "ACTIVE", OR: or };
}

/** May this person change a tracker's settings and access, or delete it? Its creator and tracker managers. */
export async function canManageTracker(me: AuthEmployee, tracker: { createdById: string }) {
  return tracker.createdById === me.id || (await hasPermission(me, "tracker:manage"));
}

/** What the New / Edit Tracker form offers this person. Null when they can't create any tracker. */
export const getTrackerFormOptions = cache(async () => {
  const me = await getCurrentEmployee();
  const [standalone, projectWhere] = await Promise.all([hasPermission(me, "tracker:create"), projectsWithPermission(me, ["tracker:create"])]);
  const [projects, teams, people] = await Promise.all([
    db.project.findMany({
      where: { status: { notIn: ["COMPLETED", "ARCHIVED"] }, ...projectWhere },
      select: { id: true, name: true, key: true },
      orderBy: { name: "asc" },
    }),
    db.team.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.employee.findMany({ where: { status: "ACTIVE" }, select: personSelect, orderBy: { firstName: "asc" } }),
  ]);
  return { canCreate: standalone || projects.length > 0, standalone, projects, teams, people };
});

export type TrackerFormOptions = Awaited<ReturnType<typeof getTrackerFormOptions>>;

/** The Issues page: every tracker this person can open, with open and critical counts. */
export async function getTrackers() {
  const me = await getCurrentEmployee();
  const trackers = await db.issueTracker.findMany({
    where: await trackerAccessWhere(me),
    select: {
      id: true, name: true, key: true, description: true, access: true, updatedAt: true,
      project: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  // One grouped query for every tracker's counts.
  const groups = trackers.length
    ? await db.issue.groupBy({ by: ["trackerId", "status", "severity"], where: { trackerId: { in: trackers.map((t) => t.id) } }, _count: true })
    : [];
  return trackers.map((t) => {
    const mine = groups.filter((g) => g.trackerId === t.id);
    const open = mine.filter((g) => !isFinished(g.status));
    return {
      ...t,
      total: mine.reduce((n, g) => n + g._count, 0),
      open: open.reduce((n, g) => n + g._count, 0),
      critical: open.filter((g) => g.severity === "CRITICAL").reduce((n, g) => n + g._count, 0),
    };
  });
}

/** One tracker and all its issues. Null when it doesn't exist or this person can't open it. */
export async function getTrackerPage(trackerId: string) {
  const me = await getCurrentEmployee();
  const tracker = await db.issueTracker.findFirst({
    where: { id: trackerId, ...(await trackerAccessWhere(me)) },
    select: {
      id: true, name: true, key: true, description: true, access: true, createdById: true, projectId: true, teamId: true,
      project: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
      members: { select: { employeeId: true } },
    },
  });
  if (!tracker) return null;

  const [issues, people, canManage] = await Promise.all([
    db.issue.findMany({
      where: { trackerId },
      select: {
        id: true, number: true, title: true, description: true, status: true, severity: true,
        resolutionNote: true, closedAt: true, createdAt: true, updatedAt: true,
        reporter: { select: personSelect },
        assignees: { select: personSelect },
      },
      orderBy: { number: "desc" },
    }),
    db.employee.findMany({ where: trackerPeopleWhere(tracker), select: personSelect, orderBy: { firstName: "asc" } }),
    canManageTracker(me, tracker),
  ]);
  // "Now" for issue ages ("3d"), read here rather than while drawing the page.
  return { tracker, issues, people, canManage, meId: me.id, nowMs: Date.now() };
}

export type TrackerPage = NonNullable<Awaited<ReturnType<typeof getTrackerPage>>>;
export type IssueRow = TrackerPage["issues"][number];
export type Person = TrackerPage["people"][number];
