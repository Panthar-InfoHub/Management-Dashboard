// Pure, client-safe time-window and row-matching helpers for the Audit Log.
import { fromDateKey, todayKey } from "@/features/attendance/calendar";
import { ACTION_LABELS, AREA_LABELS, auditLabel } from "@/features/audit/labels";

export type AuditFilterParams = {
  entity?: string;
  actor?: string;
  action?: string;
  range?: string;
  from?: string;
  fromTime?: string;
  to?: string;
  toTime?: string;
  q?: string;
  before?: string;
};

export type AuditSearchableRow = {
  at: string;
  entity: string;
  entityId: string;
  action: string;
  summary: string;
  details: string[];
  actor: { id: string; name: string } | null;
};

export function splitFilterParam(value?: string): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

function shiftDateKey(dateKey: string, days: number): string {
  return new Date(fromDateKey(dateKey).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

const validDate = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
const validTime = (t?: string) => (t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : undefined);

export function resolveTimeBounds(filters: AuditFilterParams, now = new Date()): { gte?: Date; lte?: Date } {
  const today = todayKey("Asia/Kolkata", now);

  switch (filters.range) {
    case "1h":
      return { gte: new Date(now.getTime() - 3_600_000) };
    case "24h":
      return { gte: new Date(now.getTime() - 24 * 3_600_000) };
    case "today":
      return { gte: new Date(`${today}T00:00:00+05:30`) };
    case "yesterday": {
      const yest = shiftDateKey(today, -1);
      return {
        gte: new Date(`${yest}T00:00:00+05:30`),
        lte: new Date(`${yest}T23:59:59.999+05:30`),
      };
    }
    case "7d":
      return { gte: new Date(`${shiftDateKey(today, -6)}T00:00:00+05:30`) };
    case "30d":
      return { gte: new Date(`${shiftDateKey(today, -29)}T00:00:00+05:30`) };
    case "month":
      return { gte: new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`) };
    default: {
      const ft = validTime(filters.fromTime);
      const tt = validTime(filters.toTime);
      const from = validDate(filters.from) ?? (ft ? validDate(filters.to) ?? today : undefined);
      const to = validDate(filters.to) ?? (tt ? validDate(filters.from) ?? today : undefined);
      return {
        ...(from ? { gte: new Date(`${from}T${ft ?? "00:00"}:00+05:30`) } : {}),
        ...(to ? { lte: new Date(`${to}T${tt ? `${tt}:59.999` : "23:59:59.999"}+05:30`) } : {}),
      };
    }
  }
}

export function tokenizeQuery(q?: string): string[] {
  return (q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesSearchTokens(row: AuditSearchableRow, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = [
    row.actor?.name ?? "System",
    row.summary,
    row.details.join(" "),
    auditLabel(AREA_LABELS, row.entity),
    auditLabel(ACTION_LABELS, row.action),
    row.entity,
    row.action,
    row.entityId,
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((t) => haystack.includes(t));
}

export function filterRowsInMemory<T extends AuditSearchableRow>(rows: T[], filters: AuditFilterParams): T[] {
  const entities = splitFilterParam(filters.entity);
  const actions = splitFilterParam(filters.action);
  const actors = splitFilterParam(filters.actor);
  const tokens = tokenizeQuery(filters.q);
  const { gte, lte } = resolveTimeBounds(filters);
  const gteMs = gte?.getTime();
  const lteMs = lte?.getTime();

  return rows.filter((row) => {
    if (entities.length > 0 && !entities.includes(row.entity)) return false;
    if (actions.length > 0 && !actions.includes(row.action)) return false;
    if (actors.length > 0) {
      const actorKey = row.actor ? row.actor.id : "SYSTEM";
      if (!actors.includes(actorKey)) return false;
    }
    if (gteMs !== undefined || lteMs !== undefined) {
      const t = Date.parse(row.at);
      if (gteMs !== undefined && t < gteMs) return false;
      if (lteMs !== undefined && t > lteMs) return false;
    }
    return matchesSearchTokens(row, tokens);
  });
}
