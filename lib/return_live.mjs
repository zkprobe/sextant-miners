// Return policy miner, live source (route return-terms, RETURN_POLICY_VERIFY_GENERAL).
// Reads the retailer's own return policy page as it is today, extracts the standard window, category and
// member exceptions and holiday extensions with rules, and computes purchase-date questions in code.
// Read order per page: direct fetch with a browser user agent, then a public reader service that renders
// JavaScript pages, then the latest Internet Archive snapshot. A question that carries its own policy text
// is answered from that text alone. No model calls.

import { http, questionOf, nowIso, UA } from "./core.mjs";
import { BROWSER_UA, cleanText, extractPolicy, parseQuestion, decide, render, fmtDate, bestSentence, archiveGet, settleAll } from "./return_retailers.mjs";

const INTENT_FIELDS = ["retailer", "return_window_days", "conditions", "verified", "sources"];
const TTL_MS = 6 * 3600 * 1000;
const cache = new Map();

function cached(key) {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < TTL_MS ? hit.value : null;
}
function remember(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
}

const BLOCK_RE = /access denied|unusual activity|performing security verification|are you a robot|captcha|request blocked|something went wrong|be right back|page (?:you're trying to reach )?(?:cannot be|can't be|could not be) found|not a functioning page|we're sorry\. the web address|site is currently unavailable|reference error/i;

async function readDirect(url) {
  const res = await http(url, {
    timeout: 9000, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9,en-GB;q=0.8", "cache-control": "no-cache" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (/\/blocked\?|PageNotFound|\/404/i.test(res.url)) throw new Error("blocked or moved");
  const text = cleanText(await res.text());
  if (text.length < 400 && BLOCK_RE.test(text)) throw new Error("block page");
  return { text, url: res.url || url, via: "direct" };
}

// The reader service fetches the page in a real browser and returns its text, which covers pages that
// refuse scripted clients or build their copy with JavaScript.
async function readRendered(url) {
  const res = await http(`https://r.jina.ai/${url}`, { timeout: 22000, accept: "text/plain", headers: { "x-respond-with": "text" } });
  if (!res.ok) throw new Error(`reader HTTP ${res.status}`);
  const raw = await res.text();
  if (/Warning: Target URL returned error \d+/i.test(raw) || (raw.length < 1500 && BLOCK_RE.test(raw))) throw new Error("reader got a block page");
  return { text: cleanText(raw), url, via: "rendered" };
}

async function readArchiveLatest(url) {
  const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&filter=statuscode:200&fl=timestamp,original&limit=-2`;
  const res = await archiveGet(cdx, { timeout: 8000, ua: UA });
  if (res.status !== 200) throw new Error(`cdx HTTP ${res.status}`);
  const rows = JSON.parse(res.text || "[]").slice(1);
  const last = rows[rows.length - 1];
  if (!last) throw new Error("no snapshot");
  const page = await archiveGet(`https://web.archive.org/web/${last[0]}id_/${last[1]}`, { timeout: 10000, ua: UA });
  if (page.status !== 200) throw new Error(`snapshot HTTP ${page.status}`);
  const ts = last[0];
  return { text: cleanText(page.text), url: `https://web.archive.org/web/${ts}/${last[1]}`, via: "archive", snapshot: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` };
}

async function tryRead(kind, url) {
  const key = `${kind}:${url}`;
  const hit = cached(key);
  if (hit) return hit;
  const fn = kind === "direct" ? readDirect : kind === "rendered" ? readRendered : readArchiveLatest;
  const out = await fn(url);
  const pol = extractPolicy(out.text);
  out.readable = pol.readable;
  if (out.readable) remember(key, out);
  return out;
}

// Read the retailer's pages; stop at the first stage that yields readable policy text.
export async function readRetailer(r, { archive = true, deadlineAt = Date.now() + 40000 } = {}) {
  const tried = [];
  const urls = r.urls;
  const stage = async (kind, list, ms) => {
    const budget = Math.min(ms, deadlineAt - Date.now() - 1000);
    if (budget < 2000) return [];
    const res = await settleAll(list.map((u) => tryRead(kind, u).catch((e) => { tried.push(`${kind} ${new URL(u).host}: ${e.message}`); return null; })), budget);
    return res.filter((x) => x && x.readable);
  };
  let pages = await stage("direct", urls, 9000);
  if (!pages.length) pages = await stage("rendered", urls.slice(0, 2), 18000);
  if (!pages.length && archive) pages = await stage("archive", [urls[0]], 13000);
  return { pages, tried };
}

const hostOf = (u) => {
  try {
    const m = /^https:\/\/web\.archive\.org\/web\/\d+\/(.+)$/.exec(u);
    return new URL(m ? m[1] : u).host.replace(/^www\d?\./, "");
  } catch { return u; }
};

function pickConditions(policy, q, win) {
  const out = [];
  if (win?.text) out.push(win.text.slice(0, 240));
  const scored = policy.conditions.map((s, i) => ({ s, i, ov: (bestSentence(policy, q, [s]) ? 1 : 0) }));
  scored.sort((a, b) => b.ov - a.ov || a.i - b.i);
  for (const { s } of scored) {
    if (out.length >= 4) break;
    if (!out.includes(s)) out.push(s.slice(0, 240));
  }
  return out;
}

function finish(base, extra) {
  const out = { ...base, ...extra };
  for (const k of INTENT_FIELDS) if (!(k in out)) out[k] = k === "conditions" || k === "sources" ? [] : k === "verified" ? false : k === "return_window_days" ? 0 : "";
  out.return_window_days = Number.isFinite(Number(out.return_window_days)) ? Math.round(Number(out.return_window_days)) : 0;
  out.as_of = out.as_of || nowIso();
  return out;
}

export async function handle(params = {}) {
  try {
    return await answer(params);
  } catch (e) {
    return finish({
      retailer: String(params.retailer || ""), answer: "The return window could not be determined because of an internal error, so no number is given.",
      reason: `Error: ${String(e?.message || e).slice(0, 160)}.`, confidence: 0, verified: false, sources: [],
    });
  }
}

async function answer(params) {
  const started = Date.now();
  const question = questionOf(params);
  const today = nowIso().slice(0, 10);
  let q;
  try {
    q = parseQuestion(question, { retailerParam: params.retailer, today });
  } catch (e) {
    return finish({ retailer: String(params.retailer || ""), answer: "The question could not be parsed, so no return window is given.", reason: `Parse error: ${String(e.message).slice(0, 120)}.`, confidence: 0 }, {});
  }
  const retailer = q.retailerName;
  if (!q.inScope && !q.policyText) {
    return finish({
      retailer, answer: "This question is not about a retailer return policy, so no return window applies.",
      reason: "The question has no return, refund or exchange terms to check.", confidence: 0.3, return_window_days: 0, verified: false, sources: [],
    }, { in_scope: false });
  }

  // 1. The question carries its own policy text: answer from it.
  if (q.policyText) {
    const policy = extractPolicy(q.policyText, { refDate: today, assumeReturn: true });
    if (policy.standard) {
      const dec = decide(policy, q, { today });
      const r = render({ policy, q, dec, today, source: "per the policy text in the question" });
      return finish({
        retailer, ...r, conditions: pickConditions(policy, q, dec.window), verified: true, sources: [],
        reason: `Computed from the policy text given in the question: "${(dec.window.text || "").slice(0, 160)}".`,
        confidence: 0.9,
      }, extras(dec, policy, { read_via: "question" }));
    }
  }

  // 2. Live official pages.
  const r = q.retailer;
  if (!r) {
    return finish({
      retailer, answer: `${retailer}'s return window could not be verified because no official policy page for it is on file.`,
      reason: "The retailer is not in the table of official return policy pages and the question carries no policy text.",
      confidence: 0.1, return_window_days: 0, verified: false, sources: [],
    }, { read_via: "none" });
  }
  const { pages, tried } = await readRetailer(r, { deadlineAt: started + 40000 });
  if (!pages.length) {
    const seen = r.seen;
    if (seen) {
      const policy = extractPolicy(seen.unlimited ? "There is no time limit for returns on most items." : `Most items can be returned within ${seen.days} days of ${seen.basis === "delivery_or_purchase" ? "delivery or purchase" : seen.basis || "purchase"}.`);
      const dec = decide(policy, q, { today });
      const out = render({ policy, q, dec, today, source: `from the policy page as last checked on ${fmtDate(seen.checked)}; the live page could not be read today` });
      return finish({
        retailer: r.name, ...out, conditions: [], verified: false, sources: r.urls.slice(0, 1),
        reason: `The live policy page could not be read (${tried.slice(0, 2).join("; ")}), so the window recorded on ${seen.checked} was used.`,
        confidence: 0.35,
      }, extras(dec, policy, { read_via: "table" }));
    }
    return finish({
      retailer: r.name, answer: `${r.name}'s return window could not be verified today because its policy page did not return readable text.`,
      reason: `Every read failed: ${tried.slice(0, 3).join("; ")}.`, confidence: 0.05, return_window_days: 0, verified: false, sources: r.urls.slice(0, 1),
    }, { read_via: "none" });
  }
  const text = pages.map((p) => p.text).join("\n");
  const policy = extractPolicy(text, { refDate: today, seenDays: r.seen?.unlimited ? "none" : r.seen?.days });
  const dec = decide(policy, q, { today });
  const via = pages[0].via;
  const when = via === "archive" ? `the Internet Archive copy of ${hostOf(pages[0].url)} from ${fmtDate(pages[0].snapshot)}, as the live page could not be read` : `${hostOf(pages[0].url)} policy page read on ${fmtDate(today)}`;
  const out = render({ policy, q, dec, today, source: when, retailerName: r.name });
  if (!dec.window) {
    return finish({ retailer: r.name, answer: `${r.name}'s return window could not be found on its policy page today.`, reason: "The page was read but no return window sentence was recognised.", confidence: 0.1, verified: true, sources: pages.map((p) => p.url) }, { read_via: via });
  }
  const confidence = (via === "direct" ? 0.85 : via === "rendered" ? 0.8 : 0.6) - (policy.standard?.guard ? 0.05 : 0) - (dec.window.kind !== "standard" ? 0.05 : 0);
  return finish({
    retailer: r.name, ...out, conditions: pickConditions(policy, q, dec.window), verified: true,
    sources: pages.map((p) => p.url),
    reason: `Read ${r.name}'s return policy page (${via}${pages.length > 1 ? `, ${pages.length} pages` : ""}); window sentence: "${(dec.window.text || "").slice(0, 150)}".`,
    confidence: Math.round(confidence * 100) / 100,
  }, extras(dec, policy, { read_via: via, elapsed_ms: Date.now() - started }));
}

function extras(dec, policy, more = {}) {
  const x = { ...more };
  if (policy?.standard) x.standard_window_days = Math.round(policy.standard.days);
  if (dec?.window?.kind && dec.window.kind !== "standard") x.window_applied = dec.window.kind;
  if (dec?.base) x.counted_from = { date: dec.base, event: dec.baseRole };
  if (dec?.deadline) x.return_by = dec.deadline;
  if (dec?.check) x.check_date = dec.check;
  if (dec?.verdict != null) x.returnable = dec.verdict;
  if (dec?.holiday) x.holiday_extension = { purchased_from: dec.holiday.from, purchased_to: dec.holiday.to, return_by: dec.holiday.by };
  delete x.elapsed_ms;
  return x;
}
