import { getRecentNotificationsAction } from "@/features/notifications/actions";
import { NotificationsClient } from "@/features/notifications/components/notifications-client";

import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";

export default function NotificationsPage() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
          <p className="mt-1 text-sm text-muted-foreground">Stay up to date with your team.</p>
        </div>
      </div>
      
      <Suspense fallback={
        <div className="space-y-4">
          <div className="flex justify-end">
            <Skeleton className="h-9 w-32" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-8 w-24" />
          </div>
          <Skeleton className="h-[400px] w-full rounded-xl" />
        </div>
      }>
        <NotificationsDataAsync />
      </Suspense>
    </div>
  );
}

async function NotificationsDataAsync() {
  const notifications = await getRecentNotificationsAction();
  return <NotificationsClient initialNotifications={notifications} />;
}
