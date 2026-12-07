// Weekly report data: every number comes straight from the database. The AI
// summary (features/reports/ai.ts) only writes prose on top of these facts.
// Internal helper — NOT a Server Action. Callers check access (Super Admin).
import { db } from "@/lib/db";
import { fromDateKey, startOfDayAt, todayKey, COMPANY_TZ } from "@/features/attendance/calendar";
import { taskKey } from "@/features/tasks/keys";

const OPEN_TASK = ["TODO", "IN_PROGRESS", "REVIEW", "TESTING"] as const;
const OPEN_ISSUE = ["OPEN", "IN_PROGRESS", "TESTING"] as const;
const WORKED = new Set(["PRESENT", "LATE", "HALF_DAY", "WFH"]);
const DAY = 86_400_000;

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Monday ("YYYY-MM-DD") of the week holding `key`. */
export function weekStartOf(key: string) {
  const dow = new Date(`${key}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(key, -((dow + 6) % 7));
}

/** The last `count` weeks, newest first; the first is the current, unfinished week. */
export function recentWeeks(count = 8, now = new Date()) {
  const current = weekStartOf(todayKey(COMPANY_TZ, now));
  return Array.from({ length: count }, (_, i) => {
    const start = addDays(current, -7 * i);
    return { start, end: addDays(start, 6), current: i === 0 };
  });
}

export function weekLabel(start: string) {
  const end = addDays(start, 6);
  const f = (k: string, withYear: boolean) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${f(start, false)} – ${f(end, true)}`;
}

export type PersonRow = {
  id: string;
  name: string;
  designation: string | null;
  teams: string[];
  tasksDone: number;
  tasksCreated: number;
  openTasks: number;
  overdueTasks: number;
  issuesClosed: number;
  issuesReported: number;
  openIssues: number;
  updates: number;
  daysWorked: number;
  lateDays: number;
  leaveDays: number;
  hours: number;
  doneTitles: string[];
  closedIssueTitles: string[];
  updateTexts: { date: string; body: string }[];
};

export type WeeklyReport = Awaited<ReturnType<typeof getWeeklyReport>>;

export async function getWeeklyReport(weekStart: string, now = new Date()) {
  fromDateKey(weekStart); // validates the key
  const startKey = weekStartOf(weekStart);
  const endKey = addDays(startKey, 7); // exclusive
  const start = startOfDayAt(startKey);
  const end = startOfDayAt(endKey);
  const prevStart = startOfDayAt(addDays(startKey, -7));
  const dateRange = { gte: fromDateKey(startKey), lt: fromDateKey(endKey) };
  // Open and overdue counts are as of now: the database keeps current state, not history.
  const today = todayKey(COMPANY_TZ, now);

  const [people, done, prevDone, created, openTasks, closedIssues, reportedIssues, openIssues, updates, attendance, projectsDone] = await Promise.all([
    db.employee.findMany({
      where: { status: "ACTIVE", role: { not: "SUPER_ADMIN" } },
      select: { id: true, firstName: true, lastName: true, designation: true, teamMemberships: { select: { team: { select: { name: true } } } } },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    db.task.findMany({
      where: { status: "DONE", completedAt: { gte: start, lt: end } },
      select: { id: true, title: true, number: true, projectId: true, project: { select: { key: true, name: true } }, assignees: { select: { id: true } } },
    }),
    db.task.count({ where: { status: "DONE", completedAt: { gte: prevStart, lt: start } } }),
    db.task.groupBy({ by: ["creatorId"], where: { createdAt: { gte: start, lt: end } }, _count: { _all: true } }),
    db.task.findMany({
      where: { status: { in: [...OPEN_TASK] } },
      select: { dueDate: true, assignees: { select: { id: true } } },
    }),
    db.issue.findMany({
      where: { status: "CLOSED", closedAt: { gte: start, lt: end } },
      select: { title: true, assignees: { select: { id: true } } },
    }),
    db.issue.groupBy({ by: ["reporterId"], where: { createdAt: { gte: start, lt: end } }, _count: { _all: true } }),
    db.issue.findMany({ where: { status: { in: [...OPEN_ISSUE] } }, select: { assignees: { select: { id: true } } } }),
    db.dailyUpdate.findMany({ where: { date: dateRange }, select: { employeeId: true, date: true, body: true }, orderBy: { date: "asc" } }),
    db.attendance.findMany({ where: { date: dateRange }, select: { employeeId: true, status: true, isLate: true, workMinutes: true } }),
    db.task.groupBy({ by: ["projectId"], where: { status: "DONE", completedAt: { gte: start, lt: end } }, _count: { _all: true } }),
  ]);

  const rows = new Map<string, PersonRow>(
    people.map((p) => [p.id, {
      id: p.id,
      name: `${p.firstName} ${p.lastName}`.replace(/\s+/g, " ").trim(),
      designation: p.designation,
      teams: p.teamMemberships.map((m) => m.team.name),
      tasksDone: 0, tasksCreated: 0, openTasks: 0, overdueTasks: 0,
      issuesClosed: 0, issuesReported: 0, openIssues: 0,
      updates: 0, daysWorked: 0, lateDays: 0, leaveDays: 0, hours: 0,
      doneTitles: [], closedIssueTitles: [], updateTexts: [],
    }]),
  );

  for (const t of done) {
    const label = `${taskKey(t) ?? ""} ${t.title}`.trim();
    for (const a of t.assignees) {
      const r = rows.get(a.id);
      if (r) { r.tasksDone++; r.doneTitles.push(label); }
    }
  }
  for (const c of created) { const r = rows.get(c.creatorId); if (r) r.tasksCreated = c._count._all; }
  let overdueTotal = 0;
  for (const t of openTasks) {
    const overdue = !!t.dueDate && todayKey(COMPANY_TZ, t.dueDate) < today;
    if (overdue) overdueTotal++;
    for (const a of t.assignees) {
      const r = rows.get(a.id);
      if (!r) continue;
      r.openTasks++;
      if (overdue) r.overdueTasks++;
    }
  }
  for (const i of closedIssues) for (const a of i.assignees) { const r = rows.get(a.id); if (r) { r.issuesClosed++; r.closedIssueTitles.push(i.title); } }
  for (const c of reportedIssues) { const r = rows.get(c.reporterId); if (r) r.issuesReported = c._count._all; }
  for (const i of openIssues) for (const a of i.assignees) { const r = rows.get(a.id); if (r) r.openIssues++; }
  for (const u of updates) {
    const r = rows.get(u.employeeId);
    if (r) { r.updates++; r.updateTexts.push({ date: u.date.toISOString().slice(0, 10), body: u.body }); }
  }
  for (const a of attendance) {
    const r = rows.get(a.employeeId);
    if (!r) continue;
    if (WORKED.has(a.status)) r.daysWorked += a.status === "HALF_DAY" ? 0.5 : 1;
    if (a.isLate) r.lateDays++;
    if (a.status === "ON_LEAVE") r.leaveDays++;
    r.hours += (a.workMinutes ?? 0) / 60;
  }

  const projectIds = projectsDone.map((p) => p.projectId).filter((id): id is string => !!id);
  const projectNames = new Map(
    (await db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]),
  );
  const projects = projectsDone
    .map((p) => ({ name: p.projectId ? projectNames.get(p.projectId) ?? "Unknown project" : "General", done: p._count._all }))
    .sort((a, b) => b.done - a.done);

  const list = [...rows.values()].map((r) => ({ ...r, hours: Math.round(r.hours * 10) / 10 }));
  list.sort((a, b) => b.tasksDone + b.issuesClosed - (a.tasksDone + a.issuesClosed) || a.name.localeCompare(b.name));

  return {
    weekStart: startKey,
    label: weekLabel(startKey),
    partial: end > now,
    totals: {
      tasksDone: done.length,
      tasksDonePrev: prevDone,
      tasksCreated: created.reduce((s, c) => s + c._count._all, 0),
      openTasks: openTasks.length,
      overdueTasks: overdueTotal,
      issuesClosed: closedIssues.length,
      issuesReported: reportedIssues.reduce((s, c) => s + c._count._all, 0),
      openIssues: openIssues.length,
      updates: updates.length,
      people: list.length,
    },
    projects,
    people: list,
  };
}
