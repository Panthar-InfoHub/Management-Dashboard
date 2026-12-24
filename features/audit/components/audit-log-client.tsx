"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Activity,
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  Layers,
  Loader2,
  Search,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { FacetFilter, type FacetOption } from "@/features/tasks/components/board-filters";
import { AuditRowsSkeleton } from "@/features/audit/components/audit-skeleton";
import { PruneAuditButton } from "@/features/audit/components/prune-button";
import { filterAuditAction, loadMoreAuditAction } from "@/features/audit/actions";
import {
  ACTION_LABELS,
  AREA_LABELS,
  TIME_PRESETS,
  actionTone,
  auditLabel,
  timePresetShortLabel,
} from "@/features/audit/labels";
import { filterRowsInMemory, splitFilterParam } from "@/features/audit/time";
import type { AuditFilters, AuditPageResult, AuditRowItem } from "@/features/audit/queries";
import { to12h } from "@/features/attendance/rules";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { TimePicker } from "@/components/ui/time-picker";
import { UserAvatar } from "@/components/ui/user-avatar";
import { cn, errorMessage } from "@/lib/utils";

/** "Approved Sharad's…" → "approved Sharad's…", so it reads after the actor's name. */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FILTER_KEYS: (keyof AuditFilters)[] = ["q", "action", "entity", "actor", "range", "from", "fromTime", "to", "toTime"];

function formatShortDate(key: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  const [y, m, d] = key.split("-").map(Number);
  return format(new Date(y, m - 1, d), "d MMM");
}

function summarizeCustomRange(filters: AuditFilters): string {
  const fromParts = [filters.from ? formatShortDate(filters.from) : null, filters.fromTime ? to12h(filters.fromTime) : null].filter(Boolean).join(" ");
  const toParts = [filters.to ? formatShortDate(filters.to) : null, filters.toTime ? to12h(filters.toTime) : null].filter(Boolean).join(" ");
  if (fromParts && toParts) return `${fromParts} – ${toParts}`;
  if (fromParts) return `From ${fromParts}`;
  if (toParts) return `Until ${toParts}`;
  return "Custom";
}

function getIstDateKey(iso: string): string {
  const ist = new Date(new Date(iso).getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftDateKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function formatGroupHeading(
  dateKey: string,
  currentYear: number,
  today: string,
  yesterday: string
): { title: string; subtitle: string | null } {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = WEEKDAYS[dt.getUTCDay()];
  const month = MONTHS[m - 1];
  const dateLabel = `${weekday}, ${d} ${month}${y !== currentYear ? ` ${y}` : ""}`;
  if (dateKey === today) return { title: "Today", subtitle: dateLabel };
  if (dateKey === yesterday) return { title: "Yesterday", subtitle: dateLabel };
  return { title: dateLabel, subtitle: null };
}

function formatEntryTime(iso: string, currentYear: number): { time: string; short: string; full: string } {
  const ist = new Date(new Date(iso).getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  const month = MONTHS[ist.getUTCMonth()];
  const day = ist.getUTCDate();
  const h24 = ist.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const min = String(ist.getUTCMinutes()).padStart(2, "0");
  const sec = String(ist.getUTCSeconds()).padStart(2, "0");
  const ampm = h24 >= 12 ? "PM" : "AM";
  const time = `${h12}:${min} ${ampm}`;
  const short = `${day} ${month}${year !== currentYear ? ` ${year}` : ""}, ${time}`;
  const full = `${WEEKDAYS[ist.getUTCDay()]}, ${day} ${month} ${year}, ${h12}:${min}:${sec} ${ampm}`;
  return { time, short, full };
}

function hasActiveFilterParams(f: AuditFilters): boolean {
  return Boolean(f.q || f.action || f.entity || f.actor || (f.range && f.range !== "custom") || f.from || f.fromTime || f.to || f.toTime);
}

const TONE_CLASSES = {
  positive: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  destructive: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400",
  neutral: "border-border bg-muted/60 text-muted-foreground",
} as const;

export function AuditLogClient({
  initialData,
  initialFilters,
  currentEmployeeId,
  canPrune,
  currentYear,
  todayDateKey,
}: {
  initialData: AuditPageResult;
  initialFilters: AuditFilters;
  currentEmployeeId: string;
  canPrune: boolean;
  currentYear: number;
  todayDateKey: string;
}) {
  const pathname = usePathname();
  const [filters, setFilters] = useState<AuditFilters>(initialFilters);
  const [searchDraft, setSearchDraft] = useState(initialFilters.q ?? "");

  // When the entire audit log fits in memory, every filter runs locally in 0ms.
  const [fullUnfilteredRows, setFullUnfilteredRows] = useState<AuditRowItem[] | null>(() =>
    !hasActiveFilterParams(initialFilters) && initialData.nextBefore === null ? initialData.rows : null
  );

  const [serverRows, setServerRows] = useState<AuditRowItem[]>(initialData.rows);
  const [nextBefore, setNextBefore] = useState<string | null>(initialData.nextBefore);
  const [totalCount, setTotalCount] = useState<number | null>(initialData.totalCount);
  const [isFiltering, setIsFiltering] = useState(false);
  const [isLoadingMore, startLoadMore] = useTransition();

  const hasCustomDates = Boolean(filters.from || filters.fromTime || filters.to || filters.toTime);
  const [customExpanded, setCustomExpanded] = useState(filters.range === "custom" || hasCustomDates);
  const [timeOpen, setTimeOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const requestIdRef = useRef(0);

  const syncUrl = useCallback(
    (next: AuditFilters) => {
      const params = new URLSearchParams();
      for (const k of FILTER_KEYS) {
        const val = next[k]?.trim();
        if (val) params.set(k, val);
      }
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname]
  );

  const applyFilters = useCallback(
    (patch: Partial<AuditFilters>) => {
      const next: AuditFilters = { ...filters, ...patch, before: undefined };
      setFilters(next);
      syncUrl(next);

      // Instant in-memory filtering whenever the full history is cached locally.
      if (fullUnfilteredRows !== null) {
        requestIdRef.current += 1;
        setIsFiltering(false);
        return;
      }

      const id = ++requestIdRef.current;
      setIsFiltering(true);
      filterAuditAction(next)
        .then((res) => {
          if (id !== requestIdRef.current) return;
          setServerRows(res.rows);
          setNextBefore(res.nextBefore);
          setTotalCount(res.totalCount);
          if (!hasActiveFilterParams(next) && res.nextBefore === null) {
            setFullUnfilteredRows(res.rows);
          }
        })
        .catch((err) => {
          if (id !== requestIdRef.current) return;
          toast.error(errorMessage(err, "Couldn't update audit filters. Try again."));
        })
        .finally(() => {
          if (id === requestIdRef.current) setIsFiltering(false);
        });
    },
    [filters, fullUnfilteredRows, syncUrl]
  );

  // "/" focuses search (unless already typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(searchTimer.current);
    };
  }, []);

  const onSearchChange = (value: string) => {
    setSearchDraft(value);
    clearTimeout(searchTimer.current);

    if (fullUnfilteredRows !== null) {
      applyFilters({ q: value.trim() || undefined });
      return;
    }

    searchTimer.current = setTimeout(() => {
      applyFilters({ q: value.trim() || undefined });
    }, 220);
  };

  const commitSearchNow = (value: string) => {
    clearTimeout(searchTimer.current);
    applyFilters({ q: value.trim() || undefined });
  };

  const displayRows = useMemo(() => {
    const rows = fullUnfilteredRows !== null ? filterRowsInMemory(fullUnfilteredRows, filters) : serverRows;
    return [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));
  }, [fullUnfilteredRows, filters, serverRows]);

  const groupedRows = useMemo(() => {
    const yesterdayDateKey = shiftDateKey(todayDateKey, -1);
    const groups: { dateKey: string; title: string; subtitle: string | null; rows: AuditRowItem[] }[] = [];
    for (const row of displayRows) {
      const dateKey = getIstDateKey(row.at);
      const last = groups[groups.length - 1];
      if (last && last.dateKey === dateKey) {
        last.rows.push(row);
      } else {
        const { title, subtitle } = formatGroupHeading(dateKey, currentYear, todayDateKey, yesterdayDateKey);
        groups.push({ dateKey, title, subtitle, rows: [row] });
      }
    }
    return groups;
  }, [displayRows, currentYear, todayDateKey]);

  const effectiveNextBefore = fullUnfilteredRows !== null ? null : nextBefore;
  const effectiveTotal = fullUnfilteredRows !== null ? displayRows.length : totalCount;

  const selectedActions = splitFilterParam(filters.action);
  const selectedAreas = splitFilterParam(filters.entity);
  const selectedActors = splitFilterParam(filters.actor);

  const actionOptions = useMemo<FacetOption[]>(() => {
    const all = new Set([...initialData.options.actions, ...selectedActions]);
    return [...all]
      .map((a) => ({ value: a, label: auditLabel(ACTION_LABELS, a) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [initialData.options.actions, selectedActions]);

  const areaOptions = useMemo<FacetOption[]>(() => {
    const all = new Set([...initialData.options.entities, ...selectedAreas]);
    return [...all]
      .map((e) => ({ value: e, label: auditLabel(AREA_LABELS, e) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [initialData.options.entities, selectedAreas]);

  const { pinnedActors, actorOptions } = useMemo(() => {
    const pinned: FacetOption[] = [];
    const me = initialData.options.actors.find((a) => a.id === currentEmployeeId);
    if (me) {
      pinned.push({ value: me.id, label: "Me", icon: <UserRound className="h-3.5 w-3.5 text-muted-foreground" /> });
    }
    if (initialData.options.hasSystem || selectedActors.includes("SYSTEM")) {
      pinned.push({ value: "SYSTEM", label: "System", icon: <Bot className="h-3.5 w-3.5 text-muted-foreground" /> });
    }
    const opts: FacetOption[] = initialData.options.actors
      .filter((a) => a.id !== currentEmployeeId)
      .map((a) => ({
        value: a.id,
        label: a.name,
        icon: <UserAvatar className="h-4 w-4" user={a} textClassName="text-[7px]" />,
      }));
    return { pinnedActors: pinned, actorOptions: opts };
  }, [initialData.options.actors, initialData.options.hasSystem, currentEmployeeId, selectedActors]);

  const timeActive = Boolean((filters.range && filters.range !== "custom") || hasCustomDates);
  const timeSummary = filters.range && filters.range !== "custom"
    ? timePresetShortLabel(filters.range)
    : hasCustomDates
      ? summarizeCustomRange(filters)
      : null;

  const hasAnyFilter = hasActiveFilterParams(filters);

  const pickTimePreset = (preset: string) => {
    setTimeOpen(false);
    if (preset === "custom") {
      setCustomExpanded(true);
      if (!hasCustomDates) {
        const next: AuditFilters = { ...filters, range: "custom" };
        setFilters(next);
        syncUrl(next);
      }
      return;
    }
    setCustomExpanded(false);
    applyFilters({
      range: preset || undefined,
      from: undefined,
      fromTime: undefined,
      to: undefined,
      toTime: undefined,
    });
  };

  const clearTime = () => {
    setCustomExpanded(false);
    applyFilters({
      range: undefined,
      from: undefined,
      fromTime: undefined,
      to: undefined,
      toTime: undefined,
    });
  };

  const clearAll = () => {
    clearTimeout(searchTimer.current);
    setSearchDraft("");
    setCustomExpanded(false);
    applyFilters({
      q: undefined,
      action: undefined,
      entity: undefined,
      actor: undefined,
      range: undefined,
      from: undefined,
      fromTime: undefined,
      to: undefined,
      toTime: undefined,
    });
  };

  const loadMore = () => {
    if (!effectiveNextBefore) return;
    const reqId = requestIdRef.current;
    const baseRows = serverRows;
    const activeAtStart = hasActiveFilterParams(filters);
    startLoadMore(async () => {
      try {
        const more = await loadMoreAuditAction({ ...filters, before: effectiveNextBefore });
        if (reqId !== requestIdRef.current) return;
        const seen = new Set(baseRows.map((r) => r.id));
        const merged = [...baseRows, ...more.rows.filter((r) => !seen.has(r.id))];
        setServerRows(merged);
        setNextBefore(more.nextBefore);
        if (!activeAtStart && more.nextBefore === null) {
          setFullUnfilteredRows(merged);
        }
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        toast.error(errorMessage(err, "Couldn't load older entries. Try again."));
      }
    });
  };

  const countLabel = useMemo(() => {
    if (displayRows.length === 0) return null;
    if (effectiveTotal !== null) {
      if (effectiveTotal === displayRows.length) return `${effectiveTotal} ${effectiveTotal === 1 ? "entry" : "entries"}`;
      return `Showing ${displayRows.length} of ${effectiveTotal} entries`;
    }
    return `Showing ${displayRows.length}${effectiveNextBefore ? "+" : ""} entries`;
  }, [displayRows.length, effectiveTotal, effectiveNextBefore]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={searchDraft}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitSearchNow(searchDraft);
              if (e.key === "Escape") {
                setSearchDraft("");
                commitSearchNow("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search person, item, note…"
            aria-label="Search audit log"
            className="h-9 pr-7 pl-8 sm:h-8 md:text-sm"
          />
          {searchDraft ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => { setSearchDraft(""); commitSearchNow(""); }}
              className="absolute top-1/2 right-1.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-border px-1 font-mono text-[10px] text-muted-foreground sm:block">/</kbd>
          )}
        </div>

        <div className="-mx-4 flex min-w-0 items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>*]:shrink-0">
          <FacetFilter
            label="Action"
            plural="actions"
            icon={<Activity />}
            options={actionOptions}
            selected={selectedActions}
            onChange={(values) => applyFilters({ action: values.length ? values.join(",") : undefined })}
          />

          <div className={cn("flex h-8 shrink-0 items-center rounded-md border text-sm transition-colors", timeActive || customExpanded ? "border-foreground/25 bg-muted" : "border-border bg-background hover:bg-muted/60")}>
            <Popover open={timeOpen} onOpenChange={setTimeOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Filter by time"
                  className="flex h-full items-center gap-1.5 rounded-md pl-2.5 pr-2 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className={cn(timeSummary ? "text-muted-foreground" : "")}>Time</span>
                  {timeSummary ? (
                    <span className="max-w-[180px] truncate font-medium">{timeSummary}</span>
                  ) : (
                    <ChevronDown className="h-3 w-3 text-muted-foreground" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-56 p-1">
                {TIME_PRESETS.map((p) => {
                  const selected = p.value === ""
                    ? !timeActive && !customExpanded
                    : p.value === "custom"
                      ? customExpanded && (!filters.range || filters.range === "custom")
                      : filters.range === p.value;
                  return (
                    <button
                      key={p.value || "all"}
                      type="button"
                      onClick={() => pickTimePreset(p.value)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted",
                        selected && "font-medium text-foreground"
                      )}
                    >
                      <span>{p.label}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-foreground" />}
                    </button>
                  );
                })}
              </PopoverContent>
            </Popover>
            {(timeActive || customExpanded) && (
              <button
                type="button"
                onClick={clearTime}
                aria-label="Clear time filter"
                className="mr-1 flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <FacetFilter
            label="Area"
            plural="areas"
            icon={<Layers />}
            options={areaOptions}
            selected={selectedAreas}
            onChange={(values) => applyFilters({ entity: values.length ? values.join(",") : undefined })}
          />

          <FacetFilter
            label="Person"
            plural="people"
            icon={<UsersRound />}
            pinned={pinnedActors}
            options={actorOptions}
            selected={selectedActors}
            onChange={(values) => applyFilters({ actor: values.length ? values.join(",") : undefined })}
          />

          {hasAnyFilter && (
            <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 text-muted-foreground" onClick={clearAll}>
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>

        {canPrune && (
          <div className="ml-auto shrink-0">
            <PruneAuditButton />
          </div>
        )}
      </div>

      {customExpanded && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground">From</span>
            <DatePicker
              key={`from-${filters.from ?? ""}`}
              value={filters.from ?? ""}
              onChange={(v) => applyFilters({ range: "custom", from: v || undefined })}
              placeholder="Start date"
              aria-label="From date"
              clearable
              className="w-36"
            />
            <TimePicker
              key={`fromTime-${filters.fromTime ?? ""}`}
              value={filters.fromTime ?? ""}
              onChange={(v) => applyFilters({ range: "custom", fromTime: v || undefined })}
              placeholder="Start time"
              aria-label="From time"
              className="w-32"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground">To</span>
            <DatePicker
              key={`to-${filters.to ?? ""}`}
              value={filters.to ?? ""}
              onChange={(v) => applyFilters({ range: "custom", to: v || undefined })}
              placeholder="End date"
              aria-label="To date"
              clearable
              className="w-36"
            />
            <TimePicker
              key={`toTime-${filters.toTime ?? ""}`}
              value={filters.toTime ?? ""}
              onChange={(v) => applyFilters({ range: "custom", toTime: v || undefined })}
              placeholder="End time"
              aria-label="To time"
              className="w-32"
            />
          </div>
        </div>
      )}

      {isFiltering ? (
        <div className="space-y-4">
          <Skeleton className="h-3.5 w-28" />
          <AuditRowsSkeleton count={6} />
        </div>
      ) : (
        <div className="space-y-4 animate-in fade-in duration-150">
          {countLabel && (
            <p className="text-xs text-muted-foreground tabular-nums">{countLabel}</p>
          )}

          {displayRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/60 p-10 text-center">
              <p className="text-sm text-muted-foreground">No audit entries match these filters.</p>
              {hasAnyFilter && (
                <Button type="button" variant="outline" size="sm" className="mt-3" onClick={clearAll}>
                  Clear all filters
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {groupedRows.map((group) => (
                <section key={group.dateKey} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="flex items-baseline gap-2 text-xs font-medium text-muted-foreground">
                      <span className="text-sm font-semibold text-foreground">{group.title}</span>
                      {group.subtitle && <span>{group.subtitle}</span>}
                    </h2>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {group.rows.length} {group.rows.length === 1 ? "entry" : "entries"}
                    </span>
                  </div>
                  <ol className="divide-y divide-border/40 overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]">
                    {group.rows.map((r) => {
                      const { time, full } = formatEntryTime(r.at, currentYear);
                      const tone = actionTone(r.action);
                      return (
                        <li key={r.id} className="flex gap-3 px-4 py-3">
                          {r.actor ? (
                            <UserAvatar className="mt-0.5 h-7 w-7 shrink-0" user={r.actor} textClassName="text-[10px]" />
                          ) : (
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                              SYS
                            </span>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                              <p className="text-sm leading-snug">
                                <span className="font-medium">{r.actor?.name ?? "System"}</span>{" "}
                                <span className="text-foreground/90">{lowerFirst(r.summary)}</span>
                                {r.href && (
                                  <Link
                                    href={r.href}
                                    prefetch={false}
                                    className="ml-2 whitespace-nowrap text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                                  >
                                    Open
                                  </Link>
                                )}
                              </p>
                              <time
                                dateTime={r.at}
                                title={`${full} IST`}
                                className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
                              >
                                {time}
                              </time>
                            </div>
                            {r.details.length > 0 && (
                              <ul className="space-y-0.5 text-xs text-muted-foreground">
                                {r.details.map((l, i) => (
                                  <li key={i} className="break-words">{l}</li>
                                ))}
                              </ul>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none",
                                  TONE_CLASSES[tone]
                                )}
                              >
                                {auditLabel(ACTION_LABELS, r.action)}
                              </span>
                              <span className="text-[11px] text-muted-foreground/80">
                                {auditLabel(AREA_LABELS, r.entity)}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
              {isLoadingMore && <AuditRowsSkeleton count={3} />}
            </div>
          )}

          {effectiveNextBefore && (
            <div className="flex justify-center">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={loadMore} disabled={isLoadingMore}>
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Load Older
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
