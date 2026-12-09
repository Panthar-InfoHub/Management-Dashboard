"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, CircleDot, Download, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { generateWeeklyReportAction } from "@/features/reports/actions";
import type { StoredWeeklyReport } from "@/features/reports/store";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const activityCount = (p: StoredWeeklyReport["people"][number]) =>
  p.done.length + p.closedIssues.length + p.updates.length + p.inProgress.length + p.comments.length;

function formatGeneratedAt(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export function WeeklyReportView({ initialReport }: { initialReport: StoredWeeklyReport }) {
  const router = useRouter();
  const [report, setReport] = useState(initialReport);
  const [isPending, startTransition] = useTransition();

  const regenerate = () => {
    startTransition(async () => {
      try {
        const fresh = await generateWeeklyReportAction(report.weekStart, true);
        setReport(fresh);
        if (fresh.model) {
          toast.success("Weekly report regenerated and saved");
        } else {
          toast.warning("AI is unavailable right now — showing live data without saving.");
        }
        router.refresh();
      } catch (err) {
        toast.error(errorMessage(err, "Couldn't regenerate weekly report."));
      }
    });
  };

  const active = report.people.filter((p) => activityCount(p) > 0);
  const idle = report.people.filter((p) => activityCount(p) === 0);
  const tt = report.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <Link href="/reports" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> All Weeks
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">{report.label}</h2>
            {report.partial ? (
              <Badge variant="secondary">In Progress</Badge>
            ) : (
              <Badge variant="outline">Complete</Badge>
            )}
            {report.model ? (
              <Badge variant="outline" className="text-[11px]">
                {report.fromStore ? "Saved" : "Just Generated"}
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[11px]">
                Live Data · AI Unavailable (Not Saved)
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground" suppressHydrationWarning>
            Generated {formatGeneratedAt(report.generatedAt)} IST
            {report.generatedByName ? ` by ${report.generatedByName}` : ""}
            {" · "}
            {report.model ? `AI (${report.model})` : "Direct database data (AI failed, not stored)"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
            <a href={`/api/reports/weekly?week=${report.weekStart}`} target="_blank" rel="noopener">
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </a>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={regenerate}
            disabled={isPending}
            className="shrink-0 gap-1.5"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isPending && "animate-spin")} />
            {isPending ? "Regenerating…" : "Regenerate"}
          </Button>
        </div>
      </div>

      {/* Totals */}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          <dt className="text-xs text-muted-foreground">Tasks done</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{tt.tasksDone}</dd>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">{tt.tasksDonePrev} last week</p>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          <dt className="text-xs text-muted-foreground">Issues closed</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{tt.issuesClosed}</dd>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          <dt className="text-xs text-muted-foreground">Daily updates</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{tt.updates}</dd>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          <dt className="text-xs text-muted-foreground">Active people</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{active.length}</dd>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">of {tt.people} tracked</p>
        </div>
      </dl>

      {/* AI Summary */}
      <Panel title="This Week" description={report.model ? "Summary written from recorded work" : undefined}>
        {report.summary ? (
          <p className="text-sm leading-relaxed text-foreground/90">{report.summary}</p>
        ) : (
          <p className="text-sm text-muted-foreground">
            AI generation failed or wasn&rsquo;t available right now, so this report is showing live data directly and was not saved. Click Regenerate to retry AI.
          </p>
        )}
      </Panel>

      {/* Per-person breakdown */}
      <Panel title="What Each Person Did" description={`${active.length} ${active.length === 1 ? "person" : "people"} with recorded work`}>
        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recorded activity this week.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {active.map((p) => {
              const note = report.writtenPeople[p.id];
              const stats = [
                p.done.length ? `${plural(p.done.length, "task")} done` : null,
                p.closedIssues.length ? `${plural(p.closedIssues.length, "issue")} closed` : null,
                p.updates.length ? plural(p.updates.length, "update") : null,
                p.overdue ? `${p.overdue} overdue now` : null,
              ].filter(Boolean);

              return (
                <li key={p.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <span className="text-sm font-semibold">{p.name}</span>
                      {(p.role || p.teams.length > 0) && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {[p.role, p.teams.join(", ")].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{stats.join(" · ")}</span>
                      {note?.ai && (
                        <span className="inline-flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-[10px]">
                          <Sparkles className="h-2.5 w-2.5" /> AI
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-sm leading-relaxed text-foreground/90">{note?.text ?? ""}</p>
                  {(p.done.length > 0 || p.closedIssues.length > 0) && (
                    <div className="grid gap-3 pt-1 sm:grid-cols-2">
                      {p.done.length > 0 && (
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs">
                          <p className="flex items-center gap-1.5 font-medium text-foreground">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                            Completed tasks ({p.done.length})
                          </p>
                          <ul className="mt-1.5 space-y-1 text-muted-foreground">
                            {p.done.map((t, i) => (
                              <li key={i} className="leading-snug">
                                <span className="text-foreground/90">{t.title}</span>{" "}
                                <span>({t.project})</span>
                                {t.note ? <span className="block text-[11px] text-muted-foreground">Note: {t.note}</span> : null}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {p.closedIssues.length > 0 && (
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs">
                          <p className="flex items-center gap-1.5 font-medium text-foreground">
                            <CircleDot className="h-3.5 w-3.5 text-sky-500" />
                            Issues closed ({p.closedIssues.length})
                          </p>
                          <ul className="mt-1.5 space-y-1 text-muted-foreground">
                            {p.closedIssues.map((iss, i) => (
                              <li key={i} className="leading-snug">
                                <span className="text-foreground/90">{iss.title}</span>
                                {iss.note ? <span className="block text-[11px] text-muted-foreground">Resolution: {iss.note}</span> : null}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                  {(p.inProgress.length > 0 || p.updates.length > 0 || p.comments.length > 0) && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none hover:text-foreground">View in-progress, updates &amp; comments</summary>
                      <div className="mt-2 space-y-2 rounded-lg border border-border/50 bg-muted/20 p-3">
                        {p.inProgress.length > 0 && (
                          <div>
                            <p className="font-medium text-foreground">In progress</p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4">
                              {p.inProgress.map((t, i) => (
                                <li key={i}>{t.title} <span className="text-muted-foreground">({t.project} · {t.status.replace("_", " ").toLowerCase()})</span></li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {p.updates.length > 0 && (
                          <div>
                            <p className="font-medium text-foreground">Daily updates</p>
                            <ul className="mt-1 space-y-1">
                              {p.updates.map((u, i) => (
                                <li key={i}><span className="font-mono">{u.date}:</span> {u.body}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {p.comments.length > 0 && (
                          <div>
                            <p className="font-medium text-foreground">Comments</p>
                            <ul className="mt-1 space-y-1">
                              {p.comments.map((c, i) => (
                                <li key={i}><span className="font-medium text-foreground/90">{c.task}:</span> {c.body}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {idle.length > 0 && (
        <Panel title="No Recorded Work">
          <p className="text-sm text-muted-foreground">
            {idle.map((p) => p.name).join(", ")}. No tasks finished, issues closed, daily updates, or comments this week.
          </p>
        </Panel>
      )}
    </div>
  );
}
