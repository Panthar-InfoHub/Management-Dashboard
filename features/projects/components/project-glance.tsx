"use client";

// A project at a glance, the body of the modal a timeline bar opens (the
// modal's title is the project name): progress, the deadline and its most
// urgent open tasks. Loads when it opens, so the timeline itself stays light.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getProjectGlanceAction } from "@/features/projects/actions";
import type { ProjectGlance as Glance } from "@/features/projects/queries";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = { ACTIVE: "Active", PLANNING: "Planning", PAUSED: "Paused", COMPLETED: "Completed", ARCHIVED: "Archived" };
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** Loads the project when the modal opens, then shows it. */
export function ProjectGlance({ projectId }: { projectId: string }) {
  const [data, setData] = useState<Glance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getProjectGlanceAction(projectId)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorMessage(e, "Couldn't load this project. Try again.")));
    return () => { live = false; };
  }, [projectId]);

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!data) {
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-5 w-40" /><Skeleton className="h-2 w-full" />
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-4 w-full" />)}
      </div>
    );
  }
  return <GlanceBody data={data} />;
}

/** The project's details. Everything here may shrink, so nothing pushes past the modal's edge. */
export function GlanceBody({ data }: { data: Glance }) {
  const daysLeft = data.daysLeft;
  const deadline = daysLeft === null ? "No deadline" : data.open === 0 ? "All done" : daysLeft < 0 ? `${-daysLeft}d past deadline` : daysLeft === 0 ? "Due today" : `${daysLeft}d left`;

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm text-muted-foreground">{[data.lead, data.team].filter(Boolean).join(" · ") || "No lead"}</p>
        <span className="shrink-0 rounded-full border border-border/70 px-2 py-0.5 text-[11px] font-medium">{STATUS_LABEL[data.status] ?? data.status}</span>
      </div>

      <div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-foreground/75" style={{ width: `${data.progress}%` }} /></div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{data.progress}% done</span> · {data.done} of {data.total} tasks ·{" "}
          <span className={cn(daysLeft !== null && daysLeft < 0 && data.open > 0 && "font-medium text-red-700 dark:text-red-400")}>{deadline}</span>
        </p>
      </div>

      <TaskSection title="Overdue" count={data.overdueCount} tasks={data.overdue} tone="late" />
      <TaskSection title="Due in the next 7 days" tasks={data.dueSoon} />
      {data.overdue.length === 0 && data.dueSoon.length === 0 && (
        <p className="text-xs text-muted-foreground">{data.open === 0 ? "Nothing open." : "Nothing overdue or due this week."}</p>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 pt-3">
        <Button asChild variant="outline" size="sm" className="gap-1"><Link href={`/tasks/new?project=${data.id}`}><Plus className="h-3.5 w-3.5" /> Add Task</Link></Button>
        <Button asChild size="sm"><Link href={`/projects/${data.id}`}>Open Project</Link></Button>
      </div>
    </div>
  );
}

function TaskSection({ title, count, tasks, tone }: { title: string; count?: number; tasks: Glance["overdue"]; tone?: "late" }) {
  if (tasks.length === 0) return null;
  const more = (count ?? tasks.length) - tasks.length;
  return (
    <section className="min-w-0">
      <h4 className={cn("mb-1 text-[11px] font-semibold tracking-wide uppercase", tone === "late" ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>
        {title} · {count ?? tasks.length}
      </h4>
      <ul className="space-y-0.5">
        {tasks.map((t) => (
          <li key={t.id}>
            {/* Phones: date and owner under the title. Wider: on the right. Long titles wrap to two lines. */}
            <Link href={`/tasks/${t.id}`} className="flex min-w-0 flex-col gap-0.5 rounded px-1 py-1 text-sm hover:bg-muted sm:flex-row sm:items-baseline sm:gap-3">
              <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
                {t.code && <span className="mr-1.5 font-mono text-[11px] whitespace-nowrap text-muted-foreground">{t.code}</span>}{t.title}
              </span>
              <span className={cn("shrink-0 text-xs tabular-nums", tone === "late" ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>
                {t.due ? shortDate(t.due) : ""}{t.owner ? ` · ${t.owner}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="mt-1 px-1 text-xs text-muted-foreground">and {more} more in the project</p>}
    </section>
  );
}
