// Weekly report export & JSON endpoint, Super Admin only. ?week=YYYY-MM-DD (any day
// in the week; defaults to last full week). Reuses the stored report when already
// AI-generated, otherwise fetches live data and runs AI (storing only if AI succeeds).
// Returns PDF by default; pass ?format=json for structured JSON or ?refresh=1 to regenerate.
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { recentWeeks } from "@/features/reports/weekly";
import { getOrGenerateWeeklyReport, toPdfPayload } from "@/features/reports/store";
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

  const url = new URL(request.url);
  const param = url.searchParams.get("week");
  const week = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : recentWeeks(2)[1].start;
  const force = url.searchParams.get("refresh") === "1";
  const format = url.searchParams.get("format");

  try {
    const stored = await getOrGenerateWeeklyReport(viewer.id, week, { force });

    if (format === "json") {
      return Response.json(stored, { headers: { "Cache-Control": "private, no-store" } });
    }

    const { report, written } = toPdfPayload(stored);
    const pdf = await renderWeeklyReportPdf(report, written);

    audit({
      actorId: viewer.id,
      entity: "WeeklyReport",
      entityId: report.weekStart,
      action: "export",
      changes: { ai: written.model, fromStore: stored.fromStore },
    });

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
