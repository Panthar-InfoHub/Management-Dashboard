"use client";

import { useLayoutEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleDashed, Info, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MonthNav, monthTitle } from "@/features/attendance/components/month-nav";
import { UpdateDialog } from "@/features/updates/components/update-dialog";
import { UpdateCard, formatEditedAt, formatUpdateDay, historyStat } from "@/features/updates/components/update-card";
import type { UpdateFormData, getPersonUpdates } from "@/features/updates/queries";

type History = Awaited<ReturnType<typeof getPersonUpdates>>;

/**
 * Today's status and an Add Update button, then your updates by month. The
 * form only appears in a dialog: Add Update opens it on today, Edit on that
 * day. `openDate` (from ?date=, e.g. the attendance calendar) opens it on that day.
 */
export function MyUpdates({ today, history, openDate }: { today: UpdateFormData; history: History; openDate?: string | null }) {
  const router = useRouter();
  const [dialogDate, setDialogDate] = useState<string | null>(openDate ?? null);
  const href = (month: string | null) => `/updates?view=mine${month ? `&month=${month}` : ""}`;

  // A link with ?date= while this page is kept in the background opens it too.
  const [seenDate, setSeenDate] = useState(openDate);
  if (openDate !== seenDate) {
    setSeenDate(openDate);
    if (openDate) setDialogDate(openDate);
  }
  // Leaving the page closes the dialog, so coming back shows the page, not a form.
  useLayoutEffect(() => () => setDialogDate(null), []);

  const close = (open: boolean) => {
    if (open) return;
    setDialogDate(null);
    if (openDate) router.replace(href(history.month === history.currentMonth ? null : history.month), { scroll: false });
  };

  const added = today.update;

  return (
    <div className="space-y-8">
      <section className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4 shadow-[0_2px_2px_rgba(0,0,0,0.04)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm font-medium">Today, {formatUpdateDay(today.today)}</h2>
          <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
            {added ? (
              <><CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />Today&rsquo;s update is added. Saved {formatEditedAt(added.updatedAt)}.</>
            ) : today.eligible.ok ? (
              <><CircleDashed className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />You haven&rsquo;t added today&rsquo;s update yet.</>
            ) : (
              <><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{today.eligible.reason}</>
            )}
          </p>
        </div>
        <Button className="shrink-0 gap-1.5" onClick={() => setDialogDate(today.today)}>
          <Plus className="h-4 w-4" /> Add Update
        </Button>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium">Your Updates</h2>
            <p className="text-xs text-muted-foreground tabular-nums">{historyStat(history.updates.length, history.workedDays, history.month, history.exemptAttendance)}</p>
          </div>
          <MonthNav monthKey={history.month} currentMonth={history.currentMonth} href={href} />
        </div>
        {history.updates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No updates in {monthTitle(history.month)}. Use Add Update for any day you worked.</p>
        ) : (
          history.updates.map((u) => (
            <UpdateCard
              key={u.id}
              header={<h3 className="text-sm font-medium">{formatUpdateDay(u.dateKey)}</h3>}
              body={u.body}
              tasks={u.tasks}
              issues={u.issues}
              updatedAt={u.updatedAt}
              actions={<Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setDialogDate(u.dateKey)}>Edit Update</Button>}
            />
          ))
        )}
      </section>

      <UpdateDialog open={dialogDate !== null} onOpenChange={close} dateKey={dialogDate ?? today.today} initial={today} />
    </div>
  );
}
