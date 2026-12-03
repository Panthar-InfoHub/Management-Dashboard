"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TrackerDialog, type TrackerFormData } from "@/features/issues/components/tracker-dialog";

/** "New Issue Tracker", or a disabled button that says why when this person can't create one. */
export function NewTrackerButton({ options, canCreate, size = "sm" }: { options: TrackerFormData; canCreate: boolean; size?: "sm" | "default" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} className="gap-1.5" onClick={() => setOpen(true)}
        disabledReason={!canCreate && "You can create issue trackers for projects you lead. For others, ask an admin for \"Create issue trackers\"."}>
        <Plus className="h-3.5 w-3.5" /> New Issue Tracker
      </Button>
      {/* Mounted only while open, so the form starts fresh each time. */}
      {open && <TrackerDialog open={open} onOpenChange={setOpen} options={options} />}
    </>
  );
}
