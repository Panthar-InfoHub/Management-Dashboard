"use client";

// One tracker: its issues as a list (the default) or a board. Filters run in
// the browser, so they're instant. Status changes show at once and save in
// the background; a failure puts the issue back and says why.

import { useMemo, useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Columns3, Plus, Rows3, Search, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserAvatar } from "@/components/ui/user-avatar";
import { setIssueStatusAction } from "@/features/issues/actions";
import {
  ACCESS_LABELS, BOARD_STATUSES, ISSUE_SEVERITIES, ISSUE_STATUS_LABELS, SEVERITY_LABELS, SEVERITY_RANK, isFinished, issueKey,
  type IssueSeverityValue, type IssueStatusValue, type TrackerAccessValue,
} from "@/features/issues/rules";
import type { TrackerPage, IssueRow } from "@/features/issues/queries";
import { IssueStatusSelect, ResolutionDialog, SeverityTag } from "@/features/issues/components/issue-status";
import { IssueSheet, ReportIssueDialog } from "@/features/issues/components/issue-forms";
import { TrackerDialog, type TrackerFormData } from "@/features/issues/components/tracker-dialog";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** "3d", "5h", "just now": how long an issue has been around. */
function age(from: Date | string, nowMs: number) {
  const mins = Math.max(0, Math.round((nowMs - new Date(from).getTime()) / 60_000));
  if (mins < 60) return mins < 2 ? "just now" : `${mins}m`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

function Assignees({ people }: { people: IssueRow["assignees"] }) {
  if (people.length === 0) return <span className="text-xs text-muted-foreground">Unassigned</span>;
  return (
    <span className="flex -space-x-1.5" title={people.map((p) => `${p.firstName} ${p.lastName}`).join(", ")}>
      {people.slice(0, 3).map((p) => <UserAvatar key={p.id} className="h-6 w-6 ring-2 ring-card" user={p} textClassName="text-[9px]" />)}
      {people.length > 3 && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] ring-2 ring-card">+{people.length - 3}</span>}
    </span>
  );
}

/** `focusIssueId` (from ?issue=, e.g. a notification or a daily update) opens that issue. */
export function IssuesClient({ page, settings, focusIssueId }: { page: TrackerPage; settings: TrackerFormData | null; focusIssueId?: string | null }) {
  const { tracker, people, canManage, meId, nowMs } = page;
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [issues, applyStatus] = useOptimistic(page.issues, (list, change: { id: string; status: IssueRow["status"] }) =>
    list.map((i) => (i.id === change.id ? { ...i, status: change.status } : i)));

  const [view, setView] = useState<"list" | "board">("list");
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState<"ALL" | IssueSeverityValue>("ALL");
  const [mine, setMine] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(focusIssueId ?? null);
  // A link to another issue while this page is kept in the background.
  const [seenFocus, setSeenFocus] = useState(focusIssueId);
  if (focusIssueId !== seenFocus) {
    setSeenFocus(focusIssueId);
    if (focusIssueId) setOpenId(focusIssueId);
  }
  const closeIssue = () => {
    setOpenId(null);
    if (focusIssueId) router.replace(`/issues/${tracker.id}`, { scroll: false });
  };
  // Board drag and drop: the card being dragged, the column it's over, and a
  // drop onto Closed waiting for its note.
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{ id: string; status: IssueStatusValue } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues
      .filter((i) => (severity === "ALL" || i.severity === severity) && (!mine || i.assignees.some((a) => a.id === meId)) &&
        (!q || `${tracker.key}-${i.number} ${i.title} ${i.description ?? ""}`.toLowerCase().includes(q)))
      .sort((a, b) => SEVERITY_RANK[a.severity as IssueSeverityValue] - SEVERITY_RANK[b.severity as IssueSeverityValue] || b.number - a.number);
  }, [issues, search, severity, mine, meId, tracker.key]);
  const finishedCount = filtered.filter((i) => isFinished(i.status)).length;
  const listRows = showClosed ? filtered : filtered.filter((i) => !isFinished(i.status));
  const openCount = issues.filter((i) => !isFinished(i.status)).length;
  const openIssue = issues.find((i) => i.id === openId) ?? null;

  const changeStatus = (issueId: string, status: IssueStatusValue, note?: string) => {
    startTransition(async () => {
      applyStatus({ id: issueId, status });
      try {
        await setIssueStatusAction(issueId, status, note);
        toast.success(`${issueKey(tracker.key, issues.find((i) => i.id === issueId)?.number ?? 0)} moved to ${ISSUE_STATUS_LABELS[status]}`);
        router.refresh();
      } catch (err) {
        toast.error(errorMessage(err, "Status not changed. Try again."));
      }
    });
  };

  const dropOn = (e: React.DragEvent, status: IssueStatusValue) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || draggedId;
    setDraggedId(null);
    setOverColumn(null);
    const issue = issues.find((i) => i.id === id);
    if (!issue || issue.status === status) return;
    if (isFinished(status)) setPendingDrop({ id: issue.id, status });
    else changeStatus(issue.id, status);
  };

  const accessText = tracker.access === "TEAM" && tracker.team ? `Team ${tracker.team.name}` : ACCESS_LABELS[tracker.access as TrackerAccessValue];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-medium text-muted-foreground">
            <Link href="/issues" className="hover:text-foreground">Issues</Link>
            {tracker.project && <> · <Link href={`/projects/${tracker.project.id}`} className="hover:text-foreground">{tracker.project.name}</Link></>}
          </p>
          <h1 className="truncate text-2xl font-semibold tracking-tight"><span className="mr-2 font-mono text-base font-normal text-muted-foreground">{tracker.key}</span>{tracker.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{openCount} open · {issues.length} total · Access: {accessText}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {canManage && settings && <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setSettingsOpen(true)}><Settings className="h-3.5 w-3.5" /> Settings</Button>}
          <Button size="sm" className="gap-1.5" onClick={() => setReportOpen(true)}><Plus className="h-3.5 w-3.5" /> Report Issue</Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search issues…" className="pl-8" aria-label="Search issues" />
        </div>
        <Select value={severity} onValueChange={(v) => setSeverity(v as typeof severity)}>
          <SelectTrigger className="h-9 w-36" aria-label="Severity"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Any Severity</SelectItem>
            {ISSUE_SEVERITIES.map((s) => <SelectItem key={s} value={s}>{SEVERITY_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant={mine ? "default" : "outline"} size="sm" className="h-9" aria-pressed={mine} onClick={() => setMine((v) => !v)}>Assigned to Me</Button>
        {view === "list" && finishedCount > 0 && (
          <Button variant="ghost" size="sm" className="h-9 text-muted-foreground" aria-pressed={showClosed} onClick={() => setShowClosed((v) => !v)}>
            {showClosed ? "Hide Closed" : `Show Closed (${finishedCount})`}
          </Button>
        )}
        <div role="radiogroup" aria-label="View" className="ml-auto flex rounded-lg border border-border p-0.5">
          {([["list", Rows3, "List"], ["board", Columns3, "Board"]] as const).map(([v, Icon, label]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)}
              className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", view === v ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
              <Icon className="h-3.5 w-3.5" />{label}
            </button>
          ))}
        </div>
      </div>

      {/* Issues */}
      {issues.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/60 p-12 text-center">
          <p className="text-sm font-semibold">No issues yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Report the first bug you&apos;ve found.</p>
          <Button size="sm" className="mt-5 gap-1.5" onClick={() => setReportOpen(true)}><Plus className="h-3.5 w-3.5" /> Report Issue</Button>
        </div>
      ) : view === "list" ? (
        listRows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/60 p-10 text-center text-sm text-muted-foreground">
            {filtered.length === 0 ? "No issues match these filters." : "Nothing open. Every issue here is closed."}
          </p>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
            {listRows.map((i) => (
              <li key={i.id} role="button" tabIndex={0} onClick={() => setOpenId(i.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(i.id); }}
                className={cn("flex cursor-pointer flex-col gap-2 px-4 py-3 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none sm:flex-row sm:items-center sm:gap-4", isFinished(i.status) && "opacity-70")}>
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm font-medium [overflow-wrap:anywhere]", isFinished(i.status) && "line-through decoration-muted-foreground/50")}>
                    <span className="mr-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground">{issueKey(tracker.key, i.number)}</span>{i.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{i.reporter.firstName} reported {age(i.createdAt, nowMs)} ago</span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <SeverityTag severity={i.severity} className="w-20" />
                  <span className="w-20"><Assignees people={i.assignees} /></span>
                  <IssueStatusSelect compact status={i.status} onChange={(s, note) => changeStatus(i.id, s, note)} />
                </span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="space-y-2">
        <p className="hidden text-xs text-muted-foreground md:block">Drag a card to another column to change its status. Closed asks for a short note.</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {BOARD_STATUSES.map((status) => {
            const column = filtered.filter((i) => i.status === status);
            return (
              <section
                key={status}
                aria-label={`${ISSUE_STATUS_LABELS[status]}: drop an issue here to move it`}
                onDragOver={(e) => { if (!draggedId) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (overColumn !== status) setOverColumn(status); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverColumn((c) => (c === status ? null : c)); }}
                onDrop={(e) => dropOn(e, status)}
                className={cn("flex min-w-0 flex-col rounded-xl border border-border/70 bg-muted/20 transition-colors", overColumn === status && "border-foreground/40 bg-muted/60")}
              >
                <h2 className="flex items-center justify-between px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {ISSUE_STATUS_LABELS[status]} <span className="tabular-nums">{column.length}</span>
                </h2>
                <div className="flex flex-col gap-2 px-2 pb-2">
                  {column.length === 0 && <p className="px-1 py-4 text-center text-xs text-muted-foreground">None</p>}
                  {column.map((i) => (
                    <div key={i.id} role="button" tabIndex={0} onClick={() => setOpenId(i.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(i.id); }}
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData("text/plain", i.id); e.dataTransfer.effectAllowed = "move"; setDraggedId(i.id); }}
                      onDragEnd={() => { setDraggedId(null); setOverColumn(null); }}
                      className={cn("cursor-grab space-y-2 rounded-lg border border-border/70 bg-card p-3 shadow-[0_2px_2px_rgba(0,0,0,0.04)] hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing", draggedId === i.id && "opacity-40")}>
                      <p className="line-clamp-3 text-sm [overflow-wrap:anywhere]"><span className="mr-1.5 font-mono text-[11px] whitespace-nowrap text-muted-foreground">{issueKey(tracker.key, i.number)}</span>{i.title}</p>
                      <div className="flex items-center justify-between gap-2">
                        <SeverityTag severity={i.severity} />
                        <Assignees people={i.assignees} />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <IssueStatusSelect compact status={i.status} onChange={(s, note) => changeStatus(i.id, s, note)} />
                        <span className="text-[11px] text-muted-foreground">{age(i.createdAt, nowMs)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        </div>
      )}
      {view === "board" && issues.some((i) => i.status === "WONT_FIX") && (
        <p className="text-xs text-muted-foreground">Won&apos;t Fix issues stay off the board. Switch to List and Show Closed to see them.</p>
      )}

      <ResolutionDialog
        status={pendingDrop?.status ?? null}
        onCancel={() => setPendingDrop(null)}
        onConfirm={(note) => { if (pendingDrop) changeStatus(pendingDrop.id, pendingDrop.status, note); setPendingDrop(null); }}
      />
      <ReportIssueDialog trackerId={tracker.id} people={people} open={reportOpen} onOpenChange={setReportOpen} />
      {openIssue && (
        <IssueSheet
          key={openIssue.id}
          issue={openIssue}
          trackerKey={tracker.key}
          people={people}
          canDelete={canManage || openIssue.reporter.id === meId}
          onClose={closeIssue}
          onStatus={changeStatus}
        />
      )}
      {settingsOpen && settings && (
        <TrackerDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          options={settings}
          existing={{
            id: tracker.id, name: tracker.name, key: tracker.key, description: tracker.description, access: tracker.access as TrackerAccessValue,
            projectId: tracker.projectId, projectName: tracker.project?.name ?? null, teamId: tracker.teamId, memberIds: tracker.members.map((m) => m.employeeId),
          }}
        />
      )}
    </div>
  );
}
