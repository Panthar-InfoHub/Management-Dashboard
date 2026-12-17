import { connection } from "next/server";
import { getTeamById, getTeamRecentTasks } from "@/features/teams/queries";
import { getEmployees } from "@/features/employees/queries";
import { getCurrentEmployee, checkPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { notFound } from "next/navigation";
import { TeamDetailClient } from "@/features/teams/components/team-detail-client";

export default async function TeamDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await connection();
  const employee = await getCurrentEmployee();
  const now = new Date();
  const open = { notIn: ["DONE", "CANCELLED"] as ("DONE" | "CANCELLED")[] };
  const [team, allEmployees, canUpdateGlobal, canDelete, tasks, openCount, overdueCount, doneWeek] = await Promise.all([
    getTeamById(id),
    getEmployees(),
    checkPermission("team:update"),
    checkPermission("team:delete"),
    getTeamRecentTasks(id),
    db.task.count({ where: { project: { teamId: id }, status: open } }),
    db.task.count({ where: { project: { teamId: id }, status: { notIn: ["DONE", "CANCELLED", "ON_HOLD"] }, dueDate: { lt: now } } }),
    db.task.count({ where: { project: { teamId: id }, status: "DONE", completedAt: { gte: new Date(now.getTime() - 7 * 86400000) } } }),
  ]);
  const canEdit = canUpdateGlobal || team?.leadId === employee.id;

  if (!team) {
    notFound();
  }

  return <TeamDetailClient 
    team={JSON.parse(JSON.stringify(team))} 
    allEmployees={JSON.parse(JSON.stringify(allEmployees))} 
    tasks={JSON.parse(JSON.stringify(tasks))}
    canEdit={canEdit}
    canDelete={canDelete}
    stats={{ open: openCount, overdue: overdueCount, doneWeek }}
  />;
}
