"use client";

// Pick several people: chips for who's chosen, a searchable list to add more.

import { useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { UserAvatar } from "@/components/ui/user-avatar";
import { cn } from "@/lib/utils";

export type PickPerson = { id: string; firstName: string; lastName: string; avatarUrl: string | null };

export function PeoplePicker({ people, value, onChange, placeholder = "Add people…", disabled, id }: {
  people: PickPerson[];
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const byId = new Map(people.map((p) => [p.id, p]));
  const toggle = (pid: string) => onChange(value.includes(pid) ? value.filter((v) => v !== pid) : [...value, pid]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="h-auto min-h-9 w-full justify-between px-2.5 py-1.5 font-normal">
          <span className="flex min-w-0 flex-wrap gap-1">
            {value.length === 0 && <span className="py-0.5 text-muted-foreground">{placeholder}</span>}
            {value.map((pid) => {
              const p = byId.get(pid);
              if (!p) return null;
              return (
                <span key={pid} className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 py-0.5 pr-1 pl-0.5 text-xs">
                  <UserAvatar className="h-4 w-4" user={p} textClassName="text-[7px]" />
                  {p.firstName} {p.lastName}
                  <span role="button" tabIndex={-1} aria-label={`Remove ${p.firstName}`} className="rounded p-0.5 hover:bg-muted" onClick={(e) => { e.stopPropagation(); toggle(pid); }}>
                    <X className="h-3 w-3" />
                  </span>
                </span>
              );
            })}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search people…" />
          <CommandList className="overscroll-contain">
            <CommandEmpty>No one matches.</CommandEmpty>
            <CommandGroup>
              {people.map((p) => (
                <CommandItem key={p.id} value={`${p.firstName} ${p.lastName}`} onSelect={() => toggle(p.id)}>
                  <Check className={cn("mr-1 h-4 w-4", value.includes(p.id) ? "opacity-100" : "opacity-0")} />
                  <UserAvatar className="h-5 w-5" user={p} textClassName="text-[8px]" />
                  {p.firstName} {p.lastName}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
