"use client";

import * as React from "react";
import { format } from "date-fns";
import { CalendarIcon, XIcon } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// Dates are "YYYY-MM-DD" strings, like a native date input, so callers and
// server actions don't change. Pass `name` to submit it with a plain form.

const toDate = (key: string | undefined) => {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return undefined;
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toKey = (date: Date) => format(date, "yyyy-MM-dd");
const clampMonth = (date: Date, min?: Date, max?: Date) => (min && date < min ? min : max && date > max ? max : date);

export const triggerClass =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-left text-sm transition-colors outline-none hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30";

export function DatePicker({
  id,
  name,
  value,
  defaultValue,
  onChange,
  min,
  max,
  placeholder = "Pick a date",
  disabled,
  clearable,
  inline,
  className,
  "aria-label": ariaLabel,
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Show a button that empties the date. */
  clearable?: boolean;
  /** Borderless, text-like trigger for property lists; clearing moves into the popup. */
  inline?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [inner, setInner] = React.useState(defaultValue ?? "");
  const current = value ?? inner;
  const selected = toDate(current);
  const minDate = toDate(min);
  const maxDate = toDate(max);
  const thisYear = new Date().getFullYear();

  const set = (next: string) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative", className)}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            className={inline
              ? "-mx-2 inline-flex h-8 max-w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none"
              : cn(triggerClass, clearable && current && "pr-8")}
          >
            {!inline && <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />}
            <span className={cn("truncate", !selected && "text-muted-foreground")}>
              {selected ? format(selected, "d MMM yyyy") : placeholder}
            </span>
          </button>
        </PopoverTrigger>
        {clearable && current && !disabled && !inline && (
          <button
            type="button"
            aria-label="Clear date"
            onClick={() => set("")}
            className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
        {name && <input type="hidden" name={name} value={current} />}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          // Open on the chosen date, else this month (kept inside min/max). Never on the max month:
          // a picker allowing a month ahead opened on next month, and people picked the wrong "1".
          defaultMonth={selected ?? clampMonth(new Date(), minDate, maxDate)}
          captionLayout="dropdown"
          startMonth={minDate ?? new Date(thisYear - 10, 0)}
          endMonth={maxDate ?? new Date(thisYear + 3, 11)}
          disabled={[...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])]}
          onSelect={(date) => {
            if (date) set(toKey(date));
            setOpen(false);
          }}
        />
        {inline && clearable && current && (
          <div className="border-t border-border/60 p-1.5">
            <button
              type="button"
              onClick={() => { set(""); setOpen(false); }}
              className="w-full rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Remove date
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
