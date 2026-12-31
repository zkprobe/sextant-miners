// Shared helpers for the Sextant miners: HTTP with timeouts, text cleanup, JSON parsing and small date and number tools.
// Node 20+, no dependencies, no model calls: every answer is computed in code from public sources.

export const UA = "SextantMiners/1.0 (+https://github.com/zkprobe/sextant-miners)";

export const nowIso = () => new Date().toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function http(url, { method = "GET", headers = {}, body, timeout = 12000, accept = "application/json" } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method, body, signal: ctl.signal, redirect: "follow",
      headers: { "user-agent": UA, accept, ...(body && typeof body === "string" && !headers["content-type"] ? { "content-type": "application/json" } : {}), ...headers },
    });
    return res;
  } finally {
    clearTimeout(t);
  }
}

export async function getJson(url, opts = {}) {
  const res = await http(url, opts);
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
  return res.json();
}

export async function getText(url, opts = {}) {
  const res = await http(url, { accept: "text/html,application/xhtml+xml,*/*", ...opts });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
  return res.text();
}

export async function postJson(url, payload, opts = {}) {
  const res = await http(url, { ...opts, method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
  return res.json();
}

// Run promises with a shared deadline; failures become null so one slow source never sinks the answer.
export async function settle(tasks, ms = 15000) {
  const timer = new Promise((r) => setTimeout(() => r("__timeout__"), ms));
  return Promise.all(tasks.map((p) => Promise.race([Promise.resolve(p).catch(() => null), timer]).then((v) => (v === "__timeout__" ? null : v))));
}

export function htmlToText(html, max = 20000) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|p|li|h\d|tr|div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t\r]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, max);
}

export function parseJsonLoose(text) {
  let body = String(text || "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(body);
  if (fence) body = fence[1].trim();
  for (const c of [body, body.slice(Math.max(0, body.indexOf("{")), body.lastIndexOf("}") + 1)]) {
    try { return JSON.parse(c); } catch { /* next */ }
  }
  return null;
}

export function clampConfidence(x, fallback = 0.6) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

// The question text the node sends: question, query or prompt, verbatim.
export function questionOf(p) {
  return String(p.question || p.query || p.prompt || p.q || p.text || "").trim();
}

export function asList(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

// Dates: ISO day strings and whole-day arithmetic in UTC.
export const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
export function addDays(day, n) {
  const d = new Date(`${String(day).slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(n));
  return isoDay(d);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);
}
