// Weekly report as a PDF (A4 portrait): reads like a weekly note, not a
// spreadsheet. One line of totals, the AI summary, then a paragraph per person.
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { hasActivity, type WeeklyReport } from "@/features/reports/weekly";
import type { WrittenReport } from "@/features/reports/ai";

const c = { text: "#171717", secondary: "#666666", border: "#eaeaea" };

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingBottom: 48, paddingHorizontal: 48, fontFamily: "Helvetica", fontSize: 10.5, color: c.text, lineHeight: 1.5 },
  eyebrow: { fontSize: 8, color: c.secondary, textTransform: "uppercase", letterSpacing: 0.6 },
  h1: { fontFamily: "Helvetica-Bold", fontSize: 20, lineHeight: 1.2, marginTop: 4 },
  sub: { color: c.secondary, fontSize: 9, marginTop: 4 },
  totals: { flexDirection: "row", gap: 24, marginTop: 20, paddingVertical: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border },
  totalValue: { fontFamily: "Helvetica-Bold", fontSize: 16, lineHeight: 1.2 },
  totalLabel: { fontSize: 8.5, color: c.secondary },
  h2: { fontFamily: "Helvetica-Bold", fontSize: 13, marginTop: 24, marginBottom: 8 },
  person: { marginBottom: 14 },
  name: { fontFamily: "Helvetica-Bold", fontSize: 11 },
  meta: { color: c.secondary, fontSize: 8.5 },
  muted: { color: c.secondary },
  footer: { position: "absolute", bottom: 20, left: 48, right: 48, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: c.secondary },
});

// The built-in PDF fonts only cover Latin-1 plus common punctuation; drop anything
// else (emoji, other scripts) so it doesn't render as garbage.
const SAFE = /[^ -~ -ÿ–—‘’“”•…\n]/g;
const t = (v: string) => v.replace(SAFE, "").replace(/[ \t]{2,}/g, " ").trim();
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Total({ value, label }: { value: number; label: string }) {
  return (
    <View>
      <Text style={s.totalValue}>{value}</Text>
      <Text style={s.totalLabel}>{label}</Text>
    </View>
  );
}

function ReportDocument({ report, written, generatedAt }: { report: WeeklyReport; written: WrittenReport; generatedAt: string }) {
  const tt = report.totals;
  const active = report.people.filter(hasActivity);
  const idle = report.people.filter((p) => !hasActivity(p));

  return (
    <Document title={`Weekly Report ${report.label}`} author="Teams" creator="Teams">
      <Page size="A4" style={s.page}>
        <Text style={s.eyebrow}>Weekly Report</Text>
        <Text style={s.h1}>{report.label}</Text>
        <Text style={s.sub}>
          {report.partial ? "Week in progress, so far. " : ""}Generated {generatedAt} IST ·{" "}
          {written.model ? `Written by AI (${t(written.model)}) from daily updates, task and issue notes` : "Written from the app's data without AI"}
        </Text>

        <View style={s.totals}>
          <Total value={tt.tasksDone} label={`tasks done (${tt.tasksDonePrev} last week)`} />
          <Total value={tt.issuesClosed} label="issues closed" />
          <Total value={tt.updates} label="daily updates" />
          <Total value={active.length} label={`of ${tt.people} people with recorded work`} />
        </View>

        <Text style={s.h2}>This Week</Text>
        <Text>{written.summary ? t(written.summary) : <Text style={s.muted}>The AI summary isn&rsquo;t available right now (free models busy or no key). The notes on each person below are complete.</Text>}</Text>

        <Text style={s.h2}>What Each Person Did</Text>
        {active.map((p) => (
          <View key={p.id} style={s.person} wrap={false}>
            <Text style={s.name}>
              {t(p.name)}
              {p.role ? <Text style={s.meta}>{`  ${t(p.role)}`}</Text> : null}
            </Text>
            <Text style={s.meta}>
              {[plural(p.done.length, "task") + " done", plural(p.closedIssues.length, "issue") + " closed", plural(p.updates.length, "update"), p.overdue ? `${p.overdue} overdue now` : null].filter(Boolean).join(" · ")}
            </Text>
            <Text style={{ marginTop: 3 }}>{t(written.people[p.id]?.text ?? "")}</Text>
            {p.done.length > 0 && (
              <Text style={[s.meta, { marginTop: 3 }]}>
                Tasks completed: {t(p.done.map((d) => `${d.title} (${d.project})`).join("; "))}
              </Text>
            )}
            {p.closedIssues.length > 0 && (
              <Text style={[s.meta, { marginTop: 2 }]}>
                Issues closed: {t(p.closedIssues.map((i) => i.title).join("; "))}
              </Text>
            )}
          </View>
        ))}

        {idle.length > 0 && (
          <View style={s.person} wrap={false}>
            <Text style={s.name}>No Recorded Work</Text>
            <Text style={{ marginTop: 3 }}>{t(idle.map((p) => p.name).join(", "))}. No tasks finished, issues closed, daily updates or comments this week.</Text>
          </View>
        )}


        <View style={s.footer} fixed>
          <Text>Weekly Report · {report.label}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export function renderWeeklyReportPdf(report: WeeklyReport, written: WrittenReport) {
  const generatedAt = new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return renderToBuffer(<ReportDocument report={report} written={written} generatedAt={generatedAt} />);
}
