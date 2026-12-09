// AI portfolio summary (prototype). vercel.json rewrites /api/portfolio/<path> here.
//
//   POST /api/portfolio/<slug>/summary   → { summary, source: "ai", model, generatedAt }
//
// It summarizes only the demo portfolios bundled in demo/portfolios/<slug>.md, plus the member's
// accountability partnership from demo/partners/partnerships.md (vercel.json
// includes both folders with this function), never text sent by the browser. The endpoint is public
// like the demo page, so each summary is cached per instance until the file changes, so
// repeat clicks don't call the AI again. Needs ANTHROPIC_API_KEY; without it this answers 503
// and the page shows its rule-based stand-in instead.
//
// Real portfolios would read the user's check-ins from Postgres (habit_checkin, community_post)
// into the same shape parsePortfolio returns, behind requireUser plus the member's consent.
import { readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { parsePortfolio, portfolioStats, summaryPrompt, SUMMARY_SCHEMA, SUMMARY_SYSTEM } from "../stream-platform/portfolio-data.js";
import { parsePartnerships, withOutcomes, partnershipStats } from "../stream-platform/partners-data.js";

const MODEL = "claude-opus-5-5";
const cache = new Map(); // slug → { text, result }

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" },
});

const demoFile = (path) => readFile(new URL(`../demo/${path}`, import.meta.url), "utf8");

// The member's accountability partnership, if any (demo/partners/partnerships.md).
async function loadPartner(slug, portfolio) {
  const { partnerships, messages } = parsePartnerships(await demoFile("partners/partnerships.md").catch(() => ""));
  const ps = partnerships.find((x) => x.members.includes(slug));
  if (!ps) return null;
  const partnerSlug = ps.members.find((m) => m !== slug);
  const bySlug = { [slug]: portfolio, [partnerSlug]: parsePortfolio(await demoFile(`portfolios/${partnerSlug}.md`)) };
  const st = partnershipStats(ps, bySlug, withOutcomes(messages, bySlug));
  return { name: bySlug[partnerSlug].profile.Name, since: ps.since, shared: ps.shared, me: st.people.find((p) => p.slug === slug) };
}

async function summarize(slug, md) {
  const portfolio = parsePortfolio(md);
  const stats = portfolioStats(portfolio);
  const partner = await loadPartner(slug, portfolio).catch(() => null);
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // If a safety classifier declines, the API retries on a fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SUMMARY_SCHEMA } },
    system: SUMMARY_SYSTEM,
    messages: [{ role: "user", content: summaryPrompt(portfolio, stats, partner) }],
  });
  if (response.stop_reason === "refusal") throw new Error("The AI declined to summarize this portfolio.");
  if (response.stop_reason === "max_tokens") throw new Error("The summary was cut off.");
  const text = response.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("The AI returned no summary.");
  return { summary: JSON.parse(text), source: "ai", model: response.model, generatedAt: new Date().toISOString() };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = (url.searchParams.get("__path") ?? url.pathname.replace(/^\/api\/portfolio\/?/, "")).replace(/^\/+|\/+$/g, "");
    const m = path.match(/^([a-z0-9-]{1,64})\/summary$/);
    if (!m) return json({ message: "Not found." }, 404);
    if (request.method !== "POST") return json({ message: "Use POST." }, 405);

    const slug = m[1];
    let md;
    try {
      md = await demoFile(`portfolios/${slug}.md`);
    } catch {
      return json({ message: "No portfolio with that name." }, 404);
    }

    const hit = cache.get(slug);
    if (hit?.text === md) return json({ ...hit.result, cached: true });

    try {
      const result = await summarize(slug, md);
      cache.set(slug, { text: md, result });
      return json(result);
    } catch (e) {
      console.error(e);
      if (e instanceof Anthropic.AuthenticationError || /api key|authentication/i.test(String(e?.message))) {
        return json({ message: "The AI isn't configured on this server (set ANTHROPIC_API_KEY).", code: "ai_unavailable" }, 503);
      }
      if (e instanceof Anthropic.RateLimitError) return json({ message: "The AI is busy. Try again in a minute.", code: "ai_busy" }, 503);
      return json({ message: e instanceof Anthropic.APIError ? "The AI request failed." : e.message, code: "ai_error" }, 502);
    }
  },
};
