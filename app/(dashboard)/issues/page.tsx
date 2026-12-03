import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Bug } from "lucide-react";
import { PageHeader } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { getTrackerFormOptions, getTrackers } from "@/features/issues/queries";
import { NewTrackerButton } from "@/features/issues/components/new-tracker-button";
import { ACCESS_LABELS, type TrackerAccessValue } from "@/features/issues/rules";

export default function IssuesPage() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <Suspense fallback={<IssuesSkeleton />}>
        <IssuesBody />
      </Suspense>
    </div>
  );
}

function IssuesSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-7 w-32" /><Skeleton className="h-4 w-64" /></div>
      <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}</div>
    </div>
  );
}

async function IssuesBody() {
  await connection();
  const [trackers, options] = await Promise.all([getTrackers(), getTrackerFormOptions()]);
  const button = <NewTrackerButton options={options} canCreate={options.canCreate} />;
  const open = trackers.reduce((n, t) => n + t.open, 0);

  return (
    <>
      <PageHeader
        title="Issues"
        description={trackers.length ? `${trackers.length} tracker${trackers.length === 1 ? "" : "s"} · ${open} open issue${open === 1 ? "" : "s"}` : "Track bugs for a project, or on their own."}
        actions={button}
      />

      {trackers.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed border-border/60 p-12 text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border/50 bg-accent text-muted-foreground"><Bug className="h-6 w-6" /></span>
          <h2 className="text-sm font-semibold">No issue trackers yet</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {options.canCreate ? "Create a tracker to start collecting bugs, for a project or on its own." : "You'll see trackers here once someone gives you access to one."}
          </p>
          {options.canCreate && <div className="mt-6"><NewTrackerButton options={options} canCreate size="default" /></div>}
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          {trackers.map((t) => (
            <li key={t.id}>
              <Link href={`/issues/${t.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none sm:px-5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/70 font-mono text-[11px] font-medium">{t.key}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{t.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t.project ? t.project.name : "No project"} · {t.access === "TEAM" && t.team ? `Team ${t.team.name}` : ACCESS_LABELS[t.access as TrackerAccessValue]}
                  </span>
                </span>
                {t.critical > 0 && <span className="hidden shrink-0 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-700 sm:inline dark:text-red-400">{t.critical} critical</span>}
                <span className="w-20 shrink-0 text-right text-sm">
                  <span className="font-semibold tabular-nums">{t.open}</span> <span className="text-xs text-muted-foreground">open</span>
                  <span className="block text-[11px] text-muted-foreground tabular-nums">{t.total} total</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
