import { Skeleton } from "@/components/ui/skeleton";

const ROW_WIDTHS = [
  { summary: "w-3/4 max-w-md", detail: true },
  { summary: "w-2/3 max-w-sm", detail: false },
  { summary: "w-4/5 max-w-lg", detail: true },
  { summary: "w-1/2 max-w-xs", detail: false },
  { summary: "w-3/4 max-w-md", detail: false },
  { summary: "w-2/3 max-w-md", detail: true },
  { summary: "w-3/5 max-w-sm", detail: false },
  { summary: "w-4/5 max-w-md", detail: false },
];

export function AuditRowSkeletonItems({ count = 6 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const shape = ROW_WIDTHS[i % ROW_WIDTHS.length];
        return (
          <li key={i} className="flex gap-3 px-4 py-3">
            <Skeleton className="mt-0.5 h-7 w-7 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <Skeleton className={`h-4 ${shape.summary}`} />
                <Skeleton className="h-3.5 w-24 shrink-0" />
              </div>
              {shape.detail && <Skeleton className="h-3 w-48" />}
              <div className="flex items-center gap-2 pt-0.5">
                <Skeleton className="h-4 w-14 rounded-full" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
          </li>
        );
      })}
    </>
  );
}

export function AuditRowsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <ol
      aria-busy="true"
      aria-label="Loading audit log entries"
      className="divide-y divide-border/40 overflow-hidden rounded-xl border border-border/70 bg-card shadow-[0_2px_2px_rgba(0,0,0,0.04)]"
    >
      <AuditRowSkeletonItems count={count} />
    </ol>
  );
}

export function AuditBodySkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-full sm:w-60" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-24" />
      </div>
      <Skeleton className="h-3.5 w-28" />
      <AuditRowsSkeleton count={8} />
    </div>
  );
}
