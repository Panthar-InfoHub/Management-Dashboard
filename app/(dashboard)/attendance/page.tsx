import { connection } from "next/server";
import Link from "next/link";
import { CalendarClock, Users } from "lucide-react";
import { getCurrentEmployee } from "@/lib/auth";
import { tracksAttendance } from "@/features/access/roles";
import { getAttendanceScope, getMonth, getOfficeFor } from "@/features/attendance/queries";
import { getMyAttendanceRequests } from "@/features/leave/queries";
import { todayKey } from "@/features/attendance/calendar";
import { MonthCalendar } from "@/features/attendance/components/month-calendar";
import { RequestDialog } from "@/features/leave/components/request-dialog";
import { MyRequests } from "@/features/leave/components/my-requests";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ParamsSuspense } from "@/components/ui/params-suspense";
import { EmptyState } from "@/components/ui/empty-state";

type Params = { month?: string; fix?: string };

export default function AttendancePage({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My Attendance</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your days, times and hours. Ask for WFH or fix a day from here.</p>
      </div>
      <ParamsSuspense fallback={<AttendanceSkeleton />}>
        <AttendanceBody searchParams={searchParams} />
      </ParamsSuspense>
    </div>
  );
}

function AttendanceSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-72" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-[68px] rounded-lg" />)}</div>
      <Skeleton className="h-[620px] w-full rounded-xl" />
    </div>
  );
}

async function AttendanceBody({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const [me, params] = await Promise.all([getCurrentEmployee(), searchParams]);
  // Independent lookups in one round (office: none for Super Admins or attendance-exempt members).
  const [scope, office] = await Promise.all([getAttendanceScope(me), tracksAttendance(me) ? getOfficeFor(me) : null]);
  const teamLink = scope && (
    <Button asChild variant="outline" size="sm" className="gap-2">
      <Link href="/attendance/team"><Users className="h-4 w-4" /> Team Attendance</Link>
    </Button>
  );

  if (!office) {
    return (
      <div className="space-y-4">
        {teamLink && <div className="flex justify-end">{teamLink}</div>}
        <EmptyState
          icon={CalendarClock}
          title={me.role === "SUPER_ADMIN" ? "Attendance isn't tracked for Super Admins" : "Attendance is exempt for your account"}
          description={scope ? "Use Team Attendance to see your team's attendance." : "Your attendance is not counted or marked absent."}
        />
      </div>
    );
  }

  const today = todayKey(office.timezone);
  const current = today.slice(0, 7);
  const monthKey = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) && params.month <= current ? params.month : current;
  const fixDate = params.fix && /^\d{4}-\d{2}-\d{2}$/.test(params.fix) && params.fix <= today ? params.fix : undefined;
  const [month, requests] = await Promise.all([getMonth(me, monthKey), getMyAttendanceRequests(me)]);

  return (
    <div className="space-y-10">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <RequestDialog kind="WFH" today={today} variant="outline" />
          <RequestDialog kind="LATE_ARRIVAL" today={today} variant="outline" graceMinutes={office.graceMinutes} />
          {/* key: a new ?fix= date opens a fresh, pre-filled form */}
          <RequestDialog key={fixDate ?? "fix"} kind="ATTENDANCE_FIX" today={today} variant="outline" defaultDate={fixDate} defaultOpen={!!fixDate} lateAfter={office.lateAfter} graceMinutes={office.graceMinutes} />
          {teamLink}
        </div>
        <MonthCalendar month={month} basePath="/attendance" />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">My Requests</h2>
        <MyRequests requests={requests?.requests ?? []} emptyText="No WFH or fix requests yet." />
      </section>
    </div>
  );
}
