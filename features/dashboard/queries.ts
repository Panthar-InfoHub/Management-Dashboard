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
      (SELECT COUNT(*) FROM "Employee" e WHERE e.status = 'ACTIVE' AND e.role <> 'SUPER_ADMIN') AS "people"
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

/** Open and overdue tasks per Owner (top 8): who is carrying the work. */
export async function getWorkload(employee: AuthEmployee) {
  if (!(await isOrgView(employee))) return null;
  const now = new Date();
  const rows = await db.$queryRaw<{ id: string; firstName: string; lastName: string; open: number; overdue: number }[]>`
    SELECT e.id, e."firstName", e."lastName",
      COUNT(*)::int AS open,
      COUNT(*) FILTER (WHERE t."dueDate" IS NOT NULL AND ${dueEnd} < ${now})::int AS overdue
    FROM "Task" t JOIN "Employee" e ON e.id = t."ownerId"
    WHERE t.status::text IN ('TODO','IN_PROGRESS','REVIEW','TESTING')
    GROUP BY e.id ORDER BY open DESC, overdue DESC LIMIT 8
  `;
  return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), open: Number(r.open), overdue: Number(r.overdue) }));
}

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
  const who = { id: { not: employee.id }, ...(scope.all ? {} : inAnyTeam(scope.teamIds)) };
  const groups = await db.request.groupBy({ by: ["kind"], where: { status: "PENDING", employee: who }, _count: true });
  const get = (k: string) => groups.find((g) => g.kind === k)?._count ?? 0;
  return { leave: get("LEAVE"), wfh: get("WFH"), fixes: get("ATTENDANCE_FIX"), lateArrivals: get("LATE_ARRIVAL"), total: groups.reduce((s, g) => s + g._count, 0) };
}
