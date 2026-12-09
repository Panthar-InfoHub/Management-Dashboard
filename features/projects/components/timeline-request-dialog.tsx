"use client";

import { useState, useTransition } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { submitTimelineEditRequestAction } from "@/features/projects/timeline-requests";
import { errorMessage } from "@/lib/errors";

function formatShort(key: string) {
  if (!key) return "Not set";
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function RequestTimelineEditDialog({
  open,
  onOpenChange,
  targetType,
  targetId,
  targetLabel,
  currentStart,
  currentEnd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: "PROJECT" | "TASK";
  targetId: string;
  targetLabel: string;
  currentStart: string;
  currentEnd: string;
}) {
  const [isPending, startTransition] = useTransition();
  const [startDate, setStartDate] = useState(currentStart);
  const [endDate, setEndDate] = useState(currentEnd);
  const [reason, setReason] = useState("");

  const endLabel = targetType === "PROJECT" ? "Deadline" : "Due Date";
  const changed = startDate !== currentStart || endDate !== currentEnd;
  const invalidRange = !!startDate && !!endDate && endDate < startDate;

  const resetAndClose = (nextOpen: boolean) => {
    if (isPending) return;
    if (!nextOpen) {
      setStartDate(currentStart);
      setEndDate(currentEnd);
      setReason("");
    }
    onOpenChange(nextOpen);
  };

  const submit = () => {
    if (!changed || invalidRange || reason.trim().length < 3 || isPending) return;
    startTransition(async () => {
      try {
        await submitTimelineEditRequestAction({
          targetType,
          targetId,
          startDate: startDate || null,
          endDate: endDate || null,
          reason,
        });
        toast.success("Timeline edit request sent for approval");
        setReason("");
        onOpenChange(false);
      } catch (err) {
        toast.error(errorMessage(err, "Couldn't send timeline edit request."));
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={resetAndClose}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-lg">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
            Request Timeline Edit
          </DialogTitle>
          <DialogDescription className="break-words">
            <span className="font-medium text-foreground">{targetLabel}</span> · An approver can approve or adjust the dates you propose.
          </DialogDescription>
        </DialogHeader>

        <form className="min-w-0 space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Current timeline:</span>{" "}
            Start {formatShort(currentStart)} · {endLabel} {formatShort(currentEnd)}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="req-timeline-start">Proposed Start Date</Label>
              <DatePicker
                id="req-timeline-start"
                value={startDate}
                max={endDate || undefined}
                onChange={setStartDate}
                placeholder="Not set"
                clearable
                disabled={isPending}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="req-timeline-end">Proposed {endLabel}</Label>
              <DatePicker
                id="req-timeline-end"
                value={endDate}
                min={startDate || undefined}
                onChange={setEndDate}
                placeholder={targetType === "PROJECT" ? "No deadline" : "No due date"}
                clearable
                disabled={isPending}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="req-timeline-reason">Reason for change</Label>
            <Textarea
              id="req-timeline-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why the timeline needs to change…"
              disabled={isPending}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => resetAndClose(false)} disabled={isPending}>Cancel</Button>
            <Button
              type="submit"
              disabled={isPending}
              disabledReason={
                invalidRange
                  ? `${endLabel} can't be before start date.`
                  : !changed
                    ? "Change at least one date."
                    : reason.trim().length < 3 && "Add a short reason (at least 3 characters)."
              }
            >
              {isPending ? "Sending…" : "Send Request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
