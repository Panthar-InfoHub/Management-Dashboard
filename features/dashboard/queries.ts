// Dashboard data. Every block is one or two aggregate queries (no per-row
// lookups), and the page loads independent blocks in parallel, each in its own
// Suspense boundary, so a slow block never holds up the rest.
import { cache } from "react";
import { db } from "@/lib/db";
import type { AuthEmployee } from "@/lib/auth";
import { Prisma } from "@/lib/generated/prisma";
import { hasPermission } from "@/features/access/permissions";
import { todayKey } from "@/features/attendance/calendar";
import { getApproverScope } from "@/features/leave/queries";
import { inAnyTeam } from "@/features/teams/membership";
import { trackerAccessWhere } from "@/features/issues/queries";
import { issueKey } from "@/features/issues/rules";

const TZ = "Asia/Kolkata";
const OPEN = ["TODO", "IN_PROGRESS", "REVIEW", "TESTING"] as const;

/** Org-wide view for admins and anyone who manages all projects; personal otherwise. */
export const isOrgView = cache((employee: AuthEmployee) => hasPermission(employee, "project:update"));

// Older due dates were saved as midnight; those count until the end of that day.
const dueEnd = Prisma.sql`(CASE WHEN t."dueDate"::time IN ('18:30:00'::time, '00:00:00'::time) THEN t."dueDate" + INTERVAL '1 day' ELSE t."dueDate" END)`;
const localDay = (col: Prisma.Sql) => Prisma.sql`DATE((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})`;

/** Who a task query covers: everything, or tasks you're assigned to. */
function taskScope(employee: AuthEmployee, org: boolean) {
  return org ? Prisma.sql`TRUE` : Prisma.sql`EXISTS (SELECT 1 FROM "_TaskAssignees" ta WHERE ta."B" = t.id AND ta."A" = ${employee.id})`;
}

export type Kpis = Awaited<ReturnType<typeof getKpis>>;

/** Headline numbers, in one round trip. */
export async function getKpis(employee: AuthEmployee) {
  const org = await isOrgView(employee);
  const scope = taskScope(employee, org);
  const now = new Date();
  const [row] = await db.$queryRaw<Record<string, bigint | number>[]>`
    WITH bounds AS (
      SELECT date_trunc('week', (now() AT TIME ZONE ${TZ})) AT TIME ZONE ${TZ} AT TIME ZONE 'UTC' AS week_start
    )
    SELECT
      (SELECT COUNT(*) FROM "Task" t WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING') AND ${scope}) AS "open",
      (SELECT COUNT(*) FROM "Task" t WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING') AND t."dueDate" IS NOT NULL AND ${dueEnd} < ${now} AND ${scope}) AS "overdue",
      (SELECT COUNT(*) FROM "Task" t WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING') AND t."dueDate" IS NOT NULL AND ${dueEnd} >= ${now} AND t."dueDate" <= ${now}::timestamp + INTERVAL '7 days' AND ${scope}) AS "dueSoon",
      (SELECT COUNT(*) FROM "Task" t WHERE t.status = 'REVIEW' AND ${scope}) AS "inReview",
      (SELECT COUNT(*) FROM "Task" t, bounds b WHERE t.status = 'DONE' AND t."completedAt" >= b.week_start AND ${scope}) AS "doneThisWeek",
      (SELECT COUNT(*) FROM "Task" t, bounds b WHERE t.status = 'DONE' AND t."completedAt" >= b.week_start - INTERVAL '7 days' AND t."completedAt" < b.week_start AND ${scope}) AS "doneLastWeek",
      (SELECT COUNT(*) FROM "Project" p WHERE p.status = 'ACTIVE' AND (${org} OR p."leadId" = ${employee.id} OR EXISTS (SELECT 1 FROM "ProjectMember" pm WHERE pm."projectId" = p.id AND pm."employeeId" = ${employee.id}))) AS "activeProjects",
      (SELECT COUNT(*) FROM "Employee" e WHERE e.status = 'ACTIVE' AND e.role <> 'SUPER_ADMIN' AND e."exemptAttendance" = false) AS "people"
  `;
  const n = (k: string) => Number(row?.[k] ?? 0);
  return {
    org,
    open: n("open"),
    overdue: n("overdue"),
    dueSoon: n("dueSoon"),
    inReview: n("inReview"),
    doneThisWeek: n("doneThisWeek"),
    doneLastWeek: n("doneLastWeek"),
    activeProjects: n("activeProjects"),
    people: n("people"),
  };
}

export type ThroughputPoint = { key: string; label: string; done: number; created: number };

/**
 * Completed vs created, per week for the last 12 weeks and per day for the
 * last 14 days (office time). Weekly is the default view: daily is mostly zeros
 * for a small team.
 */
export async function getThroughput(employee: AuthEmployee) {
  const org = await isOrgView(employee);
  const scope = taskScope(employee, org);
  const doneDay = localDay(Prisma.sql`t."completedAt"`);
  const createdDay = localDay(Prisma.sql`t."createdAt"`);
  const [weekly, daily] = await Promise.all([
    db.$queryRaw<{ day: Date; done: number; created: number }[]>`
      WITH weeks AS (
        SELECT generate_series(date_trunc('week', now() AT TIME ZONE ${TZ})::date - 77, date_trunc('week', now() AT TIME ZONE ${TZ})::date, INTERVAL '7 days')::date AS day
      )
      SELECT w.day,
        (SELECT COUNT(*)::int FROM "Task" t WHERE t.status = 'DONE' AND t."completedAt" IS NOT NULL AND ${doneDay} >= w.day AND ${doneDay} < w.day + 7 AND ${scope}) AS done,
        (SELECT COUNT(*)::int FROM "Task" t WHERE ${createdDay} >= w.day AND ${createdDay} < w.day + 7 AND ${scope}) AS created
      FROM weeks w ORDER BY w.day`,
    db.$queryRaw<{ day: Date; done: number; created: number }[]>`
      WITH days AS (
        SELECT generate_series(DATE(now() AT TIME ZONE ${TZ}) - 13, DATE(now() AT TIME ZONE ${TZ}), INTERVAL '1 day')::date AS day
      )
      SELECT d.day,
        (SELECT COUNT(*)::int FROM "Task" t WHERE t.status = 'DONE' AND t."completedAt" IS NOT NULL AND ${doneDay} = d.day AND ${scope}) AS done,
        (SELECT COUNT(*)::int FROM "Task" t WHERE ${createdDay} = d.day AND ${scope}) AS created
      FROM days d ORDER BY d.day`,
  ]);
  const shape = (rows: { day: Date; done: number; created: number }[], week: boolean): ThroughputPoint[] =>
    rows.map((r) => {
      const d = new Date(r.day);
      return {
        key: d.toISOString().slice(0, 10),
        label: week ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", timeZone: "UTC" }),
        done: Number(r.done),
        created: Number(r.created),
      };
    });
  return { weekly: shape(weekly, true), daily: shape(daily, false) };
}

/** Open work per workflow stage. */
export async function getStageBreakdown(employee: AuthEmployee) {
  const org = await isOrgView(employee);
  const groups = await db.task.groupBy({
    by: ["status"],
    where: { status: { in: [...OPEN] }, ...(org ? {} : { assignees: { some: { id: employee.id } } }) },
    _count: true,
  });
  return OPEN.map((s) => ({ status: s, count: groups.find((g) => g.status === s)?._count ?? 0 }));
}

/**
 * Per person (top 8), what they're carrying: open tasks they own (and how many
 * are overdue) plus open issues assigned to them, in trackers the viewer can
 * open. One query.
 */
export async function getWorkload(employee: AuthEmployee) {
  if (!(await isOrgView(employee))) return null;
  const now = new Date();
  const trackerIds = await visibleTrackerIds(employee);
  const rows = await db.$queryRaw<{ id: string; firstName: string; lastName: string; open: number; overdue: number; issues: number }[]>`
    WITH tasks AS (
      SELECT t."ownerId" AS id, COUNT(*)::int AS open,
        COUNT(*) FILTER (WHERE t."dueDate" IS NOT NULL AND ${dueEnd} < ${now})::int AS overdue
      FROM "Task" t
      WHERE t."ownerId" IS NOT NULL AND t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING')
      GROUP BY t."ownerId"
    ), issues AS (
      -- Implicit many-to-many table: A = Employee id, B = Issue id.
      SELECT ia."A" AS id, COUNT(*)::int AS issues
      FROM "_IssueAssignees" ia JOIN "Issue" i ON i.id = ia."B"
      WHERE i.status::text NOT IN ('CLOSED','WONT_FIX') AND i."trackerId" = ANY(${trackerIds}::text[])
      GROUP BY ia."A"
    )
    SELECT e.id, e."firstName", e."lastName",
      COALESCE(t.open, 0) AS open, COALESCE(t.overdue, 0) AS overdue, COALESCE(i.issues, 0) AS issues
    FROM "Employee" e
    LEFT JOIN tasks t ON t.id = e.id
    LEFT JOIN issues i ON i.id = e.id
    WHERE t.id IS NOT NULL OR i.id IS NOT NULL
    ORDER BY COALESCE(t.open, 0) + COALESCE(i.issues, 0) DESC, COALESCE(t.overdue, 0) DESC
    LIMIT 8
  `;
  return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), open: Number(r.open), overdue: Number(r.overdue), issues: Number(r.issues) }));
}

// ─── Issues ───

/** Trackers the viewer can open (issue counts never reach past these). */
const visibleTrackerIds = cache(async (employee: AuthEmployee) =>
  (await db.issueTracker.findMany({ where: await trackerAccessWhere(employee), select: { id: true } })).map((t) => t.id)
);

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

/**
 * Open issues: org view, everything in trackers you can open; otherwise the
 * ones assigned to you. Counts by severity, closed in the last 7 days, and the
 * most urgent few (Critical and High, oldest first). Null with no trackers.
 * Cached per request: the KPI strip and the Issues panel share it.
 */
export const getIssueSummary = cache(async (employee: AuthEmployee) => {
  const [org, trackerIds] = await Promise.all([isOrgView(employee), visibleTrackerIds(employee)]);
  if (trackerIds.length === 0) return null;
  const scope = { trackerId: { in: trackerIds }, ...(org ? {} : { assignees: { some: { id: employee.id } } }) };
  const open = { ...scope, status: { notIn: ["CLOSED" as const, "WONT_FIX" as const] } };
  const [groups, urgent, closedThisWeek] = await Promise.all([
    db.issue.groupBy({ by: ["severity"], where: open, _count: true }),
    db.issue.findMany({
      where: { ...open, severity: { in: ["CRITICAL", "HIGH"] } },
      orderBy: [{ severity: "asc" }, { createdAt: "asc" }],
      take: 5,
      select: { id: true, number: true, title: true, severity: true, status: true, trackerId: true, tracker: { select: { key: true, name: true } } },
    }),
    db.issue.count({ where: { ...scope, status: { in: ["CLOSED", "WONT_FIX"] }, closedAt: { gte: new Date(Date.now() - 7 * 86400000) } } }),
  ]);
  const bySeverity = SEVERITIES.map((severity) => ({ severity, count: groups.find((g) => g.severity === severity)?._count ?? 0 }));
  return {
    org,
    open: bySeverity.reduce((sum, s) => sum + s.count, 0),
    bySeverity,
    closedThisWeek,
    urgent: urgent.map((i) => ({
      id: i.id, key: issueKey(i.tracker.key, i.number), title: i.title, severity: i.severity, status: i.status,
      tracker: i.tracker.name, href: `/issues/${i.trackerId}?issue=${i.id}`,
    })),
  };
});
export type IssueSummary = NonNullable<Awaited<ReturnType<typeof getIssueSummary>>>;

/** Overdue and due-in-7-days tasks, most urgent first. */
export async function getAttentionTasks(employee: AuthEmployee) {
  const org = await isOrgView(employee);
  const weekEnd = new Date(Date.now() + 7 * 86400000);
  const tasks = await db.task.findMany({
    where: {
      status: { in: [...OPEN] },
      dueDate: { not: null, lte: weekEnd },
      ...(org ? {} : { assignees: { some: { id: employee.id } } }),
    },
    select: {
      id: true, title: true, priority: true, status: true, dueDate: true, number: true, projectId: true,
      project: { select: { id: true, name: true, key: true } },
      owner: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
    },
    orderBy: [{ dueDate: "asc" }, { priority: "desc" }],
    take: 8,
  });
  const today = todayKey(TZ);
  return tasks.map((t) => ({ ...t, overdue: !!t.dueDate && todayKey(TZ, t.dueDate) < today }));
}

/** Tasks finished in the last 7 days, newest first (yours, or everyone's in the org view). */
export async function getRecentlyDone(employee: AuthEmployee) {
  const org = await isOrgView(employee);
  return db.task.findMany({
    where: {
      status: "DONE",
      completedAt: { gte: new Date(Date.now() - 7 * 86400000) },
      ...(org ? {} : { assignees: { some: { id: employee.id } } }),
    },
    select: {
      id: true, title: true, number: true, projectId: true, completedAt: true,
      project: { select: { name: true, key: true } },
      owner: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
    },
    orderBy: { completedAt: "desc" },
    take: 8,
  });
}

/** Requests waiting for you to decide (null when you can't approve anyone). */
export async function getPendingApprovals(employee: AuthEmployee) {
  const scope = await getApproverScope(employee);
  if (!scope) return null;
  const leaveWho = scope.leave ? { id: { not: employee.id }, ...(scope.leave.all ? {} : inAnyTeam(scope.leave.teamIds)) } : null;
  const where = {
    status: "PENDING" as const,
    OR: [
      ...(leaveWho ? [{ kind: { not: "TIMELINE_EDIT" as const }, employee: leaveWho }] : []),
      ...(scope.timeline ? [{ kind: "TIMELINE_EDIT" as const, employeeId: { not: employee.id } }] : []),
    ],
  };
  const groups = await db.request.groupBy({ by: ["kind"], where, _count: true });
  const get = (k: string) => groups.find((g) => g.kind === k)?._count ?? 0;
  return {
    leave: get("LEAVE"),
    wfh: get("WFH"),
    fixes: get("ATTENDANCE_FIX"),
    lateArrivals: get("LATE_ARRIVAL"),
    timelineEdits: get("TIMELINE_EDIT"),
    hasLeaveScope: !!scope.leave,
    hasTimelineScope: scope.timeline,
    total: groups.reduce((s, g) => s + g._count, 0),
  };
}
