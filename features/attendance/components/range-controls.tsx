"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

const MAX_DAYS = 366;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Why the From–To pair can't be used yet, or null when it's fine. */
function rangeProblem(from: string, to: string, max: string, limit: number) {
  if (!from || !to) return "Pick both a start and an end date.";
  if (to < from) return "The end date is before the start date.";
  if (days(from, to) > limit) return `Choose a range of ${limit} days or fewer.`;
  if (to > max) return "Attendance can't be viewed for future dates.";
  return null;
}

function RangePickers({ from, to, onFrom, onTo, max }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void; max: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1.5">
        <Label htmlFor="range-from" className="text-xs">From</Label>
        <DatePicker id="range-from" value={from} onChange={onFrom} max={max} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="range-to" className="text-xs">To</Label>
        <DatePicker id="range-to" value={to} onChange={onTo} min={from || undefined} max={max} />
      </div>
    </div>
  );
}

/** Pick any From–To span for the team grid; the URL carries it. */
export function RangeFilter({ from, to, max, basePath, team, active }: { from: string; to: string; max: string; basePath: string; team: string | null; active: boolean }) {
  const router = useRouter();
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const GRID_LIMIT = 92; // wider than this is unreadable on screen; the export covers up to a year
  const problem = rangeProblem(start, end, max, GRID_LIMIT);

  const apply = () => {
    const q = new URLSearchParams({ from: start, to: end });
    if (team) q.set("team", team);
    router.push(`${basePath}?${q}`);
  };
  const reset = () => router.push(team ? `${basePath}?team=${team}` : basePath);

  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-36"><DatePicker aria-label="From date" value={start} onChange={(v) => { setStart(v); if (end && v > end) setEnd(v); }} max={max} /></div>
      <span className="pb-1.5 text-xs text-muted-foreground">to</span>
      <div className="w-36"><DatePicker aria-label="To date" value={end} onChange={setEnd} min={start || undefined} max={max} /></div>
      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={apply} disabledReason={problem}>Apply Range</Button>
      {active && (
        <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs" onClick={reset}><X className="h-3.5 w-3.5" /> Clear Range</Button>
      )}
    </div>
  );
}

/** Export Excel: asks for the dates first, then downloads the file. */
export function ExportDialog({ from, to, max, team }: { from: string; to: string; max: string; team: string | null }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [busy, setBusy] = useState(false);
  const problem = rangeProblem(start, end, max, MAX_DAYS);

  const openDialog = () => { setStart(from); setEnd(to); setOpen(true); };

  const download = async () => {
    setBusy(true);
    try {
      const q = new URLSearchParams({ from: start, to: end });
      if (team) q.set("team", team);
      const res = await fetch(`/api/attendance/export?${q}`);
      if (!res.ok) throw new Error((await res.text()) || "Export failed. Try again.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `attendance-${start}-to-${end}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Attendance exported");
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className="h-8 gap-2 text-xs" onClick={openDialog}><Download className="h-3.5 w-3.5" /> Export Excel</Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Export Attendance</DialogTitle>
            <DialogDescription>Choose the dates to include. Up to {MAX_DAYS} days.</DialogDescription>
          </DialogHeader>
          <RangePickers from={start} to={end} onFrom={(v) => { setStart(v); if (end && v > end) setEnd(v); }} onTo={setEnd} max={max} />
          {!problem && <p className="text-xs text-muted-foreground">{days(start, end)} day{days(start, end) === 1 ? "" : "s"} selected.</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button onClick={download} disabled={busy} disabledReason={!busy && problem}>
              {busy ? <><Loader2 className="size-4 animate-spin" /> Exporting…</> : <><Download className="size-4" /> Download Export</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
