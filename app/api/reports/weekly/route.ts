// Weekly report PDF, Super Admin only. ?week=YYYY-MM-DD (any day in the week;
// defaults to last full week). Built on demand: free OpenRouter models write a
// paragraph per person and a summary of the week; usually under a minute.
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { getWeeklyReport, recentWeeks } from "@/features/reports/weekly";
import { writeWeeklyReport } from "@/features/reports/ai";
import { renderWeeklyReportPdf } from "@/features/reports/pdf";
import { audit } from "@/lib/audit";

// Free models can be slow or rate-limited; the AI step tries several in turn.
export const maxDuration = 300;

export async function GET(request: Request) {
  let viewer;
  try {
    viewer = await getCurrentEmployee();
  } catch {
    return new Response("Sign in to view the weekly report.", { status: 401 });
  }
  if (!isSuperAdmin(viewer.role)) return new Response("Only a Super Admin can view the weekly report.", { status: 403 });

  const param = new URL(request.url).searchParams.get("week");
  const week = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : recentWeeks(2)[1].start;

  try {
    const report = await getWeeklyReport(week);
    const written = await writeWeeklyReport(report);
    const pdf = await renderWeeklyReportPdf(report, written);
    audit({ actorId: viewer.id, entity: "WeeklyReport", entityId: report.weekStart, action: "export", changes: { ai: written.model } });
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="weekly-report-${report.weekStart}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("[report] weekly report failed", err);
    return new Response("Weekly report failed. Try again in a minute.", { status: 500 });
  }
}
