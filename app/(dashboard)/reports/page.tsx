import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Download, Eye, Sparkles } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { dayLabel, getWeeksActivity, recentWeeks, weekLabel, type WeekActivity } from "@/features/reports/weekly";
import { getOrGenerateWeeklyReport, listStoredWeeklyReportMeta } from "@/features/reports/store";
import { WeeklyReportView } from "@/features/reports/components/weekly-report-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ParamsSuspense } from "@/components/ui/params-suspense";

export const maxDuration = 300;

const WEEKS = 8;

type Params = { week?: string };

export default function ReportsPage({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Weekly Report</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Monday to Sunday summaries of tasks, issues, and daily updates. Stored once AI succeeds; live data is always shown if AI is unavailable.
        </p>
      </div>
      <ParamsSuspense fallback={<ReportsSkeleton />}>
        <ReportsBody searchParams={searchParams} />
      </ParamsSuspense>
    </div>
  );
}

function ReportsSkeleton() {
  return (
    <div className="divide-y divide-border rounded-xl border border-border/70 bg-card">
      {Array.from({ length: WEEKS }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-56" /></div>
          <Skeleton className="h-7 w-28" />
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

async function ReportsBody({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const [me, params] = await Promise.all([getCurrentEmployee(), searchParams]);
  if (!isSuperAdmin(me.role)) redirect("/");

  const requestedWeek = params.week && /^\d{4}-\d{2}-\d{2}$/.test(params.week) ? params.week : null;
  if (requestedWeek) {
    const report = await getOrGenerateWeeklyReport(me.id, requestedWeek);
    return <WeeklyReportView initialReport={report} />;
  }

  const weeks = recentWeeks(WEEKS);
  const starts = weeks.map((w) => w.start);
  const [activity, stored] = await Promise.all([
    getWeeksActivity(starts),
    listStoredWeeklyReportMeta(starts),
  ]);

  return (
    <ul className="divide-y divide-border rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
      {weeks.map((w) => {
        const line = activityLine(activity[w.start]);
        const saved = stored.get(w.start);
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
                {saved && (
                  <Badge variant="outline" className="text-[10px]">
                    Generated
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {dayLabel(w.start)} – {dayLabel(w.end)}
                {w.current ? ` · ${w.daysIn} of 7 days so far` : " · 7 days"}
              </p>
              <p className="text-xs text-muted-foreground">{line ?? "Nothing recorded this week."}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              {(saved || line) && (
                <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
                  <a href={`/api/reports/weekly?week=${w.start}`} target="_blank" rel="noopener">
                    <Download className="h-3.5 w-3.5" /> Export PDF
                  </a>
                </Button>
              )}
              {saved ? (
                <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
                  <Link href={`/reports?week=${w.start}`}>
                    <Eye className="h-3.5 w-3.5" /> View Report
                  </Link>
                </Button>
              ) : line ? (
                <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
                  <Link href={`/reports?week=${w.start}`}>
                    <Sparkles className="h-3.5 w-3.5" /> Generate Report
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" className="shrink-0 gap-1.5" disabledReason="Nothing was recorded this week, so there's nothing to report.">
                  <Sparkles className="h-3.5 w-3.5" /> Generate Report
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
