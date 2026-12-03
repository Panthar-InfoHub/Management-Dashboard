// Dashboard blocks drawn in plain HTML (no chart library): fast, accessible,
// and readable in both themes.
import Link from "next/link";
import { UserAvatar } from "@/components/ui/user-avatar";
import { taskKey } from "@/features/tasks/keys";
import { ISSUE_STATUS_LABELS, SEVERITY_LABELS, type IssueSeverityValue, type IssueStatusValue } from "@/features/issues/rules";
import type { IssueSummary } from "@/features/dashboard/queries";
import { cn } from "@/lib/utils";

const STAGE_LABELS: Record<string, string> = { TODO: "To Do", IN_PROGRESS: "In Progress", REVIEW: "Review", TESTING: "Testing" };
// Stages are ordered, so they share one neutral ramp from light to dark.
const STAGE_FILL: Record<string, string> = { TODO: "bg-neutral-300 dark:bg-neutral-700", IN_PROGRESS: "bg-neutral-400 dark:bg-neutral-500", REVIEW: "bg-neutral-600 dark:bg-neutral-400", TESTING: "bg-neutral-800 dark:bg-neutral-200" };
const PRIORITY_DOT: Record<string, string> = { CRITICAL: "bg-red-500", HIGH: "bg-orange-500", MEDIUM: "bg-transparent", LOW: "bg-transparent" };

export function StageBreakdown({ stages }: { stages: { status: string; count: number }[] }) {
  const total = stages.reduce((s, x) => s + x.count, 0);
  if (total === 0) return <p className="text-sm text-muted-foreground">No open work.</p>;
  return (
    <div className="space-y-4">
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={stages.map((s) => `${STAGE_LABELS[s.status]} ${s.count}`).join(", ")}>
        {stages.filter((s) => s.count > 0).map((s) => (
          <div key={s.status} className={cn("h-full first:rounded-l-full last:rounded-r-full", STAGE_FILL[s.status])} style={{ width: `${(s.count / total) * 100}%` }} title={`${STAGE_LABELS[s.status]}: ${s.count}`} />
        ))}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {stages.map((s) => (
          <div key={s.status} className="flex items-center justify-between gap-2 text-sm">
            <dt className="flex items-center gap-2 text-muted-foreground"><span className={cn("h-2.5 w-2.5 rounded-sm", STAGE_FILL[s.status])} />{STAGE_LABELS[s.status]}</dt>
            <dd className="font-medium tabular-nums">{s.count}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type WorkloadRow = { id: string; name: string; open: number; overdue: number; issues: number };

/** Each person's open tasks (on track, overdue) and open issues, as one bar. */
export function WorkloadBars({ rows }: { rows: WorkloadRow[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No one owns open tasks or has open issues.</p>;
  const max = Math.max(...rows.map((r) => r.open + r.issues));
  const pct = (n: number) => `${(n / max) * 100}%`;
  return (
    <div className="space-y-3">
      <ul className="space-y-2.5">
        {rows.map((r) => {
          const summary = `${r.open} open task${r.open === 1 ? "" : "s"}${r.overdue ? ` (${r.overdue} overdue)` : ""}, ${r.issues} open issue${r.issues === 1 ? "" : "s"}`;
          return (
            <li key={r.id} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
              <Link href={`/tasks?view=list&assignee=${r.id}`} className="truncate hover:underline">{r.name}</Link>
              <div className="flex h-2 gap-0.5" role="img" aria-label={summary} title={summary}>
                {r.open - r.overdue > 0 && <div className="rounded-full bg-foreground/70" style={{ width: pct(r.open - r.overdue) }} />}
                {r.overdue > 0 && <div className="rounded-full bg-red-500" style={{ width: pct(r.overdue) }} />}
                {r.issues > 0 && <div className="rounded-full bg-violet-500" style={{ width: pct(r.issues) }} />}
              </div>
              <span className="text-right text-xs whitespace-nowrap tabular-nums text-muted-foreground">
                {r.open + r.issues}
                <span className="hidden sm:inline"> · {r.open} task{r.open === 1 ? "" : "s"}, {r.issues} issue{r.issues === 1 ? "" : "s"}</span>
                {r.overdue > 0 && <span className="text-red-600 dark:text-red-400"> · {r.overdue} late</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="flex flex-wrap gap-4 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-foreground/70" /> Tasks on track</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-red-500" /> Tasks overdue</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-500" /> Issues</span>
      </p>
    </div>
  );
}

// Severity as a dot, like task priority in Needs Attention; the label is always beside it or read out.
const SEVERITY_DOT: Record<IssueSeverityValue, string> = {
  CRITICAL: "bg-red-500", HIGH: "bg-orange-500", MEDIUM: "bg-neutral-400 dark:bg-neutral-500", LOW: "bg-neutral-300 dark:bg-neutral-700",
};

/** Open issues by severity, then the most urgent few. */
export function IssueOverview({ summary }: { summary: IssueSummary }) {
  if (summary.open === 0) {
    return <p className="py-4 text-center text-sm text-muted-foreground">{summary.org ? "No open issues." : "No open issues assigned to you."} {summary.closedThisWeek > 0 && `${summary.closedThisWeek} closed this week.`}</p>;
  }
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {summary.bySeverity.map((s) => (
          <div key={s.severity} className="flex items-center justify-between gap-2 text-sm">
            <dt className="flex items-center gap-2 text-muted-foreground"><span className={cn("h-2 w-2 rounded-full", SEVERITY_DOT[s.severity])} />{SEVERITY_LABELS[s.severity]}</dt>
            <dd className={cn("font-medium tabular-nums", s.severity === "CRITICAL" && s.count > 0 && "text-red-600 dark:text-red-400")}>{s.count}</dd>
          </div>
        ))}
      </dl>
      {summary.urgent.length > 0 && (
        <ul className="-mx-5 divide-y divide-border/60 border-t border-border/60" aria-label="Most urgent issues">
          {summary.urgent.map((i) => (
            <li key={i.id}>
              <Link href={i.href} className="flex items-center gap-3 px-5 py-2.5 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", SEVERITY_DOT[i.severity as IssueSeverityValue])} title={`Severity: ${SEVERITY_LABELS[i.severity as IssueSeverityValue]}`} />
                <span className="sr-only">{SEVERITY_LABELS[i.severity as IssueSeverityValue]}:</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{i.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="font-mono">{i.key}</span> · {i.tracker} · {ISSUE_STATUS_LABELS[i.status as IssueStatusValue] ?? i.status}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type AttentionTask = {
  id: string; title: string; priority: string; dueDate: Date | null; number: number | null; projectId: string | null; overdue: boolean;
  project: { id: string; name: string; key: string | null } | null;
  owner: { id: string; firstName: string; lastName: string; avatarUrl: string | null } | null;
};

/** Rows past `phone` are hidden on phones; past `wide` everywhere. CSS only, no client code. */
const capped = (i: number, phone: number, wide: number) => cn(i >= phone && "max-sm:hidden", i >= wide && "hidden");

/** "View all" footer, shown only when some rows are hidden at that width. */
function MoreLink({ href, total, phone, wide, noun }: { href: string; total: number; phone: number; wide: number; noun: string }) {
  if (total <= phone) return null;
  return (
    <Link
      href={href}
      className={cn(
        "-mx-5 -mb-5 mt-1 flex items-center justify-center border-t border-border/60 py-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground",
        total <= wide && "sm:hidden"
      )}
    >
      View all {total} {noun} →
    </Link>
  );
}

export function AttentionList({ tasks, href = "/tasks?view=list&due=OVERDUE,WEEK" }: { tasks: AttentionTask[]; href?: string }) {
  if (tasks.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing overdue or due this week.</p>;
  const PHONE = 5, WIDE = 8;
  return (
    <>
      <ul className="-mx-5 divide-y divide-border/60">
        {tasks.map((t, i) => {
          const due = t.dueDate ? new Date(t.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "";
          const dueCls = t.overdue ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground";
          return (
            <li key={t.id} className={capped(i, PHONE, WIDE)}>
              <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", PRIORITY_DOT[t.priority])} title={`Priority: ${t.priority}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{t.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="font-mono">{taskKey(t)}</span> · {t.project?.name ?? "General"}
                    {/* Phones: the date sits on this line, so the title keeps its width. */}
                    {due && <span className={cn("sm:hidden", dueCls)}> · {t.overdue ? "Overdue " : ""}{due}</span>}
                  </span>
                </span>
                {t.owner && <UserAvatar className="h-6 w-6 shrink-0" user={t.owner} textClassName="text-[9px]" />}
                <span className={cn("hidden w-24 shrink-0 text-right text-xs tabular-nums sm:block", dueCls)}>
                  {t.overdue ? "Overdue · " : ""}{due}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <MoreLink href={href} total={tasks.length} phone={PHONE} wide={WIDE} noun="tasks" />
    </>
  );
}

type DoneTask = {
  id: string; title: string; number: number | null; projectId: string | null; completedAt: Date | null;
  project: { name: string; key: string | null } | null;
  owner: { id: string; firstName: string; lastName: string; avatarUrl: string | null } | null;
};

/** What got finished lately, newest first: the counterpart of Needs Attention. */
export function RecentlyDoneList({ tasks }: { tasks: DoneTask[] }) {
  if (tasks.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing finished in the last 7 days.</p>;
  const PHONE = 5, WIDE = 8;
  return (
    <>
      <ul className="-mx-5 divide-y divide-border/60">
        {tasks.map((t, i) => (
          <li key={t.id} className={capped(i, PHONE, WIDE)}>
            <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{t.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  <span className="font-mono">{taskKey(t)}</span> · {t.project?.name ?? "General"}
                  {t.owner && <span className="sm:hidden"> · {t.owner.firstName}</span>}
                </span>
              </span>
              {t.owner && <UserAvatar className="h-6 w-6 shrink-0" user={t.owner} textClassName="text-[9px]" />}
              <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                {t.completedAt ? new Date(t.completedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <MoreLink href="/tasks" total={tasks.length} phone={PHONE} wide={WIDE} noun="tasks" />
    </>
  );
}

export function StatList({ items }: { items: { label: string; value: number; href?: string; tone?: "critical" }[] }) {
  return (
    <dl className="-mx-5 divide-y divide-border/60">
      {items.map((i) => {
        const body = (
          <>
            <dt className="text-sm text-muted-foreground">{i.label}</dt>
            <dd className={cn("text-sm font-semibold tabular-nums", i.tone === "critical" && i.value > 0 && "text-red-600 dark:text-red-400")}>{i.value}</dd>
          </>
        );
        return i.href ? (
          <Link key={i.label} href={i.href} className="flex items-center justify-between px-5 py-2.5 hover:bg-muted/40">{body}</Link>
        ) : (
          <div key={i.label} className="flex items-center justify-between px-5 py-2.5">{body}</div>
        );
      })}
    </dl>
  );
}
