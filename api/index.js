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
    const out = await Promise.race([
      mod.handle(params),
      new Promise((_, rej) => setTimeout(() => rej(new Error("time limit")), LIMIT_MS)),
    ]);
    out.miner = entry.slug;
    out.elapsed_ms = Date.now() - started;
    return res.status(200).end(JSON.stringify(out));
  } catch (e) {
    // A real answer is still owed: modules handle their own fallbacks, so reaching here is rare.
    return res.status(200).end(JSON.stringify({
      answer: "The service could not complete this request in time, so it gives no verdict.",
      reason: String(e?.message || e).slice(0, 200), confidence: 0, miner: entry.slug, elapsed_ms: Date.now() - started,
    }));
  }
}
