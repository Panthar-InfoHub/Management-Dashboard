// Turns raw audit rows into sentences people can read:
//   "Approved Sharad Kumar's Late Arrival request for 1 Dec" + "Counted as Present".
// Ids in an entry (people, tasks, projects, requests…) are looked up in one
// batch per kind, so a page of 50 entries costs a handful of queries.
// Server-only: it reads the database. Something deleted since falls back to
// what the entry itself recorded (a title or a name), or "a deleted …".
import { db } from "@/lib/db";
import { fromDateKey } from "@/features/attendance/calendar";
import { REQUEST_KIND_LABELS, REQUEST_STATUS_LABELS, type RequestKindValue, type RequestStatusValue } from "@/features/leave/rules";
import { FIX_OUTCOME_LABELS, LATE_ARRIVAL_OUTCOME_LABELS, ATTENDANCE_STATUS_LABELS, to12h, type FixOutcome, type LateArrivalOutcome, type AttendanceStatusValue } from "@/features/attendance/rules";
import { PERMISSION_GROUPS } from "@/features/access/permission-list";
import { taskKey } from "@/features/tasks/keys";
import { ISSUE_STATUS_LABELS, type IssueStatusValue } from "@/features/issues/rules";

export type AuditRowInput = { entity: string; entityId: string; action: string; changes: unknown };
export type AuditDescription = { summary: string; details: string[]; href?: string | null };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const PERMISSION_LABELS = new Map<string, string>(PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.label] as [string, string])));

// ─── Formatting ───

/** "2026-12-01" or an ISO timestamp → "1 Dec 2026"; a timestamp with a time keeps it. */
function formatDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return fromDateKey(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }
  const d = new Date(value);
  const midnightUtc = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  return d.toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: midnightUtc ? "UTC" : "Asia/Kolkata",
    ...(midnightUtc ? {} : { hour: "numeric", minute: "2-digit", hour12: true }),
  });
}

function rangeLabel(start: string | null, end: string | null): string {
  if (!start) return "";
  const s = formatDate(start.slice(0, 10));
  if (!end || end.slice(0, 10) === start.slice(0, 10)) return s;
  return `${s} – ${formatDate(end.slice(0, 10))}`;
}

/** "dueDate" → "Due date", "assigneeIds" → "Assignees". */
function fieldLabel(key: string): string {
  const named: Record<string, string> = {
    assigneeIds: "Assignees", ownerId: "Owner", leadId: "Lead", projectId: "Project", teamId: "Team", teamIds: "Teams",
    memberIds: "Members", presetIds: "Access presets", blockedById: "Blocked by", parentId: "Parent task", taskId: "Task",
    checkInAt: "Clock-in", checkOutAt: "Clock-out", checkIn: "Clock-in", checkOut: "Clock-out", lateAfter: "Late after",
    lateOutcome: "Late counts as", weekPattern: "Week pattern", radiusMeters: "Clock-in radius", doneNote: "Done note",
    previousDoneNote: "Earlier done note", excuseLate: "Late excused", halfDay: "Half day", yearlyDays: "Days per year",
  };
  if (named[key]) return named[key];
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "HALF_DAY" → "Half day", "HIGH" → "High". */
function enumLabel(v: string): string {
  if (v in ATTENDANCE_STATUS_LABELS) return ATTENDANCE_STATUS_LABELS[v as AttendanceStatusValue];
  const words = v.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function clip(s: string, n = 80) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// ─── Lookups ───

type Lookups = Awaited<ReturnType<typeof loadLookups>>;

/** Every id an entry mentions, sorted by what it points at. */
function collectIds(rows: AuditRowInput[]) {
  const ids = {
    employees: new Set<string>(), tasks: new Set<string>(), projects: new Set<string>(), teams: new Set<string>(),
    requests: new Set<string>(), attendance: new Set<string>(), balances: new Set<string>(), presets: new Set<string>(),
    leaveTypes: new Set<string>(), announcements: new Set<string>(), offices: new Set<string>(), comments: new Set<string>(),
    updates: new Set<string>(), trackers: new Set<string>(), issues: new Set<string>(),
  };
  const bySubject: Record<string, keyof typeof ids> = {
    Task: "tasks", Project: "projects", Team: "teams", Employee: "employees", EmployeePermission: "employees",
    Request: "requests", Attendance: "attendance", LeaveBalance: "balances", AccessPreset: "presets",
    LeaveType: "leaveTypes", Announcement: "announcements", Office: "offices", Comment: "comments", DailyUpdate: "updates", IssueTracker: "trackers", Issue: "issues",
  };
  const byField: Record<string, keyof typeof ids> = {
    assigneeIds: "employees", ownerId: "employees", leadId: "employees", memberIds: "employees", added: "employees",
    removed: "employees", employeeId: "employees", projectId: "projects", teamId: "teams", teamIds: "teams",
    presetIds: "presets", blockedById: "tasks", parentId: "tasks", taskId: "tasks",
  };
  const addAll = (set: Set<string>, v: unknown) => {
    if (typeof v === "string" && v) set.add(v);
    else if (Array.isArray(v)) v.forEach((x) => addAll(set, x));
  };
  const walk = (changes: unknown) => {
    if (!isObj(changes)) return;
    for (const [k, v] of Object.entries(changes)) {
      if (byField[k]) addAll(ids[byField[k]], v);
      else if (k === "targetId" && typeof v === "string") {
        if (changes.targetType === "PROJECT") ids.projects.add(v);
        else if (changes.targetType === "TASK") ids.tasks.add(v);
      }
      else if (isObj(v)) walk(v); // { before: {...}, after: {...} }
    }
  };
  for (const r of rows) {
    const kind = bySubject[r.entity];
    // Exports and imports use a month, a year or "import" as their id.
    if (kind && r.action !== "export" && r.action !== "import") ids[kind].add(r.entityId);
    walk(r.changes);
  }
  return ids;
}

async function loadLookups(rows: AuditRowInput[]) {
  const ids = collectIds(rows);
  const list = (s: Set<string>) => [...s];
  const none = <T,>() => Promise.resolve([] as T[]);

  const [requests, attendance, balances, comments, updates] = await Promise.all([
    ids.requests.size ? db.request.findMany({
      where: { id: { in: list(ids.requests) } },
      select: {
        id: true, kind: true, startDate: true, endDate: true, halfDay: true, employeeId: true,
        reason: true, decisionNote: true, projectId: true, taskId: true,
        leaveType: { select: { name: true } },
        employee: { select: { firstName: true, lastName: true } },
        project: { select: { name: true, key: true } },
        task: { select: { title: true, number: true, projectId: true, project: { select: { key: true } } } },
      },
    }) : none<never>(),
    ids.attendance.size ? db.attendance.findMany({
      where: { id: { in: list(ids.attendance) } },
      select: { id: true, date: true, employee: { select: { firstName: true, lastName: true } } },
    }) : none<never>(),
    ids.balances.size ? db.leaveBalance.findMany({
      where: { id: { in: list(ids.balances) } },
      select: { id: true, employee: { select: { firstName: true, lastName: true } } },
    }) : none<never>(),
    ids.comments.size ? db.comment.findMany({ where: { id: { in: list(ids.comments) } }, select: { id: true, taskId: true } }) : none<never>(),
    ids.updates.size ? db.dailyUpdate.findMany({
      where: { id: { in: list(ids.updates) } },
      select: { id: true, date: true, employee: { select: { firstName: true, lastName: true } } },
    }) : none<never>(),
  ]);
  const [trackerRows, issueRows] = await Promise.all([
    ids.trackers.size ? db.issueTracker.findMany({ where: { id: { in: list(ids.trackers) } }, select: { id: true, name: true } }) : none<never>(),
    ids.issues.size ? db.issue.findMany({ where: { id: { in: list(ids.issues) } }, select: { id: true, number: true, title: true, tracker: { select: { id: true, key: true } } } }) : none<never>(),
  ]);
  for (const c of comments) ids.tasks.add(c.taskId);

  const [employees, tasks, projects, teams, presets, leaveTypes, announcements, offices] = await Promise.all([
    ids.employees.size ? db.employee.findMany({ where: { id: { in: list(ids.employees) } }, select: { id: true, firstName: true, lastName: true } }) : none<never>(),
    ids.tasks.size ? db.task.findMany({ where: { id: { in: list(ids.tasks) } }, select: { id: true, title: true, number: true, projectId: true, project: { select: { key: true } } } }) : none<never>(),
    ids.projects.size ? db.project.findMany({ where: { id: { in: list(ids.projects) } }, select: { id: true, name: true } }) : none<never>(),
    ids.teams.size ? db.team.findMany({ where: { id: { in: list(ids.teams) } }, select: { id: true, name: true } }) : none<never>(),
    ids.presets.size ? db.accessPreset.findMany({ where: { id: { in: list(ids.presets) } }, select: { id: true, name: true } }) : none<never>(),
    ids.leaveTypes.size ? db.leaveType.findMany({ where: { id: { in: list(ids.leaveTypes) } }, select: { id: true, name: true } }) : none<never>(),
    ids.announcements.size ? db.announcement.findMany({ where: { id: { in: list(ids.announcements) } }, select: { id: true, title: true } }) : none<never>(),
    ids.offices.size ? db.office.findMany({ where: { id: { in: list(ids.offices) } }, select: { id: true, name: true } }) : none<never>(),
  ]);

  const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();
  return {
    employees: new Map(employees.map((e) => [e.id, fullName(e)])),
    tasks: new Map(tasks.map((t) => [t.id, { key: taskKey(t), title: t.title }])),
    projects: new Map(projects.map((p) => [p.id, p.name])),
    teams: new Map(teams.map((t) => [t.id, t.name])),
    presets: new Map(presets.map((p) => [p.id, p.name])),
    leaveTypes: new Map(leaveTypes.map((t) => [t.id, t.name])),
    announcements: new Map(announcements.map((a) => [a.id, a.title])),
    offices: new Map(offices.map((o) => [o.id, o.name])),
    requests: new Map(requests.map((r) => {
      const targetLabel = r.project
        ? (r.project.key ? `${r.project.key} · ${r.project.name}` : r.project.name)
        : r.task
          ? (() => {
              const k = taskKey(r.task);
              return k ? `${k} “${clip(r.task.title, 60)}”` : `“${clip(r.task.title, 60)}”`;
            })()
          : null;
      return [r.id, {
        who: fullName(r.employee),
        kind: r.kind as RequestKindValue,
        leaveType: r.leaveType?.name ?? null,
        halfDay: r.halfDay,
        range: rangeLabel(r.startDate.toISOString(), r.endDate.toISOString()),
        reason: r.reason,
        decisionNote: r.decisionNote,
        projectId: r.projectId,
        taskId: r.taskId,
        targetLabel,
      }];
    })),
    attendance: new Map(attendance.map((a) => [a.id, { who: fullName(a.employee), date: formatDate(a.date.toISOString().slice(0, 10)) }])),
    balances: new Map(balances.map((b) => [b.id, fullName(b.employee)])),
    comments: new Map(comments.map((c) => [c.id, c.taskId])),
    updates: new Map(updates.map((u) => [u.id, { who: fullName(u.employee), date: formatDate(u.date.toISOString().slice(0, 10)) }])),
    trackers: new Map(trackerRows.map((t) => [t.id, t.name])),
    issues: new Map(issueRows.map((i) => [i.id, { label: `${i.tracker.key}-${i.number} “${clip(i.title, 60)}”`, trackerId: i.tracker.id }])),
  };
}

// ─── Values ───

function makeFormatter(L: Lookups) {
  const taskLabel = (id: string, fallbackTitle?: string | null) => {
    const t = L.tasks.get(id);
    if (!t) return fallbackTitle ? `“${clip(fallbackTitle, 60)}”` : "a deleted task";
    return t.key ? `${t.key} “${clip(t.title, 60)}”` : `“${clip(t.title, 60)}”`;
  };
  const person = (id: string) => L.employees.get(id) ?? "someone removed";
  const lookupFor: Record<string, (id: string) => string> = {
    assigneeIds: person, ownerId: person, leadId: person, memberIds: person, added: person, removed: person, employeeId: person,
    projectId: (id) => L.projects.get(id) ?? "a deleted project",
    teamId: (id) => L.teams.get(id) ?? "a deleted team",
    teamIds: (id) => L.teams.get(id) ?? "a deleted team",
    presetIds: (id) => L.presets.get(id) ?? "a deleted preset",
    blockedById: (id) => taskLabel(id), parentId: (id) => taskLabel(id), taskId: (id) => taskLabel(id),
  };

  /** One value, read for a field: ids become names, dates read as dates. */
  const value = (key: string, v: unknown): string => {
    if (v == null || v === "") return key === "projectId" ? "General" : "none";
    if (Array.isArray(v)) return v.length ? v.map((x) => value(key, x)).join(", ") : "none";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "number") return String(v);
    if (isObj(v)) return Object.entries(v).map(([k, x]) => `${fieldLabel(k)} ${value(k, x)}`).join(", ");
    const s = String(v);
    if (lookupFor[key]) return lookupFor[key](s);
    if (key === "permission" || key === "permissions") return PERMISSION_LABELS.get(s) ?? s;
    if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(s)) return formatDate(s);
    if (/^\d{1,2}:\d{2}$/.test(s)) return to12h(s);
    if (/^[A-Z][A-Z_]+$/.test(s)) return enumLabel(s);
    return `“${clip(s)}”`;
  };

  /** A field as a line: "Status: To do → Done", "Assignees: added A; removed B". */
  const line = (key: string, v: unknown): string => {
    const label = fieldLabel(key);
    if (Array.isArray(v) && v.length === 2 && (Array.isArray(v[0]) || Array.isArray(v[1]))) {
      // [before[], after[]] lists: say what was added and removed.
      const before = strs(v[0]), after = strs(v[1]);
      const added = after.filter((x) => !before.includes(x)), removed = before.filter((x) => !after.includes(x));
      const parts = [added.length && `added ${value(key, added)}`, removed.length && `removed ${value(key, removed)}`].filter(Boolean);
      return `${label}: ${parts.length ? parts.join("; ") : "no change"}`;
    }
    if (Array.isArray(v) && v.length === 2 && !isObj(v[0]) && !isObj(v[1])) return `${label}: ${value(key, v[0])} → ${value(key, v[1])}`;
    return `${label}: ${value(key, v)}`;
  };

  /** Every field of a changes object; { before, after } pairs read as "field: before → after". */
  const lines = (changes: unknown, skip: string[] = []): string[] => {
    if (!isObj(changes)) return changes == null ? [] : [String(changes)];
    if (isObj(changes.after)) {
      const before = isObj(changes.before) ? changes.before : {};
      const rest = Object.entries(changes).filter(([k]) => k !== "before" && k !== "after" && !skip.includes(k));
      const diff = Object.entries(changes.after)
        .filter(([k, v]) => !skip.includes(k) && JSON.stringify(before[k]) !== JSON.stringify(v))
        .map(([k, v]) => (k in before ? line(k, [before[k], v]) : line(k, v)));
      return [...diff, ...rest.map(([k, v]) => line(k, v))];
    }
    return Object.entries(changes).filter(([k]) => !skip.includes(k)).map(([k, v]) => line(k, v));
  };

  return { value, line, lines, taskLabel, person };
}

// ─── Sentences ───

const VERBS: Record<string, string> = {
  create: "Created", update: "Edited", delete: "Deleted", status: "Changed status of", members: "Changed members of",
  assign: "Changed assignees on", owner: "Changed owner of", cancel: "Cancelled", restore: "Restored", hold: "Put on hold", resume: "Resumed", blocker: "Changed blocker on",
};

function verbFor(action: string) {
  return VERBS[action] ?? enumLabel(action.toUpperCase());
}

function resolveHref(r: AuditRowInput, L: Lookups): string | null {
  if (r.action === "delete") return null;
  switch (r.entity) {
    case "Task": return L.tasks.has(r.entityId) ? `/tasks/${r.entityId}` : null;
    case "Comment": {
      const taskId = L.comments.get(r.entityId);
      return taskId && L.tasks.has(taskId) ? `/tasks/${taskId}` : null;
    }
    case "Project": return L.projects.has(r.entityId) ? `/projects/${r.entityId}` : null;
    case "Team": return L.teams.has(r.entityId) ? `/teams/${r.entityId}` : null;
    case "Employee":
    case "EmployeePermission": return L.employees.has(r.entityId) ? `/employees/${r.entityId}` : null;
    case "IssueTracker": return L.trackers.has(r.entityId) ? `/issues/${r.entityId}` : null;
    case "Issue": {
      const issue = L.issues.get(r.entityId);
      return issue ? `/issues/${issue.trackerId}?issue=${r.entityId}` : null;
    }
    case "WeeklyReport": return "/reports";
    case "Request": {
      const req = L.requests.get(r.entityId);
      if (req?.projectId) return `/projects/${req.projectId}`;
      if (req?.taskId) return `/tasks/${req.taskId}`;
      return null;
    }
    case "Announcement": return "/announcements";
    case "CalendarDay": return "/calendar";
    case "Office":
    case "LeaveType":
    case "AccessPreset": return "/settings";
    default: return null;
  }
}

export async function describeAuditRows(rows: AuditRowInput[]): Promise<AuditDescription[]> {
  const L = await loadLookups(rows);
  const f = makeFormatter(L);

  const describeOne = (r: AuditRowInput): AuditDescription => {
    const c: Obj = isObj(r.changes) ? r.changes : {};
    const generic = (subject: string, skip: string[] = []): AuditDescription => ({ summary: `${verbFor(r.action)} ${subject}`, details: f.lines(r.changes, skip) });
    const note = (label: string, v: unknown) => (str(v) ? [`${label}: “${clip(str(v)!, 300)}”`] : []);

    switch (r.entity) {
      case "Request": {
        const q = L.requests.get(r.entityId);
        const isTimeline = q?.kind === "TIMELINE_EDIT" || c.kind === "TIMELINE_EDIT";
        const kind = q ? q.leaveType ?? REQUEST_KIND_LABELS[q.kind] : str(c.kind) ? REQUEST_KIND_LABELS[c.kind as RequestKindValue] : "a";
        const half = q?.halfDay ? ` (${q.halfDay === "FIRST_HALF" ? "first half" : q.halfDay === "SECOND_HALF" ? "second half" : "half day"})` : "";
        const what = isTimeline
          ? `${kind} request${q?.targetLabel ? ` on ${q.targetLabel}` : ""}`
          : `${kind}${half} request${q?.range ? ` for ${q.range}` : ""}`;
        const whose = q ? `${q.who}’s ${what}` : `a deleted ${what}`;
        const requestReason = str(c.requestReason) ?? (r.action !== "undo" ? str(c.reason) : null) ?? q?.reason ?? null;
        if (r.action === "create") {
          if (isTimeline) {
            const target = q?.targetLabel ?? (str(c.targetId)
              ? f.value(str(c.targetType) === "PROJECT" ? "projectId" : "taskId", str(c.targetId))
              : "timeline");
            return {
              summary: `Requested timeline edit on ${target}`,
              details: [...f.lines(c, ["kind", "targetType", "targetId", "reason", "requestReason"]), ...note("Request reason", requestReason)],
            };
          }
          const range = q?.range || rangeLabel(str(c.start), str(c.end));
          return {
            summary: `Asked for ${kind}${half}${range ? ` on ${range}` : ""}`,
            details: [
              ...(typeof c.days === "number" && c.days > 0 ? [`${c.days} day${c.days === 1 ? "" : "s"}`] : []),
              ...note("Request reason", requestReason),
            ],
          };
        }
        if (r.action === "approved" || r.action === "rejected") {
          const decisionNote = str(c.note) ?? q?.decisionNote ?? null;
          const decisionLabel = r.action === "rejected" ? "Rejection reason" : "Approval note";
          const details = [
            ...(str(c.lateOutcome) ? [`Counted as ${LATE_ARRIVAL_OUTCOME_LABELS[c.lateOutcome as LateArrivalOutcome] ?? c.lateOutcome}`] : []),
            ...(str(c.fixOutcome) ? [`Counted as ${FIX_OUTCOME_LABELS[c.fixOutcome as FixOutcome] ?? c.fixOutcome}`] : []),
            ...(c.excuseLate === true && !c.lateOutcome && !c.fixOutcome ? ["Late arrival excused"] : []),
            ...(isTimeline ? f.lines(c, ["kind", "note", "reason", "requestReason"]) : []),
            ...note("Request reason", requestReason),
            ...note(decisionLabel, decisionNote),
          ];
          return { summary: `${r.action === "approved" ? "Approved" : "Rejected"} ${whose}`, details };
        }
        if (r.action === "cancel") {
          return {
            summary: `Cancelled ${whose}`,
            details: [
              ...(str(c.from) ? [`It was ${REQUEST_STATUS_LABELS[c.from as RequestStatusValue] ?? c.from}`] : []),
              ...note("Request reason", requestReason),
            ],
          };
        }
        if (r.action === "undo") {
          return {
            summary: `Reopened ${whose}`,
            details: [
              ...(str(c.from) ? [`It was ${REQUEST_STATUS_LABELS[c.from as RequestStatusValue] ?? c.from}, now Pending`] : []),
              ...note("Reopen reason", c.reason),
              ...note("Request reason", requestReason),
            ],
          };
        }
        return generic(whose);
      }

      case "Attendance": {
        if (r.action === "export") return { summary: `Exported attendance for ${r.entityId}`, details: f.lines(c, []) };
        const a = L.attendance.get(r.entityId);
        const day = a ? `${a.who}’s attendance on ${a.date}` : str(c.date) ? `attendance on ${formatDate(c.date as string)}` : "a day’s attendance";
        if (r.action === "make-full-day") return { summary: `Made ${day} a full day`, details: note("Note", c.note) };
        if (r.action === "keep-half-day") return { summary: `Kept ${day} as a half day`, details: note("Note", c.note) };
        if (r.action === "edit") {
          const before = isObj(c.before) ? c.before : {};
          const after = isObj(c.after) ? c.after : {};
          const details: string[] = [];
          if (after.status && before.status !== after.status) details.push(f.line("status", [before.status ?? null, after.status]));
          const time = (v: unknown) => (str(v) ? (/^\d{1,2}:\d{2}$/.test(v as string) ? to12h(v as string) : formatDate(v as string)) : "none");
          if (after.checkIn !== undefined) details.push(`Clock-in: ${time(before.checkInAt)} → ${time(after.checkIn)}`);
          if (after.checkOut !== undefined) details.push(`Clock-out: ${time(before.checkOutAt)} → ${time(after.checkOut)}`);
          return { summary: `Edited ${day}`, details: [...details, ...note("Reason", c.reason)] };
        }
        return generic(day);
      }

      case "Task": {
        const label = f.taskLabel(r.entityId, str(c.title));
        if (r.action === "create") return { summary: `Created task ${label}`, details: f.lines(c, ["title"]) };
        if (r.action === "delete") return { summary: `Deleted task ${label}`, details: f.lines(c, ["title"]) };
        if (r.action === "cancel") return { summary: `Cancelled task ${label}`, details: note("Reason", c.reason) };
        if (r.action === "restore") return { summary: `Restored task ${label}`, details: [] };
        if (r.action === "hold") return { summary: `Put task ${label} on hold`, details: note("Reason", c.reason) };
        if (r.action === "resume") return { summary: `Resumed task ${label}`, details: [] };
        return generic(`task ${label}`);
      }

      case "Comment": {
        const taskId = str(c.taskId) ?? L.comments.get(r.entityId) ?? null;
        const on = taskId ? f.taskLabel(taskId) : "a task";
        if (r.action === "create") return { summary: `Commented on ${on}`, details: [] };
        if (r.action === "delete") return { summary: `Deleted a comment on ${on}`, details: [] };
        return { summary: `Edited a comment on ${on}`, details: f.lines(c, ["taskId"]) };
      }

      case "Project": {
        const name = L.projects.get(r.entityId) ?? str(c.name);
        return generic(name ? `project “${name}”` : "a deleted project");
      }

      case "Team": {
        const name = L.teams.get(r.entityId) ?? str(c.name);
        return generic(name ? `team “${name}”` : "a deleted team");
      }

      case "Employee": {
        const who = L.employees.get(r.entityId) ?? str(c.email) ?? "someone removed";
        if (r.action === "create") return { summary: `Added ${who}`, details: f.lines(c) };
        if (r.action === "update") return { summary: `Edited ${who}’s profile`, details: f.lines(c) };
        if (r.action === "delete") return { summary: `Deleted ${who}`, details: [] };
        if (r.action === "code") return { summary: `Gave ${who} an employee code`, details: f.lines(c) };
        if (r.action === "offboard") return { summary: `Offboarded ${who}`, details: f.lines(c) };
        return { summary: `Recorded a ${enumLabel(r.action.toUpperCase()).toLowerCase()} for ${who}`, details: f.lines(c) };
      }

      case "EmployeePermission": {
        const who = L.employees.get(r.entityId) ?? "someone removed";
        const perm = str(c.permission) ? `“${PERMISSION_LABELS.get(c.permission as string) ?? c.permission}”` : "a permission";
        const where = str(c.projectId) ? ` on project ${f.value("projectId", c.projectId)}` : " for every project";
        if (r.action === "grant") return { summary: `Gave ${who} ${perm}${where}`, details: [] };
        if (r.action === "revoke") return { summary: `Took ${perm} away from ${who}${where.replace(" for", ",")}`, details: [] };
        if (r.action === "presets") return { summary: `Changed ${who}’s access presets`, details: f.lines(c) };
        if (r.action === "set") return { summary: `Changed ${who}’s permissions`, details: f.lines(c) };
        return generic(`access for ${who}`);
      }

      case "LeaveBalance": {
        if (r.action === "export") return { summary: `Exported the leave report for ${r.entityId}`, details: f.lines(c) };
        const who = L.balances.get(r.entityId) ?? "someone";
        const delta = typeof c.delta === "number" ? c.delta : null;
        const type = str(c.leaveType) ?? "leave";
        return {
          summary: delta != null ? `${delta >= 0 ? "Added" : "Removed"} ${Math.abs(delta)} ${type} day${Math.abs(delta) === 1 ? "" : "s"} ${delta >= 0 ? "to" : "from"} ${who}’s balance` : `Adjusted ${who}’s ${type} balance`,
          details: [...(typeof c.year === "number" ? [`Year: ${c.year}`] : []), ...note("Note", c.note)],
        };
      }

      case "CalendarDay": {
        if (r.action === "import") {
          const added = strs(c.added);
          return { summary: `Imported ${added.length} holiday${added.length === 1 ? "" : "s"}`, details: added.map((a) => { const [d, ...n] = a.split(" "); return `${formatDate(d)} · ${n.join(" ")}`; }) };
        }
        const kind = str(c.kind) ? enumLabel(c.kind as string).toLowerCase() : "calendar day";
        const name = str(c.name) ? ` “${c.name}”` : "";
        const dates = strs(c.dates);
        const range = str(c.from) ? rangeLabel(str(c.from), str(c.to)) : dates.length ? rangeLabel(dates[0], dates[dates.length - 1]) : str(c.date) ? formatDate(c.date as string) : "";
        const verb = r.action === "create" ? "Added" : r.action === "delete" ? "Removed" : "Changed";
        return { summary: `${verb} ${kind}${name}${range ? ` on ${range}` : ""}`, details: [] };
      }

      case "LeaveType": {
        const name = L.leaveTypes.get(r.entityId) ?? str(c.name) ?? (isObj(c.after) ? str(c.after.name) : null);
        return generic(name ? `leave type “${name}”` : "a leave type");
      }

      case "AccessPreset": {
        const name = L.presets.get(r.entityId) ?? (Array.isArray(c.name) ? str(c.name[1]) : str(c.name));
        return generic(name ? `access preset “${name}”` : "an access preset");
      }

      case "Office":
        return generic(`office settings${L.offices.get(r.entityId) ? ` for “${L.offices.get(r.entityId)}”` : ""}`);

      case "Announcement": {
        const title = L.announcements.get(r.entityId) ?? (Array.isArray(c.title) ? str(c.title[1]) : str(c.title));
        if (r.action === "create") return { summary: `Posted announcement “${clip(title ?? "", 60)}”`, details: f.lines(c, ["title"]) };
        return generic(title ? `announcement “${clip(title, 60)}”` : "an announcement");
      }

      case "DailyUpdate": {
        const u = L.updates.get(r.entityId);
        const date = u?.date ?? (str(c.date) ? formatDate(c.date as string) : "");
        const verb = r.action === "create" ? "Added" : r.action === "delete" ? "Deleted" : "Edited";
        return { summary: `${verb} ${u && r.action !== "create" ? `${u.who}’s ` : ""}daily update${date ? ` for ${date}` : ""}`, details: f.lines(c, ["date"]) };
      }

      case "IssueTracker": {
        const name = L.trackers.get(r.entityId) ?? (Array.isArray(c.name) ? str(c.name[1]) : str(c.name));
        return generic(name ? `issue tracker “${name}”` : "an issue tracker", ["name"]);
      }

      case "Issue": {
        const found = L.issues.get(r.entityId);
        const label = found?.label ?? (str(c.key) ? `${c.key}${str(c.title) ? ` “${clip(c.title as string, 60)}”` : ""}` : str(c.title) ? `issue “${clip(c.title as string, 60)}”` : "a deleted issue");
        if (r.action === "create") return { summary: `Reported ${label}`, details: f.lines(c, ["title"]) };
        if (r.action === "status" && Array.isArray(c.status)) {
          const to = str(c.status[1]);
          return { summary: `Moved ${label} to ${to ? ISSUE_STATUS_LABELS[to as IssueStatusValue] ?? enumLabel(to) : "a new status"}`, details: note("Note", c.note) };
        }
        return generic(label, ["title", "key"]);
      }

      case "WeeklyReport": {
        const week = /^\d{4}-\d{2}-\d{2}$/.test(r.entityId) ? formatDate(r.entityId) : r.entityId;
        const verb = r.action === "create" ? "Generated" : r.action === "update" ? "Regenerated" : "Exported";
        return { summary: `${verb} weekly report for week of ${week}`, details: f.lines(c) };
      }

      case "AuditLog":
        return { summary: `Cleared audit entries older than ${c.months ?? "?"} months`, details: typeof c.deleted === "number" ? [`${c.deleted} entries removed`] : [] };

      default:
        return generic(`${r.entity}`);
    }
  };

  return rows.map((r) => ({ ...describeOne(r), href: resolveHref(r, L) }));
}
