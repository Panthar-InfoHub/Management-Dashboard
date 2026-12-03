import { getTaskFormOptions } from "@/lib/tasks/assignees";
import { NewTaskForm } from "@/components/tasks/new-task-form";

export default async function NewTaskPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const { project: defaultProject } = await searchParams;
  // Same rules as Edit and as createTaskAction: see getTaskFormOptions.
  const options = await getTaskFormOptions();
  return <NewTaskForm {...options} defaultProject={options.projects.some((p) => p.id === defaultProject) ? defaultProject : undefined} />;
}
