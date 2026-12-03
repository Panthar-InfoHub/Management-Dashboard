import { db } from "@/lib/db";
import { getTaskFormOptions } from "@/features/tasks/assignees";
import { getCurrentEmployee, checkPermission } from "@/lib/auth";
import { NewTaskForm } from "@/features/tasks/components/new-task-form";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TaskFormSkeleton } from "@/features/tasks/components/task-form-skeleton";

type Props = { params: Promise<{ id: string }> };

// The form streams in behind a skeleton, so the page shows at once.
export default function EditTaskPage({ params }: Props) {
  return (
    <Suspense fallback={<TaskFormSkeleton />}>
      <EditTaskBody params={params} />
    </Suspense>
  );
}

async function EditTaskBody({ params }: Props) {
  const [{ id }, employee] = await Promise.all([params, getCurrentEmployee()]);

  const task = await db.task.findUnique({
    where: { id },
    include: {
      assignees: true,
      project: {
        include: { members: true }
      }
    }
  });

  if (!task) {
    notFound();
  }

  // Permission check: Only users with global task:update or the creator can modify core details
  // For this project, so project and team leads can edit too.
  const canEditGlobal = await checkPermission("task:update", task.projectId ?? undefined);
  const isCreator = task.creatorId === employee.id;
  const isAssignee = task.assignees.some((a) => a.id === employee.id);
  const isProjectMember = task.project?.members.some((m) => m.employeeId === employee.id);

  if (!canEditGlobal && !isProjectMember && !isAssignee) {
    // If they don't have global edit and are NO LONGER part of the project/task, they lose all access
    notFound();
  }

  if (!canEditGlobal && !isCreator) {
    notFound();
  }

  // Same rules as New Task and as updateTaskAction: see getTaskFormOptions.
  const options = await getTaskFormOptions(task.project ? { id: task.project.id, name: task.project.name } : null);
  return <NewTaskForm {...options} initialData={task} />;
}
