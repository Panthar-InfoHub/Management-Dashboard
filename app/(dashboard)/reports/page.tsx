import { Suspense } from "react";
import { redirect } from "next/navigation";
import { FileDown } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { dayLabel, getWeeksActivity, recentWeeks, weekLabel, type WeekActivity } from "@/features/reports/weekly";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const WEEKS = 8;

export default function ReportsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Weekly Report</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          A short PDF for each week, Monday to Sunday: total work done and what each person worked on, written by AI. Takes up to a minute to open.
        </p>
      </div>
      <Suspense fallback={<WeekListSkeleton />}>
        <WeekList />
      </Suspense>
    </div>
  );
}

function WeekListSkeleton() {
  return (
    <div className="divide-y divide-border rounded-xl border border-border/70 bg-card">
      {Array.from({ length: WEEKS }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-56" /></div>
          <Skeleton className="h-7 w-24" />
        </div>
      ))}
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function activityLine(a: WeekActivity) {
  const parts = [
    a.tasksDone && `${plural(a.tasksDone, "task")} done`,
    a.issuesClosed && `${plural(a.issuesClosed, "issue")} closed`,
    a.updates && `${plural(a.updates, "daily update")} from ${plural(a.people, "person").replace("persons", "people")}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

async function WeekList() {
  const me = await getCurrentEmployee();
  if (!isSuperAdmin(me.role)) redirect("/");
  const weeks = recentWeeks(WEEKS);
  const activity = await getWeeksActivity(weeks.map((w) => w.start));

  return (
    <ul className="divide-y divide-border rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
      {weeks.map((w) => {
        const line = activityLine(activity[w.start]);
        return (
          <li key={w.start} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{weekLabel(w.start)}</p>
                {w.current ? (
                  <Badge variant="secondary">In Progress</Badge>
                ) : (
                  <Badge variant="outline">Complete</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {dayLabel(w.start)} – {dayLabel(w.end)}
                {w.current ? ` · ${w.daysIn} of 7 days so far` : " · 7 days"}
              </p>
              <p className="text-xs text-muted-foreground">{line ?? "Nothing recorded this week."}</p>
            </div>
            {line ? (
              <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5 self-start sm:self-auto">
                <a href={`/api/reports/weekly?week=${w.start}`} target="_blank" rel="noopener">
                  <FileDown /> Open PDF
                </a>
              </Button>
            ) : (
              <Button variant="outline" size="sm" className="shrink-0 gap-1.5 self-start sm:self-auto" disabledReason="Nothing was recorded this week, so there's nothing to report.">
                <FileDown /> Open PDF
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
