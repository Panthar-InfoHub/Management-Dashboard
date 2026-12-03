import { Suspense } from "react";
import { getTaskFormOptions } from "@/features/tasks/assignees";
import { NewTaskForm } from "@/features/tasks/components/new-task-form";
import { TaskFormSkeleton } from "@/features/tasks/components/task-form-skeleton";

type Props = { searchParams: Promise<{ project?: string }> };

// The form needs who you are and what you can assign, so it streams in behind
// a skeleton; the page itself shows at once.
export default function NewTaskPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<TaskFormSkeleton />}>
      <NewTaskBody searchParams={searchParams} />
    </Suspense>
  );
}

async function NewTaskBody({ searchParams }: Props) {
  const [{ project: defaultProject }, options] = await Promise.all([
    searchParams,
    // Same rules as Edit and as createTaskAction: see getTaskFormOptions.
    getTaskFormOptions(),
  ]);
  return <NewTaskForm {...options} defaultProject={options.projects.some((p) => p.id === defaultProject) ? defaultProject : undefined} />;
}
