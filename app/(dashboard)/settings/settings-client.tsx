"use client";

import { Building2, KeyRound, Plane } from "lucide-react";
import { AccessPresetsTab, type PresetRow } from "@/features/access/components/access-presets-tab";
import { OfficeTab } from "@/features/attendance/components/office-tab";
import { LeaveTypesTab } from "@/features/leave/components/leave-types-tab";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { OfficeSettings } from "@/features/attendance/settings";

type Props = {
  presets: PresetRow[] | null;
  office: OfficeSettings | null;
  leaveTypes: { id: string; name: string; yearlyDays: number | null; isPaid: boolean; isActive: boolean }[] | null;
};

const triggerClass = "gap-2 text-xs h-7";
const contentClass = "m-0 border-0 p-0 focus-visible:outline-none";

/**
 * Each tab shows only for people allowed to use it (null = not allowed).
 * Holidays and special days live on their own page: /calendar.
 */
export function SettingsClient({ presets, office, leaveTypes }: Props) {
  const first = presets ? "access" : office ? "office" : "leave-types";
  return (
    <Tabs defaultValue={first} className="flex flex-col gap-6">
      <div className="w-full overflow-x-auto pb-1">
        <TabsList className="w-fit justify-start h-9">
          {presets && <TabsTrigger value="access" className={triggerClass}><KeyRound className="h-3.5 w-3.5" /> Roles & Access</TabsTrigger>}
          {office && <TabsTrigger value="office" className={triggerClass}><Building2 className="h-3.5 w-3.5" /> Office</TabsTrigger>}
          {leaveTypes && <TabsTrigger value="leave-types" className={triggerClass}><Plane className="h-3.5 w-3.5" /> Leave Types</TabsTrigger>}
        </TabsList>
      </div>

      <div className="flex-1 min-w-0 pb-10">
        {presets && <TabsContent value="access" className={contentClass}><AccessPresetsTab presets={presets} /></TabsContent>}
        {office && <TabsContent value="office" className={contentClass}><OfficeTab office={office} /></TabsContent>}
        {leaveTypes && <TabsContent value="leave-types" className={contentClass}><LeaveTypesTab types={leaveTypes} /></TabsContent>}
      </div>
    </Tabs>
  );
}
