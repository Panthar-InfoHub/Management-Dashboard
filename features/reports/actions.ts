"use server";

import { revalidatePath } from "next/cache";
import { getCurrentEmployee } from "@/lib/auth";
import { isSuperAdmin } from "@/features/access/roles";
import { getOrGenerateWeeklyReport } from "@/features/reports/store";
import { UserError } from "@/lib/errors";

export async function generateWeeklyReportAction(weekStart: string, force = false) {
  const me = await getCurrentEmployee();
  if (!isSuperAdmin(me.role)) throw new UserError("Only Super Admins can generate weekly reports.");
  const report = await getOrGenerateWeeklyReport(me.id, weekStart, { force });
  revalidatePath("/reports");
  return report;
}
