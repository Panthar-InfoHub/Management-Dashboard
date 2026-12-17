import { UserError } from "@/lib/errors";
// Attendance reads. Live data, never cached; office and calendar settings come
// from the cached readers in ./settings.
import { cache } from "react";
import { db } from "@/lib/db";
import type { AuthEmployee } from "@/lib/auth";
import { tracksAttendance } from "@/features/access/roles";
import { hasPermission } from "@/features/access/permissions";
import { getCalendarDays, getOffices, type OfficeSettings } from "@/features/attendance/settings";
import { dayKindFor, eachDateKey, fromDateKey, todayKey, toDateKey, type DayKindValue, type WeekPattern } from "@/features/attendance/calendar";
import { formatTime, isSessionExpired, lastOnTime, statusForEmptyDay, type AttendanceStatusValue } from "@/features/attendance/rules";
import { getCoverage, type Coverage } from "@/features/leave/queries";
import { trackedFrom } from "@/features/attendance/policy";
import { inAnyTeam } from "@/features/teams/membership";

/** The office an employee clocks in at: their own, else the default. */
/**
 * A person's office. Pass the employee when you have it (its officeId saves a
 * database round trip); pass an id otherwise.
 */
export const getOfficeFor = cache(async (who: string | { id: string; officeId: string | null }): Promise<OfficeSettings> => {
  const [offices, officeId] = await Promise.all([
    getOffices(),
    typeof who === "string"
      ? db.employee.findUnique({ where: { id: who }, select: { officeId: true } }).then((e) => e?.officeId ?? null)
      : who.officeId,
  ]);
  const office = offices.find((o) => o.id === officeId) ?? offices.find((o) => o.isDefault) ?? offices[0];
  if (!office) throw new UserError("No office is set up. Ask an admin to add one in Settings → Office.");
  return office;
});

/** Dated overrides that apply to this office, keyed by "YYYY-MM-DD". */
async function overridesFor(office: OfficeSettings, fromKey: string, toKey: string) {
  const days = await getCalendarDays(fromKey, toKey);
  const map = new Map<string, DayKindValue>();
  // Office-specific rows win over company-wide ones.
  for (const d of days) if (d.officeId === null) map.set(d.date, d.kind);
  for (const d of days) if (d.officeId === office.id) map.set(d.date, d.kind);
  return map;
}

/** What each day in a range is for an office (week pattern + overrides). */
export async function dayKindsBetween(office: OfficeSettings, fromKey: string, toKey: string) {
  const overrides = await overridesFor(office, fromKey, toKey);
  return eachDateKey(fromKey, toKey).map((dateKey) => ({ dateKey, dayKind: dayKindFor(dateKey, office.weekPattern as WeekPattern, overrides) }));
}

export async function dayKindOn(office: OfficeSettings, dateKey: string): Promise<DayKindValue> {
  return dayKindFor(dateKey, office.weekPattern as WeekPattern, await overridesFor(office, dateKey, dateKey));
}

type AttendanceRow = {
  date: Date;
  status: AttendanceStatusValue;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  workMinutes: number | null;
  isLate: boolean;
  missedCheckout: boolean;
  leftEarly: boolean;
  earlyMinutes: number | null;
  overtimeMinutes: number | null;
  reviewStatus: string | null;
  awaitingWfh: boolean;
  lateExcused: boolean;
};

function presentRow(row: AttendanceRow, timeZone: string, today: string) {
  // A day ends at midnight: an earlier day still open shows as a missed
  // checkout even before anything has written that to the row.
  const expiredOpen = !!row.checkInAt && !row.checkOutAt && isSessionExpired(toDateKey(row.date), today);
  return {
    status: row.status,
    checkIn: row.checkInAt ? formatTime(row.checkInAt, timeZone) : null,
    checkOut: row.checkOutAt ? formatTime(row.checkOutAt, timeZone) : null,
    workMinutes: row.workMinutes,
    isLate: row.isLate,
    missedCheckout: row.missedCheckout || expiredOpen,
    leftEarly: row.leftEarly,
    earlyMinutes: row.earlyMinutes,
    overtimeMinutes: row.overtimeMinutes,
    reviewPending: row.reviewStatus === "PENDING",
    awaitingWfh: row.awaitingWfh,
    lateExcused: row.lateExcused,
  };
}

/**
 * Daily update for a day: Added or Missing when they worked (clocked in, not
 * Absent), otherwise null (nothing was expected).
 */
function updateStatus(day: { checkIn: string | null; status: string | null }, has: boolean): "ADDED" | "MISSING" | null {
  if (!day.checkIn || day.status === "ABSENT") return null;
  return has ? "ADDED" : "MISSING";
}

/** "employeeId|YYYY-MM-DD" for every daily update in a range. */
async function updateKeys(employeeIds: string[], fromKey: string, toKey: string) {
  if (employeeIds.length === 0) return new Set<string>();
  const rows = await db.dailyUpdate.findMany({
    where: { employeeId: { in: employeeIds }, date: { gte: fromDateKey(fromKey), lte: fromDateKey(toKey) } },
    select: { employeeId: true, date: true },
  });
  return new Set(rows.map((r) => `${r.employeeId}|${toDateKey(r.date)}`));
}

const EMPTY_ROW = {
  checkIn: null, checkOut: null, workMinutes: null, isLate: false, missedCheckout: false, awaitingWfh: false, lateExcused: false,
  leftEarly: false, earlyMinutes: null, overtimeMinutes: null, reviewPending: false,
} as const;

const rowSelect = {
  date: true, status: true, checkInAt: true, checkOutAt: true, workMinutes: true,
  isLate: true, missedCheckout: true, leftEarly: true, earlyMinutes: true, overtimeMinutes: true, reviewStatus: true,
  awaitingWfh: true, lateExcused: true,
} as const;

/** Approved WFH turns an office day into a WFH day for that person. */
function withCoverage(dayKind: DayKindValue, coverage: Coverage | null | undefined): DayKindValue {
  return coverage?.kind === "WFH" && dayKind === "OFFICE" ? "WFH" : dayKind;
}

/**
 * A day with no attendance row: approved full-day leave shows as On Leave;
 * days before tracking started (or before they joined) are blank.
 */
function emptyStatus(dayKind: DayKindValue, coverage: Coverage | null | undefined, isPast: boolean, beforeStart = false): AttendanceStatusValue | null {
  if (beforeStart) return null;
  if (coverage?.kind === "LEAVE") return coverage.halfDay && isPast ? "HALF_DAY" : "ON_LEAVE";
  return statusForEmptyDay(dayKind, isPast);
}

/** The latest clock-in without a clock-out that hasn't been closed as missed. */
export async function findOpenSession(employeeId: string) {
  return db.attendance.findFirst({
    where: { employeeId, checkInAt: { not: null }, checkOutAt: null, missedCheckout: false },
    orderBy: { date: "desc" },
    select: { id: true, date: true, checkInAt: true, dayKind: true, reviewStatus: true },
  });
}

/** The dashboard clock card. Null for people who aren't tracked (Super Admins or attendance-exempt). */
export async function getMyToday(employee: AuthEmployee) {
  if (!tracksAttendance(employee)) return null;
  const office = await getOfficeFor(employee);
  const dateKey = todayKey(office.timezone);
  const date = fromDateKey(dateKey);
  const [baseKind, record, coverage, pendingWfh, person] = await Promise.all([
    dayKindOn(office, dateKey),
    db.attendance.findUnique({ where: { employeeId_date: { employeeId: employee.id, date } }, select: rowSelect }),
    getCoverage([employee.id], dateKey, dateKey).then((m) => m.get(employee.id)?.get(dateKey) ?? null),
    db.request.findFirst({ where: { employeeId: employee.id, kind: "WFH", status: "PENDING", startDate: { lte: date }, endDate: { gte: date } }, select: { id: true } }),
    db.employee.findUnique({ where: { id: employee.id }, select: { flexibleWfh: true } }),
  ]);

  return {
    dateKey,
    dayKind: withCoverage(baseKind, coverage),
    leave: coverage?.kind === "LEAVE" ? { typeName: coverage.typeName, halfDay: coverage.halfDay } : null,
    /** May work from home without a request (set by an admin). */
    flexibleWfh: !!person?.flexibleWfh,
    /** A WFH request for today is waiting for a decision. */
    wfhPending: !!pendingWfh,
    office: {
      name: office.name, radiusMeters: office.radiusMeters, workStart: office.workStart, workEnd: office.workEnd,
      lateAfter: office.lateAfter, lastOnTime: lastOnTime(office.lateAfter, office.graceMinutes), lateOutcome: office.lateOutcome,
    },
    record: record ? presentRow(record as AttendanceRow, office.timezone, dateKey) : null,
  };
}

/** One person's month, every day filled in. `monthKey` is "YYYY-MM". */
export async function getMonth(employee: { id: string; officeId: string | null }, monthKey: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new UserError("Invalid month.");
  const employeeId = employee.id;
  const office = await getOfficeFor(employee);
  const [year, month] = monthKey.split("-").map(Number);
  const first = `${monthKey}-01`;
  const last = toDateKey(new Date(Date.UTC(year, month, 0)));
  const today = todayKey(office.timezone);

  const [overrides, rows, coverageMap, person, updates] = await Promise.all([
    overridesFor(office, first, last),
    db.attendance.findMany({
      where: { employeeId, date: { gte: fromDateKey(first), lte: fromDateKey(last) } },
      select: rowSelect,
    }),
    getCoverage([employeeId], first, last),
    db.employee.findUnique({ where: { id: employeeId }, select: { joinDate: true } }),
    updateKeys([employeeId], first, last),
  ]);
  const coverage = coverageMap.get(employeeId);
  const startKey = trackedFrom(person ? toDateKey(person.joinDate) : null);
  const byDate = new Map(rows.map((r) => [toDateKey(r.date), r]));

  return {
    monthKey,
    today,
    timeZone: office.timezone,
    days: eachDateKey(first, last).map((dateKey) => {
      const cover = coverage?.get(dateKey);
      const dayKind = withCoverage(dayKindFor(dateKey, office.weekPattern as WeekPattern, overrides), cover);
      const row = byDate.get(dateKey);
      const present = row
        ? presentRow(row as AttendanceRow, office.timezone, today)
        : { status: emptyStatus(dayKind, cover, dateKey < today, dateKey < startKey), ...EMPTY_ROW };
      return {
        dateKey,
        dayKind,
        isToday: dateKey === today,
        isFuture: dateKey > today,
        ...present,
        leave: cover?.kind === "LEAVE" ? { typeName: cover.typeName, halfDay: cover.halfDay } : null,
        update: updateStatus(present, updates.has(`${employeeId}|${dateKey}`)),
      };
    }),
  };
}

/**
 * Whose attendance the viewer can see: everyone (attendance:view-all) or the
 * teams they lead. Null when they can see nobody else.
 */
export async function getAttendanceScope(viewer: AuthEmployee) {
  const canViewAll = await hasPermission(viewer, "attendance:view-all");
  if (canViewAll) return { all: true as const, teams: [] as { id: string; name: string }[], label: "Everyone" };
  const teams = await db.team.findMany({ where: { leadId: viewer.id }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return teams.length ? { all: false as const, teams, label: teams.map((t) => t.name).join(", ") } : null;
}

type Scope = NonNullable<Awaited<ReturnType<typeof getAttendanceScope>>>;

/**
 * People shown for a range: everyone active, plus anyone who left during or
 * after the range starts (so a leaver's last month still shows and exports).
 */
async function scopedPeople(scope: Scope, teamId: string | null | undefined, fromKey: string) {
  const teamFilter = teamId && (scope.all || scope.teams.some((t) => t.id === teamId))
    ? inAnyTeam([teamId])
    : scope.all ? {} : inAnyTeam(scope.teams.map((t) => t.id));
  return db.employee.findMany({
    where: {
      role: { not: "SUPER_ADMIN" },
      exemptAttendance: false,
      OR: [{ status: "ACTIVE" }, { exitDate: { gte: fromDateKey(fromKey) } }],
      ...teamFilter,
    },
    orderBy: { firstName: "asc" },
    select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: true, officeId: true, joinDate: true, exitDate: true, teamMemberships: { select: { team: { select: { name: true } } }, orderBy: { joinedAt: "asc" } } },
  });
}

/**
 * Everyone in scope for a range of days: one query each for offices,
 * calendar overrides, attendance rows and approved leave/WFH.
 */
async function groupDays(people: Awaited<ReturnType<typeof scopedPeople>>, fromKey: string, toKey: string) {
  const offices = await getOffices();
  const defaultOffice = offices.find((o) => o.isDefault) ?? offices[0];
  if (!defaultOffice) throw new UserError("No office is set up. Ask an admin to add one in Settings → Office.");
  const today = todayKey(defaultOffice.timezone);

  const [rows, coverage, kindsByOffice, updates] = await Promise.all([
    db.attendance.findMany({
      where: { employeeId: { in: people.map((p) => p.id) }, date: { gte: fromDateKey(fromKey), lte: fromDateKey(toKey) } },
      select: { employeeId: true, ...rowSelect },
    }),
    getCoverage(people.map((p) => p.id), fromKey, toKey),
    Promise.all(offices.map(async (o) => [o.id, await overridesFor(o, fromKey, toKey)] as const)),
    updateKeys(people.map((p) => p.id), fromKey, toKey),
  ]);
  const overrides = new Map(kindsByOffice);
  const byKey = new Map(rows.map((r) => [`${r.employeeId}|${toDateKey(r.date)}`, r]));
  const dateKeys = eachDateKey(fromKey, toKey);

  return {
    today,
    dateKeys,
    people: people.map((p) => {
      const office = offices.find((o) => o.id === p.officeId) ?? defaultOffice;
      const cover = coverage.get(p.id);
      const startKey = trackedFrom(toDateKey(p.joinDate));
      const lastKey = p.exitDate ? toDateKey(p.exitDate) : null; // after this they'd left
      const days = dateKeys.map((dateKey) => {
        const c = cover?.get(dateKey);
        const dayKind = withCoverage(dayKindFor(dateKey, office.weekPattern as WeekPattern, overrides.get(office.id) ?? new Map()), c);
        const row = byKey.get(`${p.id}|${dateKey}`);
        const isPast = dateKey < today;
        const present = row
          ? presentRow(row as AttendanceRow, office.timezone, today)
          : { status: emptyStatus(dayKind, c, isPast, dateKey < startKey || (!!lastKey && dateKey > lastKey)), ...EMPTY_ROW };
        return {
          dateKey,
          dayKind,
          isFuture: dateKey > today,
          leave: c?.kind === "LEAVE" ? { typeName: c.typeName, halfDay: c.halfDay } : null,
          ...present,
          update: updateStatus(present, updates.has(`${p.id}|${dateKey}`)),
        };
      });
      return {
        employee: { id: p.id, leftOn: lastKey, name: `${p.firstName} ${p.lastName}`, avatarUrl: p.avatarUrl, designation: p.designation, team: p.teamMemberships.map((m) => m.team.name).join(", ") || null },
        days,
      };
    }),
  };
}

/** One day for a group (today by default). Past working days with nothing recorded are Absent. */
export async function getTodayBoard(viewer: AuthEmployee, dateKey?: string) {
  const scope = await getAttendanceScope(viewer);
  if (!scope) return null;
  const offices = await getOffices();
  const today = todayKey((offices.find((o) => o.isDefault) ?? offices[0])?.timezone ?? "Asia/Kolkata");
  const day = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey <= today ? dateKey : today;
  const people = await scopedPeople(scope, null, day);
  const group = await groupDays(people, day, day);

  return {
    dateKey: day,
    isToday: day === today,
    canEdit: await hasPermission(viewer, "attendance:edit"),
    viewerId: viewer.id,
    lateAfter: (offices.find((o) => o.isDefault) ?? offices[0])?.lateAfter ?? "11:00",
    graceMinutes: (offices.find((o) => o.isDefault) ?? offices[0])?.graceMinutes ?? 15,
    scope: scope.label,
    rows: group.people.map(({ employee, days }) => ({ employee, ...days[0] })),
  };
}

/** Longest span the grid and the export cover, so one request stays reasonable. */
export const MAX_RANGE_DAYS = 366;

/** A span of days for a group: people × days. Both ends are "YYYY-MM-DD" and inclusive. */
export async function getTeamRange(viewer: AuthEmployee, first: string, last: string, teamId?: string | null) {
  const f = fromDateKey(first);
  const l = fromDateKey(last);
  if (l < f) throw new UserError("The end date is before the start date. Pick an end date on or after the start.");
  if ((l.getTime() - f.getTime()) / 86_400_000 + 1 > MAX_RANGE_DAYS) throw new UserError(`Choose a range of ${MAX_RANGE_DAYS} days or fewer.`);
  const scope = await getAttendanceScope(viewer);
  if (!scope) return null;
  const [people, teams] = await Promise.all([
    scopedPeople(scope, teamId, first),
    scope.all ? db.team.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }) : Promise.resolve(scope.teams),
  ]);
  const [group, canEdit, offices] = await Promise.all([groupDays(people, first, last), hasPermission(viewer, "attendance:edit"), getOffices()]);
  return {
    monthKey: first.slice(0, 7), from: first, to: last, scope: scope.label, teams, teamId: teamId ?? null, ...group,
    /** Admins and HR can click a day to edit it (never their own). */
    canEdit,
    viewerId: viewer.id,
    lateAfter: (offices.find((o) => o.isDefault) ?? offices[0])?.lateAfter ?? "11:00",
    graceMinutes: (offices.find((o) => o.isDefault) ?? offices[0])?.graceMinutes ?? 15,
  };
}

/** A month for a group: people × days. `monthKey` is "YYYY-MM". */
export async function getTeamMonth(viewer: AuthEmployee, monthKey: string, teamId?: string | null) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new UserError("Invalid month.");
  const [year, month] = monthKey.split("-").map(Number);
  return getTeamRange(viewer, `${monthKey}-01`, toDateKey(new Date(Date.UTC(year, month, 0))), teamId);
}
