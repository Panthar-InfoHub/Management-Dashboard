"use server";
import { UserError } from "@/lib/errors";

import { db } from "@/lib/db";
import { getCurrentEmployee, checkPermission } from "@/lib/auth";
import { COMPANY_TZ, endOfDayAt, startOfDayAt, todayKey } from "@/features/attendance/calendar";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { assertAssignable, canAddTaskTo } from "@/features/tasks/assignees";
import { audit, diffFields } from "@/lib/audit";
import type { TaskStatus, TaskPriority, Prisma } from "@/lib/generated/prisma";
import { DONE_NOTE_MIN, GENERAL_TASK_KEY } from "@/features/tasks/keys";
import { emailTaskAssigned, emailTasksOwned } from "@/lib/email/notify";

// ─── Validation Helpers ───

// The board's five steps. Cancelled is set with cancelTaskAction, not by moving.
const VALID_STATUSES: TaskStatus[] = ["TODO", "IN_PROGRESS", "REVIEW", "TESTING", "DONE"];
const VALID_PRIORITIES: TaskPriority[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function assertValidStatus(value: unknown): asserts value is TaskStatus {
  if (!VALID_STATUSES.includes(value as TaskStatus)) {
    throw new UserError(`Invalid task status: ${String(value)}`);
  }
}

function assertValidPriority(value: unknown): asserts value is TaskPriority {
  if (!VALID_PRIORITIES.includes(value as TaskPriority)) {
    throw new UserError(`Invalid task priority: ${String(value)}`);
  }
}

function uniqueIds(ids: string[] | undefined): string[] {
  return [...new Set((ids ?? []).filter(Boolean))];
}

/**
 * One Owner, any number of assignees. The Owner is always an assignee; without
 * one picked, the first assignee owns the task.
 */
function ownerAndAssignees(ownerId: string | null | undefined, assigneeIds: string[]) {
  const owner = ownerId || assigneeIds[0] || null;
  const ids = owner && !assigneeIds.includes(owner) ? [owner, ...assigneeIds] : assigneeIds;
  return { ownerId: owner, assigneeIds: ids };
}

/** The next number in a project ("JNV-24"); safe when two tasks are created at once. */
async function nextTaskNumber(tx: Prisma.TransactionClient, projectId: string | null) {
  if (!projectId) {
    // General tasks share one counter: GEN-1, GEN-2…
    const seq = await tx.taskSequence.upsert({ where: { key: GENERAL_TASK_KEY }, create: { key: GENERAL_TASK_KEY, last: 1 }, update: { last: { increment: 1 } } });
    return seq.last;
  }
  const p = await tx.project.update({ where: { id: projectId }, data: { taskCounter: { increment: 1 } }, select: { taskCounter: true } });
  return p.taskCounter;
}

type Db = Prisma.TransactionClient | typeof db;

/**
 * Create a task with its number and assignees in one transaction: all of it
 * is saved, or none of it. The number comes from an atomic increment inside
 * the transaction, so two tasks never share one. Assignees go in with one
 * statement rather than a nested `connect`, which Prisma runs as extra
 * statements of its own.
 */
async function insertTask(data: Omit<Prisma.TaskUncheckedCreateInput, "number">, assigneeIds: string[]) {
  return db.$transaction(async (tx) => {
    const number = await nextTaskNumber(tx, data.projectId ?? null);
    const task = await tx.task.create({ data: { ...data, number }, select: { id: true, title: true, projectId: true, parentId: true } });
    if (assigneeIds.length > 0) await replaceAssignees(tx, task.id, assigneeIds);
    return task;
  });
}

/**
 * Make `assigneeIds` exactly the task's assignees, in one statement (a nested
 * `set` is several). Implicit many-to-many table: A = Employee id, B = Task id.
 */
async function replaceAssignees(client: Db, taskId: string, assigneeIds: string[]) {
  await client.$executeRaw`
    WITH removed AS (DELETE FROM "_TaskAssignees" WHERE "B" = ${taskId} AND NOT ("A" = ANY(${assigneeIds}::text[])))
    INSERT INTO "_TaskAssignees" ("A", "B") SELECT unnest(${assigneeIds}::text[]), ${taskId} ON CONFLICT DO NOTHING`;
}

function assertDoneNote(note: string | null | undefined): string {
  const text = note?.trim() ?? "";
  if (text.length < DONE_NOTE_MIN) throw new UserError(`Add a note of at least ${DONE_NOTE_MIN} characters on what was done.`);
  return text;
}

/** A picked day, "YYYY-MM-DD". The server turns it into a moment in India's calendar, so every path stores days the same way. */
export type DayKey = string;

function dayKeyOrNull(value: DayKey | undefined | null): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new UserError("Invalid date.");
  return value;
}
/** Start date: 00:00 that day in India. */
const dayStart = (value: DayKey | undefined | null) => { const k = dayKeyOrNull(value); return k ? startOfDayAt(k) : null; };
/** Due date: 23:59:59.999 that day in India, so it's overdue only once the day is over. */
const dayEnd = (value: DayKey | undefined | null) => { const k = dayKeyOrNull(value); return k ? endOfDayAt(k) : null; };
const storedDayKey = (d: Date | null | undefined) => (d ? todayKey(COMPANY_TZ, d) : null);

/** Refresh every page that shows this task: board, detail, parent, project, dashboard. */
function revalidateTaskViews(task: { id: string; projectId: string | null; parentId?: string | null }) {
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${task.id}`);
  if (task.parentId) revalidatePath(`/tasks/${task.parentId}`);
  revalidatePath("/projects");
  if (task.projectId) revalidatePath(`/projects/${task.projectId}`);
  revalidatePath("/");
}

const taskAccessInclude = {
  project: { select: { members: { select: { employeeId: true } } } },
  assignees: { select: { id: true } },
} as const;

type TaskWithAccess = {
  creatorId: string;
  assignees: { id: string }[];
  project: { members: { employeeId: string }[] } | null;
};

function isInvolved(task: TaskWithAccess, employeeId: string) {
  return (
    task.creatorId === employeeId ||
    task.assignees.some((a) => a.id === employeeId) ||
    (task.project?.members.some((m) => m.employeeId === employeeId) ?? false)
  );
}

type Actor = { id: string; firstName: string; lastName: string };

async function notifyAssigned(taskId: string, title: string, recipientIds: string[], actor: Actor, heading = "Task Assigned") {
  const recipients = [...new Set(recipientIds)].filter((id) => id !== actor.id);
  if (recipients.length === 0) return;
  emailTaskAssigned(taskId, recipients, `${actor.firstName} ${actor.lastName}`, heading === "You Own a Task" ? "owner" : "assigned");
  // After the response, like audit and email: the person saving doesn't wait for it.
  after(async () => {
    try {
      await db.notification.createMany({
        data: recipients.map((recipientId) => ({
          recipientId,
          type: "TASK_ASSIGNED",
          title: heading,
          message: `You were assigned to: ${title}`,
          actionUrl: `/tasks/${taskId}`,
        })),
      });
    } catch (err) {
      console.error("[notify] task assignment failed", err);
    }
  });
}

// ─── Actions ───

export async function createTaskAction(data: {
  title: string;
  description?: string;
  /** null: a General task (GEN-n), not in any project. */
  projectId: string | null;
  assigneeIds?: string[];
  ownerId?: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  startDate?: DayKey;
  dueDate?: DayKey;
  /** Allow people outside the project (leads and admins only). */
  outside?: boolean;
}) {
  if (!data.title?.trim()) throw new UserError("Task title is required.");
  assertValidPriority(data.priority);

  // Anyone can add a General task; a project task needs task:create there
  // (admins, project and team leads, a grant) or membership of the project.
  const projectId = data.projectId?.trim() || null;
  const startDate = dayStart(data.startDate);
  const dueDate = dayEnd(data.dueDate);
  if (startDate && dueDate && dueDate < startDate) throw new UserError("The due date is before the start date.");
  const { ownerId, assigneeIds } = ownerAndAssignees(data.ownerId, uniqueIds(data.assigneeIds));
  const employee = await getCurrentEmployee();

  // The checks and the board position don't depend on each other: one round
  // of queries. The project check's message wins over the assignee check's.
  const [canAdd, assignError, firstTask] = await Promise.all([
    projectId ? canAddTaskTo(projectId) : true,
    assertAssignable(projectId, assigneeIds, [], { outside: data.outside }).then(() => null, (err: unknown) => err),
    // New tasks go to the top of To Do
    db.task.findFirst({ where: { projectId, status: "TODO" }, orderBy: { order: "asc" }, select: { order: true } }),
  ]);
  if (!canAdd) throw new UserError("You can't add tasks to this project. Ask its lead to add you as a member.");
  if (assignError) throw assignError;

  const task = await insertTask({
    title: data.title.trim(),
    description: data.description?.trim() || null,
    projectId,
    creatorId: employee.id,
    status: "TODO",
    priority: data.priority,
    order: firstTask ? firstTask.order - 1000 : 1000,
    startDate,
    dueDate,
    ownerId,
  }, assigneeIds);

  await notifyAssigned(task.id, task.title, assigneeIds, employee, "New Task Assigned");
  audit({ actorId: employee.id, entity: "Task", entityId: task.id, action: "create", changes: { title: task.title, projectId: task.projectId, ownerId, assigneeIds } });

  revalidateTaskViews(task);
  // Straight to the new task: its page comes back in this same response.
  redirect(`/tasks/${task.id}`);
}

export async function updateTaskAction(taskId: string, data: {
  title: string;
  /** null moves it to General; undefined keeps the project. */
  projectId?: string | null;
  description?: string;
  assigneeIds?: string[];
  ownerId?: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  startDate?: DayKey;
  dueDate?: DayKey;
  outside?: boolean;
}) {
  if (!data.title?.trim()) throw new UserError("Task title is required.");
  assertValidPriority(data.priority);

  const employee = await getCurrentEmployee();
  const existingTask = await db.task.findUnique({
    where: { id: taskId },
    include: taskAccessInclude,
  });
  if (!existingTask) throw new UserError("Task not found");

  const [hasGlobalPerm, canEditTimeline] = await Promise.all([
    checkPermission("task:update", existingTask.projectId ?? undefined),
    checkPermission("timeline:edit"),
  ]);
  if (!hasGlobalPerm && existingTask.creatorId !== employee.id) {
    throw new UserError("You do not have permission to edit this task's details.");
  }

  if (!existingTask.parentId && !canEditTimeline) {
    const startChanged = (dayKeyOrNull(data.startDate) ?? null) !== storedDayKey(existingTask.startDate);
    const dueChanged = (dayKeyOrNull(data.dueDate) ?? null) !== storedDayKey(existingTask.dueDate);
    if (startChanged || dueChanged) {
      throw new UserError("You don't have permission to edit a task timeline. Request a timeline edit instead.");
    }
  }

  const projectId = data.projectId === undefined ? existingTask.projectId : data.projectId || null;
  if (projectId !== existingTask.projectId) {
    // Moving into a project: the same rule as adding a task there (or task:update). Anyone may move a task to General.
    if (projectId && !(await canAddTaskTo(projectId)) && !(await checkPermission("task:update", projectId))) {
      throw new UserError("You can't move tasks into that project. Ask its lead to add you as a member.");
    }
    if (existingTask.parentId) throw new UserError("Subtasks stay in their parent's project. Move the parent task instead.");
  }

  const { ownerId, assigneeIds } = ownerAndAssignees(data.ownerId, uniqueIds(data.assigneeIds));
  const sameProject = projectId === existingTask.projectId;
  await assertAssignable(projectId, assigneeIds, sameProject ? existingTask.assignees.map(a => a.id) : [], { outside: data.outside });

  const next = {
    title: data.title.trim(),
    description: data.description,
    projectId,
    priority: data.priority,
    startDate: dayStart(data.startDate),
    dueDate: dayEnd(data.dueDate),
    ownerId,
  };
  if (next.startDate && next.dueDate && next.dueDate < next.startDate) throw new UserError("The due date is before the start date.");

  // One transaction: the fields, a new number when it moves to another
  // project, and the assignees (written only when they changed).
  const previousIds = existingTask.assignees.map(a => a.id);
  const assigneesChanged = [...previousIds].sort().join() !== [...assigneeIds].sort().join();
  const updatedTask = await db.$transaction(async (tx) => {
    const number = sameProject ? undefined : await nextTaskNumber(tx, projectId);
    const task = await tx.task.update({
      where: { id: taskId },
      data: { ...next, ...(number !== undefined && { number }) },
      select: { id: true, title: true, projectId: true, parentId: true },
    });
    if (assigneesChanged) await replaceAssignees(tx, taskId, assigneeIds);
    return task;
  });

  await notifyAssigned(taskId, updatedTask.title, assigneeIds.filter(id => !previousIds.includes(id)), employee);
  audit({
    actorId: employee.id, entity: "Task", entityId: taskId, action: "update",
    changes: { ...(diffFields(existingTask, next) as object), ...(assigneesChanged ? { assigneeIds: [previousIds, assigneeIds] } : {}) },
  });

  revalidateTaskViews(updatedTask);
  if (!sameProject) revalidatePath(`/projects/${existingTask.projectId}`);
  // Back to the task: its page comes back in this same response.
  redirect(`/tasks/${updatedTask.id}`);
}

/** Move a task on the board. Moving to Done needs `doneNote`: what was done. */
export async function updateTaskStatusAction(taskId: string, newStatus: string, newOrder?: number, doneNote?: string) {
  assertValidStatus(newStatus);
  if (newOrder !== undefined && (typeof newOrder !== "number" || isNaN(newOrder))) {
    throw new UserError("Invalid task order value");
  }

  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: taskAccessInclude,
  });
  if (!task) throw new UserError("Task not found");

  const hasGlobalPerm = await checkPermission("task:update", task.projectId ?? undefined);
  if (!hasGlobalPerm && !isInvolved(task, employee.id)) {
    throw new UserError("You do not have permission for this action.");
  }
  if (task.status === "ON_HOLD") throw new UserError("This task is on hold. Resume it before changing its status.");

  const becomingDone = newStatus === "DONE" && task.status !== "DONE";
  const note = becomingDone ? assertDoneNote(doneNote) : undefined;
  if (becomingDone) {
    const openSubtasks = await db.task.count({ where: { parentId: taskId, status: { notIn: ["DONE", "CANCELLED"] } } });
    if (openSubtasks > 0) {
      throw new UserError(`${openSubtasks} subtask${openSubtasks === 1 ? " is" : "s are"} still open. Finish or cancel ${openSubtasks === 1 ? "it" : "them"} first.`);
    }
  }

  const updatedTask = await db.task.update({
    where: { id: taskId },
    data: {
      status: newStatus,
      ...(newOrder !== undefined ? { order: newOrder } : {}),
      // Keep the original completion time and note when a Done task is only reordered.
      completedAt: newStatus === "DONE" ? (task.status === "DONE" ? task.completedAt : new Date()) : null,
      completionNote: newStatus === "DONE" ? (becomingDone ? note : undefined) : null,
      cancelledAt: null,
      cancelReason: null,
    },
    include: { blocking: { select: { id: true } } }
  });

  // Auto-unblock dependent tasks if this task is now DONE
  if (newStatus === "DONE" && updatedTask.blocking.length > 0) {
    await db.task.updateMany({
      where: { id: { in: updatedTask.blocking.map((t) => t.id) } },
      data: { blockedById: null }
    });
  }

  if (task.status !== newStatus) {
    // Reopening keeps the old note in the history.
    audit({
      actorId: employee.id, entity: "Task", entityId: taskId, action: "status",
      changes: { status: [task.status, newStatus], ...(note ? { doneNote: note } : {}), ...(task.status === "DONE" && task.completionNote ? { previousDoneNote: task.completionNote } : {}) },
    });
  }

  revalidateTaskViews(updatedTask);
  return { success: true, task: { ...updatedTask, blocking: undefined } };
}

export async function updateTaskPriorityAction(taskId: string, newPriority: string) {
  assertValidPriority(newPriority);

  const employee = await getCurrentEmployee();
  const existingTask = await db.task.findUnique({
    where: { id: taskId },
    include: taskAccessInclude,
  });
  if (!existingTask) throw new UserError("Task not found");

  const hasGlobalPerm = await checkPermission("task:update", existingTask.projectId ?? undefined);
  if (!hasGlobalPerm && !isInvolved(existingTask, employee.id)) {
    throw new UserError("You do not have permission for this action.");
  }

  const task = await db.task.update({
    where: { id: taskId },
    data: { priority: newPriority }
  });

  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "update", changes: { priority: [existingTask.priority, newPriority] } });
  revalidateTaskViews(task);
  return { success: true, task };
}

export async function setTaskBlockerAction(taskId: string, blockerTaskId: string | null) {
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({
    where: { id: taskId },
    include: taskAccessInclude,
  });
  if (!task) throw new UserError("Task not found");

  const hasGlobalPerm = await checkPermission("task:update", task.projectId ?? undefined);
  if (!hasGlobalPerm && !isInvolved(task, employee.id)) {
    throw new UserError("You do not have permission for this action.");
  }

  if (blockerTaskId) {
    if (blockerTaskId === taskId) throw new UserError("A task can't block itself.");
    const blocker = await db.task.findUnique({ where: { id: blockerTaskId }, select: { projectId: true, blockedById: true } });
    if (!blocker || blocker.projectId !== task.projectId) throw new UserError("The blocker must be a task in the same project.");
    // Follow the blocker's own chain: if it leads back here, the tasks would wait on each other forever.
    let next = blocker.blockedById;
    for (let hops = 0; next && hops < 50; hops++) {
      if (next === taskId) throw new UserError("That would make a loop: the chosen task already waits on this one. Remove one of the blockers first.");
      next = (await db.task.findUnique({ where: { id: next }, select: { blockedById: true } }))?.blockedById ?? null;
    }
  }

  const updatedTask = await db.task.update({
    where: { id: taskId },
    data: { blockedById: blockerTaskId }
  });

  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "blocker", changes: { blockedById: [task.blockedById, blockerTaskId] } });
  revalidateTaskViews(updatedTask);
  return { success: true, task: updatedTask };
}

export async function createSubtaskAction(parentId: string, data: {
  title: string;
  description?: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  assigneeIds?: string[];
  /** @deprecated use assigneeIds */
  assigneeId?: string;
  dueDate?: DayKey | null;
  outside?: boolean;
}) {
  if (!data.title?.trim()) throw new UserError("Subtask title is required.");
  assertValidPriority(data.priority);

  const employee = await getCurrentEmployee();
  const parentTask = await db.task.findUnique({
    where: { id: parentId },
    include: taskAccessInclude,
  });
  if (!parentTask) throw new UserError("Parent task not found");
  if (parentTask.parentId) throw new UserError("Subtasks can't have their own subtasks. Add it to the main task instead.");
  if (parentTask.status === "DONE" || parentTask.status === "CANCELLED") throw new UserError("This task is closed. Reopen it to add subtasks.");

  const { ownerId, assigneeIds } = ownerAndAssignees(null, uniqueIds(data.assigneeIds ?? (data.assigneeId ? [data.assigneeId] : [])));
  const hasGlobalPerm = await checkPermission("task:create", parentTask.projectId ?? undefined);
  if (!hasGlobalPerm) {
    if (!isInvolved(parentTask, employee.id)) throw new UserError("You do not have permission for this action.");
    // Without task:create, you can only assign the subtask to yourself.
    if (assigneeIds.some(id => id !== employee.id)) {
      throw new UserError("You can only assign this subtask to yourself.");
    }
  }
  await assertAssignable(parentTask.projectId, assigneeIds, [], { outside: data.outside });

  const dueDate = dayEnd(data.dueDate);
  if (dueDate && parentTask.dueDate && dueDate > parentTask.dueDate) {
    throw new UserError(`A subtask can't be due after its parent (${parentTask.dueDate.toISOString().slice(0, 10)}).`);
  }

  const subtask = await insertTask({
    title: data.title.trim(),
    description: data.description?.trim() || null,
    projectId: parentTask.projectId,
    parentId,
    creatorId: employee.id,
    status: "TODO",
    priority: data.priority,
    dueDate,
    ownerId,
  }, assigneeIds);

  await notifyAssigned(subtask.id, subtask.title, assigneeIds, employee);
  audit({ actorId: employee.id, entity: "Task", entityId: subtask.id, action: "create", changes: { title: subtask.title, parentId, assigneeIds } });

  revalidateTaskViews(subtask);
  return { success: true, subtask };
}

/** Replace a task's assignees. Only people on the project (or its team) can be added. */
export async function setTaskAssigneesAction(taskId: string, assigneeIdsInput: string[], opts: { outside?: boolean } = {}) {
  const employee = await getCurrentEmployee();
  const existingTask = await db.task.findUnique({
    where: { id: taskId },
    include: taskAccessInclude,
  });
  if (!existingTask) throw new UserError("Task not found");

  const canAssign =
    (await checkPermission("task:assign", existingTask.projectId ?? undefined)) ||
    (await checkPermission("task:update", existingTask.projectId ?? undefined)) ||
    existingTask.creatorId === employee.id;
  if (!canAssign) throw new UserError("You do not have permission to assign this task.");

  const assigneeIds = uniqueIds(assigneeIdsInput);
  const previousIds = existingTask.assignees.map(a => a.id);
  await assertAssignable(existingTask.projectId, assigneeIds, previousIds, opts);
  // The Owner stays while still assigned; otherwise the first assignee takes over.
  const ownerId = existingTask.ownerId && assigneeIds.includes(existingTask.ownerId) ? existingTask.ownerId : assigneeIds[0] ?? null;

  const task = await db.$transaction(async (tx) => {
    await replaceAssignees(tx, taskId, assigneeIds);
    return tx.task.update({ where: { id: taskId }, data: { ownerId } });
  });

  await notifyAssigned(task.id, task.title, assigneeIds.filter(id => !previousIds.includes(id)), employee);
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "assign", changes: { assigneeIds: [previousIds, assigneeIds] } });

  revalidateTaskViews(task);
  return { success: true, task };
}

/** Make one assignee (or anyone assignable) the Owner; they're added as an assignee. */
export async function setTaskOwnerAction(taskId: string, ownerId: string) {
  await changeTaskOwner(taskId, ownerId, true);
  return { success: true };
}

/**
 * Change the Owner. `notify: false` skips the notification so bulk edit can
 * send one summary instead of one per task. Returns whether the Owner changed.
 */
async function changeTaskOwner(taskId: string, ownerId: string, notify: boolean) {
  const employee = await getCurrentEmployee();
  const existingTask = await db.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
  if (!existingTask) throw new UserError("Task not found");

  const canAssign =
    (await checkPermission("task:assign", existingTask.projectId ?? undefined)) ||
    (await checkPermission("task:update", existingTask.projectId ?? undefined)) ||
    existingTask.creatorId === employee.id;
  if (!canAssign) throw new UserError("You do not have permission to change this task's owner.");

  const previousIds = existingTask.assignees.map(a => a.id);
  await assertAssignable(existingTask.projectId, [ownerId], previousIds);

  const task = await db.task.update({
    where: { id: taskId },
    data: { ownerId, assignees: previousIds.includes(ownerId) ? undefined : { connect: { id: ownerId } } },
  });
  const changed = ownerId !== existingTask.ownerId;
  if (notify) await notifyAssigned(task.id, task.title, changed ? [ownerId] : [], employee, "You Own a Task");
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "owner", changes: { ownerId: [existingTask.ownerId, ownerId] } });
  revalidateTaskViews(task);
  return changed;
}

/** Take a task off the board with a reason; open subtasks are cancelled with it. */
export async function cancelTaskAction(taskId: string, reason: string) {
  const text = reason?.trim() ?? "";
  if (text.length < 3) throw new UserError("Say why the task is cancelled.");
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
  if (!task) throw new UserError("Task not found");
  if (task.status === "CANCELLED") return { success: true };
  const allowed = (await checkPermission("task:update", task.projectId ?? undefined)) || task.creatorId === employee.id || task.ownerId === employee.id;
  if (!allowed) throw new UserError("Only the task's owner, its creator or a project lead can cancel it.");

  const now = new Date();
  await db.$transaction([
    db.task.update({ where: { id: taskId }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: text, completedAt: null, holdReason: null, heldAt: null, statusBeforeHold: null } }),
    db.task.updateMany({ where: { parentId: taskId, status: { notIn: ["DONE", "CANCELLED"] } }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: text, holdReason: null, heldAt: null, statusBeforeHold: null } }),
    // Nothing waits on a cancelled task.
    db.task.updateMany({ where: { blockedById: taskId }, data: { blockedById: null } }),
  ]);
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "cancel", changes: { status: [task.status, "CANCELLED"], reason: text } });
  revalidateTaskViews(task);
  return { success: true };
}

/** Put a task on hold with a reason. Open subtasks are held with it. A held task is never overdue. */
export async function holdTaskAction(taskId: string, reason: string) {
  const text = reason?.trim() ?? "";
  if (text.length < 3) throw new UserError("Say why the task is on hold.");
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
  if (!task) throw new UserError("Task not found");
  if (!(await checkPermission("task:update", task.projectId ?? undefined))) throw new UserError("You need permission to update tasks to put one on hold.");
  if (task.status === "ON_HOLD") return { success: true };
  if (task.status === "DONE" || task.status === "CANCELLED") throw new UserError("Only open tasks can be put on hold.");

  const now = new Date();
  await db.$transaction([
    db.task.update({ where: { id: taskId }, data: { statusBeforeHold: task.status, status: "ON_HOLD", holdReason: text, heldAt: now } }),
    // Each subtask remembers its own status; ones already held, done or cancelled are left alone.
    db.$executeRaw`UPDATE "Task" SET "statusBeforeHold" = "status", "status" = 'ON_HOLD', "holdReason" = ${text}, "heldAt" = ${now}
      WHERE "parentId" = ${taskId} AND "status"::text NOT IN ('DONE', 'CANCELLED', 'ON_HOLD')`,
  ]);
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "hold", changes: { status: [task.status, "ON_HOLD"], reason: text } });
  revalidateTaskViews(task);
  return { success: true };
}

/** Take a task off hold: back to the status it had, nothing else changes (dates included). */
export async function resumeTaskAction(taskId: string) {
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
  if (!task) throw new UserError("Task not found");
  if (!(await checkPermission("task:update", task.projectId ?? undefined))) throw new UserError("You need permission to update tasks to resume one.");
  if (task.status !== "ON_HOLD") return { success: true };
  if (task.parentId) {
    const parent = await db.task.findUnique({ where: { id: task.parentId }, select: { status: true } });
    if (parent?.status === "ON_HOLD") throw new UserError("The main task is on hold. Resume it first.");
  }

  const back = task.statusBeforeHold && task.statusBeforeHold !== "ON_HOLD" ? task.statusBeforeHold : "TODO";
  await db.$transaction([
    db.task.update({ where: { id: taskId }, data: { status: back, holdReason: null, heldAt: null, statusBeforeHold: null } }),
    // Only subtasks held together with this task; one held on its own earlier stays held.
    ...(task.heldAt ? [db.$executeRaw`UPDATE "Task" SET "status" = COALESCE("statusBeforeHold", 'TODO'::"TaskStatus"), "holdReason" = NULL, "heldAt" = NULL, "statusBeforeHold" = NULL
      WHERE "parentId" = ${taskId} AND "status"::text = 'ON_HOLD' AND "heldAt" = ${task.heldAt}`] : []),
  ]);
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "resume", changes: { status: ["ON_HOLD", back], reason: task.holdReason } });
  revalidateTaskViews(task);
  return { success: true };
}

/** Bring a cancelled task back to To Do. */
export async function restoreTaskAction(taskId: string) {
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({ where: { id: taskId }, include: taskAccessInclude });
  if (!task) throw new UserError("Task not found");
  if (task.status !== "CANCELLED") return { success: true };
  const allowed = (await checkPermission("task:update", task.projectId ?? undefined)) || task.creatorId === employee.id || task.ownerId === employee.id;
  if (!allowed) throw new UserError("Only the task's owner, its creator or a project lead can restore it.");
  if (task.parentId) {
    const parent = await db.task.findUnique({ where: { id: task.parentId }, select: { status: true } });
    if (parent && (parent.status === "CANCELLED" || parent.status === "DONE")) throw new UserError("Restore or reopen the main task first.");
  }

  await db.task.update({ where: { id: taskId }, data: { status: "TODO", cancelledAt: null, cancelReason: null } });
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "restore", changes: { status: ["CANCELLED", "TODO"], reason: task.cancelReason } });
  revalidateTaskViews(task);
  return { success: true };
}

export async function deleteTaskAction(taskId: string) {
  const existingTask = await db.task.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, projectId: true, parentId: true, creatorId: true },
  });
  if (!existingTask) throw new UserError("Task not found");

  // Admins, project/team leads and grant holders; a General task's creator too.
  const me = await getCurrentEmployee();
  const allowed = (await checkPermission("task:delete", existingTask.projectId ?? undefined)) || (!existingTask.projectId && existingTask.creatorId === me.id);
  if (!allowed) throw new UserError("You do not have permission to delete this task.");
  const employee = me;
  await db.task.delete({ where: { id: taskId } });

  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "delete", changes: { title: existingTask.title, projectId: existingTask.projectId } });
  revalidateTaskViews(existingTask);
  return { success: true };
}

export async function rebalanceColumnTasksAction(orderedTaskIds: string[]) {
  if (!orderedTaskIds || orderedTaskIds.length === 0) return { success: true };

  const tasks = await db.task.findMany({
    where: { id: { in: orderedTaskIds } },
    select: { projectId: true },
  });
  const projectIds = [...new Set(tasks.map((t) => t.projectId))];
  const hasGlobal = await checkPermission("task:update");
  if (!hasGlobal) {
    for (const pid of projectIds) {
      if (!pid || !(await checkPermission("task:update", pid))) {
        throw new UserError("You do not have permission for this action.");
      }
    }
  }

  await db.$transaction(
    orderedTaskIds.map((id, index) =>
      db.task.update({
        where: { id },
        data: { order: (index + 1) * 1000 }
      })
    )
  );

  revalidatePath("/tasks");
  return { success: true };
}

export type BulkTaskChange =
  | { kind: "status"; status: string; doneNote?: string }
  | { kind: "priority"; priority: string }
  | { kind: "owner"; ownerId: string }
  | { kind: "dueDate"; dueDate: string | null };

/**
 * Apply one change to many tasks. Each task is checked on its own, using the
 * same rules as the single-task actions; ones you can't change are skipped
 * and counted, so one locked task doesn't block the rest.
 */
/** How many tasks a bulk change works on at once. */
const BULK_CONCURRENCY = 8;

export async function bulkUpdateTasksAction(taskIds: string[], change: BulkTaskChange) {
  const ids = uniqueIds(taskIds).slice(0, 200);
  if (ids.length === 0) throw new UserError("Select at least one task.");
  if (change.kind === "status" && change.status === "DONE") assertDoneNote(change.doneNote);

  let updated = 0;
  const skipped: string[] = [];
  const newlyOwned: string[] = [];
  const applyOne = async (id: string) => {
    try {
      if (change.kind === "status") await updateTaskStatusAction(id, change.status, undefined, change.doneNote);
      else if (change.kind === "priority") await updateTaskPriorityAction(id, change.priority);
      else if (change.kind === "owner") { if (await changeTaskOwner(id, change.ownerId, false)) newlyOwned.push(id); }
      else await setTaskDueDateAction(id, change.dueDate);
      updated++;
    } catch (err) {
      skipped.push(err instanceof UserError ? err.message : "Couldn't be changed.");
    }
  };
  // Several at a time instead of one by one (each change is a few round trips).
  // Subtasks whose main task is also selected go first: a main task can only be
  // Done once its subtasks are.
  const parents = await db.task.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } });
  const selected = new Set(ids);
  const first = parents.filter((t) => t.parentId && selected.has(t.parentId)).map((t) => t.id);
  const firstSet = new Set(first);
  for (const group of [first, ids.filter((id) => !firstSet.has(id))]) {
    for (let i = 0; i < group.length; i += BULK_CONCURRENCY) {
      await Promise.all(group.slice(i, i + BULK_CONCURRENCY).map(applyOne));
    }
  }
  if (change.kind === "owner" && newlyOwned.length) await notifyOwnerOfMany(newlyOwned, change.ownerId);
  return { updated, skipped: skipped.length, firstReason: skipped[0] ?? null };
}

/** One notification and one email for many tasks given to the same Owner. */
async function notifyOwnerOfMany(taskIds: string[], ownerId: string) {
  const actor = await getCurrentEmployee();
  if (ownerId === actor.id) return;
  if (taskIds.length === 1) {
    const task = await db.task.findUnique({ where: { id: taskIds[0] }, select: { title: true } });
    if (task) await notifyAssigned(taskIds[0], task.title, [ownerId], actor, "You Own a Task");
    return;
  }
  await db.notification.create({
    data: {
      recipientId: ownerId,
      type: "TASK_ASSIGNED",
      title: "You Own Tasks",
      message: `${actor.firstName} ${actor.lastName} made you the owner of ${taskIds.length} tasks.`,
      actionUrl: "/tasks/my",
    },
  });
  emailTasksOwned(taskIds, ownerId, `${actor.firstName} ${actor.lastName}`);
}

/** Set or clear a task's due date ("YYYY-MM-DD" or null). */
export async function setTaskDueDateAction(taskId: string, dueDate: string | null) {
  const employee = await getCurrentEmployee();
  const task = await db.task.findUnique({ where: { id: taskId }, include: { ...taskAccessInclude, parent: { select: { dueDate: true } } } });
  if (!task) throw new UserError("Task not found");
  const [canUpdate, canEditTimeline] = await Promise.all([
    checkPermission("task:update", task.projectId ?? undefined),
    checkPermission("timeline:edit"),
  ]);
  const allowed = canUpdate || task.creatorId === employee.id;
  if (!allowed) throw new UserError("You do not have permission to change this task's due date.");
  // Main tasks require timeline:edit; subtasks can be managed directly up to the parent's due date.
  if (!task.parentId && !canEditTimeline) {
    throw new UserError("You don't have permission to edit a task timeline. Request a timeline edit instead.");
  }

  // End of that day in India, not in the server's UTC (which showed as the next day).
  const due = dayEnd(dueDate);
  if (due && task.startDate && due < task.startDate) throw new UserError("The due date is before the start date.");
  if (due && task.parent?.dueDate && due > task.parent.dueDate) throw new UserError("A subtask can't be due after its main task.");

  const updated = await db.task.update({ where: { id: taskId }, data: { dueDate: due } });
  audit({ actorId: employee.id, entity: "Task", entityId: taskId, action: "update", changes: { dueDate: [task.dueDate, due] } });
  revalidateTaskViews(updated);
  return { success: true };
}
