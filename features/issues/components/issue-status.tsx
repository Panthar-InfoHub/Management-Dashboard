"use client";

// An issue's status as a dropdown, and the note dialog for finishing one.
// Moving to Closed or Won't Fix first asks why; everything else changes at once.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ISSUE_STATUSES, ISSUE_STATUS_LABELS, RESOLUTION_MIN, SEVERITY_LABELS, isFinished, type IssueSeverityValue, type IssueStatusValue } from "@/features/issues/rules";
import { cn } from "@/lib/utils";

const STATUS_DOT: Record<IssueStatusValue, string> = {
  OPEN: "bg-neutral-400",
  IN_PROGRESS: "bg-blue-500",
  TESTING: "bg-amber-500",
  CLOSED: "bg-emerald-500",
  WONT_FIX: "bg-neutral-300 dark:bg-neutral-600",
};

/** Severity as a label with a mark, never colour alone. */
export function SeverityTag({ severity, className }: { severity: string; className?: string }) {
  const s = severity as IssueSeverityValue;
  return (
    <span className={cn(
      "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium",
      s === "CRITICAL" ? "bg-red-500/10 text-red-700 dark:text-red-400"
      : s === "HIGH" ? "bg-orange-500/10 text-orange-700 dark:text-orange-400"
      : "text-muted-foreground",
      className,
    )}>
      <span aria-hidden className="tracking-[-0.15em]">{s === "CRITICAL" ? "!!!" : s === "HIGH" ? "!!" : s === "MEDIUM" ? "!" : "·"}</span>
      {SEVERITY_LABELS[s] ?? severity}
    </span>
  );
}

export function IssueStatusSelect({ status, onChange, disabled, compact }: {
  status: string;
  /** Called with the note for Closed / Won't Fix. */
  onChange: (status: IssueStatusValue, note?: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [pending, setPending] = useState<IssueStatusValue | null>(null);
  const pick = (v: string) => {
    const next = v as IssueStatusValue;
    if (next === status) return;
    if (isFinished(next)) setPending(next);
    else onChange(next);
  };
  return (
    <>
      <Select value={status} onValueChange={pick} disabled={disabled}>
        <SelectTrigger
          className={cn("w-auto gap-1.5", compact ? "h-7 px-2 text-xs" : "h-8 text-sm")}
          aria-label="Status"
          onClick={(e) => e.stopPropagation()}
        >
          <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT[status as IssueStatusValue])} />
          <SelectValue />
        </SelectTrigger>
        <SelectContent onClick={(e) => e.stopPropagation()}>
          {ISSUE_STATUSES.map((s) => <SelectItem key={s} value={s}>{ISSUE_STATUS_LABELS[s]}</SelectItem>)}
        </SelectContent>
      </Select>

      <ResolutionDialog status={pending} onCancel={() => setPending(null)} onConfirm={(note) => { if (pending) onChange(pending, note); setPending(null); }} />
    </>
  );
}

/** "Why is it closed / won't be fixed?" Open while `status` is set; the note is required. */
export function ResolutionDialog({ status, onCancel, onConfirm }: {
  status: IssueStatusValue | null;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const ok = note.trim().length >= RESOLUTION_MIN;
  const close = () => { setNote(""); onCancel(); };
  return (
    <Dialog open={!!status} onOpenChange={(o) => !o && close()}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{status === "WONT_FIX" ? "Won't Fix This Issue" : "Close This Issue"}</DialogTitle>
          <DialogDescription>{status === "WONT_FIX" ? "Say why it won't be fixed." : "Say what was done, e.g. the fix and where it was tested."}</DialogDescription>
        </DialogHeader>
        <form id="resolution-form" onSubmit={(e) => { e.preventDefault(); if (ok) { onConfirm(note.trim()); setNote(""); } }}>
          <Textarea autoFocus rows={3} aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "WONT_FIX" ? "e.g. Works as designed; the old flow is going away." : "e.g. Fixed the null check in login; tested on Android and iOS."} />
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" form="resolution-form" disabledReason={!ok && `Write at least ${RESOLUTION_MIN} characters.`}>
            {status === "WONT_FIX" ? "Mark Won't Fix" : "Close Issue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
