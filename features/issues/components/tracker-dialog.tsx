"use client";

// New Issue Tracker, and Tracker Settings for an existing one (same form).
// A tracker's project and code are set once, at creation.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/ui/form-section";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { createTrackerAction, deleteTrackerAction, updateTrackerAction } from "@/features/issues/actions";
import { ACCESS_LABELS, type TrackerAccessValue } from "@/features/issues/rules";
import { PeoplePicker, type PickPerson } from "@/features/issues/components/people-picker";
import { normaliseProjectKey, suggestProjectKey } from "@/features/tasks/keys";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const NO_PROJECT = "none";

export type TrackerFormData = {
  standalone: boolean;
  projects: { id: string; name: string; key: string | null }[];
  teams: { id: string; name: string }[];
  people: PickPerson[];
};

type Existing = { id: string; name: string; key: string; description: string | null; access: TrackerAccessValue; projectId: string | null; projectName: string | null; teamId: string | null; memberIds: string[] };

export function TrackerDialog({ open, onOpenChange, options, existing, defaultProjectId }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: TrackerFormData;
  /** Editing this tracker; omit to create a new one. */
  existing?: Existing;
  defaultProjectId?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const firstProject = existing ? existing.projectId ?? NO_PROJECT
    : defaultProjectId && options.projects.some((p) => p.id === defaultProjectId) ? defaultProjectId
    : options.standalone ? NO_PROJECT : options.projects[0]?.id ?? NO_PROJECT;
  const [form, setForm] = useState({
    name: existing?.name ?? "",
    key: existing?.key ?? "",
    keyEdited: !!existing,
    description: existing?.description ?? "",
    project: firstProject,
    access: existing?.access ?? ((firstProject === NO_PROJECT ? "PEOPLE" : "PROJECT") as TrackerAccessValue),
    teamId: existing?.teamId ?? "",
    memberIds: existing?.memberIds ?? [],
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const hasProject = form.project !== NO_PROJECT;
  const key = form.keyEdited ? form.key : form.name.trim() ? suggestProjectKey(form.name) : "";
  const keyInvalid = !!key && !normaliseProjectKey(key);

  const accessChoices: TrackerAccessValue[] = hasProject ? ["PROJECT", "TEAM", "PEOPLE"] : ["TEAM", "PEOPLE"];
  const reason =
    form.name.trim().length < 2 ? "Give the tracker a name."
    : !existing && keyInvalid ? "Fix the code: 2–6 letters or digits, starting with a letter."
    : form.access === "TEAM" && !form.teamId ? "Choose a team."
    : form.access === "PEOPLE" && form.memberIds.length === 0 ? "Choose at least one person."
    : null;

  const changeProject = (project: string) => {
    // A standalone tracker can't be open to "the project's people".
    set({ project, access: project === NO_PROJECT && form.access === "PROJECT" ? "PEOPLE" : project !== NO_PROJECT && !existing ? "PROJECT" : form.access });
  };

  const submit = () => {
    const input = {
      name: form.name, key, description: form.description, access: form.access,
      teamId: form.access === "TEAM" ? form.teamId : null, memberIds: form.memberIds,
      projectId: hasProject ? form.project : null,
    };
    startTransition(async () => {
      try {
        if (existing) {
          await updateTrackerAction(existing.id, input);
          toast.success("Tracker settings saved");
          onOpenChange(false);
          router.refresh();
        } else {
          const res = await createTrackerAction(input);
          toast.success(`Issue tracker ${form.name.trim()} created`);
          onOpenChange(false);
          router.push(`/issues/${res.id}`);
        }
      } catch (err) {
        toast.error(errorMessage(err, existing ? "Settings not saved. Try again." : "Tracker not created. Try again."));
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Tracker Settings" : "New Issue Tracker"}</DialogTitle>
          <DialogDescription>{existing ? "Name, description and who can access it." : "A list of bugs for a project, or on its own. You choose who can see and use it."}</DialogDescription>
        </DialogHeader>

        <form id="tracker-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!reason) submit(); }}>
          <FormField label="Name" htmlFor="tracker-name">
            <Input id="tracker-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. JP Interio Bugs" autoFocus disabled={isPending} maxLength={80} />
          </FormField>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <FormField label="Project">
              {existing ? (
                <p className="flex h-9 items-center text-sm">{existing.projectName ?? "No project"}</p>
              ) : (
                <Select value={form.project} onValueChange={changeProject} disabled={isPending}>
                  <SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {options.standalone && <SelectItem value={NO_PROJECT}>No project (standalone)</SelectItem>}
                    {options.projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <FormField label="Code" htmlFor="tracker-key" hint={existing ? undefined : key ? `IDs like ${key}-1` : undefined}>
              {existing ? (
                <p className="flex h-9 items-center font-mono text-sm">{existing.key}</p>
              ) : (
                <Input id="tracker-key" value={key} onChange={(e) => set({ key: e.target.value.toUpperCase(), keyEdited: true })} placeholder="JPB" className={cn("font-mono uppercase", keyInvalid && "border-red-500")} maxLength={6} disabled={isPending} />
              )}
            </FormField>
          </div>

          <FormField label="Who can access it">
            <div role="radiogroup" aria-label="Who can access it" className="grid gap-2">
              {accessChoices.map((a) => (
                <button key={a} type="button" role="radio" aria-checked={form.access === a} onClick={() => set({ access: a })} disabled={isPending}
                  className={cn("rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", form.access === a ? "border-foreground bg-muted/40" : "border-border hover:bg-muted/30")}>
                  <span className="font-medium">{ACCESS_LABELS[a]}</span>
                  <span className="block text-xs text-muted-foreground">
                    {a === "PROJECT" ? "Its lead, members, and the lead of its team." : a === "TEAM" ? "Everyone in the team you choose, and its lead." : "Only the people you add below."}
                  </span>
                </button>
              ))}
            </div>
          </FormField>

          {form.access === "TEAM" && (
            <FormField label="Team">
              <Select value={form.teamId} onValueChange={(v) => set({ teamId: v })} disabled={isPending}>
                <SelectTrigger className="h-9 w-full"><SelectValue placeholder="Choose a team" /></SelectTrigger>
                <SelectContent>{options.teams.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}

          <FormField label={form.access === "PEOPLE" ? "People" : "Also give access to"} hint={form.access === "PEOPLE" ? "You always have access to trackers you create." : "Optional: anyone else, e.g. a tester outside the team."}>
            <PeoplePicker people={options.people} value={form.memberIds} onChange={(memberIds) => set({ memberIds })} disabled={isPending} />
          </FormField>

          <FormField label="Description" htmlFor="tracker-desc" hint="Optional.">
            <Textarea id="tracker-desc" rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="What this tracker is for" disabled={isPending} />
          </FormField>
        </form>

        <DialogFooter className="sm:justify-between">
          {existing ? (
            <ConfirmAction
              trigger={<Button type="button" variant="ghost" className="text-red-600 hover:bg-red-500/10 hover:text-red-700 dark:text-red-400" disabled={isPending}>Delete Tracker</Button>}
              title={`Delete ${existing.name}?`}
              description="All of its issues are deleted too. This can't be undone."
              confirmLabel="Delete Tracker"
              pendingLabel="Deleting…"
              destructive
              onConfirm={async () => { await deleteTrackerAction(existing.id); onOpenChange(false); router.push("/issues"); return `${existing.name} deleted`; }}
            />
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
            <Button type="submit" form="tracker-form" disabled={isPending} disabledReason={reason}>
              {isPending ? "Saving…" : existing ? "Save Settings" : "Create Tracker"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
