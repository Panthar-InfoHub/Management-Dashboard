// Weekly report as a PDF (A4 landscape). Plain and high-contrast: numbers from
// the database in tables, the AI summary clearly labelled as such.
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { WeeklyReport, PersonRow } from "@/features/reports/weekly";
import type { AiSummary } from "@/features/reports/ai";

const c = { text: "#171717", secondary: "#666666", border: "#eaeaea", soft: "#fafafa", red: "#c62828", green: "#2e7d32" };

const s = StyleSheet.create({
  page: { padding: 32, fontFamily: "Helvetica", fontSize: 9, color: c.text, lineHeight: 1.4 },
  eyebrow: { fontSize: 8, color: c.secondary, textTransform: "uppercase", letterSpacing: 0.6 },
  h1: { fontFamily: "Helvetica-Bold", fontSize: 20, lineHeight: 1.2, marginTop: 4 },
  sub: { color: c.secondary, marginTop: 4 },
  h2: { fontFamily: "Helvetica-Bold", fontSize: 12, marginTop: 18, marginBottom: 6 },
  kpis: { flexDirection: "row", gap: 8, marginTop: 14 },
  kpi: { flex: 1, borderWidth: 1, borderColor: c.border, borderRadius: 6, padding: 8 },
  kpiLabel: { fontSize: 7.5, color: c.secondary },
  kpiValue: { fontFamily: "Helvetica-Bold", fontSize: 16, lineHeight: 1.2, marginTop: 4 },
  kpiDetail: { fontSize: 7.5, color: c.secondary, marginTop: 2 },
  box: { borderWidth: 1, borderColor: c.border, borderRadius: 6, padding: 10 },
  note: { fontSize: 7.5, color: c.secondary, marginTop: 6 },
  bullet: { flexDirection: "row", marginTop: 3 },
  dot: { width: 10 },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.border, paddingVertical: 4 },
  th: { fontFamily: "Helvetica-Bold", fontSize: 7.5, color: c.secondary },
  name: { width: "20%", paddingRight: 6 },
  num: { width: "7.27%", textAlign: "right" },
  person: { borderWidth: 1, borderColor: c.border, borderRadius: 6, padding: 10, marginBottom: 8 },
  personHead: { flexDirection: "row", justifyContent: "space-between" },
  bold: { fontFamily: "Helvetica-Bold" },
  muted: { color: c.secondary },
  footer: { position: "absolute", bottom: 16, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", fontSize: 7.5, color: c.secondary },
});

// The built-in PDF fonts only cover Latin-1 plus common punctuation; drop anything
// else (emoji, other scripts) so it doesn't render as garbage.
const SAFE = /[^ -~ -ÿ–—‘’“”•…\n]/g;
const t = (v: string) => v.replace(SAFE, "").replace(/[ \t]{2,}/g, " ").trim();

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const COLUMNS: { key: keyof PersonRow; label: string }[] = [
  { key: "tasksDone", label: "Tasks Done" },
  { key: "tasksCreated", label: "Tasks Created" },
  { key: "openTasks", label: "Open Tasks" },
  { key: "overdueTasks", label: "Overdue" },
  { key: "issuesClosed", label: "Issues Closed" },
  { key: "issuesReported", label: "Issues Filed" },
  { key: "openIssues", label: "Open Issues" },
  { key: "updates", label: "Updates" },
  { key: "daysWorked", label: "Days" },
  { key: "lateDays", label: "Late" },
  { key: "hours", label: "Hours" },
];

function Kpi({ label, value, detail, tone }: { label: string; value: number; detail?: string; tone?: "red" }) {
  return (
    <View style={s.kpi}>
      <Text style={s.kpiLabel}>{label}</Text>
      <Text style={[s.kpiValue, tone === "red" && value > 0 ? { color: c.red } : {}]}>{value}</Text>
      {detail ? <Text style={s.kpiDetail}>{detail}</Text> : null}
    </View>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <>
      {items.map((x, i) => (
        <View key={i} style={s.bullet}>
          <Text style={s.dot}>•</Text>
          <Text style={{ flex: 1 }}>{t(x)}</Text>
        </View>
      ))}
    </>
  );
}

function Footer({ label }: { label: string }) {
  return (
    <View style={s.footer} fixed>
      <Text>Weekly Report · {label}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

function ReportDocument({ report, ai, generatedAt }: { report: WeeklyReport; ai: AiSummary | null; generatedAt: string }) {
  const tt = report.totals;
  const diff = tt.tasksDone - tt.tasksDonePrev;
  const vsLast = diff === 0 ? "same as last week" : `${diff > 0 ? "+" : "-"}${Math.abs(diff)} vs last week`;

  return (
    <Document title={`Weekly Report ${report.label}`} author="Teams" creator="Teams">
      <Page size="A4" orientation="landscape" style={s.page}>
        <Text style={s.eyebrow}>Weekly Report</Text>
        <Text style={s.h1}>{report.label}</Text>
        <Text style={s.sub}>
          {report.partial ? "Week in progress, figures so far. " : ""}Generated {generatedAt} IST · {tt.people} people · Open and overdue counts are as of generation time.
        </Text>

        <View style={s.kpis}>
          <Kpi label="Tasks Done" value={tt.tasksDone} detail={vsLast} />
          <Kpi label="Tasks Created" value={tt.tasksCreated} />
          <Kpi label="Open Tasks" value={tt.openTasks} />
          <Kpi label="Overdue Tasks" value={tt.overdueTasks} tone="red" />
          <Kpi label="Issues Closed" value={tt.issuesClosed} />
          <Kpi label="Issues Reported" value={tt.issuesReported} />
          <Kpi label="Open Issues" value={tt.openIssues} />
          <Kpi label="Daily Updates" value={tt.updates} />
        </View>

        <Text style={s.h2}>Summary</Text>
        <View style={s.box}>
          {ai ? (
            <>
              <Text>{t(ai.overview)}</Text>
              {ai.highlights.length > 0 && (<><Text style={[s.bold, { marginTop: 8 }]}>Highlights</Text><Bullets items={ai.highlights} /></>)}
              {ai.risks.length > 0 && (<><Text style={[s.bold, { marginTop: 8 }]}>Risks</Text><Bullets items={ai.risks} /></>)}
              <Text style={s.note}>Written by AI ({t(ai.model)}) from the numbers and daily updates in this report. Check it against the tables before acting on it.</Text>
            </>
          ) : (
            <Text style={s.muted}>AI summary unavailable this time (no key, rate limit or model error). The numbers below are complete.</Text>
          )}
        </View>

        {report.projects.length > 0 && (
          <>
            <Text style={s.h2}>Tasks Done by Project</Text>
            <View>
              {report.projects.map((p) => (
                <View key={p.name} style={s.tr}>
                  <Text style={{ flex: 1 }}>{t(p.name)}</Text>
                  <Text style={{ width: 60, textAlign: "right" }}>{p.done}</Text>
                </View>
              ))}
            </View>
          </>
        )}
        <Footer label={report.label} />
      </Page>

      <Page size="A4" orientation="landscape" style={s.page}>
        <Text style={s.h2}>Work by Employee</Text>
        <Text style={[s.note, { marginTop: 0, marginBottom: 6 }]}>
          Tasks Done and Issues Closed count every assignee. Tasks Created and Issues Filed count who created them. Open Tasks, Overdue and Open Issues are as of now. Days counts Present, Late, WFH and half days (0.5).
        </Text>
        <View style={s.tr} fixed>
          <Text style={[s.th, s.name]}>Employee</Text>
          {COLUMNS.map((col) => <Text key={col.key} style={[s.th, s.num]}>{col.label}</Text>)}
        </View>
        {report.people.map((p) => (
          <View key={p.id} style={s.tr} wrap={false}>
            <View style={s.name}>
              <Text style={s.bold}>{t(p.name)}</Text>
              {p.designation ? <Text style={[s.muted, { fontSize: 7.5 }]}>{t(p.designation)}</Text> : null}
            </View>
            {COLUMNS.map((col) => (
              <Text key={col.key} style={[s.num, col.key === "overdueTasks" && p.overdueTasks > 0 ? { color: c.red } : {}]}>
                {String(p[col.key])}
              </Text>
            ))}
          </View>
        ))}
        <Footer label={report.label} />
      </Page>

      <Page size="A4" orientation="landscape" style={s.page}>
        <Text style={s.h2}>Employee Details</Text>
        {report.people.map((p) => (
          <View key={p.id} style={s.person} wrap={false}>
            <View style={s.personHead}>
              <Text style={s.bold}>{t(p.name)}{p.teams.length ? <Text style={s.muted}>{`  ·  ${t(p.teams.join(", "))}`}</Text> : null}</Text>
              <Text style={s.muted}>
                {plural(p.tasksDone, "task")} done · {plural(p.issuesClosed, "issue")} closed · {plural(p.updates, "update")} · {plural(p.daysWorked, "day")}
              </Text>
            </View>
            {ai?.people[p.id] ? <Text style={{ marginTop: 4 }}>{t(ai.people[p.id])}</Text> : null}
            {p.doneTitles.length > 0 && (
              <Text style={[s.muted, { marginTop: 4 }]}>
                Done: {t(p.doneTitles.slice(0, 10).join("; "))}{p.doneTitles.length > 10 ? ` and ${p.doneTitles.length - 10} more` : ""}
              </Text>
            )}
            {p.closedIssueTitles.length > 0 && (
              <Text style={[s.muted, { marginTop: 2 }]}>
                Issues closed: {t(p.closedIssueTitles.slice(0, 8).join("; "))}{p.closedIssueTitles.length > 8 ? ` and ${p.closedIssueTitles.length - 8} more` : ""}
              </Text>
            )}
            {!ai?.people[p.id] && p.tasksDone + p.issuesClosed + p.updates === 0 && <Text style={[s.muted, { marginTop: 4 }]}>No tasks done, issues closed or daily updates this week.</Text>}
          </View>
        ))}
        <Footer label={report.label} />
      </Page>
    </Document>
  );
}

export function renderWeeklyReportPdf(report: WeeklyReport, ai: AiSummary | null) {
  const generatedAt = new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return renderToBuffer(<ReportDocument report={report} ai={ai} generatedAt={generatedAt} />);
}
