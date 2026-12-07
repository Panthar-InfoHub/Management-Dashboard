import { db } from "@/lib/db";
import { todayKey } from "@/features/attendance/calendar";
import { taskKey } from "@/features/tasks/keys";
import { appUrl, sendEmailsNow } from "@/lib/email/send";
import DeadlineDigestEmail, { deadlineDigestSubject, type DigestBucket, type DigestItem } from "@/emails/deadline-digest";

// Daily deadline digest. One email (and one in-app notification) per person,
// listing tasks and projects that are overdue, due today or due tomorrow.
//
//   Task     → its assignees, the project lead, and all admins
//   Project  → its lead and all admins
//
// General tasks (no project) are private to their people, so admins and leads
// are not told about them. Internal job — NOT a Server Action.

const TZ = "Asia/Kolkata";
const OPEN_TASK = ["TODO", "IN_PROGRESS", "REVIEW", "TESTING"] as const;
const OPEN_PROJECT = ["PLANNING", "ACTIVE", "PAUSED"] as const;
const PER_BUCKET = 15;
const BUCKETS: DigestBucket[] = ["overdue", "today", "tomorrow"];

const dayKey = (d: Date) => todayKey(TZ, d);
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const label = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });

function bucketOf(due: Date, today: string, tomorrow: string): DigestBucket | null {
  const k = dayKey(due);
  if (k < today) return "overdue";
  if (k === today) return "today";
  if (k === tomorrow) return "tomorrow";
  return null;
}

type Entry = { bucket: DigestBucket; sort: string; item: DigestItem };

export async function sendDeadlineDigest(now = new Date()) {
  const today = dayKey(now);
  const tomorrow = addDays(today, 1);
  const horizon = new Date(now.getTime() + 3 * 86400000);

  const [admins, tasks, projects] = await Promise.all([
    db.employee.findMany({ where: { role: { in: ["ADMIN", "SUPER_ADMIN"] }, status: "ACTIVE" }, select: { id: true } }),
    db.task.findMany({
      where: { status: { in: [...OPEN_TASK] }, dueDate: { not: null, lte: horizon } },
      select: {
        id: true, title: true, number: true, projectId: true, dueDate: true,
        project: { select: { name: true, key: true, leadId: true } },
        assignees: { select: { id: true } },
      },
    }),
    db.project.findMany({
      where: { status: { in: [...OPEN_PROJECT] }, endDate: { not: null, lte: horizon } },
      select: { id: true, name: true, endDate: true, leadId: true, team: { select: { name: true } } },
    }),
  ]);
  const adminIds = admins.map((a) => a.id);

  const byPerson = new Map<string, Map<string, Entry>>();
  const add = (personId: string, id: string, entry: Entry) => {
    let m = byPerson.get(personId);
    if (!m) byPerson.set(personId, (m = new Map()));
    m.set(id, entry);
  };

  for (const t of tasks) {
    const bucket = bucketOf(t.dueDate!, today, tomorrow);
    if (!bucket) continue;
    const entry: Entry = {
      bucket,
      sort: t.dueDate!.toISOString(),
      item: { kind: "task", key: taskKey(t), title: t.title, context: t.project?.name ?? "General", dueDate: label(t.dueDate!), url: appUrl(`/tasks/${t.id}`) },
    };
    const people = new Set(t.assignees.map((a) => a.id));
    if (t.project) {
      people.add(t.project.leadId);
      adminIds.forEach((id) => people.add(id));
    }
    people.forEach((id) => add(id, `task:${t.id}`, entry));
  }

  for (const p of projects) {
    const bucket = bucketOf(p.endDate!, today, tomorrow);
    if (!bucket) continue;
    const entry: Entry = {
      bucket,
      sort: p.endDate!.toISOString(),
      item: { kind: "project", key: null, title: p.name, context: p.team.name, dueDate: label(p.endDate!), url: appUrl(`/projects/${p.id}`) },
    };
    new Set([p.leadId, ...adminIds]).forEach((id) => add(id, `project:${p.id}`, entry));
  }

  if (byPerson.size === 0) return { people: 0, sent: 0 };

  // Skip anyone already sent today's digest (a retried or doubled cron run).
  const startOfToday = new Date(`${today}T00:00:00+05:30`);
  const [people, already] = await Promise.all([
    db.employee.findMany({ where: { id: { in: [...byPerson.keys()] }, status: "ACTIVE" }, select: { id: true, email: true, firstName: true } }),
    db.notification.findMany({ where: { type: "DEADLINE_DIGEST", createdAt: { gte: startOfToday }, recipientId: { in: [...byPerson.keys()] } }, select: { recipientId: true } }),
  ]);
  const done = new Set(already.map((n) => n.recipientId));

  const emails: { to: string; subject: string; react: React.ReactElement }[] = [];
  const notifications: { recipientId: string; type: string; title: string; message: string; actionUrl: string }[] = [];

  for (const person of people) {
    if (done.has(person.id)) continue;
    const entries = [...byPerson.get(person.id)!.values()];
    const counts = { overdue: 0, today: 0, tomorrow: 0 };
    for (const e of entries) counts[e.bucket]++;
    const sections = BUCKETS.map((bucket) => ({
      bucket,
      items: entries.filter((e) => e.bucket === bucket).sort((a, b) => a.sort.localeCompare(b.sort)).slice(0, PER_BUCKET).map((e) => e.item),
    })).filter((s) => s.items.length > 0);
    const subject = deadlineDigestSubject(counts);
    emails.push({
      to: person.email,
      subject,
      react: <DeadlineDigestEmail recipientFirstName={person.firstName} counts={counts} sections={sections} url={appUrl("/")} manageUrl={appUrl("/notifications")} />,
    });
    notifications.push({ recipientId: person.id, type: "DEADLINE_DIGEST", title: "Deadline Digest", message: subject.replace("Deadlines: ", ""), actionUrl: "/" });
  }

  if (emails.length === 0) return { people: 0, sent: 0 };
  const enabled = await sendEmailsNow(`deadline-digest/${today}`, emails);
  await db.notification.createMany({ data: notifications });
  return { people: emails.length, sent: enabled ? emails.length : 0 };
}
