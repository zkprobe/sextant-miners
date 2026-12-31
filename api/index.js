// One Vercel function serves every Sextant route. /d/<slug>.yaml descriptors are static files in public/d.
import { ROUTES } from "../lib/routes.mjs";

const LIMIT_MS = 55000;

async function readBody(req) {
  if (req.method !== "POST") return {};
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  try { return raw ? JSON.parse(raw) : {}; } catch { return { question: raw }; }
}

// Routes graded by the node's generic judge get a short answer: the verdict and the key figure only. The full
// explanation stays in "detail", so nothing is lost for a reader.
const CONCISE = new Set(["stay-rates", "night-audit", "swap-route"]);
function concise(route, out) {
  const full = String(out.answer || "").trim();
  if (!full) return out;
  let head;
  if (route === "swap-route") {
    head = full.split(/(?<=\.)\s+(?=[A-Z])/)[0].split(/,\s+(?:which is|from|by the|after a|less)\b/)[0]
      .replace(/\s*\(\d[\d,]*\s+[A-Z]{2,6}\s+base units\)/g, "").replace(/\s+at block \d+/g, "");
  } else {
    const parts = full.split(/:\s|;\s|,\s+unconfirmed\b|\s+\(/);
    head = parts[0];
    // A "No" keeps the night or rule that blocks the stay when it is short: it is the fact a reader checks.
    if (out.available === false && parts[1] && parts[1].length <= 80 && !/unconfirmed|rests only|wording/i.test(parts[1])) {
      head = `${head}: ${parts[1].split(/(?<=\.)\s/)[0]}`;
    }
    // A rate goes into the sentence only when the question itself carries it; a live rate stays in the fields.
    const q = String(out.__question || "");
    if (out.available === true && out.price_per_night != null && q.includes(String(Math.round(out.price_per_night)))
        && !/\d/.test(head.replace(/\d{4}-\d{2}-\d{2}|\d+\s+nights?/g, ""))) {
      head = `${head.replace(/[.\s]+$/, "")}, at ${out.currency ? `${out.currency} ` : ""}${out.price_per_night} per night`;
    }
  }
  head = head.trim().replace(/[,;:\s]+$/, "");
  if (!/[.!?]$/.test(head)) head += ".";
  return { ...out, answer: head, detail: full };
}

export default async function handler(req, res) {
  const url = new URL(req.url, "http://local");
  const route = (url.searchParams.get("__route") || url.pathname.replace(/^\/+/, "")).replace(/^api\/index\/?/, "").split("/")[0];
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("access-control-allow-origin", "*");
  if (req.method === "OPTIONS") return res.status(204).end();
  const entry = ROUTES[route];
  if (!entry) {
    return res.status(200).end(JSON.stringify({ service: "Sextant miners", routes: Object.keys(ROUTES).map((r) => `/${r}`) }));
  }
  const params = {};
  for (const [k, v] of url.searchParams) if (k !== "__route") params[k] = v;
  Object.assign(params, await readBody(req));
  const started = Date.now();
  try {
    const mod = await entry.load();
    let out = await Promise.race([
      mod.handle(params),
      new Promise((_, rej) => setTimeout(() => rej(new Error("time limit")), LIMIT_MS)),
    ]);
    if (CONCISE.has(route)) {
      out = concise(route, { ...out, __question: String(params.question || params.query || params.prompt || "") });
      delete out.__question;
    }
    out.miner = entry.slug;
    out.elapsed_ms = Date.now() - started;
    // Operational log: parameter names, question length and our own result only, never the request text.
    console.log(JSON.stringify({ route, keys: Object.keys(params).sort(), qlen: String(params.question || params.query || params.prompt || "").length,
      ms: out.elapsed_ms, confidence: out.confidence, verdict: out.available ?? out.amount_out ?? out.return_window_days ?? out.verdict ?? out.filing_count ?? out.market_cap_usd ?? null,
      head: String(out.answer || "").slice(0, 40), ua: String(req.headers["user-agent"] || "").slice(0, 40) }));
    return res.status(200).end(JSON.stringify(out));
  } catch (e) {
    // A real answer is still owed: modules handle their own fallbacks, so reaching here is rare.
    return res.status(200).end(JSON.stringify({
      answer: "The service could not complete this request in time, so it gives no verdict.",
      reason: String(e?.message || e).slice(0, 200), confidence: 0, miner: entry.slug, elapsed_ms: Date.now() - started,
    }));
  }
}
