import { Suspense } from "react";
import { connection } from "next/server";
import { getProjectsList } from "@/features/projects/queries";
import { ProjectsClient } from "@/features/projects/components/projects-client";
import { getCurrentEmployee, checkPermission } from "@/lib/auth";
import { projectsWithPermission } from "@/features/access/permissions";
import { db } from "@/lib/db";
import { ProjectsBodySkeleton } from "./skeleton";

export default function ProjectsPage() {
  return (
    <div className="mx-auto w-full max-w-7xl p-4 sm:p-6">
      <Suspense fallback={<ProjectsBodySkeleton />}>
        <ProjectsDataAsync />
      </Suspense>
    </div>
  );
}

async function ProjectsDataAsync() {
  await connection();
  const [canCreate, me, projects] = await Promise.all([
    checkPermission("project:create"),
    getCurrentEmployee(),
    getProjectsList()
  ]);
  // Admins and anyone granted project:update edit every project; leads edit
  // the projects they or their team lead, plus active project-scoped grants.
  const editableWhere = await projectsWithPermission(me, ["project:update"]);
  const editableIds = !editableWhere.OR
    ? projects.map((p) => p.id)
    : editableWhere.OR.length === 0
      ? []
      : (await db.project.findMany({ where: { OR: editableWhere.OR }, select: { id: true } })).map((p) => p.id);
  return <ProjectsClient initialProjects={projects} canCreate={canCreate} editableIds={editableIds} />;
}
