"use server";
import { UserError } from "@/lib/errors";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentEmployee } from "@/lib/auth";
import { isAdminRole, isSuperAdmin } from "@/features/access/roles";
import { audit } from "@/lib/audit";
import { fetchAuditSlice, type AuditFilters } from "@/features/audit/queries";

/** Fetch the first page + total count for a filter change without reloading the page. */
export async function filterAuditAction(filters: AuditFilters) {
  const actor = await getCurrentEmployee();
  if (!isAdminRole(actor.role)) throw new UserError("Only admins can view the audit log.");
  return fetchAuditSlice({ ...filters, before: undefined }, true);
}

/** Load the next page of audit entries matching the current filters. */
export async function loadMoreAuditAction(filters: AuditFilters) {
  const actor = await getCurrentEmployee();
  if (!isAdminRole(actor.role)) throw new UserError("Only admins can view the audit log.");
  return fetchAuditSlice(filters, false);
}

/** Retention: Super Admins delete audit entries older than N months (default 12). */
export async function pruneAuditLogAction(months = 12) {
  const actor = await getCurrentEmployee();
  if (!isSuperAdmin(actor.role)) throw new UserError("Only Super Admins can delete audit history.");
  if (!Number.isInteger(months) || months < 6) throw new UserError("Keep at least 6 months of history.");
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  const { count } = await db.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  audit({ actorId: actor.id, entity: "AuditLog", entityId: "prune", action: "prune", changes: { months, deleted: count, before: cutoff.toISOString() } });
  revalidatePath("/audit");
  return { deleted: count };
}
