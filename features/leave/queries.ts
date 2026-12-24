// Leave and request reads: balances, approved coverage, my requests, inbox.
import { db } from "@/lib/db";
import type { AuthEmployee } from "@/lib/auth";
import { tracksAttendance } from "@/features/access/roles";
import { hasPermission } from "@/features/access/permissions";
import { taskKey } from "@/features/tasks/keys";
import { getLeaveTypes } from "@/features/attendance/settings";
import { getOfficeFor } from "@/features/attendance/queries";
import { eachDateKey, fromDateKey, todayKey, toDateKey } from "@/features/attendance/calendar";
import { formatTime } from "@/features/attendance/rules";
import { availableDays, proratedAllowance } from "@/features/leave/rules";
import { inAnyTeam, teamIdsOf } from "@/features/teams/membership";
import { LEAVE_TRACKING_START, leaveYearOf } from "@/features/leave/policy";
import { planAttendanceFix } from "@/features/attendance/fix";

export type Coverage = { kind: "LEAVE" | "WFH"; halfDay: "FIRST_HALF" | "SECOND_HALF" | null; typeName: string | null };

/** Approved leave and WFH per person per day in a range. */
export async function getCoverage(employeeIds: string[], fromKey: string, toKey: string) {
  const map = new Map<string, Map<string, Coverage>>();
  if (employeeIds.length === 0) return map;
  const rows = await db.request.findMany({
    where: {
      employeeId: { in: employeeIds },
      status: "APPROVED",
      kind: { in: ["LEAVE", "WFH"] },
      startDate: { lte: fromDateKey(toKey) },
      endDate: { gte: fromDateKey(fromKey) },
    },
    select: { employeeId: true, kind: true, startDate: true, endDate: true, halfDay: true, leaveType: { select: { name: true } } },
  });
  for (const r of rows) {
    const from = toDateKey(r.startDate) > fromKey ? toDateKey(r.startDate) : fromKey;
    const to = toDateKey(r.endDate) < toKey ? toDateKey(r.endDate) : toKey;
    const perDay = map.get(r.employeeId) ?? new Map<string, Coverage>();
    for (const dateKey of eachDateKey(from, to)) {
      // Leave wins over WFH on the same day.
      if (perDay.get(dateKey)?.kind === "LEAVE" && r.kind === "WFH") continue;
      perDay.set(dateKey, { kind: r.kind as "LEAVE" | "WFH", halfDay: r.halfDay, typeName: r.leaveType?.name ?? null });
    }
    map.set(r.employeeId, perDay);
  }
  return map;
}

/** Create any missing balances for a year with the prorated allowance. */
export async function ensureBalances(employeeId: string, year: number) {
  const [types, employee, existing] = await Promise.all([
    getLeaveTypes(),
    db.employee.findUnique({ where: { id: employeeId }, select: { joinDate: true } }),
    db.leaveBalance.findMany({ where: { employeeId, year }, select: { leaveTypeId: true } }),
  ]);
  if (!employee) return;
  const have = new Set(existing.map((b) => b.leaveTypeId));
  const joinKey = toDateKey(employee.joinDate);
  const startKey = joinKey > LEAVE_TRACKING_START ? joinKey : LEAVE_TRACKING_START;

  const missing = types.filter((t) => t.yearlyDays !== null && !have.has(t.id));
  if (missing.length === 0) return;
  await db.leaveBalance.createMany({
    data: missing.map((t) => ({
      employeeId,
      leaveTypeId: t.id,
      year,
      allowed: proratedAllowance(t.yearlyDays!, year, startKey),
    })),
    skipDuplicates: true,
  });
}

/** Days held by pending leave requests, per leave type, in a year. */
async function pendingDaysByType(employeeId: string, year: number) {
  const rows = await db.request.groupBy({
    by: ["leaveTypeId"],
    where: { employeeId, kind: "LEAVE", status: "PENDING", startDate: { gte: fromDateKey(`${year}-01-01`), lte: fromDateKey(`${year}-12-31`) } },
    _sum: { days: true },
  });
  return new Map(rows.map((r) => [r.leaveTypeId, r._sum.days ?? 0]));
}

export async function getBalances(employeeId: string, year: number) {
  await ensureBalances(employeeId, year);
  const [types, balances, pending] = await Promise.all([
    getLeaveTypes(),
    db.leaveBalance.findMany({ where: { employeeId, year } }),
    pendingDaysByType(employeeId, year),
  ]);
  return types.map((t) => {
    const b = balances.find((x) => x.leaveTypeId === t.id);
    const pendingDays = pending.get(t.id) ?? 0;
    return {
      leaveTypeId: t.id,
      name: t.name,
      isPaid: t.isPaid,
      unlimited: t.yearlyDays === null,
      allowed: b?.allowed ?? 0,
      adjusted: b?.adjusted ?? 0,
      used: b?.used ?? 0,
      pending: pendingDays,
      available: b ? availableDays(b, pendingDays) : null,
    };
  });
}

const requestSelect = {
  id: true, kind: true, startDate: true, endDate: true, halfDay: true, days: true, reason: true, status: true,
  decidedAt: true, decisionNote: true, fixCheckIn: true, fixCheckOut: true, workMode: true, excuseLate: true, arriveBy: true, createdAt: true,
  projectId: true, taskId: true, previousStartDate: true, previousEndDate: true, requestedStartDate: true, requestedEndDate: true, approvedStartDate: true, approvedEndDate: true,
  project: { select: { id: true, name: true, key: true } },
  task: { select: { id: true, title: true, number: true, projectId: true, project: { select: { key: true } } } },
  leaveType: { select: { name: true } },
  decidedBy: { select: { firstName: true, lastName: true } },
} as const;

type RequestRow = {
  id: string; kind: string; startDate: Date; endDate: Date; halfDay: string | null; days: number; reason: string; status: string;
  decidedAt: Date | null; decisionNote: string | null; fixCheckIn: Date | null; fixCheckOut: Date | null; workMode: string | null; excuseLate: boolean; arriveBy: Date | null; createdAt: Date;
  projectId: string | null; taskId: string | null;
  previousStartDate: Date | null; previousEndDate: Date | null;
  requestedStartDate: Date | null; requestedEndDate: Date | null;
  approvedStartDate: Date | null; approvedEndDate: Date | null;
  project: { id: string; name: string; key: string | null } | null;
  task: { id: string; title: string; number: number | null; projectId: string | null; project: { key: string | null } | null } | null;
  leaveType: { name: string } | null; decidedBy: { firstName: string; lastName: string } | null;
};

function presentRequest(r: RequestRow, timeZone: string, today: string) {
  return {
    id: r.id,
    kind: r.kind as "LEAVE" | "WFH" | "ATTENDANCE_FIX" | "LATE_ARRIVAL" | "TIMELINE_EDIT",
    startDate: toDateKey(r.startDate),
    endDate: toDateKey(r.endDate),
    halfDay: r.halfDay as "FIRST_HALF" | "SECOND_HALF" | null,
    days: r.days,
    reason: r.reason,
    status: r.status as "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED",
    leaveType: r.leaveType?.name ?? null,
    decidedBy: r.decidedBy ? `${r.decidedBy.firstName} ${r.decidedBy.lastName}` : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
    fixCheckIn: r.fixCheckIn ? formatTime(r.fixCheckIn, timeZone) : null,
    fixCheckOut: r.fixCheckOut ? formatTime(r.fixCheckOut, timeZone) : null,
    workMode: r.workMode as "OFFICE" | "WFH" | null,
    /** Late arrival approved as Present (true) or Late (false). */
    excuseLate: r.excuseLate,
    /** Late arrival asked in advance: "I'll arrive by" ("HH:mm"). */
    arriveBy: r.arriveBy ? formatTime(r.arriveBy, timeZone) : null,
    timelineTarget: r.project
      ? { type: "PROJECT" as const, id: r.project.id, label: r.project.key ? `${r.project.key} · ${r.project.name}` : r.project.name, href: `/projects/${r.project.id}` }
      : r.task
        ? { type: "TASK" as const, id: r.task.id, label: taskKey(r.task) ? `${taskKey(r.task)} · ${r.task.title}` : r.task.title, href: `/tasks/${r.task.id}` }
        : null,
    previousStartDate: r.previousStartDate ? toDateKey(r.previousStartDate) : null,
    previousEndDate: r.previousEndDate ? toDateKey(r.previousEndDate) : null,
    requestedStartDate: r.requestedStartDate ? toDateKey(r.requestedStartDate) : null,
    requestedEndDate: r.requestedEndDate ? toDateKey(r.requestedEndDate) : null,
    approvedStartDate: r.approvedStartDate ? toDateKey(r.approvedStartDate) : null,
    approvedEndDate: r.approvedEndDate ? toDateKey(r.approvedEndDate) : null,
    createdAt: r.createdAt.toISOString(),
    // Cancel: pending any time; approved leave/WFH only before it starts.
    canCancel: r.status === "PENDING" || (r.kind !== "TIMELINE_EDIT" && r.status === "APPROVED" && toDateKey(r.startDate) > today),
  };
}

export type RequestView = ReturnType<typeof presentRequest>;

export async function getMyLeave(employee: AuthEmployee) {
  if (!tracksAttendance(employee)) return null;
  const office = await getOfficeFor(employee);
  const today = todayKey(office.timezone);
  const year = leaveYearOf(today);
  const [balances, requests] = await Promise.all([
    getBalances(employee.id, year),
    db.request.findMany({ where: { employeeId: employee.id, kind: "LEAVE" }, orderBy: { createdAt: "desc" }, take: 50, select: requestSelect }),
  ]);
  return { year, today, balances, requests: requests.map((r) => presentRequest(r as RequestRow, office.timezone, today)) };
}

/** WFH and attendance-fix requests, shown on My Attendance. */
export async function getMyAttendanceRequests(employee: AuthEmployee) {
  if (!tracksAttendance(employee)) return null;
  const office = await getOfficeFor(employee);
  const today = todayKey(office.timezone);
  const requests = await db.request.findMany({
    where: { employeeId: employee.id, kind: { in: ["WFH", "ATTENDANCE_FIX", "LATE_ARRIVAL"] } },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: requestSelect,
  });
  return { today, requests: requests.map((r) => presentRequest(r as RequestRow, office.timezone, today)) };
}

// ─── Approvals ───

/**
 * What the viewer can approve:
 * - `leave`: everyone (`leave:approve`) or the teams they lead; null = none.
 * - `timeline`: anyone's timeline edit requests (`timeline:approve`).
 */
export async function getApproverScope(viewer: AuthEmployee) {
  const [allLeave, canApproveTimeline, teams] = await Promise.all([
    hasPermission(viewer, "leave:approve"),
    hasPermission(viewer, "timeline:approve"),
    db.team.findMany({ where: { leadId: viewer.id }, select: { id: true } }),
  ]);
  const leave = allLeave
    ? { all: true as const, teamIds: [] as string[] }
    : teams.length
      ? { all: false as const, teamIds: teams.map((t) => t.id) }
      : null;
  if (!leave && !canApproveTimeline) return null;
  return { leave, timeline: canApproveTimeline };
}

/** May `viewer` decide leave/attendance requests for `employeeId`? Never their own. */
export async function canDecideFor(viewer: AuthEmployee, employeeId: string) {
  if (viewer.id === employeeId) return false;
  const scope = await getApproverScope(viewer);
  if (!scope?.leave) return false;
  if (scope.leave.all) return true;
  const theirTeams = await teamIdsOf(employeeId);
  return theirTeams.some((t) => scope.leave!.teamIds.includes(t));
}

export async function getInbox(viewer: AuthEmployee) {
  const scope = await getApproverScope(viewer);
  if (!scope) return null;
  const leaveWho = scope.leave ? { id: { not: viewer.id }, ...(scope.leave.all ? {} : inAnyTeam(scope.leave.teamIds)) } : null;
  const requestScopeWhere = {
    OR: [
      ...(leaveWho ? [{ kind: { not: "TIMELINE_EDIT" as const }, employee: leaveWho }] : []),
      ...(scope.timeline ? [{ kind: "TIMELINE_EDIT" as const, employeeId: { not: viewer.id } }] : []),
    ],
  };
  const office = await getOfficeFor(viewer).catch(() => null);
  const timeZone = office?.timezone ?? "Asia/Kolkata";
  const today = todayKey(timeZone);

  const [requests, reviews, decided] = await Promise.all([
    db.request.findMany({
      where: { status: "PENDING", ...requestScopeWhere },
      orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
      select: { ...requestSelect, employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: true } } },
    }),
    leaveWho
      ? db.attendance.findMany({
          where: { reviewStatus: "PENDING", employee: leaveWho },
          orderBy: [{ date: "desc" }, { id: "desc" }],
          select: {
            id: true, date: true, status: true, checkInAt: true, checkOutAt: true, workMinutes: true, isLate: true,
            employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: true } },
          },
        })
      : Promise.resolve([]),
    db.request.findMany({
      where: { status: { in: ["APPROVED", "REJECTED"] }, ...requestScopeWhere },
      orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { ...requestSelect, employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: true } } },
    }),
  ]);

  const person = (e: { id: string; firstName: string; lastName: string; avatarUrl: string | null; designation: string | null }) =>
    ({ id: e.id, name: `${e.firstName} ${e.lastName}`, avatarUrl: e.avatarUrl, designation: e.designation });

  // For attendance fixes: what is recorded today for that day, to compare.
  const fixes = requests.filter((r) => r.kind === "ATTENDANCE_FIX");
  const dayRequests = requests.filter((r) => r.kind === "ATTENDANCE_FIX" || r.kind === "LATE_ARRIVAL");
  const recordedRows = dayRequests.length
    ? await db.attendance.findMany({
        where: { OR: dayRequests.map((r) => ({ employeeId: r.employee.id, date: r.startDate })) },
        select: { employeeId: true, date: true, status: true, checkInAt: true, checkOutAt: true, workMinutes: true, missedCheckout: true, isLate: true },
      })
    : [];
  const recordedFor = (employeeId: string, date: Date) => {
    const row = recordedRows.find((x) => x.employeeId === employeeId && x.date.getTime() === date.getTime());
    if (!row) return { status: null, checkIn: null, checkOut: null, workMinutes: null, missedCheckout: false, isLate: false };
    return {
      status: row.status as string,
      isLate: row.isLate,
      checkIn: row.checkInAt ? formatTime(row.checkInAt, timeZone) : null,
      checkOut: row.checkOutAt ? formatTime(row.checkOutAt, timeZone) : null,
      workMinutes: row.workMinutes,
      missedCheckout: row.missedCheckout || (!!row.checkInAt && !row.checkOutAt && toDateKey(row.date) < today),
    };
  };

  // For attendance fixes: what the office rules make of the fixed times, and
  // the statuses the approver can choose from.
  const plans = new Map(await Promise.all(fixes.filter((r) => r.fixCheckIn).map(async (r) => {
    const plan = await planAttendanceFix({ employeeId: r.employee.id, startDate: r.startDate, fixCheckIn: r.fixCheckIn!, fixCheckOut: r.fixCheckOut, workMode: r.workMode });
    return [r.id, {
      choices: plan.choices, suggested: plan.suggested, arrivedLate: plan.arrivedLate, shortDay: plan.shortDay, lateAfter: plan.lateAfter,
      open: plan.open, isPast: plan.isPast, keptCheckOut: plan.keptRecordedCheckOut && plan.checkOut ? formatTime(plan.checkOut, timeZone) : null,
    }] as const;
  })));

  // For WFH requests: clock-ins already made under them (home days awaiting the decision).
  const wfh = requests.filter((r) => r.kind === "WFH");
  const homeRows = wfh.length
    ? await db.attendance.findMany({
        where: { OR: wfh.map((r) => ({ employeeId: r.employee.id, date: { gte: r.startDate, lte: r.endDate }, checkInAt: { not: null } })) },
        select: { employeeId: true, date: true, checkInAt: true, isLate: true, awaitingWfh: true },
        orderBy: { date: "asc" },
      })
    : [];
  const clockInsFor = (r: (typeof requests)[number]) =>
    r.kind !== "WFH" ? [] : homeRows
      .filter((x) => x.employeeId === r.employee.id && x.date >= r.startDate && x.date <= r.endDate)
      .map((x) => ({ date: toDateKey(x.date), checkIn: x.checkInAt ? formatTime(x.checkInAt, timeZone) : null, isLate: x.isLate, awaiting: x.awaitingWfh }));

  return {
    requests: requests.map((r) => ({
      ...presentRequest(r as RequestRow, timeZone, today),
      employee: person(r.employee),
      clockIns: clockInsFor(r),
      recorded: r.kind === "ATTENDANCE_FIX" || r.kind === "LATE_ARRIVAL" ? recordedFor(r.employee.id, r.startDate) : null,
      fixPlan: plans.get(r.id) ?? null,
      fixMinutes: r.fixCheckIn && r.fixCheckOut ? Math.round((r.fixCheckOut.getTime() - r.fixCheckIn.getTime()) / 60_000) : null,
    })),
    reviews: reviews.map((a) => ({
      id: a.id,
      date: toDateKey(a.date),
      checkIn: a.checkInAt ? formatTime(a.checkInAt, timeZone) : null,
      checkOut: a.checkOutAt ? formatTime(a.checkOutAt, timeZone) : null,
      workMinutes: a.workMinutes,
      isLate: a.isLate,
      employee: person(a.employee),
    })),
    /** Minutes after "arrive by" that an approved late arrival still covers. */
    grace: office?.graceMinutes ?? 15,
    /** Today in the office timezone, to show how far a request's day is from now. */
    today,
    decided: decided.map((r) => ({ ...presentRequest(r as RequestRow, timeZone, today), employee: person(r.employee) })),
  };
}
