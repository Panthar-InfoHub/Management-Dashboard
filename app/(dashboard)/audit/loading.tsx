import { PageHeader } from "@/components/ui/panel";
import { AuditBodySkeleton } from "@/features/audit/components/audit-skeleton";

export default function AuditLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Audit Log" description="Who changed what, and when. Newest first." />
      <AuditBodySkeleton />
    </div>
  );
}
