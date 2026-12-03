import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { getTrackerFormOptions, getTrackerPage } from "@/features/issues/queries";
import { IssuesClient } from "@/features/issues/components/issues-client";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ issue?: string }> };

export default function TrackerPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto w-full max-w-7xl p-4 sm:p-6">
      <Suspense fallback={<TrackerSkeleton />}>
        <TrackerBody params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function TrackerSkeleton() {
  return (
    <div className="space-y-5">
      <div className="space-y-2"><Skeleton className="h-3 w-32" /><Skeleton className="h-7 w-72" /><Skeleton className="h-4 w-56" /></div>
      <Skeleton className="h-9 w-full max-w-xl" />
      <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}</div>
    </div>
  );
}

async function TrackerBody({ params, searchParams }: Props) {
  await connection();
  const [{ id }, { issue }] = await Promise.all([params, searchParams]);
  const page = await getTrackerPage(id);
  if (!page) notFound();
  // Settings (teams and people to choose from) only for those who can change them.
  const settings = page.canManage ? await getTrackerFormOptions() : null;
  return <IssuesClient page={page} settings={settings} focusIssueId={typeof issue === "string" ? issue : null} />;
}
