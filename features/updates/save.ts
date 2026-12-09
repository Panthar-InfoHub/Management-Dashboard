import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { UserError } from "@/lib/errors";
import { audit } from "@/lib/audit";
import type { AuthEmployee } from "@/lib/auth";
import { fromDateKey } from "@/features/attendance/calendar";
import { UPDATE_MAX_ISSUES, UPDATE_MAX_LENGTH, UPDATE_MAX_TASKS, canPostOn } from "@/features/updates/queries";

// Internal helper — NOT a Server Action. Used by saveDailyUpdateAction (the
// signed-in person) and POST /api/updates (API key, for the person named).

/**
 * Create or overwrite a person's update for a day they worked.
 * `taskIds` / `issueIds` replace the linked tasks / issues; leave one undefined
 * to keep its current links. Linked tasks and issues must be assigned to the
 * person (ones already linked stay allowed). Throws UserError with a message
 * safe to show.
 */
export async function saveDailyUpdate(input: {
  employee: Pick<AuthEmployee, "id" | "role" | "exemptAttendance">;
  dateKey: string;
  body: unknown;
  taskIds?: unknown;
  issueIds?: unknown;
  source: "app" | "api";
}) {
  const { employee, dateKey } = input;
  const eligible = await canPostOn(employee, dateKey);
  if (!eligible.ok) throw new UserError(eligible.reason);

  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body) throw new UserError("Write what you worked on.");
  if (body.length > UPDATE_MAX_LENGTH) throw new UserError(`Keep the update under ${UPDATE_MAX_LENGTH} characters.`);

  const taskIds = idList(input.taskIds, "taskIds", "task", UPDATE_MAX_TASKS);
  const issueIds = idList(input.issueIds, "issueIds", "issue", UPDATE_MAX_ISSUES);

  const date = fromDateKey(dateKey);
  const existing = await db.dailyUpdate.findUnique({
    where: { employeeId_date: { employeeId: employee.id, date } },
    select: { id: true, tasks: { select: { id: true } }, issues: { select: { id: true } } },
  });
  // Only what's newly linked is checked: something already linked stays allowed.
  const newTasks = taskIds?.filter((id) => !existing?.tasks.some((t) => t.id === id)) ?? [];
  const newIssues = issueIds?.filter((id) => !existing?.issues.some((i) => i.id === id)) ?? [];
  const assigned = { assignees: { some: { id: employee.id } } };
  const [okTasks, okIssues] = await Promise.all([
    newTasks.length ? db.task.count({ where: { id: { in: newTasks }, ...assigned } }) : 0,
    newIssues.length ? db.issue.count({ where: { id: { in: newIssues }, ...assigned } }) : 0,
  ]);
  if (okTasks !== newTasks.length) throw new UserError("Only tasks assigned to this person can be linked.");
  if (okIssues !== newIssues.length) throw new UserError("Only issues assigned to this person can be linked.");

  const tasks = taskIds?.map((id) => ({ id }));
  const issues = issueIds?.map((id) => ({ id }));
  const saved = await db.dailyUpdate.upsert({
    where: { employeeId_date: { employeeId: employee.id, date } },
    create: { employeeId: employee.id, date, body, ...(tasks && { tasks: { connect: tasks } }), ...(issues && { issues: { connect: issues } }) },
    update: { body, ...(tasks && { tasks: { set: tasks } }), ...(issues && { issues: { set: issues } }) },
    select: { id: true, updatedAt: true, tasks: { select: { id: true } }, issues: { select: { id: true } } },
  });

  audit({
    actorId: employee.id, entity: "DailyUpdate", entityId: saved.id, action: existing ? "update" : "create",
    changes: { date: dateKey, tasks: saved.tasks.length, issues: saved.issues.length, source: input.source },
  });
  // Attendance pages show whether each worked day has an update.
  for (const path of ["/updates", "/attendance", "/attendance/today", "/attendance/team"]) revalidatePath(path);
  return { id: saved.id, created: !existing, updatedAt: saved.updatedAt, taskIds: saved.tasks.map((t) => t.id), issueIds: saved.issues.map((i) => i.id) };
}

/** A de-duplicated list of ids, or undefined to leave the links as they are. */
function idList(value: unknown, field: string, noun: string, max: number) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) throw new UserError(`${field} must be a list of ${noun} IDs.`);
  const ids = [...new Set((value as string[]).map((id) => id.trim()).filter(Boolean))];
  if (ids.length > max) throw new UserError(`Link at most ${max} ${noun}s.`);
  return ids;
}
