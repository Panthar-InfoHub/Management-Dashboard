// Weekly report raw material: what each person actually did this week, as
// text the AI can read (completion notes, resolution notes, daily updates,
// comments). The AI (features/reports/ai.ts) turns it into plain English.
// Internal helper — NOT a Server Action. Callers check access (Super Admin).
import { db } from "@/lib/db";
import { fromDateKey, startOfDayAt, todayKey, COMPANY_TZ } from "@/features/attendance/calendar";
import { taskKey } from "@/features/tasks/keys";

const ACTIVE_TASK = ["IN_PROGRESS", "REVIEW", "TESTING"] as const;
const OPEN_TASK = ["TODO", ...ACTIVE_TASK] as const;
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
    // Days of the week that have started (today counts): 1–7 for the current week.
    const daysIn = i === 0 ? Math.round((Date.parse(`${todayKey(COMPANY_TZ, now)}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) + 1 : 7;
    return { start, end: addDays(start, 6), current: i === 0, daysIn };
  });
}

/** "Mon 30 Nov" for a "YYYY-MM-DD" key. */
export function dayLabel(key: string) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function weekLabel(start: string) {
  const end = addDays(start, 6);
  const f = (k: string, withYear: boolean) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${f(start, false)} – ${f(end, true)}`;
}

export type PersonWeek = {
  id: string;
  name: string;
  role: string | null;
  teams: string[];
  done: { title: string; project: string; note: string | null }[];
  inProgress: { title: string; project: string; status: string }[];
  closedIssues: { title: string; note: string | null }[];
  updates: { date: string; body: string }[];
  comments: { task: string; body: string }[];
  overdue: number;
};

const activity = (p: PersonWeek) => p.done.length + p.closedIssues.length + p.updates.length + p.inProgress.length + p.comments.length;

/** Anything at all on record this week: finished, in progress, updates or comments. */
export const hasActivity = (p: PersonWeek) => activity(p) > 0;

export type WeeklyReport = Awaited<ReturnType<typeof getWeeklyReport>>;

export async function getWeeklyReport(weekStart: string, now = new Date()) {
  fromDateKey(weekStart); // validates the key
  const startKey = weekStartOf(weekStart);
  const endKey = addDays(startKey, 7); // exclusive
  const start = startOfDayAt(startKey);
  const end = startOfDayAt(endKey);
  const prevStart = startOfDayAt(addDays(startKey, -7));
  const today = todayKey(COMPANY_TZ, now);
  const project = (t: { project: { name: string } | null }) => t.project?.name ?? "General";
  const label = (t: { title: string; number: number | null; projectId: string | null; project: { key: string | null } | null }) =>
    `${taskKey(t) ?? ""} ${t.title}`.trim();

  const [people, done, prevDone, active, open, closedIssues, updates, comments] = await Promise.all([
    db.employee.findMany({
      where: { status: "ACTIVE", role: { not: "SUPER_ADMIN" } },
      select: { id: true, firstName: true, lastName: true, designation: true, teamMemberships: { select: { team: { select: { name: true } } } } },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    db.task.findMany({
      where: { status: "DONE", completedAt: { gte: start, lt: end } },
      select: { title: true, number: true, projectId: true, ownerId: true, completionNote: true, project: { select: { key: true, name: true } }, assignees: { select: { id: true } } },
      orderBy: { completedAt: "asc" },
    }),
    db.task.count({ where: { status: "DONE", completedAt: { gte: prevStart, lt: start } } }),
    // Touched this week and still moving: what people are in the middle of.
    db.task.findMany({
      where: { status: { in: [...ACTIVE_TASK] }, updatedAt: { gte: start, lt: end } },
      select: { title: true, number: true, projectId: true, status: true, project: { select: { key: true, name: true } }, assignees: { select: { id: true } } },
    }),
    db.task.findMany({ where: { status: { in: [...OPEN_TASK] }, dueDate: { not: null } }, select: { dueDate: true, assignees: { select: { id: true } } } }),
    db.issue.findMany({
      where: { status: "CLOSED", closedAt: { gte: start, lt: end } },
      select: { title: true, resolutionNote: true, assignees: { select: { id: true } } },
    }),
    db.dailyUpdate.findMany({
      where: { date: { gte: fromDateKey(startKey), lt: fromDateKey(endKey) } },
      select: { employeeId: true, date: true, body: true },
      orderBy: { date: "asc" },
    }),
    db.comment.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { authorId: true, content: true, task: { select: { title: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const rows = new Map<string, PersonWeek>(
    people.map((p) => [p.id, {
      id: p.id,
      name: `${p.firstName} ${p.lastName}`.replace(/\s+/g, " ").trim(),
      role: p.designation?.trim() || null,
      teams: p.teamMemberships.map((m) => m.team.name.trim()),
      done: [], inProgress: [], closedIssues: [], updates: [], comments: [], overdue: 0,
    }]),
  );
  const each = (ids: { id: string }[], fn: (r: PersonWeek) => void) => ids.forEach((a) => { const r = rows.get(a.id); if (r) fn(r); });

  for (const t of done) {
    const owners =
      t.ownerId && !t.assignees.some((a) => a.id === t.ownerId)
        ? [...t.assignees, { id: t.ownerId }]
        : t.assignees;
    each(owners, (r) => r.done.push({ title: label(t), project: project(t), note: t.completionNote }));
  }
  for (const t of active) each(t.assignees, (r) => r.inProgress.push({ title: label(t), project: project(t), status: t.status }));
  for (const t of open) if (todayKey(COMPANY_TZ, t.dueDate!) < today) each(t.assignees, (r) => r.overdue++);
  for (const i of closedIssues) each(i.assignees, (r) => r.closedIssues.push({ title: i.title, note: i.resolutionNote }));
  for (const u of updates) rows.get(u.employeeId)?.updates.push({ date: u.date.toISOString().slice(0, 10), body: u.body });
  for (const c of comments) rows.get(c.authorId)?.comments.push({ task: c.task.title, body: c.content });

  const list = [...rows.values()];
  list.sort((a, b) => b.done.length + b.closedIssues.length - (a.done.length + a.closedIssues.length) || activity(b) - activity(a) || a.name.localeCompare(b.name));

  return {
    weekStart: startKey,
    label: weekLabel(startKey),
    partial: end > now,
    totals: {
      tasksDone: done.length,
      tasksDonePrev: prevDone,
      issuesClosed: closedIssues.length,
      updates: updates.length,
      people: list.length,
    },
    people: list,
  };
}

export type WeekActivity = { tasksDone: number; issuesClosed: number; updates: number; people: number };

/** What was recorded in each of these weeks, for the week list. Three light queries, bucketed here. */
export async function getWeeksActivity(starts: string[]): Promise<Record<string, WeekActivity>> {
  if (starts.length === 0) return {};
  const sorted = [...starts].sort();
  const from = startOfDayAt(sorted[0]);
  const to = startOfDayAt(addDays(sorted.at(-1)!, 7));
  const [done, closed, updates] = await Promise.all([
    db.task.findMany({ where: { status: "DONE", completedAt: { gte: from, lt: to } }, select: { completedAt: true } }),
    db.issue.findMany({ where: { status: "CLOSED", closedAt: { gte: from, lt: to } }, select: { closedAt: true } }),
    db.dailyUpdate.findMany({
      where: { date: { gte: fromDateKey(sorted[0]), lt: fromDateKey(addDays(sorted.at(-1)!, 7)) } },
      select: { date: true, employeeId: true },
    }),
  ]);
  const out: Record<string, WeekActivity> = Object.fromEntries(starts.map((s) => [s, { tasksDone: 0, issuesClosed: 0, updates: 0, people: 0 }]));
  const weekOf = (d: Date) => out[weekStartOf(todayKey(COMPANY_TZ, d))];
  for (const t of done) { const w = weekOf(t.completedAt!); if (w) w.tasksDone++; }
  for (const i of closed) { const w = weekOf(i.closedAt!); if (w) w.issuesClosed++; }
  const people = new Map<string, Set<string>>();
  for (const u of updates) {
    // Daily-update dates are calendar days (UTC midnight), not instants.
    const start = weekStartOf(u.date.toISOString().slice(0, 10));
    const w = out[start];
    if (!w) continue;
    w.updates++;
    if (!people.has(start)) people.set(start, new Set());
    people.get(start)!.add(u.employeeId);
  }
  for (const [start, ids] of people) out[start].people = ids.size;
  return out;
}
