"use server";

import { db } from "@/lib/db";
import { getCurrentEmployee } from "@/lib/auth";
import { revalidatePath } from "next/cache";

export async function getRecentNotificationsAction() {
  const employee = await getCurrentEmployee();
  if (!employee) return [];
  
  return await db.notification.findMany({
    where: { recipientId: employee.id },
    orderBy: { createdAt: "desc" },
    take: 10
  });
}

export async function markNotificationAsReadAction(id: string) {
  const employee = await getCurrentEmployee();
  if (!employee) return;
  
  await db.notification.updateMany({
    where: { id, recipientId: employee.id },
    data: { isRead: true }
  });
  
  // Only the Notifications page renders read state on the server; the bell keeps its own.
  revalidatePath("/notifications");
}

export async function markAllNotificationsAsReadAction() {
  const employee = await getCurrentEmployee();
  if (!employee) return;
  
  await db.notification.updateMany({
    where: { recipientId: employee.id, isRead: false },
    data: { isRead: true }
  });
  
  // Only the Notifications page renders read state on the server; the bell keeps its own.
  revalidatePath("/notifications");
}
