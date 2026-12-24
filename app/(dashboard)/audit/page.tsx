import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdminRole, isSuperAdmin } from "@/features/access/roles";
import { todayKey } from "@/features/attendance/calendar";
import { getAuditPage, type AuditFilters } from "@/features/audit/queries";
import { AuditLogClient } from "@/features/audit/components/audit-log-client";
import { AuditBodySkeleton } from "@/features/audit/components/audit-skeleton";
import { PageHeader } from "@/components/ui/panel";

export default function AuditPage({ searchParams }: { searchParams: Promise<AuditFilters> }) {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Audit Log" description="Who changed what, and when. Newest first." />
      <Suspense fallback={<AuditBodySkeleton />}>
        <AuditBody searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function AuditBody({ searchParams }: { searchParams: Promise<AuditFilters> }) {
  const [me, filters] = await Promise.all([getCurrentEmployee(), searchParams]);
  if (!isAdminRole(me.role)) redirect("/");

  const data = await getAuditPage(filters);
  const todayDateKey = todayKey("Asia/Kolkata");
  const currentYear = Number(todayDateKey.slice(0, 4));

  return (
    <AuditLogClient
      initialData={data}
      initialFilters={filters}
      currentEmployeeId={me.id}
      canPrune={isSuperAdmin(me.role)}
      currentYear={currentYear}
      todayDateKey={todayDateKey}
    />
  );
}
