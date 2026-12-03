"use server";
// Issue trackers and issues. Every action checks the person can open the
// tracker first; settings, access and deleting a tracker need its creator or
// "Manage any issue tracker".

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentEmployee, type AuthEmployee } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { UserError } from "@/lib/errors";
import { Prisma } from "@/lib/generated/prisma";
import { hasPermission } from "@/features/access/permissions";
import { normaliseProjectKey, suggestProjectKey } from "@/features/tasks/keys";
import { canManageTracker, trackerAccessWhere, trackerPeopleWhere } from "@/features/issues/queries";
import {
  ISSUE_SEVERITIES, ISSUE_STATUSES, ISSUE_STATUS_LABELS, RESOLUTION_MIN, isFinished,
  type IssueSeverityValue, type IssueStatusValue, type TrackerAccessValue,
} from "@/features/issues/rules";

const refresh = (trackerId?: string) => {
  revalidatePath("/issues");
  if (trackerId) revalidatePath(`/issues/${trackerId}`);
};

const unique = (ids: string[] | undefined) => [...new Set((ids ?? []).filter(Boolean))];

/** The tracker, if this person can open it. */
async function openTracker(me: AuthEmployee, trackerId: string) {
  const tracker = await db.issueTracker.findFirst({
    where: { id: trackerId, ...(await trackerAccessWhere(me)) },
    select: { id: true, key: true, name: true, access: true, createdById: true, projectId: true, teamId: true },
  });
  if (!tracker) throw new UserError("Issue tracker not found, or you don't have access to it.");
  return tracker;
}

/** The issue and its tracker, if this person can open the tracker. */
async function openIssue(me: AuthEmployee, issueId: string) {
  const row = await db.issue.findUnique({
    where: { id: issueId },
    select: { id: true, trackerId: true, number: true, title: true, status: true, reporterId: true, assignees: { select: { id: true } } },
  });
  if (!row) throw new UserError("Issue not found.");
  const tracker = await openTracker(me, row.trackerId);
  const { assignees, ...rest } = row;
  return { issue: { ...rest, assigneeIds: assignees.map((a) => a.id) }, tracker };
}

/** Throw unless every id is someone with access to the tracker. */
async function assertAssignable(tracker: Parameters<typeof trackerPeopleWhere>[0], ids: string[]) {
  if (ids.length === 0) return;
  const ok = await db.employee.count({ where: { id: { in: ids }, ...trackerPeopleWhere(tracker) } });
  if (ok !== ids.length) throw new UserError("Only people with access to this tracker can be assigned. Add them under Tracker Settings first.");
}

/**
 * In-app notification for people newly assigned to an issue. Not the person
 * doing it: you don't need telling about your own change.
 */
async function notifyAssigned(me: AuthEmployee, issue: { id: string; number: number; title: string }, tracker: { id: string; key: string }, ids: string[]) {
  const recipients = ids.filter((id) => id !== me.id);
  if (recipients.length === 0) return;
  const key = `${tracker.key}-${issue.number}`;
  await db.notification.createMany({
    data: recipients.map((recipientId) => ({
      recipientId,
      type: "ISSUE_ASSIGNED",
      title: "Issue Assigned",
      message: `${me.firstName} ${me.lastName} assigned you ${key}: ${issue.title}`,
      actionUrl: `/issues/${tracker.id}?issue=${issue.id}`,
    })),
  });
}

// ─── Trackers ───

type TrackerInput = {
  name: string;
  key?: string;
  description?: string | null;
  /** Null: a standalone tracker. Only on create; a tracker's project doesn't change. */
  projectId?: string | null;
  access: TrackerAccessValue;
  teamId?: string | null;
  memberIds?: string[];
};

async function cleanTrackerInput(input: TrackerInput, projectId: string | null) {
  const name = input.name?.trim() ?? "";
  if (name.length < 2) throw new UserError("Give the tracker a name.");
  if (name.length > 80) throw new UserError("Keep the name under 80 characters.");
  if (!["PROJECT", "TEAM", "PEOPLE"].includes(input.access)) throw new UserError("Choose who can access it.");
  if (input.access === "PROJECT" && !projectId) throw new UserError("Only a tracker linked to a project can be open to the project's people.");
  const teamId = input.access === "TEAM" ? input.teamId || null : null;
  if (input.access === "TEAM" && !(teamId && (await db.team.count({ where: { id: teamId } })))) throw new UserError("Choose a team.");
  const memberIds = unique(input.memberIds);
  if (memberIds.length && (await db.employee.count({ where: { id: { in: memberIds }, status: "ACTIVE" } })) !== memberIds.length) {
    throw new UserError("Someone you chose is no longer active. Remove them and try again.");
  }
  if (input.access === "PEOPLE" && memberIds.length === 0) throw new UserError("Choose at least one person, or pick another access option.");
  return { name, description: input.description?.trim() || null, access: input.access, teamId, memberIds };
}

export async function createTrackerAction(input: TrackerInput) {
  const me = await getCurrentEmployee();
  const projectId = input.projectId || null;
  // A project's tracker: "create issue trackers" there (admins, its lead or team lead, a grant).
  // A standalone tracker: "create issue trackers" company-wide.
  const allowed = await hasPermission(me, "tracker:create", projectId ?? undefined);
  if (!allowed) {
    throw new UserError(projectId
      ? "You can create issue trackers only for projects you lead. Ask an admin for \"Create issue trackers\"."
      : "Creating a tracker without a project needs \"Create issue trackers\". Ask an admin, or link it to a project you lead.");
  }
  if (projectId && !(await db.project.count({ where: { id: projectId } }))) throw new UserError("That project no longer exists.");
  const data = await cleanTrackerInput(input, projectId);
  const key = input.key?.trim() ? normaliseProjectKey(input.key) : suggestProjectKey(data.name);
  if (!key) throw new UserError("The code must be 2–6 letters or digits, starting with a letter (e.g. JPB).");

  try {
    const tracker = await db.issueTracker.create({
      data: {
        name: data.name, key, description: data.description, access: data.access, teamId: data.teamId, projectId, createdById: me.id,
        members: { create: data.memberIds.map((employeeId) => ({ employeeId })) },
      },
      select: { id: true },
    });
    audit({ actorId: me.id, entity: "IssueTracker", entityId: tracker.id, action: "create", changes: { name: data.name, key, projectId, access: data.access } });
    refresh();
    return { id: tracker.id };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new UserError(`The code ${key} is already used by another tracker. Pick another.`);
    throw err;
  }
}

export async function updateTrackerAction(trackerId: string, input: TrackerInput) {
  const me = await getCurrentEmployee();
  const tracker = await openTracker(me, trackerId);
  if (!(await canManageTracker(me, tracker))) throw new UserError("Only the tracker's creator or an admin can change its settings.");
  const data = await cleanTrackerInput(input, tracker.projectId);
  await db.$transaction([
    db.issueTracker.update({ where: { id: trackerId }, data: { name: data.name, description: data.description, access: data.access, teamId: data.teamId } }),
    db.issueTrackerMember.deleteMany({ where: { trackerId, employeeId: { notIn: data.memberIds } } }),
    db.issueTrackerMember.createMany({ data: data.memberIds.map((employeeId) => ({ trackerId, employeeId })), skipDuplicates: true }),
  ]);
  audit({ actorId: me.id, entity: "IssueTracker", entityId: trackerId, action: "update", changes: { name: [tracker.name, data.name], access: [tracker.access, data.access] } });
  refresh(trackerId);
  return { success: true };
}

export async function deleteTrackerAction(trackerId: string) {
  const me = await getCurrentEmployee();
  const tracker = await openTracker(me, trackerId);
  if (!(await canManageTracker(me, tracker))) throw new UserError("Only the tracker's creator or an admin can delete it.");
  await db.issueTracker.delete({ where: { id: trackerId } });
  audit({ actorId: me.id, entity: "IssueTracker", entityId: trackerId, action: "delete", changes: { name: tracker.name, key: tracker.key } });
  refresh();
  return { success: true };
}

// ─── Issues ───

type IssueInput = { title: string; description?: string | null; severity: IssueSeverityValue; assigneeIds?: string[] };

function cleanIssueInput(input: Partial<IssueInput>) {
  const out: { title?: string; description?: string | null; severity?: IssueSeverityValue } = {};
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (title.length < 3) throw new UserError("Add a short title (at least 3 characters).");
    if (title.length > 200) throw new UserError("Keep the title under 200 characters.");
    out.title = title;
  }
  if (input.description !== undefined) {
    const d = input.description?.trim() || null;
    if (d && d.length > 10_000) throw new UserError("Keep the description under 10,000 characters.");
    out.description = d;
  }
  if (input.severity !== undefined) {
    if (!ISSUE_SEVERITIES.includes(input.severity)) throw new UserError("Choose a severity.");
    out.severity = input.severity;
  }
  return out;
}

export async function reportIssueAction(trackerId: string, input: IssueInput) {
  const me = await getCurrentEmployee();
  const tracker = await openTracker(me, trackerId);
  const data = cleanIssueInput(input);
  const assigneeIds = unique(input.assigneeIds);
  await assertAssignable(tracker, assigneeIds);

  // The next number and the issue together, so two reports never share a number.
  const issue = await db.$transaction(async (tx) => {
    const { issueCounter } = await tx.issueTracker.update({ where: { id: trackerId }, data: { issueCounter: { increment: 1 } }, select: { issueCounter: true } });
    return tx.issue.create({
      data: {
        trackerId, number: issueCounter, title: data.title!, description: data.description ?? null, severity: data.severity!, reporterId: me.id,
        assignees: { connect: assigneeIds.map((id) => ({ id })) },
      },
      select: { id: true, number: true },
    });
  });
  audit({ actorId: me.id, entity: "Issue", entityId: issue.id, action: "create", changes: { title: data.title, severity: data.severity, assigneeIds } });
  await notifyAssigned(me, { id: issue.id, number: issue.number, title: data.title! }, tracker, assigneeIds);
  refresh(trackerId);
  return { id: issue.id, key: `${tracker.key}-${issue.number}` };
}

export async function updateIssueAction(issueId: string, input: Partial<IssueInput>) {
  const me = await getCurrentEmployee();
  const { issue, tracker } = await openIssue(me, issueId);
  const data = cleanIssueInput(input);
  const assigneeIds = input.assigneeIds === undefined ? undefined : unique(input.assigneeIds);
  if (assigneeIds) await assertAssignable(tracker, assigneeIds);
  const updated = await db.issue.update({
    where: { id: issueId },
    data: { ...data, ...(assigneeIds && { assignees: { set: assigneeIds.map((id) => ({ id })) } }) },
    select: { title: true },
  });
  audit({ actorId: me.id, entity: "Issue", entityId: issueId, action: "update", changes: JSON.parse(JSON.stringify({ ...data, assigneeIds })) });
  // Only people newly added are notified.
  if (assigneeIds) {
    const added = assigneeIds.filter((id) => !issue.assigneeIds.includes(id));
    await notifyAssigned(me, { id: issueId, number: issue.number, title: updated.title }, tracker, added);
  }
  refresh(issue.trackerId);
  return { success: true };
}

/** Move an issue. Closed and Won't Fix need a short note on why; reopening clears it. */
export async function setIssueStatusAction(issueId: string, status: IssueStatusValue, note?: string | null) {
  const me = await getCurrentEmployee();
  const { issue } = await openIssue(me, issueId);
  if (!ISSUE_STATUSES.includes(status)) throw new UserError("Choose a status.");
  if (status === issue.status) return { success: true };
  const finishing = isFinished(status);
  const text = note?.trim() ?? "";
  if (finishing && text.length < RESOLUTION_MIN) throw new UserError(`Say why it's ${ISSUE_STATUS_LABELS[status].toLowerCase()} (at least ${RESOLUTION_MIN} characters).`);
  await db.issue.update({
    where: { id: issueId },
    data: finishing ? { status, resolutionNote: text.slice(0, 2000), closedAt: new Date() } : { status, resolutionNote: null, closedAt: null },
  });
  audit({ actorId: me.id, entity: "Issue", entityId: issueId, action: "status", changes: { status: [issue.status, status], ...(finishing && { note: text }) } });
  refresh(issue.trackerId);
  return { success: true };
}

/** Delete an issue: its reporter, the tracker's creator, or a tracker manager. */
export async function deleteIssueAction(issueId: string) {
  const me = await getCurrentEmployee();
  const { issue, tracker } = await openIssue(me, issueId);
  if (issue.reporterId !== me.id && !(await canManageTracker(me, tracker))) throw new UserError("Only the person who reported it, or the tracker's creator, can delete it.");
  await db.issue.delete({ where: { id: issueId } });
  audit({ actorId: me.id, entity: "Issue", entityId: issueId, action: "delete", changes: { title: issue.title, key: `${tracker.key}-${issue.number}` } });
  refresh(issue.trackerId);
  return { success: true };
}
