// Audit log reads (Admins and Super Admins).
import { db } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma";
import { describeAuditRows } from "@/features/audit/describe";
import {
  matchesSearchTokens,
  resolveTimeBounds,
  splitFilterParam,
  tokenizeQuery,
  type AuditFilterParams,
} from "@/features/audit/time";

export const AUDIT_PAGE_SIZE = 50;
const SEARCH_BATCH_SIZE = 200;
const SEARCH_SCAN_LIMIT = 1500;

export type AuditFilters = AuditFilterParams;
export { splitFilterParam };

export type AuditRowItem = {
  id: string;
  at: string;
  entity: string;
  entityId: string;
  action: string;
  summary: string;
  details: string[];
  href: string | null;
  actor: { id: string; name: string; avatarUrl: string | null } | null;
};

export type AuditPageResult = {
  rows: AuditRowItem[];
  nextBefore: string | null;
  totalCount: number | null;
  options: {
    entities: string[];
    actions: string[];
    actors: { id: string; name: string; avatarUrl: string | null }[];
    hasSystem: boolean;
  };
};

function buildWhere(filters: AuditFilters): Prisma.AuditLogWhereInput {
  const entities = splitFilterParam(filters.entity);
  const actions = splitFilterParam(filters.action);
  const actors = splitFilterParam(filters.actor);
  const includeSystem = actors.includes("SYSTEM");
  const employeeIds = actors.filter((a) => a !== "SYSTEM");

  const { gte, lte } = resolveTimeBounds(filters);
  const before = filters.before && !isNaN(Date.parse(filters.before)) ? new Date(filters.before) : undefined;

  const createdAt: Prisma.DateTimeFilter = {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
    ...(before ? { lt: before } : {}),
  };

  const actorFilter: Prisma.AuditLogWhereInput =
    includeSystem && employeeIds.length > 0
      ? { OR: [{ actorId: null }, { actorId: { in: employeeIds } }] }
      : includeSystem
        ? { actorId: null }
        : employeeIds.length > 0
          ? { actorId: { in: employeeIds } }
          : {};

  return {
    ...(entities.length > 0 ? { entity: { in: entities } } : {}),
    ...(actions.length > 0 ? { action: { in: actions } } : {}),
    ...actorFilter,
    ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
  };
}

const rowSelect = {
  id: true,
  entity: true,
  entityId: true,
  action: true,
  changes: true,
  createdAt: true,
  actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
} satisfies Prisma.AuditLogSelect;

type RawAuditRow = Prisma.AuditLogGetPayload<{ select: typeof rowSelect }>;

async function formatRows(raw: RawAuditRow[]): Promise<AuditRowItem[]> {
  if (raw.length === 0) return [];
  const described = await describeAuditRows(raw);
  return raw.map((r, i) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    entity: r.entity,
    entityId: r.entityId,
    action: r.action,
    summary: described[i].summary,
    details: described[i].details,
    href: described[i].href ?? null,
    actor: r.actor
      ? { id: r.actor.id, name: `${r.actor.firstName} ${r.actor.lastName}`.trim(), avatarUrl: r.actor.avatarUrl }
      : null,
  }));
}

export async function fetchAuditSlice(
  filters: AuditFilters,
  includeTotalCount: boolean,
): Promise<{ rows: AuditRowItem[]; nextBefore: string | null; totalCount: number | null }> {
  const where = buildWhere(filters);
  const tokens = tokenizeQuery(filters.q);

  if (tokens.length === 0) {
    const [raw, totalCount] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: AUDIT_PAGE_SIZE + 1,
        select: rowSelect,
      }),
      includeTotalCount ? db.auditLog.count({ where }) : Promise.resolve(null),
    ]);

    const hasMore = raw.length > AUDIT_PAGE_SIZE;
    const page = raw.slice(0, AUDIT_PAGE_SIZE);
    const rows = await formatRows(page);
    return {
      rows,
      nextBefore: hasMore ? page[page.length - 1].createdAt.toISOString() : null,
      totalCount,
    };
  }

  // Keyword search: scan descending batches and match against the resolved readable text.
  const matches: AuditRowItem[] = [];
  let cursorBefore = filters.before && !isNaN(Date.parse(filters.before)) ? new Date(filters.before) : undefined;
  let scanned = 0;
  let exhausted = false;
  let lastScannedAt: string | null = null;

  while (matches.length < AUDIT_PAGE_SIZE + 1 && scanned < SEARCH_SCAN_LIMIT) {
    const batchWhere: Prisma.AuditLogWhereInput = cursorBefore
      ? { ...where, createdAt: { ...(where.createdAt as Prisma.DateTimeFilter | undefined), lt: cursorBefore } }
      : where;

    const batch = await db.auditLog.findMany({
      where: batchWhere,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: SEARCH_BATCH_SIZE,
      select: rowSelect,
    });

    if (batch.length === 0) {
      exhausted = true;
      break;
    }

    scanned += batch.length;
    const last = batch[batch.length - 1];
    cursorBefore = last.createdAt;
    lastScannedAt = last.createdAt.toISOString();

    const formatted = await formatRows(batch);
    for (const item of formatted) {
      if (matchesSearchTokens(item, tokens)) {
        matches.push(item);
        if (matches.length >= AUDIT_PAGE_SIZE + 1) break;
      }
    }

    if (batch.length < SEARCH_BATCH_SIZE) {
      exhausted = true;
      break;
    }
  }

  const page = matches.slice(0, AUDIT_PAGE_SIZE);
  const hasMoreMatches = matches.length > AUDIT_PAGE_SIZE;
  const nextBefore = hasMoreMatches
    ? page[page.length - 1].at
    : !exhausted
      ? lastScannedAt
      : null;

  return {
    rows: page,
    nextBefore,
    totalCount: exhausted && matches.length <= AUDIT_PAGE_SIZE && !filters.before && includeTotalCount ? matches.length : null,
  };
}

export async function getAuditPage(filters: AuditFilters): Promise<AuditPageResult> {
  const [pageResult, entities, actions, actors, systemEntry] = await Promise.all([
    fetchAuditSlice(filters, true),
    db.auditLog.findMany({ distinct: ["entity"], select: { entity: true }, orderBy: { entity: "asc" } }),
    db.auditLog.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } }),
    db.employee.findMany({
      where: { auditLogs: { some: {} } },
      select: { id: true, firstName: true, lastName: true, avatarUrl: true },
      orderBy: { firstName: "asc" },
    }),
    db.auditLog.findFirst({ where: { actorId: null }, select: { id: true } }),
  ]);

  return {
    ...pageResult,
    options: {
      entities: entities.map((e) => e.entity),
      actions: actions.map((a) => a.action),
      actors: actors.map((a) => ({
        id: a.id,
        name: `${a.firstName} ${a.lastName}`.trim(),
        avatarUrl: a.avatarUrl,
      })),
      hasSystem: Boolean(systemEntry),
    },
  };
}
