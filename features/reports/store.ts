// Persistent store for generated weekly reports (structured JSON, no PDF).
// Once a week's report is generated, subsequent reads return the stored row
// instead of re-querying or re-calling OpenRouter AI unless `force` is passed.
import { db } from "@/lib/db";
import { fromDateKey } from "@/features/attendance/calendar";
import { getWeeklyReport, weekStartOf, type PersonWeek, type WeeklyReport } from "@/features/reports/weekly";
import { writeWeeklyReport, type WrittenReport } from "@/features/reports/ai";
import { audit } from "@/lib/audit";

type StoredPeoplePayload = {
  raw: PersonWeek[];
  written: WrittenReport["people"];
};

export type StoredWeeklyReport = {
  weekStart: string;
  label: string;
  partial: boolean;
  model: string | null;
  summary: string | null;
  totals: WeeklyReport["totals"];
  people: PersonWeek[];
  writtenPeople: WrittenReport["people"];
  generatedAt: string;
  generatedByName: string | null;
  fromStore: boolean;
};

function normalizeWeekStart(weekStart: string) {
  fromDateKey(weekStart);
  return weekStartOf(weekStart);
}

function presentStored(row: {
  weekStart: string;
  label: string;
  partial: boolean;
  model: string | null;
  summary: string | null;
  totals: unknown;
  people: unknown;
  generatedAt: Date;
  generatedBy: { firstName: string; lastName: string } | null;
}, fromStore: boolean): StoredWeeklyReport {
  const payload = row.people as StoredPeoplePayload;
  return {
    weekStart: row.weekStart,
    label: row.label,
    partial: row.partial,
    model: row.model,
    summary: row.summary,
    totals: row.totals as WeeklyReport["totals"],
    people: Array.isArray(payload?.raw) ? payload.raw : [],
    writtenPeople: payload?.written ?? {},
    generatedAt: row.generatedAt.toISOString(),
    generatedByName: row.generatedBy ? `${row.generatedBy.firstName} ${row.generatedBy.lastName}`.trim() : null,
    fromStore,
  };
}

export async function getStoredWeeklyReport(weekStart: string): Promise<StoredWeeklyReport | null> {
  const normalized = normalizeWeekStart(weekStart);
  const row = await db.weeklyReport.findUnique({
    where: { weekStart: normalized },
    include: { generatedBy: { select: { firstName: true, lastName: true } } },
  });
  if (!row) return null;
  if (!row.model || !row.summary) {
    // Clean up any legacy row stored when AI failed so future opens retry AI cleanly.
    await db.weeklyReport.deleteMany({
      where: { weekStart: normalized, OR: [{ model: null }, { summary: null }] },
    });
    return null;
  }
  return presentStored(row, true);
}

export async function listStoredWeeklyReportMeta(weekStarts: string[]) {
  if (weekStarts.length === 0) return new Map<string, { weekStart: string; model: string | null; generatedAt: string; partial: boolean }>();
  const rows = await db.weeklyReport.findMany({
    where: { weekStart: { in: weekStarts }, model: { not: null }, summary: { not: null } },
    select: { weekStart: true, model: true, generatedAt: true, partial: true },
  });
  return new Map(rows.map((r) => [r.weekStart, { weekStart: r.weekStart, model: r.model, generatedAt: r.generatedAt.toISOString(), partial: r.partial }]));
}

export function toPdfPayload(stored: StoredWeeklyReport): { report: WeeklyReport; written: WrittenReport } {
  return {
    report: {
      weekStart: stored.weekStart,
      label: stored.label,
      partial: stored.partial,
      totals: stored.totals,
      people: stored.people,
    },
    written: {
      model: stored.model,
      summary: stored.summary,
      people: stored.writtenPeople,
    },
  };
}

export async function getOrGenerateWeeklyReport(
  actorId: string,
  weekStart: string,
  opts: { force?: boolean } = {},
): Promise<StoredWeeklyReport> {
  const normalized = normalizeWeekStart(weekStart);
  if (!opts.force) {
    const existing = await getStoredWeeklyReport(normalized);
    if (existing) return existing;
  }

  const report = await getWeeklyReport(normalized);
  const written = await writeWeeklyReport(report);
  const now = new Date();
  const aiSucceeded = Boolean(written.model && written.summary);

  if (!aiSucceeded) {
    // AI failed or wasn't available: return live real data directly without storing.
    return {
      weekStart: report.weekStart,
      label: report.label,
      partial: report.partial,
      model: null,
      summary: null,
      totals: report.totals,
      people: report.people,
      writtenPeople: written.people,
      generatedAt: now.toISOString(),
      generatedByName: null,
      fromStore: false,
    };
  }

  const peoplePayload: StoredPeoplePayload = { raw: report.people, written: written.people };

  const saved = await db.weeklyReport.upsert({
    where: { weekStart: report.weekStart },
    create: {
      weekStart: report.weekStart,
      label: report.label,
      partial: report.partial,
      model: written.model,
      summary: written.summary,
      totals: report.totals,
      people: peoplePayload,
      generatedById: actorId,
      generatedAt: now,
    },
    update: {
      label: report.label,
      partial: report.partial,
      model: written.model,
      summary: written.summary,
      totals: report.totals,
      people: peoplePayload,
      generatedById: actorId,
      generatedAt: now,
    },
    include: { generatedBy: { select: { firstName: true, lastName: true } } },
  });

  audit({
    actorId,
    entity: "WeeklyReport",
    entityId: report.weekStart,
    action: opts.force ? "update" : "create",
    changes: { ai: written.model, regenerated: !!opts.force },
  });

  return presentStored(saved, false);
}
