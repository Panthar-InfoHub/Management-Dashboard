import { Suspense } from "react";
import { redirect } from "next/navigation";
import { FileDown } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { recentWeeks, weekLabel } from "@/features/reports/weekly";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function ReportsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Weekly Report</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Tasks, issues, daily updates and attendance for each person, with an AI summary. Opens as a PDF; building it can take up to a minute.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-[480px] w-full rounded-xl" />}>
        <WeekList />
      </Suspense>
    </div>
  );
}

async function WeekList() {
  const me = await getCurrentEmployee();
  if (!isSuperAdmin(me.role)) redirect("/");
  const weeks = recentWeeks(8);

  return (
    <ul className="divide-y divide-border rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
      {weeks.map((w) => (
        <li key={w.start} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{weekLabel(w.start)}</p>
            <p className="text-xs text-muted-foreground">{w.current ? "This week, so far" : "Monday to Sunday"}</p>
          </div>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <a href={`/api/reports/weekly?week=${w.start}`} target="_blank" rel="noopener">
              <FileDown /> Open PDF
            </a>
          </Button>
        </li>
      ))}
    </ul>
  );
}
