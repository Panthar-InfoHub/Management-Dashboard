"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentEmployee } from "@/lib/auth";
import { findEmployeesWithPermission, hasPermission } from "@/features/access/permissions";
import { COMPANY_TZ, fromDateKey, todayKey } from "@/features/attendance/calendar";
import { taskKey } from "@/features/tasks/keys";
import { audit } from "@/lib/audit";
import { UserError } from "@/lib/errors";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function cleanDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!DATE_KEY.test(value)) throw new UserError("Invalid date.");
  fromDateKey(value);
  return value;
}

const storedDayKey = (d: Date | null | undefined) => (d ? todayKey(COMPANY_TZ, d) : null);

function formatShort(key: string | null) {
  if (!key) return "not set";
  return fromDateKey(key).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export async function submitTimelineEditRequestAction(input: {
  targetType: "PROJECT" | "TASK";
  targetId: string;
  startDate: string | null;
  endDate: string | null;
  reason: string;
}) {
  const employee = await getCurrentEmployee();
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 3) throw new UserError("Add a short reason for the timeline change.");
  if (reason.length > 1000) throw new UserError("Keep the reason under 1000 characters.");

  const nextStart = cleanDateKey(input.startDate);
  const nextEnd = cleanDateKey(input.endDate);
  if (nextStart && nextEnd && nextEnd < nextStart) {
    throw new UserError(input.targetType === "PROJECT" ? "The deadline is before the start date." : "The due date is before the start date.");
  }

  let prevStart: string | null = null;
  let prevEnd: string | null = null;
  let targetLabel = "";
  let projectId: string | null = null;
  let taskId: string | null = null;

  if (input.targetType === "PROJECT") {
    const project = await db.project.findUnique({
      where: { id: input.targetId },
      select: { id: true, name: true, key: true, startDate: true, endDate: true, leadId: true },
    });
    if (!project) throw new UserError("Project not found.");
    const allowed = (await hasPermission(employee, "project:update", project.id)) || project.leadId === employee.id;
    if (!allowed) throw new UserError("You don't have permission to request timeline edits for this project.");

    prevStart = storedDayKey(project.startDate);
    prevEnd = storedDayKey(project.endDate);
    targetLabel = project.key ? `${project.key} · ${project.name}` : project.name;
    projectId = project.id;
  } else if (input.targetType === "TASK") {
    const task = await db.task.findUnique({
      where: { id: input.targetId },
      select: {
        id: true, title: true, number: true, projectId: true, parentId: true,
        startDate: true, dueDate: true, creatorId: true, ownerId: true,
        assignees: { select: { id: true } },
        project: { select: { key: true } },
      },
    });
    if (!task) throw new UserError("Task not found.");
    if (task.parentId) throw new UserError("Subtask timelines can be edited directly without approval.");

    const canUpdate = await hasPermission(employee, "task:update", task.projectId ?? undefined);
    const isInvolved =
      task.creatorId === employee.id ||
      task.ownerId === employee.id ||
      task.assignees.some((a) => a.id === employee.id);
    if (!canUpdate && !isInvolved) {
      throw new UserError("You don't have permission to request timeline edits for this task.");
    }

    prevStart = storedDayKey(task.startDate);
    prevEnd = storedDayKey(task.dueDate);
    const key = taskKey(task);
    targetLabel = key ? `${key} · ${task.title}` : task.title;
    taskId = task.id;
  } else {
    throw new UserError("Invalid timeline target.");
  }

  if (nextStart === prevStart && nextEnd === prevEnd) {
    throw new UserError("Change at least one date from the current timeline.");
  }

  const existingPending = await db.request.findFirst({
    where: {
      employeeId: employee.id,
      kind: "TIMELINE_EDIT",
      status: "PENDING",
      ...(projectId ? { projectId } : { taskId }),
    },
    select: { id: true },
  });
  if (existingPending) {
    throw new UserError("You already have a pending timeline edit request here. Cancel it first to submit a new one.");
  }

  const anchorKey = nextEnd ?? nextStart ?? prevEnd ?? prevStart ?? todayKey(COMPANY_TZ);
  const anchorDate = fromDateKey(anchorKey);

  const request = await db.request.create({
    data: {
      employeeId: employee.id,
      kind: "TIMELINE_EDIT",
      startDate: anchorDate,
      endDate: anchorDate,
      days: 0,
      reason,
      projectId,
      taskId,
      previousStartDate: prevStart ? fromDateKey(prevStart) : null,
      previousEndDate: prevEnd ? fromDateKey(prevEnd) : null,
      requestedStartDate: nextStart ? fromDateKey(nextStart) : null,
      requestedEndDate: nextEnd ? fromDateKey(nextEnd) : null,
    },
    select: { id: true },
  });

  const approvers = await findEmployeesWithPermission("timeline:approve", { excludeId: employee.id });
  if (approvers.length > 0) {
    const changes: string[] = [];
    if (nextStart !== prevStart) changes.push(`Start: ${formatShort(prevStart)} → ${formatShort(nextStart)}`);
    if (nextEnd !== prevEnd) changes.push(`${projectId ? "Deadline" : "Due"}: ${formatShort(prevEnd)} → ${formatShort(nextEnd)}`);
    await db.notification.createMany({
      data: approvers.map((recipientId) => ({
        recipientId,
        type: "REQUEST",
        title: "Timeline edit request",
        message: `${employee.firstName} ${employee.lastName} requested a timeline edit on ${targetLabel} (${changes.join(", ")}).`,
        actionUrl: "/approvals",
      })),
    });
  }

  audit({
    actorId: employee.id,
    entity: "Request",
    entityId: request.id,
    action: "create",
    changes: {
      kind: "TIMELINE_EDIT",
      targetType: input.targetType,
      targetId: input.targetId,
      requestReason: reason,
      previous: { startDate: prevStart, endDate: prevEnd },
      requested: { startDate: nextStart, endDate: nextEnd },
    },
  });

  revalidatePath("/approvals");
  revalidatePath("/");
  if (projectId) revalidatePath(`/projects/${projectId}`);
  if (taskId) {
    revalidatePath(`/tasks/${taskId}`);
    revalidatePath(`/tasks/${taskId}/edit`);
  }

  return { success: true, id: request.id };
}
