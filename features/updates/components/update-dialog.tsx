"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UpdateForm } from "@/features/updates/components/update-form";
import { getMyUpdateFormAction } from "@/features/updates/actions";
import type { UpdateFormData } from "@/features/updates/queries";

/**
 * Add or edit a daily update. Opens on `dateKey`; the day can be changed
 * inside. `initial` skips the load when the page already has that day.
 * `afterClockOut`: offered right after clocking out, so it's optional (Skip).
 */
export function UpdateDialog({
  open,
  onOpenChange,
  dateKey,
  initial,
  afterClockOut = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dateKey: string;
  initial?: UpdateFormData | null;
  afterClockOut?: boolean;
}) {
  const preloaded = initial && initial.dateKey === dateKey ? initial : null;
  const [loaded, setLoaded] = useState<UpdateFormData | null>(null);
  const [failed, setFailed] = useState(false);
  // What the form is showing now; the title follows it.
  const [shown, setShown] = useState<UpdateFormData | null>(null);
  const data = preloaded ?? loaded;

  useEffect(() => {
    if (!open || preloaded) return;
    let live = true;
    getMyUpdateFormAction(dateKey)
      .then((d) => { if (live) { setLoaded(d); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; setLoaded(null); };
  }, [open, dateKey, preloaded]);

  if (!open && shown) setShown(null);

  const current = shown ?? data;
  const editing = !!current?.update;
  const today = current ? current.dateKey === current.today : true;
  const title = afterClockOut
    ? (editing ? "Edit Today's Update" : "Add Today's Update")
    : editing ? (today ? "Edit Today's Update" : "Edit Update") : (today ? "Add Today's Update" : "Add Update");
  const description = afterClockOut && !editing
    ? "Optional. Note what you worked on today; you can also add or edit it later from Daily Updates."
    : "Pick a day to add an update, or to edit the one you already added.";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <p className="text-sm text-muted-foreground">Couldn&rsquo;t load your update. Close this and try again.</p>
        ) : data ? (
          <UpdateForm
            key={data.dateKey}
            initial={data}
            onDataChange={setShown}
            onDone={() => onOpenChange(false)}
            onCancel={() => onOpenChange(false)}
            cancelLabel={afterClockOut ? "Skip" : "Cancel"}
          />
        ) : (
          <div className="space-y-3" aria-busy="true" aria-label="Loading">
            <Skeleton className="h-9 w-56" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
