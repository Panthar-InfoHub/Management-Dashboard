// AI summary for the weekly report, through OpenRouter's FREE models only.
//
// Billing guard, three layers:
//   1. Only model ids ending in ":free" (or the "openrouter/free" router) are allowed;
//      anything else throws before a request is made.
//   2. Every request sets provider.max_price to 0, so OpenRouter refuses rather than charges.
//   3. Any failure returns null and the PDF ships with the numbers alone.
//
// Free models may log prompts, so only work data is sent: names, task and issue
// titles, daily-update text and the weekly numbers. Nothing else.
// Env: OPEN_ROUTER_KEY (or OPENROUTER_API_KEY).
import type { WeeklyReport } from "@/features/reports/weekly";

// Tried in order, each with its own time limit; the next one takes over on a
// rate limit, error or timeout. "openrouter/free" picks any free model that's up.
// Free models are shared and often rate-limited, hence the long list.
const FREE_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
  "openrouter/free",
];

const ATTEMPT_MS = 60_000;
const TOTAL_MS = 200_000; // the route allows 300s
const MAX_UPDATE_CHARS = 350;
const MAX_UPDATES_PER_PERSON = 6;
const MAX_TITLES = 12;

export type AiSummary = {
  model: string;
  overview: string;
  highlights: string[];
  risks: string[];
  people: Record<string, string>;
};

function isFree(model: string) {
  return model.endsWith(":free") || model === "openrouter/free";
}

function apiKey() {
  return process.env.OPEN_ROUTER_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim() || null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** The facts the model sees. Short ids ("p1") keep names out of the JSON keys and the reply small. */
function buildFacts(report: WeeklyReport) {
  const ids = new Map<string, string>();
  const people = report.people.map((p, i) => {
    const ref = `p${i + 1}`;
    ids.set(ref, p.id);
    return {
      ref,
      name: p.name,
      role: p.designation,
      teams: p.teams,
      tasksDone: p.tasksDone,
      tasksCreated: p.tasksCreated,
      openTasks: p.openTasks,
      overdueTasks: p.overdueTasks,
      issuesClosed: p.issuesClosed,
      issuesReported: p.issuesReported,
      openIssues: p.openIssues,
      dailyUpdatesPosted: p.updates,
      daysWorked: p.daysWorked,
      lateDays: p.lateDays,
      leaveDays: p.leaveDays,
      hoursLogged: p.hours,
      doneTasks: p.doneTitles.slice(0, MAX_TITLES),
      closedIssues: p.closedIssueTitles.slice(0, MAX_TITLES),
      dailyUpdates: p.updateTexts.slice(-MAX_UPDATES_PER_PERSON).map((u) => `${u.date}: ${clip(u.body.replace(/\s+/g, " "), MAX_UPDATE_CHARS)}`),
    };
  });
  return {
    ids,
    facts: {
      week: report.label,
      weekInProgress: report.partial,
      totals: report.totals,
      tasksDoneByProject: report.projects,
      people,
    },
  };
}

const SYSTEM = `You write a short weekly work report for the company's Super Admin.
Use ONLY the facts given. Never invent numbers, tasks or names. If someone has little or no activity, say so plainly and neutrally.
Write in clear, plain English. No marketing words, no emojis, no markdown.
Do not use gendered pronouns (he, she, his, her); repeat the name or use "they".
Reply with ONE JSON object and nothing else, in this shape:
{
  "overview": "3-5 sentences on how the week went overall",
  "highlights": ["up to 5 short points: notable work finished"],
  "risks": ["up to 5 short points: overdue work, people with no updates, blockers mentioned in updates"],
  "people": { "<ref>": "1-2 sentences on what this person worked on, based on their done tasks, closed issues and daily updates" }
}
Include every person ref in "people" as a key. In all text (overview, highlights, risks, people), refer to people by their name, never by their ref.`;

function parseJson(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

const strings = (v: unknown, max: number) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, max).map((x) => x.trim()) : [];

export async function summarizeWeek(report: WeeklyReport): Promise<AiSummary | null> {
  const key = apiKey();
  if (!key) {
    console.info("[report-ai] OPEN_ROUTER_KEY not set; report has no AI summary.");
    return null;
  }
  if (!FREE_MODELS.every(isFree)) throw new Error("Weekly report may only use free OpenRouter models.");

  const { ids, facts } = buildFacts(report);
  // Belt and braces: if a model still writes "p3" in prose, show the name instead.
  const names = new Map(facts.people.map((p) => [p.ref, p.name]));
  const named = (text: string) => text.replace(/\bp(\d+)\b/g, (m) => names.get(m) ?? m);
  const deadline = Date.now() + TOTAL_MS;
  for (const model of FREE_MODELS) {
    const left = deadline - Date.now();
    if (left < 5_000) break;
    const content = await ask(key, model, JSON.stringify(facts), Math.min(ATTEMPT_MS, left));
    if (!content) continue;
    const parsed = parseJson(content.text) as Record<string, unknown> | null;
    if (!parsed || typeof parsed.overview !== "string") {
      console.error(`[report-ai] ${model}: reply was not the expected JSON.`);
      continue;
    }
    const people: Record<string, string> = {};
    if (parsed.people && typeof parsed.people === "object") {
      for (const [ref, text] of Object.entries(parsed.people as Record<string, unknown>)) {
        const id = ids.get(ref);
        if (id && typeof text === "string" && text.trim()) people[id] = named(text.trim());
      }
    }
    return {
      model: content.model,
      overview: named(parsed.overview.trim()),
      highlights: strings(parsed.highlights, 5).map(named),
      risks: strings(parsed.risks, 5).map(named),
      people,
    };
  }
  return null;
}

async function ask(key: string, model: string, facts: string, timeoutMs: number) {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "X-Title": "Teams Weekly Report",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 4000,
        // Thinking adds minutes on free models and isn't needed to summarise facts.
        reasoning: { enabled: false },
        provider: { max_price: { prompt: 0, completion: 0 } },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: facts },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[report-ai] ${model}: OpenRouter ${res.status} ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    const data = (await res.json()) as { model?: string; choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content;
    return text ? { model: data.model ?? model, text } : null;
  } catch (err) {
    console.error(`[report-ai] ${model}: ${err instanceof Error ? err.name : "failed"}`);
    return null;
  }
}
