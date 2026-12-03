import Link from "next/link";
import { cn } from "@/lib/utils";
import { fromDateKey } from "@/features/attendance/calendar";
import { ATTENDANCE_STATUS_LABELS, formatDuration, type AttendanceStatusValue, to12h } from "@/features/attendance/rules";
import { STATUS_STYLES } from "@/features/attendance/components/status-badge";
import { DayFlags } from "@/features/attendance/components/day-flags";
import { MonthNav } from "@/features/attendance/components/month-nav";
import type { getMonth } from "@/features/attendance/queries";

type Month = Awaited<ReturnType<typeof getMonth>>;

const WEEK_HEADER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Short status text for the narrow phone grid (text, so it never relies on colour alone). */
const SHORT_STATUS: Record<AttendanceStatusValue, string> = {
  PRESENT: "P", LATE: "Late", HALF_DAY: "½", ABSENT: "A", ON_LEAVE: "Lv", WFH: "WFH", HOLIDAY: "Hol", WEEKLY_OFF: "Off",
};

type Day = Month["days"][number];

/** Needs the person's attention: shown as a mark on the phone grid. */
const needsAction = (d: Day) => d.missedCheckout || d.update === "MISSING";

/** Month grid, Monday first, full width. Server component: no client JavaScript. */
export function MonthCalendar({ month, basePath }: { month: Month; basePath: string }) {
  const firstWeekday = (fromDateKey(month.days[0].dateKey).getUTCDay() + 6) % 7; // Monday = 0
  const count = (s: AttendanceStatusValue) => month.days.filter((d) => d.status === s).length;
  const worked = month.days.reduce((n, d) => n + (d.workMinutes ?? 0), 0);
  const overtime = month.days.reduce((n, d) => n + (d.overtimeMinutes ?? 0), 0);
  const currentMonth = month.today.slice(0, 7);

  const stats: { label: string; value: string | number; tone?: string }[] = [
    { label: "Present", value: count("PRESENT") },
    { label: "WFH", value: count("WFH") },
    { label: "Late", value: count("LATE"), tone: count("LATE") ? "text-amber-700 dark:text-amber-400" : undefined },
    { label: "Half Day", value: count("HALF_DAY"), tone: count("HALF_DAY") ? "text-orange-700 dark:text-orange-400" : undefined },
    { label: "On Leave", value: count("ON_LEAVE") },
    { label: "Absent", value: count("ABSENT"), tone: count("ABSENT") ? "text-red-700 dark:text-red-400" : undefined },
    { label: "Left Early", value: month.days.filter((d) => d.leftEarly).length },
    { label: "Missed Checkout", value: month.days.filter((d) => d.missedCheckout).length, tone: month.days.some((d) => d.missedCheckout) ? "text-red-700 dark:text-red-400" : undefined },
    { label: "Worked", value: formatDuration(worked) },
    { label: "Overtime", value: formatDuration(overtime), tone: overtime ? "text-emerald-700 dark:text-emerald-400" : undefined },
    { label: "Daily Updates", value: `${month.days.filter((d) => d.update === "ADDED").length} / ${month.days.filter((d) => d.update).length}` },
  ];

  return (
    <div className="space-y-6">
      <MonthNav monthKey={month.monthKey} currentMonth={currentMonth} href={(m) => (m ? `${basePath}?month=${m}` : basePath)} />

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-border/70 bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">{s.label}</dt>
            <dd className={cn("mt-1 text-xl font-semibold tabular-nums", s.tone)}>{s.value}</dd>
          </div>
        ))}
      </dl>

      <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
        <div className="grid grid-cols-7 border-b border-border/40 bg-muted/30">
          {WEEK_HEADER.map((d) => (
            <div key={d} className="px-1 py-2 text-center text-xs font-medium text-muted-foreground md:px-3 md:text-left">
              <span className="hidden md:inline">{d}</span>
              <span className="md:hidden" aria-label={d}>{d.slice(0, 1)}</span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-border/40">
          {Array.from({ length: firstWeekday }, (_, i) => <div key={`pad-${i}`} className="bg-muted/10" />)}
          {month.days.map((d) => (
            <div
              key={d.dateKey}
              className={cn(
                // min-w-0 + overflow-hidden: a cell never pushes into its neighbour, however narrow the screen.
                "flex min-h-[56px] min-w-0 flex-col items-center gap-1 overflow-hidden bg-background p-1 md:min-h-[128px] md:items-stretch md:gap-1.5 md:p-3",
                d.isFuture && "bg-muted/10 text-muted-foreground",
                d.isToday && "ring-2 ring-inset ring-foreground/20"
              )}
            >
              {/* Phone: date, a short status and a mark when something needs doing. Details are in the list below. */}
              <div className="flex w-full flex-col items-center gap-1 md:hidden">
                <span className={cn("text-xs tabular-nums", d.isToday ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {Number(d.dateKey.slice(8))}
                </span>
                {d.status && (
                  <span className={cn("max-w-full truncate rounded border px-1 text-[10px] font-medium leading-4", STATUS_STYLES[d.status as AttendanceStatusValue])}>
                    {SHORT_STATUS[d.status as AttendanceStatusValue]}
                  </span>
                )}
                {needsAction(d) && <span className="text-[10px] font-semibold leading-none text-red-600 dark:text-red-400" aria-label="Needs action">!</span>}
              </div>

              <div className="hidden min-w-0 flex-1 flex-col gap-1.5 md:flex">
                <div className="flex items-start justify-between gap-1">
                  <span className={cn("text-sm tabular-nums", d.isToday ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {Number(d.dateKey.slice(8))}
                  </span>
                  {d.isToday && <span className="rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background">Today</span>}
                </div>

                {d.status && (
                  <span className={cn("w-fit rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-tight", STATUS_STYLES[d.status as AttendanceStatusValue])}>
                    {ATTENDANCE_STATUS_LABELS[d.status as AttendanceStatusValue]}
                  </span>
                )}
                {d.leave?.typeName && <span className="truncate text-[11px] text-muted-foreground">{d.leave.typeName}{d.leave.halfDay ? " · half" : ""}</span>}
                {!d.status && d.dayKind === "WFH" && !d.isFuture && <span className="text-[11px] text-muted-foreground">WFH day</span>}

                {d.checkIn && (
                  <p className="font-mono text-[11px] leading-tight text-muted-foreground tabular-nums">
                    {to12h(d.checkIn)} – {d.checkOut ? to12h(d.checkOut) : (d.isToday && !d.missedCheckout ? "now" : "—")}
                    {d.workMinutes ? <span className="hidden md:inline"> · {formatDuration(d.workMinutes)}</span> : null}
                  </p>
                )}
                <DayFlags day={d} className="flex-col gap-y-0.5" />
                {d.update === "ADDED" && <span className="text-[11px] text-muted-foreground">Update added</span>}
                {d.update === "MISSING" && (
                  <Link href={`/updates?view=mine&date=${d.dateKey}`} className="w-fit text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground" prefetch={false}>
                    Add update
                  </Link>
                )}

                {d.missedCheckout && (
                  <Link href={`${basePath}?month=${month.monthKey}&fix=${d.dateKey}`} className="mt-auto text-[11px] font-medium text-foreground underline underline-offset-2 hover:no-underline" prefetch={false}>
                    Correct time
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Phone: every day so far, newest first, with its times and what to do. */}
      <section className="space-y-2 md:hidden" aria-label="Day by day">
        {SHORT_LEGEND}
        <ol className="divide-y divide-border/40 overflow-hidden rounded-xl border border-border/70 bg-card">
          {month.days.filter((d) => !d.isFuture).reverse().map((d) => (
            <li key={d.dateKey} className="flex items-start gap-3 px-3 py-2.5">
              <div className="w-11 shrink-0 text-center">
                <p className={cn("text-lg font-semibold leading-none tabular-nums", !d.isToday && "text-foreground/80")}>{Number(d.dateKey.slice(8))}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{weekday(d.dateKey)}</p>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {d.status
                    ? <span className={cn("rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-tight", STATUS_STYLES[d.status as AttendanceStatusValue])}>{ATTENDANCE_STATUS_LABELS[d.status as AttendanceStatusValue]}</span>
                    : <span className="text-[11px] text-muted-foreground">{d.isToday ? "Not in yet" : "—"}</span>}
                  {d.isToday && <span className="rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background">Today</span>}
                  {d.leave?.typeName && <span className="text-[11px] text-muted-foreground">{d.leave.typeName}{d.leave.halfDay ? " · half" : ""}</span>}
                </div>
                {d.checkIn && (
                  <p className="font-mono text-xs text-muted-foreground tabular-nums">
                    {to12h(d.checkIn)} – {d.checkOut ? to12h(d.checkOut) : (d.isToday && !d.missedCheckout ? "now" : "—")}
                    {d.workMinutes ? ` · ${formatDuration(d.workMinutes)}` : ""}
                  </p>
                )}
                <DayFlags day={d} />
                {(d.missedCheckout || d.update) && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {d.missedCheckout && (
                      <Link href={`${basePath}?month=${month.monthKey}&fix=${d.dateKey}`} className="font-medium text-foreground underline underline-offset-2" prefetch={false}>Correct Time</Link>
                    )}
                    {d.update === "MISSING" && (
                      <Link href={`/updates?view=mine&date=${d.dateKey}`} className="text-muted-foreground underline underline-offset-2" prefetch={false}>Add Update</Link>
                    )}
                    {d.update === "ADDED" && <span className="text-muted-foreground">Update added</span>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function weekday(dateKey: string) {
  return fromDateKey(dateKey).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
}

/** What the short codes on the phone grid mean. */
const SHORT_LEGEND = (
  <p className="text-[11px] leading-relaxed text-muted-foreground">
    {(Object.keys(SHORT_STATUS) as AttendanceStatusValue[]).map((k) => `${SHORT_STATUS[k]} ${ATTENDANCE_STATUS_LABELS[k]}`).join(" · ")} · ! needs action
  </p>
);
