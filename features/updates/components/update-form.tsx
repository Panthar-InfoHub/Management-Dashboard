"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Bug, Check, ChevronsUpDown, CircleCheck, CircleDashed, Info, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker } from "@/components/ui/date-picker";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { StatusIcon } from "@/features/tasks/components/task-icons";
import { ISSUE_STATUS_LABELS, type IssueStatusValue } from "@/features/issues/rules";
import { deleteDailyUpdateAction, getMyUpdateFormAction, saveDailyUpdateAction } from "@/features/updates/actions";
import type { UpdateFormData } from "@/features/updates/queries";
import { cn, errorMessage } from "@/lib/utils";
import { formatEditedAt, formatUpdateDay } from "@/features/updates/components/update-card";

const MAX = 4000;
const MAX_LINKS = 20;

const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

/**
 * Add or edit your update for a day you worked. Picking a day loads it and
 * says whether there's already an update to edit. Used in the Daily Update
 * dialog (Daily Updates page, and after clocking out).
 */
export function UpdateForm({
  initial,
  onDone,
  onCancel,
  cancelLabel,
  onDataChange,
}: {
  initial: UpdateFormData;
  onDone?: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
  /** The day shown changed, or it was saved or deleted. */
  onDataChange?: (data: UpdateFormData) => void;
}) {
  const [data, setDataState] = useState(initial);
  const [body, setBody] = useState(initial.update?.body ?? "");
  const [taskIds, setTaskIds] = useState<string[]>(initial.update?.taskIds ?? []);
  const [issueIds, setIssueIds] = useState<string[]>(initial.update?.issueIds ?? []);
  const [isSaving, startSave] = useTransition();
  const [isLoading, startLoad] = useTransition();
  const busy = isLoading || isSaving;

  const setData = (next: UpdateFormData) => {
    setDataState(next);
    onDataChange?.(next);
  };
  const fill = (next: UpdateFormData) => {
    setData(next);
    setBody(next.update?.body ?? "");
    setTaskIds(next.update?.taskIds ?? []);
    setIssueIds(next.update?.issueIds ?? []);
  };

  // Tell the dialog what's showing from the start (its title depends on it).
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    onDataChange?.(initial);
  }, [initial, onDataChange]);

  const saved = data.update;
  const dirty = body.trim() !== (saved?.body ?? "") || !sameIds(taskIds, saved?.taskIds ?? []) || !sameIds(issueIds, saved?.issueIds ?? []);

  const load = (dateKey: string) => {
    if (!dateKey || dateKey === data.dateKey) return;
    startLoad(async () => {
      try {
        fill(await getMyUpdateFormAction(dateKey));
      } catch (err) {
        toast.error(errorMessage(err, "Couldn't load that day. Try again."));
      }
    });
  };

  const save = () => {
    const dateKey = data.dateKey;
    const input = { date: dateKey, body: body.trim(), taskIds, issueIds };
    startSave(async () => {
      try {
        await saveDailyUpdateAction(input);
        setData({ ...data, update: { body: input.body, taskIds, issueIds, updatedAt: new Date().toISOString() } });
        setBody(input.body);
        toast.success(dateKey === data.today ? "Today's update saved" : `Update for ${formatUpdateDay(dateKey)} saved`);
        onDone?.();
      } catch (err) {
        toast.error(errorMessage(err, "Update not saved. Try again."));
      }
    });
  };

  const isToday = data.dateKey === data.today;
  const day = isToday ? "today" : formatUpdateDay(data.dateKey);

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="space-y-2">
        <label htmlFor="update-date" className="text-xs font-semibold text-muted-foreground">Day</label>
        <DatePicker id="update-date" value={data.dateKey} max={data.today} onChange={load} disabled={busy} className="w-full sm:w-56" />
        <DayStatus loading={isLoading}>
          {!data.eligible.ok ? (
            <><Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{data.eligible.reason}</>
          ) : saved ? (
            <><CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />
              <span>You already added an update for {day}. Edit it below. <span className="text-muted-foreground">Saved {formatEditedAt(saved.updatedAt)}.</span></span></>
          ) : (
            <><CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />No update for {day} yet. Add one below.</>
          )}
        </DayStatus>
      </div>

      {!data.eligible.ok ? (
        <>
          {saved && <p className="whitespace-pre-wrap break-words rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">{saved.body}</p>}
          {onCancel && (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={onCancel}>Close</Button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <label htmlFor="update-body" className="text-xs font-semibold text-muted-foreground">
              {isToday ? "What did you work on today?" : `What did you work on, ${formatUpdateDay(data.dateKey)}?`}
            </label>
            <Textarea
              id="update-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={MAX}
              rows={6}
              placeholder="What you worked on, what's finished, and what's still in progress."
              disabled={busy}
            />
            {body.length > MAX - 300 && <p className="text-right text-[11px] text-muted-foreground tabular-nums">{body.length} / {MAX}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <LinkPicker
              id="update-tasks"
              label="Linked Tasks (optional)"
              placeholder="Link tasks you worked on…"
              emptyLabel="No tasks assigned to you"
              emptyReason="You have no tasks to link yet. Tasks assigned to you show up here."
              searchPlaceholder="Search your tasks…"
              noMatch="None of your tasks match."
              disabled={busy}
              selected={taskIds}
              onChange={setTaskIds}
              options={data.taskOptions.map((t) => ({
                id: t.id,
                key: t.key,
                title: t.title,
                sub: [t.key, t.project].filter(Boolean).join(" · "),
                icon: <StatusIcon status={t.status} className="h-3.5 w-3.5" />,
              }))}
            />
            <LinkPicker
              id="update-issues"
              label="Linked Issues (optional)"
              placeholder="Link issues you worked on…"
              emptyLabel="No issues assigned to you"
              emptyReason="You have no issues to link yet. Issues assigned to you show up here."
              searchPlaceholder="Search your issues…"
              noMatch="None of your issues match."
              disabled={busy}
              selected={issueIds}
              onChange={setIssueIds}
              options={data.issueOptions.map((i) => ({
                id: i.id,
                key: i.key,
                title: i.title,
                sub: [i.key, i.tracker, ISSUE_STATUS_LABELS[i.status as IssueStatusValue] ?? i.status].join(" · "),
                icon: <Bug className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />,
              }))}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {saved && (
                <ConfirmAction
                  trigger={<Button type="button" variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" disabled={busy}><Trash2 className="h-3.5 w-3.5" /> Delete Update</Button>}
                  title="Delete this update?"
                  description={`Your update for ${formatUpdateDay(data.dateKey)} will be removed.`}
                  confirmLabel="Delete Update"
                  pendingLabel="Deleting…"
                  destructive
                  onConfirm={async () => {
                    await deleteDailyUpdateAction(data.dateKey);
                    fill({ ...data, update: null });
                    return "Update deleted";
                  }}
                />
              )}
            </div>
            <div className="flex items-center gap-2">
              {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={isSaving}>{cancelLabel ?? "Cancel"}</Button>}
              <Button type="submit" disabled={busy} disabledReason={!body.trim() ? "Write what you worked on first." : !dirty && "Nothing has changed yet."}>
                {isSaving ? "Saving…" : saved ? "Save Changes" : "Save Update"}
              </Button>
            </div>
          </div>
        </>
      )}
    </form>
  );
}

/** Whether the chosen day already has an update, or why it can't have one. */
function DayStatus({ loading, children }: { loading: boolean; children: ReactNode }) {
  return (
    <p role="status" aria-live="polite" className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2.5 text-sm">
      {loading ? <span className="text-muted-foreground">Loading…</span> : children}
    </p>
  );
}

type LinkOption = { id: string; key: string | null; title: string; sub: string; icon: ReactNode };

/** A multi-select of your tasks or issues, shown as removable chips. */
function LinkPicker({
  id, label, placeholder, emptyLabel, emptyReason, searchPlaceholder, noMatch, options, selected, onChange, disabled,
}: {
  id: string; label: string; placeholder: string; emptyLabel: string; emptyReason: string; searchPlaceholder: string; noMatch: string;
  options: LinkOption[]; selected: string[]; onChange: (ids: string[]) => void; disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const byId = new Map(options.map((o) => [o.id, o]));
  const toggle = (optionId: string) =>
    onChange(selected.includes(optionId) ? selected.filter((x) => x !== optionId) : selected.length >= MAX_LINKS ? selected : [...selected, optionId]);

  return (
    <div className="min-w-0 space-y-1.5">
      <span id={`${id}-label`} className="text-xs font-semibold text-muted-foreground">{label}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-labelledby={`${id}-label`}
            disabled={disabled}
            disabledReason={options.length === 0 && emptyReason}
            className="h-auto min-h-9 w-full justify-between px-2.5 py-1.5 font-normal"
          >
            <span className="grid min-w-0 flex-1 gap-1">
              {selected.length === 0 && <span className="truncate py-0.5 text-left text-muted-foreground">{options.length ? placeholder : emptyLabel}</span>}
              {selected.map((sid) => {
                const o = byId.get(sid);
                if (!o) return null;
                return (
                  <span key={sid} title={`${o.key ? `${o.key} ` : ""}${o.title}`} className="flex h-7 w-full min-w-0 items-center gap-1 rounded-md border border-border/70 bg-muted/40 pr-1 pl-1.5 text-xs">
                    {o.key && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{o.key}</span>}
                    <span className="min-w-0 flex-1 truncate text-left">{o.title}</span>
                    <span role="button" tabIndex={-1} aria-label={`Unlink ${o.title}`} className="shrink-0 rounded p-0.5 hover:bg-muted" onClick={(e) => { e.stopPropagation(); toggle(sid); }}>
                      <X className="h-3 w-3" />
                    </span>
                  </span>
                );
              })}
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(420px,calc(100vw-2rem))] p-0" align="start">
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList className="overscroll-contain">
              <CommandEmpty>{noMatch}</CommandEmpty>
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem key={o.id} value={`${o.key ?? ""} ${o.title} ${o.sub}`} onSelect={() => toggle(o.id)}>
                    <Check className={cn("h-4 w-4 shrink-0", selected.includes(o.id) ? "opacity-100" : "opacity-0")} />
                    {o.icon}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{o.title}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{o.sub}</span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
