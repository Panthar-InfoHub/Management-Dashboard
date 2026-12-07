// The AI writes the weekly report: a plain-English paragraph per person from
// what they actually did (completion notes, resolution notes, daily updates,
// comments), then one summary of the company's work built from those.
// Runs on OpenRouter's FREE models only.
//
// Billing guard, three layers:
//   1. Only model ids ending in ":free" (or the "openrouter/free" router); anything else throws.
//   2. Every request sets provider.max_price to 0, so OpenRouter refuses rather than charges.
//   3. Any failure falls back to a plain sentence built from the data; the PDF always ships.
//
// Free models may log prompts, so only work content is sent: names, job titles,
// task and issue titles and notes, daily updates and task comments.
// Env: OPEN_ROUTER_KEY (or OPENROUTER_API_KEY).
import { hasActivity, type PersonWeek, type WeeklyReport } from "@/features/reports/weekly";

// Tried in order, each with its own time limit; the next takes over on a rate
// limit, error or timeout. Free models are shared and often busy, hence the list.
const FREE_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
  "openrouter/free",
];

const ATTEMPT_MS = 60_000;
const TOTAL_MS = 230_000; // the route allows 300s
const BATCH = 6; // people per request: small enough for free models to answer well
const MAX_TEXT = 500;
const MAX_ITEMS = 15;
/**
 * Free models don't reliably follow length rules (and won't shorten on request),
 * so trim in code: a sentence listing more than 4 things keeps the first 3 and
 * "and more"; filler like "No blocker mentioned." is dropped.
 */
function tidy(text: string) {
  const sentences = text.replace(/\s*No blockers?( were| was)? (mentioned|reported)\.?/gi, "").trim().split(/(?<=[.!?])\s+/);
  return sentences
    // The overdue count is already printed above each paragraph.
    .filter((sentence) => !/^(currently overdue|they have \d+ overdue|\S+ has \d+ overdue)/i.test(sentence.trim()))
    .map((sentence) => {
      const parts = sentence.trim().split(/,\s+/);
      if (parts.length <= 4) return sentence.trim();
      const end = /[.!?]$/.test(sentence.trim()) ? "." : "";
      return `${parts.slice(0, 3).join(", ")} and more${end}`;
    })
    .join(" ")
    .trim();
}

export type WrittenReport = {
  /** The model that wrote it, or null when every request failed. */
  model: string | null;
  summary: string | null;
  /** Paragraph per person id. */
  people: Record<string, { text: string; ai: boolean }>;
};

const isFree = (model: string) => model.endsWith(":free") || model === "openrouter/free";
const apiKey = () => process.env.OPEN_ROUTER_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim() || null;
const clip = (s: string | null | undefined, n = MAX_TEXT) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t;
};
const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const STYLE = `Write in clear, plain English, like a manager's weekly note. No marketing words, no emojis, no markdown, no bullet points.
Use only the facts given; never invent work. Spell names exactly as given. Describe the work itself (what was built, fixed or moved forward), not just counts.
Do not use gendered pronouns (he, she, his, her); repeat the first name or use "they".
"overdueTasksToday" is as of today, not the report week: if you mention it, say "currently overdue".`;

const PERSON_PROMPT = `You write the per-person part of a weekly work report for the company owner.
For each person, write 1-2 short sentences (at most 40 words) on the main work they did this week: the most important things they finished or moved forward, and a real blocker if they mentioned one.
Be brief. Name at most 3 pieces of work; if there were more, sum the rest up in a few words (for example "and other design work for Panthar"). Never write a long list of items.
Skip routine filler such as "no blocker mentioned", "wrote tests", "cleaned up code", "addressed review comments", "fixed testing issues", "joined a call" or "helped debug a build", and do not mention overdue counts.
${STYLE}
Reply with ONE JSON object mapping each person's ref to their paragraph, and nothing else: {"p1": "...", "p2": "..."}`;

const SUMMARY_PROMPT = `You write the opening of a weekly work report for the company owner.
From the totals and the per-person notes, write 2-3 short sentences (at most 70 words) on the total work done this week: the main things finished and which projects moved forward, plus one short note on what needs attention if anything does.
Do not list people one by one or repeat each person's overdue count; the per-person notes follow this paragraph.
${STYLE}
Reply with plain text only: the paragraph and nothing else.`;

/** What one person did, as compact text-heavy JSON for the model. */
function personFacts(p: PersonWeek, ref: string) {
  return {
    ref,
    name: p.name,
    role: p.role,
    teams: p.teams,
    finishedTasks: p.done.slice(0, MAX_ITEMS).map((t) => ({ task: t.title, project: t.project, note: clip(t.note, 300) || undefined })),
    stillWorkingOn: p.inProgress.slice(0, MAX_ITEMS).map((t) => `${t.title} (${t.project}, ${t.status.replace("_", " ").toLowerCase()})`),
    closedIssues: p.closedIssues.slice(0, MAX_ITEMS).map((i) => ({ issue: i.title, note: clip(i.note, 300) || undefined })),
    dailyUpdates: p.updates.map((u) => `${u.date}: ${clip(u.body)}`),
    comments: p.comments.slice(-10).map((c) => `on "${c.task}": ${clip(c.body, 200)}`),
    overdueTasksToday: p.overdue,
  };
}

/** Used when the AI is unavailable, so the report still reads as sentences. */
export function plainParagraph(p: PersonWeek) {
  const first = p.name.split(" ")[0];
  const parts: string[] = [];
  if (p.done.length) parts.push(`${first} finished ${p.done.length === 1 ? "1 task" : `${p.done.length} tasks`}: ${list(p.done.slice(0, 5).map((t) => t.title))}${p.done.length > 5 ? ", and more" : ""}.`);
  if (p.closedIssues.length) parts.push(`Closed ${p.closedIssues.length === 1 ? "1 issue" : `${p.closedIssues.length} issues`}: ${list(p.closedIssues.slice(0, 5).map((i) => i.title))}.`);
  if (p.inProgress.length) parts.push(`Still working on ${list(p.inProgress.slice(0, 3).map((t) => t.title))}.`);
  if (p.updates.length) parts.push(`Posted ${p.updates.length === 1 ? "1 daily update" : `${p.updates.length} daily updates`}.`);
  if (!parts.length) return `No recorded work this week.`;
  return parts.join(" ");
}

async function ask(key: string, model: string, system: string, user: string, timeoutMs: number) {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Teams Weekly Report" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1500,
        // Thinking adds minutes on free models and isn't needed to write up facts.
        reasoning: { enabled: false },
        provider: { max_price: { prompt: 0, completion: 0 } },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[report-ai] ${model}: OpenRouter ${res.status} ${(await res.text()).slice(0, 160)}`);
      return null;
    }
    const data = (await res.json()) as { model?: string; choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? { model: data.model ?? model, text } : null;
  } catch (err) {
    console.error(`[report-ai] ${model}: ${err instanceof Error ? err.name : "failed"}`);
    return null;
  }
}

/** Try each free model in turn until one gives an answer `accept` likes. */
async function askAny<T>(key: string, deadline: number, system: string, user: string, accept: (text: string) => T | null) {
  for (const model of FREE_MODELS) {
    const left = deadline - Date.now();
    if (left < 5_000) return null;
    const reply = await ask(key, model, system, user, Math.min(ATTEMPT_MS, left));
    if (!reply) continue;
    const value = accept(reply.text);
    if (value) return { model: reply.model, value };
    console.error(`[report-ai] ${model}: reply was not in the expected shape.`);
  }
  return null;
}

function parseObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(cleaned.slice(start, end + 1));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export async function writeWeeklyReport(report: WeeklyReport): Promise<WrittenReport> {
  if (!FREE_MODELS.every(isFree)) throw new Error("Weekly report may only use free OpenRouter models.");
  const people: WrittenReport["people"] = {};
  for (const p of report.people) people[p.id] = { text: plainParagraph(p), ai: false };

  const key = apiKey();
  if (!key) {
    console.info("[report-ai] OPEN_ROUTER_KEY not set; report uses plain sentences.");
    return { model: null, summary: null, people };
  }

  const deadline = Date.now() + TOTAL_MS;
  const models = new Set<string>();
  // People with nothing on record keep the plain "No recorded work" line: no need to ask.
  const active = report.people.filter(hasActivity);

  for (let i = 0; i < active.length; i += BATCH) {
    const batch = active.slice(i, i + BATCH);
    const refs = new Map(batch.map((p, j) => [`p${j + 1}`, p]));
    const names = new Map([...refs].map(([ref, p]) => [ref, p.name]));
    const named = (t: string) => t.replace(/\bp(\d+)\b/g, (m) => names.get(m) ?? m);
    const facts = JSON.stringify({ week: report.label, people: [...refs].map(([ref, p]) => personFacts(p, ref)) });
    const got = await askAny(key, deadline, PERSON_PROMPT, facts, (text) => {
      const obj = parseObject(text);
      if (!obj) return null;
      const out = new Map<string, string>();
      for (const [ref, p] of refs) if (typeof obj[ref] === "string" && (obj[ref] as string).trim()) out.set(p.id, named((obj[ref] as string).trim()));
      return out.size > 0 ? out : null;
    });
    if (!got) continue;
    models.add(got.model);
    for (const [id, text] of got.value) people[id] = { text: tidy(text), ai: true };
  }

  const notes = report.people.map((p) => ({ name: p.name, role: p.role, overdueTasksToday: p.overdue, week: people[p.id].text }));
  const summary = await askAny(
    key,
    deadline,
    SUMMARY_PROMPT,
    JSON.stringify({ week: report.label, weekInProgress: report.partial, totals: report.totals, people: notes }),
    (text) => (text.length > 40 && !text.startsWith("{") ? text.replace(/\s*\n+\s*/g, " ") : null),
  );
  if (summary) models.add(summary.model);

  return { model: models.size ? [...models].join(", ") : null, summary: summary?.value ?? null, people };
}
