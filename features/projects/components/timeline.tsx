"use client";

// A plain timeline: one bar per row from its start day to its end day, a line
// for today, and the same items as a week-by-week agenda on phones (bars don't
// fit a small screen). Used for a project's tasks and for all projects.
// Days are India's calendar days ("YYYY-MM-DD"), the same as everywhere else.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type TimelineTone = "todo" | "active" | "warn" | "late" | "done";

export type TimelineRow = {
  id: string;
  href: string;
  title: string;
  code?: string | null;
  /** First day ("YYYY-MM-DD"); null: only the end day is known. */
  start: string | null;
  /** Last day: due date or deadline. null with no start: undated. */
  end: string | null;
  tone: TimelineTone;
  /** Always shown as text next to the bar: colour is never the only signal. */
  statusLabel: string;
  who?: string | null;
  /** 0–100, drawn as a fill inside the bar (projects). */
  progress?: number | null;
  /** A subtask under the row above. */
  indent?: boolean;
};

export type TimelineGroup = { id: string; label: string; rows: TimelineRow[] };

const COMPANY_TZ = "Asia/Kolkata";
const DAY_MS = 86_400_000;

/** A stored moment as India's calendar day. */
export function dayKey(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return new Date(value).toLocaleDateString("en-CA", { timeZone: COMPANY_TZ });
}

const toMs = (key: string) => Date.parse(`${key}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (key: string, n: number) => fromMs(toMs(key) + n * DAY_MS);
const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS);
const shortDate = (key: string) => new Date(toMs(key)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const ZOOMS = { week: { label: "Weeks", px: 32 }, month: { label: "Months", px: 12 }, quarter: { label: "Quarters", px: 4 } } as const;
type Zoom = keyof typeof ZOOMS;

const BAR: Record<TimelineTone, string> = {
  todo: "border border-dashed border-foreground/35 bg-background",
  active: "border border-blue-600/50 bg-blue-500/20",
  warn: "border border-amber-600/60 bg-amber-500/20",
  late: "border border-red-600/60 bg-red-500/15",
  done: "border border-emerald-600/40 bg-emerald-500/15",
};
const LABEL: Record<TimelineTone, string> = {
  todo: "text-muted-foreground",
  active: "text-blue-700 dark:text-blue-400",
  warn: "text-amber-700 dark:text-amber-400",
  late: "text-red-700 dark:text-red-400",
  done: "text-emerald-700 dark:text-emerald-400",
};

const LEFT_W = 240;
const ROW_H = 40;

export function Timeline({
  groups,
  markers = [],
  emptyText,
  doneLabel = "done",
  openEndLabel = "No end date",
  peek,
}: {
  groups: TimelineGroup[];
  /** Extra dated lines, e.g. a project's start and deadline. */
  markers?: { day: string; label: string }[];
  emptyText: string;
  /** What finished rows are called in the toggle: "done", "completed". */
  doneLabel?: string;
  /** Shown on a row with a start but no end ("No deadline", "No due date"). */
  openEndLabel?: string;
  /** Details shown in a modal when a row is clicked, instead of going to its page. */
  peek?: (row: TimelineRow) => ReactNode;
}) {
  const [zoom, setZoom] = useState<Zoom>("month");
  const [showDone, setShowDone] = useState(false);
  const today = dayKey(new Date())!;

  const all = groups.flatMap((g) => g.rows);
  const doneCount = all.filter((r) => r.tone === "done").length;
  const visible = (r: TimelineRow) => showDone || r.tone !== "done";
  const shown = groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => visible(r) && (r.start || r.end)) }))
    .filter((g) => g.rows.length > 0);
  const undated = all.filter((r) => visible(r) && !r.start && !r.end);

  // Range: every bar, marker and today, padded, starting on a Monday.
  const range = useMemo(() => {
    const keys = [today, ...markers.map((m) => m.day), ...shown.flatMap((g) => g.rows.flatMap((r) => [r.start, r.end]))].filter(Boolean) as string[];
    const min = keys.reduce((a, b) => (b < a ? b : a));
    const max = keys.reduce((a, b) => (b > a ? b : a));
    let from = addDays(min, -3);
    from = addDays(from, -((new Date(toMs(from)).getUTCDay() + 6) % 7)); // back to Monday
    const to = addDays(max, 14); // room for the label after the last bar
    return { from, days: daysBetween(from, to) + 1 };
  }, [today, markers, shown]);

  const px = ZOOMS[zoom].px;
  const width = range.days * px;
  const x = (key: string) => daysBetween(range.from, key) * px;

  // Open on today rather than the far left.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, x(today) - (el.clientWidth - LEFT_W) / 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, range.from]);

  // Header: month names at each month's first day; Monday dates when zoomed in enough.
  const months: { key: string; label: string }[] = [];
  const mondays: string[] = [];
  for (let i = 0; i < range.days; i++) {
    const k = addDays(range.from, i);
    if (k.endsWith("-01") || i === 0) months.push({ key: k, label: new Date(toMs(k)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) });
    if (i % 7 === 0) mondays.push(k);
  }

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Zoom" className="hidden rounded-lg border border-border p-0.5 md:flex">
        {(Object.keys(ZOOMS) as Zoom[]).map((z) => (
          <button key={z} type="button" role="radio" aria-checked={zoom === z} onClick={() => setZoom(z)}
            className={cn("rounded-md px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", zoom === z ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
            {ZOOMS[z].label}
          </button>
        ))}
      </div>
      {doneCount > 0 && (
        <button type="button" onClick={() => setShowDone((v) => !v)} aria-pressed={showDone}
          className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          {showDone ? `Hide ${doneLabel}` : `Show ${doneLabel} (${doneCount})`}
        </button>
      )}
    </div>
  );

  if (shown.length === 0 && undated.length === 0) {
    return (
      <div className="space-y-3">
        {controls}
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {controls}

      {/* Desktop and tablet: the chart */}
      {shown.length > 0 && (
        <div ref={scroller} className="hidden overflow-x-auto rounded-lg border border-border/70 md:block">
          <div style={{ width: LEFT_W + width }} className="relative">
            {/* Scale */}
            <div className="sticky top-0 z-20 flex border-b border-border/70 bg-card">
              <div style={{ width: LEFT_W }} className="sticky left-0 z-10 shrink-0 border-r border-border/70 bg-card" />
              <div className="relative h-11" style={{ width }}>
                {months.map((m) => (
                  <span key={m.key} style={{ left: x(m.key) }} className="absolute top-1 border-l border-border/70 pl-1.5 text-[11px] font-medium whitespace-nowrap">{m.label}</span>
                ))}
                {zoom !== "quarter" && mondays.map((k) => (
                  <span key={k} style={{ left: x(k) }} className="absolute bottom-1 pl-1 font-mono text-[10px] text-muted-foreground tabular-nums">{Number(k.slice(8))}</span>
                ))}
              </div>
            </div>

            {/* Week lines, markers and today, behind the rows */}
            <div aria-hidden className="pointer-events-none absolute top-11 bottom-0" style={{ left: LEFT_W, width }}>
              {mondays.map((k) => <span key={k} style={{ left: x(k) }} className="absolute inset-y-0 border-l border-border/40" />)}
              {markers.map((m) => (
                <span key={m.label} style={{ left: x(m.day) }} className="absolute inset-y-0 border-l border-dashed border-foreground/40">
                  <span className="absolute top-0.5 left-1 rounded bg-muted px-1 text-[10px] whitespace-nowrap text-muted-foreground">{m.label}</span>
                </span>
              ))}
              <span style={{ left: x(today) + px / 2 }} className="absolute inset-y-0 border-l-2 border-red-500/70">
                <span className="absolute -top-px left-1 rounded bg-red-500 px-1 text-[10px] font-medium text-white">Today</span>
              </span>
            </div>

            {shown.map((g) => (
              <div key={g.id}>
                <div className="sticky left-0 flex h-7 items-center bg-muted/40 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase" style={{ width: LEFT_W + width }}>
                  <span className="sticky left-3">{g.label} · {g.rows.length}</span>
                </div>
                {g.rows.map((r) => {
                  const start = r.start ?? r.end!;
                  // Started, no end yet: the bar runs to the edge of the chart and fades out.
                  const openEnded = !!r.start && !r.end;
                  const end = r.end && r.end >= start ? r.end : start;
                  const left = x(start);
                  const barW = openEnded ? Math.max(px, width - left) : Math.max(px, (daysBetween(start, end) + 1) * px);
                  return (
                    <div key={r.id} className="group flex border-b border-border/40 last:border-b-0 hover:bg-muted/30" style={{ height: ROW_H }}>
                      <div style={{ width: LEFT_W }} className={cn("sticky left-0 z-10 flex shrink-0 flex-col justify-center border-r border-border/70 bg-card px-3 group-hover:bg-muted", r.indent && "pl-7")}>
                        <Link href={r.href} className="truncate text-sm hover:underline" title={r.title}>
                          {r.code && <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">{r.code}</span>}{r.title}
                        </Link>
                        {r.who && <span className="truncate text-[11px] text-muted-foreground">{r.who}</span>}
                      </div>
                      <div className="relative" style={{ width }}>
                        <Opener
                          row={r}
                          peek={peek}
                          title={`${r.title} · ${r.statusLabel} · ${openEnded ? `From ${shortDate(start)} · ${openEndLabel}` : `${r.start && r.start !== end ? `${shortDate(start)} – ` : ""}${shortDate(end)}`}`}
                          style={{ left, width: barW }}
                          className={cn(
                            "absolute top-2.5 h-5 overflow-hidden rounded focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", BAR[r.tone],
                            openEnded && "rounded-r-none border-r-0 [mask-image:linear-gradient(to_right,black_70%,transparent)]",
                          )}
                        >
                          {/* Progress on an open-ended bar would read against an invented length: shown as text only. */}
                          {r.progress != null && !openEnded && <span className="absolute inset-y-0 left-0 bg-foreground/15" style={{ width: `${r.progress}%` }} />}
                        </Opener>
                        {/* The label sits after the bar. An open-ended bar has no end, so it goes inside, from today
                            on: the chart opens scrolled to today, so it's in view. */}
                        <span style={{ left: openEnded ? Math.max(left, x(today) + px) + 8 : left + barW + 6 }} className={cn("pointer-events-none absolute top-3 text-[11px] font-medium whitespace-nowrap", LABEL[r.tone])}>
                          {r.statusLabel}{r.progress != null ? ` · ${r.progress}%` : ""}{openEnded ? ` · ${openEndLabel}` : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Phones: the same items by week */}
      <Agenda rows={shown.flatMap((g) => g.rows)} today={today} openEndLabel={openEndLabel} peek={peek} />

      {undated.length > 0 && (
        <div className="rounded-lg border border-dashed border-border px-3 py-2.5">
          <p className="text-xs font-medium text-muted-foreground">No dates yet · {undated.length} <span className="font-normal">(set a start or due date to place them on the timeline)</span></p>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {undated.map((r) => (
              <li key={r.id}><Link href={r.href} className="text-sm hover:underline">{r.code && <span className="mr-1 font-mono text-[11px] text-muted-foreground">{r.code}</span>}{r.title}</Link></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Phones: by when it ends (due date or deadline), most urgent first. No indent for
 *  subtasks here: sorted by date, one may not sit under its main task. */
function Agenda({ rows, today, openEndLabel, peek }: { rows: TimelineRow[]; today: string; openEndLabel: string; peek?: (row: TimelineRow) => ReactNode }) {
  const weekEnd = addDays(today, 6 - ((new Date(toMs(today)).getUTCDay() + 6) % 7)); // this Sunday
  const buckets: { id: string; label: string; rows: TimelineRow[] }[] = [
    { id: "late", label: "Overdue", rows: [] },
    { id: "week", label: "This week", rows: [] },
    { id: "next", label: "Next week", rows: [] },
    { id: "later", label: "Later", rows: [] },
    { id: "open", label: openEndLabel, rows: [] },
    { id: "done", label: "Done", rows: [] },
  ];
  for (const r of [...rows].sort((a, b) => (a.end ?? a.start ?? "").localeCompare(b.end ?? b.start ?? ""))) {
    const end = r.end ?? r.start!;
    const id = r.tone === "done" ? "done" : !r.end ? "open" : end < today ? "late" : end <= weekEnd ? "week" : end <= addDays(weekEnd, 7) ? "next" : "later";
    buckets.find((b) => b.id === id)!.rows.push(r);
  }
  return (
    <div className="space-y-4 md:hidden">
      {buckets.filter((b) => b.rows.length > 0).map((b) => (
        <section key={b.id}>
          <h3 className={cn("mb-1.5 text-xs font-semibold tracking-wide uppercase", b.id === "late" ? "text-red-700 dark:text-red-400" : "text-muted-foreground")}>{b.label} · {b.rows.length}</h3>
          <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
            {b.rows.map((r) => (
              <li key={r.id} className="px-3 py-2.5">
                <Opener row={r} peek={peek} className="block w-full text-left text-sm font-medium">{r.code && <span className="mr-1.5 font-mono text-[11px] font-normal text-muted-foreground">{r.code}</span>}{r.title}</Opener>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <span className={cn("font-medium", LABEL[r.tone])}>{r.statusLabel}{r.progress != null ? ` · ${r.progress}%` : ""}</span>
                  {" · "}{!r.end ? `From ${shortDate(r.start!)}` : r.start && r.start !== r.end ? `${shortDate(r.start)} – ${shortDate(r.end)}` : `Due ${shortDate(r.end)}`}
                  {r.who && <> · {r.who}</>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** A row's bar or title: opens the details modal when the page gives one, else goes to the row's page. */
function Opener({ row, peek, className, style, title, children }: {
  row: TimelineRow; peek?: (row: TimelineRow) => ReactNode; className?: string; style?: CSSProperties; title?: string; children: ReactNode;
}) {
  if (!peek) return <Link href={row.href} className={className} style={style} title={title}>{children}</Link>;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={className} style={style} title={title} aria-label={`${row.title}: details`}>{children}</button>
      </DialogTrigger>
      <DialogContent
        // One column that may shrink below its widest line, so long text wraps instead of spilling out.
        className="grid-cols-[minmax(0,1fr)] sm:max-w-md"
        // Focus the dialog, not the close button: no focus ring on open; Tab still reaches every control.
        onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}
      >
        <DialogHeader>
          <DialogTitle className="pr-8 leading-snug [overflow-wrap:anywhere]">{row.code && <span className="mr-2 font-mono text-sm font-normal text-muted-foreground">{row.code}</span>}{row.title}</DialogTitle>
          <DialogDescription className="sr-only">Progress, deadline and the most urgent open tasks.</DialogDescription>
        </DialogHeader>
        {peek(row)}
      </DialogContent>
    </Dialog>
  );
}
