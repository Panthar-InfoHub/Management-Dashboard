"use client";

// Report Issue (a dialog) and the issue panel (a side sheet): one issue's
// details, all editable in place.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/ui/form-section";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { UserAvatar } from "@/components/ui/user-avatar";
import { deleteIssueAction, reportIssueAction, updateIssueAction } from "@/features/issues/actions";
import { ISSUE_SEVERITIES, ISSUE_STATUS_LABELS, SEVERITY_LABELS, isFinished, issueKey, type IssueSeverityValue, type IssueStatusValue } from "@/features/issues/rules";
import { PeoplePicker, type PickPerson } from "@/features/issues/components/people-picker";
import { IssueStatusSelect } from "@/features/issues/components/issue-status";
import type { IssueRow } from "@/features/issues/queries";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const fmt = (d: Date | string) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

function SeverityPicker({ value, onChange, disabled }: { value: IssueSeverityValue; onChange: (v: IssueSeverityValue) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Severity" className="inline-flex flex-wrap rounded-lg border border-border p-0.5">
      {ISSUE_SEVERITIES.map((s) => (
        <button key={s} type="button" role="radio" aria-checked={value === s} onClick={() => onChange(s)} disabled={disabled}
          className={cn("rounded-md px-3 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", value === s ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
          {SEVERITY_LABELS[s]}
        </button>
      ))}
    </div>
  );
}

// ─── Report Issue ───

export function ReportIssueDialog({ trackerId, people, open, onOpenChange }: { trackerId: string; people: PickPerson[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const blank = { title: "", description: "", severity: "MEDIUM" as IssueSeverityValue, assigneeIds: [] as string[] };
  const [form, setForm] = useState(blank);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = (another: boolean) => {
    startTransition(async () => {
      try {
        const res = await reportIssueAction(trackerId, form);
        toast.success(`${res.key} reported`);
        router.refresh();
        if (another) setForm({ ...blank, severity: form.severity, assigneeIds: form.assigneeIds });
        else { setForm(blank); onOpenChange(false); }
      } catch (err) {
        toast.error(errorMessage(err, "Issue not reported. Try again."));
      }
    });
  };
  const reason = form.title.trim().length < 3 && "Add a short title (at least 3 characters).";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Report Issue</DialogTitle>
          <DialogDescription>What&apos;s wrong, and how to see it happen.</DialogDescription>
        </DialogHeader>
        <form id="report-issue" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!reason) submit(false); }}
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !reason) { e.preventDefault(); submit(false); } }}>
          <FormField label="Title" htmlFor="issue-title">
            <Input id="issue-title" value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Login button does nothing on Android" autoFocus maxLength={200} disabled={isPending} />
          </FormField>
          <FormField label="Description" htmlFor="issue-desc" hint="Steps to reproduce, what you expected, what happened.">
            <Textarea id="issue-desc" rows={5} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder={"1. Open the app\n2. Tap Login\nExpected: …\nActual: …"} disabled={isPending} />
          </FormField>
          <FormField label="Severity">
            <SeverityPicker value={form.severity} onChange={(severity) => set({ severity })} disabled={isPending} />
          </FormField>
          <FormField label="Assignees" hint="Optional. Anyone with access to this tracker.">
            <PeoplePicker people={people} value={form.assigneeIds} onChange={(assigneeIds) => set({ assigneeIds })} disabled={isPending} placeholder="Unassigned" />
          </FormField>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
          <Button type="button" variant="outline" onClick={() => submit(true)} disabled={isPending} disabledReason={reason}>Report and Add Another</Button>
          <Button type="submit" form="report-issue" disabled={isPending} disabledReason={reason}>{isPending ? "Reporting…" : "Report Issue"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── The issue panel ───

export function IssueSheet({ issue, trackerKey, people, canDelete, onClose, onStatus }: {
  issue: IssueRow;
  trackerKey: string;
  people: PickPerson[];
  canDelete: boolean;
  onClose: () => void;
  onStatus: (issueId: string, status: IssueStatusValue, note?: string) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const start = { title: issue.title, description: issue.description ?? "", severity: issue.severity as IssueSeverityValue, assigneeIds: issue.assignees.map((a) => a.id) };
  const [form, setForm] = useState(start);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  // People who left the tracker but are still assigned stay selectable.
  const choices = [...people, ...issue.assignees.filter((a) => !people.some((p) => p.id === a.id))];

  const save = () => {
    startTransition(async () => {
      try {
        await updateIssueAction(issue.id, form);
        toast.success(`${issueKey(trackerKey, issue.number)} saved`);
        // Done with it: close the sheet and show the list with the change.
        onClose();
        router.refresh();
      } catch (err) {
        toast.error(errorMessage(err, "Changes not saved. Try again."));
      }
    });
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader className="border-b border-border/60">
          <SheetTitle className="font-mono text-sm font-normal text-muted-foreground">{issueKey(trackerKey, issue.number)}</SheetTitle>
          <SheetDescription className="sr-only">Issue details</SheetDescription>
        </SheetHeader>
        <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); if (dirty && form.title.trim().length >= 3) save(); }}>
          <Input aria-label="Title" value={form.title} onChange={(e) => set({ title: e.target.value })} className="h-10 text-base font-medium" maxLength={200} disabled={isPending} />

          <div className="flex flex-wrap items-center gap-3">
            <IssueStatusSelect status={issue.status} onChange={(s, note) => onStatus(issue.id, s, note)} disabled={isPending} />
            <SeverityPicker value={form.severity} onChange={(severity) => set({ severity })} disabled={isPending} />
          </div>

          {isFinished(issue.status) && issue.resolutionNote && (
            <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-sm">
              <span className="block text-xs font-medium text-muted-foreground">{ISSUE_STATUS_LABELS[issue.status as IssueStatusValue]}{issue.closedAt ? ` · ${fmt(issue.closedAt)}` : ""}</span>
              {issue.resolutionNote}
            </p>
          )}

          <FormField label="Assignees">
            <PeoplePicker people={choices} value={form.assigneeIds} onChange={(assigneeIds) => set({ assigneeIds })} disabled={isPending} placeholder="Unassigned" />
          </FormField>
          <FormField label="Description">
            <Textarea rows={8} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Steps to reproduce, expected and actual result." disabled={isPending} />
          </FormField>

          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <UserAvatar className="h-5 w-5" user={issue.reporter} textClassName="text-[8px]" />
            Reported by {issue.reporter.firstName} {issue.reporter.lastName} · {fmt(issue.createdAt)}
          </p>

          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-4">
            {canDelete ? (
              <ConfirmAction
                trigger={<Button type="button" variant="ghost" size="sm" className="text-red-600 hover:bg-red-500/10 hover:text-red-700 dark:text-red-400" disabled={isPending}>Delete Issue</Button>}
                title={`Delete ${issueKey(trackerKey, issue.number)}?`}
                description="This can't be undone. To keep a record, close it as Won't Fix instead."
                confirmLabel="Delete Issue"
                pendingLabel="Deleting…"
                destructive
                onConfirm={async () => { await deleteIssueAction(issue.id); onClose(); router.refresh(); return `${issueKey(trackerKey, issue.number)} deleted`; }}
              />
            ) : <span />}
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isPending}>Cancel</Button>
              <Button type="submit" size="sm" disabled={isPending}
                disabledReason={form.title.trim().length < 3 ? "Add a short title (at least 3 characters)." : !dirty && "Nothing has changed yet."}>
                {isPending ? "Saving…" : "Save Changes"}
              </Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
