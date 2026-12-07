import Link from "next/link";
import Form from "next/form";
import { redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdminRole, isSuperAdmin } from "@/features/access/roles";
import { getAuditPage, type AuditFilters } from "@/features/audit/queries";
import { PruneAuditButton } from "@/features/audit/components/prune-button";
import { UserAvatar } from "@/components/ui/user-avatar";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { FormSelect } from "@/components/ui/form-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ParamsSuspense } from "@/components/ui/params-suspense";

export default function AuditPage({ searchParams }: { searchParams: Promise<AuditFilters> }) {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit Log</h1>
        <p className="mt-1 text-sm text-muted-foreground">Who changed what, and when. Newest first.</p>
      </div>
      <ParamsSuspense fallback={<Skeleton className="h-[600px] w-full rounded-xl" />}>
        <AuditBody searchParams={searchParams} />
      </ParamsSuspense>
    </div>
  );
}

/** Filter labels for the areas an entry can be about. */
const AREA_LABELS: Record<string, string> = {
  Request: "Leave & Requests", Attendance: "Attendance", Task: "Tasks", Comment: "Comments", Project: "Projects", Team: "Teams",
  Employee: "People", EmployeePermission: "Access", AccessPreset: "Access Presets", LeaveBalance: "Leave Balances",
  LeaveType: "Leave Types", CalendarDay: "Holidays & Calendar", Office: "Office Settings", Announcement: "Announcements",
  DailyUpdate: "Daily Updates", AuditLog: "Audit Log", IssueTracker: "Issue Trackers", Issue: "Issues", WeeklyReport: "Weekly Reports",
};

const ACTION_LABELS: Record<string, string> = {
  create: "Created", update: "Edited", delete: "Deleted", approved: "Approved", rejected: "Rejected", cancel: "Cancelled",
  undo: "Reopened", edit: "Edited Day", "make-full-day": "Made Full Day", "keep-half-day": "Kept Half Day", grant: "Granted",
  revoke: "Revoked", assign: "Assigned", owner: "Owner Changed", status: "Status Changed", members: "Members Changed",
  export: "Exported", import: "Imported", adjust: "Balance Adjusted", offboard: "Offboarded", prune: "Cleared",
};

/** "Approved Sharad's…" → "approved Sharad's…", so it reads after the actor's name. */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const label = (map: Record<string, string>, v: string) => map[v] ?? v.charAt(0).toUpperCase() + v.slice(1).replace(/-/g, " ");

async function AuditBody({ searchParams }: { searchParams: Promise<AuditFilters> }) {
  const [me, filters] = await Promise.all([getCurrentEmployee(), searchParams]);
  if (!isAdminRole(me.role)) redirect("/");
  const data = await getAuditPage(filters);

  const keep = new URLSearchParams(Object.entries(filters).filter(([k, v]) => v && k !== "before") as [string, string][]);
  const olderHref = data.nextBefore ? `/audit?${new URLSearchParams({ ...Object.fromEntries(keep), before: data.nextBefore })}` : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {/* Plain GET form: filters live in the URL, so they can be shared. */}
        <Form action="/audit" className="flex flex-wrap items-end gap-2">
          <div className="space-y-1 text-[11px] text-muted-foreground">Area
            <FormSelect key={`entity-${filters.entity ?? ""}`} name="entity" aria-label="Area" defaultValue={filters.entity} allLabel="All" options={data.options.entities.map((e) => ({ value: e, label: label(AREA_LABELS, e) }))} />
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">Person
            <FormSelect key={`actor-${filters.actor ?? ""}`} name="actor" aria-label="Person" defaultValue={filters.actor} allLabel="Anyone" options={data.options.actors.map((a) => ({ value: a.id, label: a.name }))} />
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">Action
            <FormSelect key={`action-${filters.action ?? ""}`} name="action" aria-label="Action" defaultValue={filters.action} allLabel="Any" options={data.options.actions.map((a) => ({ value: a, label: label(ACTION_LABELS, a) }))} />
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">From
            <DatePicker key={`from-${filters.from ?? ""}`} name="from" aria-label="From" defaultValue={filters.from} placeholder="Any date" clearable className="w-40" />
          </div>
          <div className="space-y-1 text-[11px] text-muted-foreground">To
            <DatePicker key={`to-${filters.to ?? ""}`} name="to" aria-label="To" defaultValue={filters.to} placeholder="Any date" clearable className="w-40" />
          </div>
          <Button type="submit" size="sm" variant="outline" className="h-8 text-xs">Apply</Button>
          {keep.toString() && <Button asChild size="sm" variant="ghost" className="h-8 text-xs"><Link href="/audit">Clear</Link></Button>}
        </Form>
        {isSuperAdmin(me.role) && <PruneAuditButton />}
      </div>

      {data.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/60 p-10 text-center text-sm text-muted-foreground">No entries match these filters.</p>
      ) : (
        <ol className="divide-y divide-border/40 overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
          {data.rows.map((r) => (
            <li key={r.id} className="flex gap-3 px-4 py-3">
              {r.actor
                ? <UserAvatar className="mt-0.5 h-7 w-7 shrink-0" user={r.actor} textClassName="text-[10px]" />
                : <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">SYS</span>}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <p className="text-sm leading-snug">
                    <span className="font-medium">{r.actor?.name ?? "System"}</span>{" "}
                    <span className="text-foreground/90">{lowerFirst(r.summary)}</span>
                    {r.href && <Link href={r.href} prefetch={false} className="ml-2 whitespace-nowrap text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">Open</Link>}
                  </p>
                  <time dateTime={r.at} className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {new Date(r.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}
                  </time>
                </div>
                {r.details.length > 0 && (
                  <ul className="space-y-0.5 text-xs text-muted-foreground">
                    {r.details.map((l, i) => <li key={i} className="break-words">{l}</li>)}
                  </ul>
                )}
                <p className="text-[11px] text-muted-foreground/80">{label(AREA_LABELS, r.entity)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}

      {olderHref && (
        <div className="flex justify-center">
          <Button asChild variant="outline" size="sm"><Link href={olderHref} prefetch={false}>Load Older</Link></Button>
        </div>
      )}
    </div>
  );
}
