import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder for the New / Edit Task form while it loads. */
export function TaskFormSkeleton() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-6 py-6" aria-busy="true" aria-label="Loading">
      <div className="flex items-center justify-between border-b border-border/60 pb-5">
        <div className="space-y-2"><Skeleton className="h-6 w-32" /><Skeleton className="h-3 w-40" /></div>
        <div className="flex gap-2"><Skeleton className="h-9 w-20" /><Skeleton className="h-9 w-28" /></div>
      </div>
      <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-32 w-full" /></div>
      <div className="space-y-3"><Skeleton className="h-14 w-full max-w-md" /><Skeleton className="h-9 w-full max-w-md" /></div>
      <Skeleton className="h-9 w-full" />
    </div>
  );
}
