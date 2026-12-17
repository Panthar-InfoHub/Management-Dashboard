// Attendance for a date range (or a month) as an Excel file: a Summary sheet, a Daily grid sheet and
// a Detail sheet (one row per person per day). Needs attendance:export; the
// people included follow the same scope as Team Attendance. Daily-update
// status is always included; the update text only for people who may read
// everyone's updates (update:view-all).
import ExcelJS from "exceljs";
import { getCurrentEmployee } from "@/lib/auth";
import { hasPermission } from "@/features/access/permissions";
import { getTeamMonth, getTeamRange } from "@/features/attendance/queries";
import { fromDateKey, WEEKDAYS } from "@/features/attendance/calendar";
import { ATTENDANCE_STATUS_LABELS, type AttendanceStatusValue, to12h } from "@/features/attendance/rules";
import { UserError } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";

const CODES: Record<AttendanceStatusValue, string> = {
  PRESENT: "P", LATE: "L", HALF_DAY: "HD", ABSENT: "A", ON_LEAVE: "LV", WFH: "W", HOLIDAY: "H", WEEKLY_OFF: "OFF",
};
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

export async function GET(request: Request) {
  let viewer;
  try {
    viewer = await getCurrentEmployee();
  } catch {
    return new Response("Sign in to export attendance.", { status: 401 });
  }
  if (!(await hasPermission(viewer, "attendance:export"))) {
    return new Response("You don't have permission to export attendance.", { status: 403 });
  }

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const month = url.searchParams.get("month") ?? "";
  let data;
  try {
    if (from || to) {
      if (!from || !to) return new Response("Choose both a start and an end date.", { status: 400 });
      data = await getTeamRange(viewer, from, to, url.searchParams.get("team"));
    } else {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Choose a date range, e.g. ?from=2026-11-01&to=2026-11-30.", { status: 400 });
      data = await getTeamMonth(viewer, month, url.searchParams.get("team"));
    }
  } catch (err) {
    if (err instanceof UserError) return new Response(err.message, { status: 400 });
    throw err;
  }
  if (!data) return new Response("No attendance you can view.", { status: 403 });
  const label = from && to ? `${from}-to-${to}` : month;

  const withText = await hasPermission(viewer, "update:view-all");
  const texts = new Map<string, string>();
  if (withText && data.dateKeys.length) {
    const rows = await db.dailyUpdate.findMany({
      where: { employeeId: { in: data.people.map((p) => p.employee.id) }, date: { gte: fromDateKey(data.dateKeys[0]), lte: fromDateKey(data.dateKeys[data.dateKeys.length - 1]) } },
      select: { employeeId: true, date: true, body: true, tasks: { select: { title: true } } },
    });
    for (const r of rows) {
      const tasks = r.tasks.length ? `\n\nTasks: ${r.tasks.map((t) => t.title).join(", ")}` : "";
      texts.set(`${r.employeeId}|${r.date.toISOString().slice(0, 10)}`, r.body + tasks);
    }
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "Panthar Teams";
  wb.created = new Date();
  const header = { bold: true };

  // Summary
  const summary = wb.addWorksheet("Summary");
  summary.columns = [
    { header: "Name", key: "name", width: 26 },
    { header: "Team", key: "team", width: 18 },
    { header: "Left On", key: "leftOn", width: 11 },
    { header: "Present", key: "present", width: 9 },
    { header: "WFH", key: "wfh", width: 7 },
    { header: "Late", key: "late", width: 7 },
    { header: "Half Day", key: "half", width: 9 },
    { header: "On Leave", key: "leave", width: 9 },
    { header: "Absent", key: "absent", width: 8 },
    { header: "Left Early (days)", key: "early", width: 16 },
    { header: "Missed Checkout", key: "missed", width: 16 },
    { header: "Worked (h)", key: "worked", width: 11 },
    { header: "Overtime (h)", key: "overtime", width: 12 },
    { header: "Daily Updates", key: "updates", width: 13 },
    { header: "Updates Missing", key: "updatesMissing", width: 15 },
  ];
  summary.getRow(1).font = header;

  // Daily grid
  const daily = wb.addWorksheet("Daily");
  daily.columns = [
    { header: "Name", key: "name", width: 26 },
    ...data.dateKeys.map((k) => {
      const d = fromDateKey(k);
      return { header: `${d.getUTCDate()} ${WEEKDAYS[d.getUTCDay()].slice(0, 2)}`, key: k, width: 6 };
    }),
  ];
  daily.getRow(1).font = header;

  // Detail
  const detail = wb.addWorksheet("Detail");
  detail.columns = [
    { header: "Date", key: "date", width: 12 },
    { header: "Name", key: "name", width: 26 },
    { header: "Status", key: "status", width: 12 },
    { header: "Leave", key: "leave", width: 16 },
    { header: "In", key: "in", width: 7 },
    { header: "Out", key: "out", width: 7 },
    { header: "Worked (h)", key: "worked", width: 11 },
    { header: "Late", key: "late", width: 6 },
    { header: "Left Early (min)", key: "early", width: 15 },
    { header: "Overtime (min)", key: "overtime", width: 14 },
    { header: "Missed Checkout", key: "missed", width: 15 },
    { header: "Daily Update", key: "update", width: 13 },
    ...(withText ? [{ header: "Update Text", key: "updateText", width: 70 }] : []),
  ];
  detail.getRow(1).font = header;

  for (const { employee, days } of data.people) {
    const count = (s: AttendanceStatusValue) => days.filter((d) => d.status === s).length;
    summary.addRow({
      name: employee.name,
      team: employee.team ?? "",
      leftOn: employee.leftOn ?? "",
      present: count("PRESENT"), wfh: count("WFH"), late: count("LATE"), half: count("HALF_DAY"),
      leave: count("ON_LEAVE"), absent: count("ABSENT"),
      early: days.filter((d) => d.leftEarly).length,
      missed: days.filter((d) => d.missedCheckout).length,
      worked: hours(days.reduce((n, d) => n + (d.workMinutes ?? 0), 0)),
      overtime: hours(days.reduce((n, d) => n + (d.overtimeMinutes ?? 0), 0)),
      updates: days.filter((d) => d.update === "ADDED").length,
      updatesMissing: days.filter((d) => d.update === "MISSING").length,
    });

    daily.addRow({ name: employee.name, ...Object.fromEntries(days.map((d) => [d.dateKey, d.status ? CODES[d.status as AttendanceStatusValue] : ""])) });

    for (const d of days) {
      if (d.isFuture) continue;
      detail.addRow({
        date: d.dateKey,
        name: employee.name,
        status: d.status ? ATTENDANCE_STATUS_LABELS[d.status as AttendanceStatusValue] : "",
        leave: d.leave?.typeName ? `${d.leave.typeName}${d.leave.halfDay ? " (half)" : ""}` : "",
        in: d.checkIn ? to12h(d.checkIn) : "",
        out: d.checkOut ? to12h(d.checkOut) : "",
        worked: d.workMinutes != null ? hours(d.workMinutes) : "",
        late: d.isLate ? "Yes" : "",
        early: d.earlyMinutes ?? "",
        overtime: d.overtimeMinutes ?? "",
        missed: d.missedCheckout ? "Yes" : "",
        update: d.update === "ADDED" ? "Added" : d.update === "MISSING" ? "Missing" : "",
        ...(withText ? { updateText: texts.get(`${employee.id}|${d.dateKey}`) ?? "" } : {}),
      });
    }
  }

  // Legend under the daily grid.
  daily.addRow({});
  daily.addRow({ name: "Codes: " + (Object.keys(CODES) as AttendanceStatusValue[]).map((s) => `${CODES[s]} = ${ATTENDANCE_STATUS_LABELS[s]}`).join(", ") });
  if (withText) detail.getColumn("updateText").alignment = { wrapText: true, vertical: "top" };
  for (const ws of [summary, daily, detail]) ws.views = [{ state: "frozen", xSplit: ws === detail ? 0 : 1, ySplit: 1 }];

  const buffer = await wb.xlsx.writeBuffer();
  audit({ actorId: viewer.id, entity: "Attendance", entityId: label, action: "export", changes: { team: data.teamId, people: data.people.length } });

  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="attendance-${label}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
