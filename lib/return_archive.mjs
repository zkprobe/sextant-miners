// Return policy miner, archive source (route return-archive, RETURN_POLICY_VERIFY_GENERAL).
// Answers with the policy as it stood on a date: the Wayback CDX API lists the captures of the retailer's
// official policy URLs, the module reads the capture in effect on the date the question names (the latest
// capture on or before it, else the first one after it, else the newest capture when no date is named),
// extracts the window, exceptions and holiday rules with rules and computes the dates in code.
// When the table URLs have no readable capture, captures of likely policy paths on the same host are tried.
// A question that carries its own policy (any window or rule, for any store name) is answered from that text
// alone, before any capture is read. No model calls.

import { questionOf, nowIso, sleep, UA } from "./core.mjs";
import { cleanText, extractPolicy, parseQuestion, decide, render, fmtDate, addDaysIso, isoOf, bestSentence, archiveGet, answerFromQuestion, LIKELY_PATHS, poss } from "./return_retailers.mjs";

const whose = (name) => { const t = poss(name); return t.charAt(0).toUpperCase() + t.slice(1); };

const INTENT_FIELDS = ["retailer", "return_window_days", "conditions", "verified", "sources"];
const cache = new Map();
const TTL_MS = 12 * 3600 * 1000;
const cget = (k) => { const h = cache.get(k); return h && Date.now() - h.at < TTL_MS ? h.v : null; };
const cset = (k, v) => { cache.set(k, { at: Date.now(), v }); if (cache.size > 400) cache.delete(cache.keys().next().value); return v; };

// The Wayback Machine limits request rates per client: space requests out and stop for a minute after a 429.
let nextSlot = 0;
let coolUntil = 0;
async function ia(url, { timeout = 9000 } = {}) {
  if (Date.now() < coolUntil) throw new Error("archive paused after a rate limit reply");
  const wait = nextSlot - Date.now();
  nextSlot = Math.max(Date.now(), nextSlot) + 350;
  if (wait > 0) await sleep(wait);
  const res = await archiveGet(url, { timeout, ua: UA });
  if (res.status === 429) { coolUntil = Date.now() + 60000; throw new Error("archive HTTP 429"); }
  if (res.status < 200 || res.status >= 300) throw new Error(`archive HTTP ${res.status}`);
  return { json: async () => JSON.parse(res.text || "[]"), text: async () => res.text };
}

const ts14 = (iso) => iso.replace(/-/g, "") + "235959";
const tsIso = (ts) => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;

// Captures of one URL: distinct versions on or before the target day (newest first), then the first ones after.
async function captures(url, target) {
  const key = `cdx:${url}:${target || "latest"}`;
  const hit = cget(key);
  if (hit) return hit;
  const base = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&fl=timestamp,original,digest&filter=statuscode:200&collapse=digest`;
  const rows = async (q) => { const r = await ia(base + q); const j = await r.json(); return j.slice(1).map(([timestamp, original, digest]) => ({ timestamp, original, digest })); };
  let before = [], after = [];
  if (target) {
    before = (await rows(`&from=${ts14(addDaysIso(target, -3 * 365)).slice(0, 8)}&to=${ts14(target)}&limit=-4`)).reverse();
    if (before.length < 2) after = await rows(`&from=${ts14(addDaysIso(target, 1)).slice(0, 8)}&limit=2`);
  } else {
    before = (await rows("&limit=-4")).reverse();
  }
  return cset(key, [...before.map((c) => ({ ...c, side: "before" })), ...after.map((c) => ({ ...c, side: "after" }))]);
}

// Fallback when the CDX API does not answer: the availability API gives the single closest capture.
async function closestCapture(url, target) {
  const q = `https://archive.org/wayback/available?url=${encodeURIComponent(url)}${target ? `&timestamp=${target.replace(/-/g, "")}` : ""}`;
  const j = await (await ia(q)).json();
  const c = j?.archived_snapshots?.closest;
  if (!c?.available || String(c.status) !== "200") return [];
  return [{ timestamp: c.timestamp, original: url, digest: "", side: target && tsIso(c.timestamp) > target ? "after" : "before" }];
}

async function readCapture(c) {
  const key = `snap:${c.timestamp}:${c.original}`;
  const hit = cget(key);
  if (hit) return hit;
  const res = await ia(`https://web.archive.org/web/${c.timestamp}id_/${c.original}`, { timeout: 12000 });
  const text = cleanText(await res.text());
  return cset(key, text);
}

function targetDate(q, today) {
  if (q.asof) return { day: q.asof, why: "the date the question names" };
  const my = q.monthYears.find((m) => !q.dates.some((d) => d.m === m.m && d.y === m.y));
  if (my && /\b(as of|in|during|back in|around|effective)\b/i.test(q.factsText) && !q.purchase) {
    const day = isoOf(my.y, my.m, 15);
    if (day < today) return { day, why: `${fmtDate(day).replace(/ \d+,/, "")}` };
  }
  if (q.purchase && q.purchase <= today) return { day: q.purchase, why: "the purchase date" };
  if (q.delivery && q.delivery <= today) return { day: q.delivery, why: "the delivery date" };
  const y = q.years.find((v) => v < Number(today.slice(0, 4)));
  if (y && !q.dates.length) return { day: `${y}-07-01`, why: `mid ${y}` };
  if (q.check && q.check < addDaysIso(today, -2)) return { day: q.check, why: "the date the question names" };
  return { day: null, why: "the latest capture" };
}

const hostOf = (u) => { try { return new URL(u).host.replace(/^www\d?\./, ""); } catch { return u; } };

function finish(base, extra = {}) {
  const out = { ...base, ...extra };
  for (const k of INTENT_FIELDS) if (!(k in out)) out[k] = k === "conditions" || k === "sources" ? [] : k === "verified" ? false : k === "return_window_days" ? 0 : "";
  out.return_window_days = Number.isFinite(Number(out.return_window_days)) ? Math.round(Number(out.return_window_days)) : 0;
  out.as_of = out.as_of || nowIso();
  return out;
}

function pickConditions(policy, q, win) {
  const out = [];
  if (win?.text) out.push(win.text.slice(0, 240));
  const best = bestSentence(policy, q, policy.conditions);
  if (best && !out.includes(best)) out.push(best.slice(0, 240));
  for (const s of policy.conditions) { if (out.length >= 4) break; if (!out.includes(s)) out.push(s.slice(0, 240)); }
  return out;
}

// An answer computed from the question's own policy wording.
function fromQuestion(res, retailer, q, confidence, why = null) {
  const { policy, dec, out, level } = res;
  return finish({
    retailer, ...out, conditions: pickConditions(policy, q, dec.window), verified: level === "stated", sources: [],
    reason: why || `Computed from the policy text given in the question: "${(dec.window.text || "").slice(0, 160)}".`, confidence,
  }, extras(dec, policy, { read_via: level === "stated" ? "question" : "question wording" }));
}

function extras(dec, policy, more = {}) {
  const x = { ...more };
  if (policy?.standard) x.standard_window_days = Math.round(policy.standard.days);
  if (dec?.window?.kind && dec.window.kind !== "standard") x.window_applied = dec.window.kind;
  if (dec?.base) x.counted_from = { date: dec.base, event: dec.baseRole };
  if (dec?.deadline) x.return_by = dec.deadline;
  if (dec?.check) x.check_date = dec.check;
  if (dec?.verdict != null) x.returnable = dec.verdict;
  if (dec?.blocked) x.blocked_by = dec.blocked.text.slice(0, 200);
  if (dec?.credit?.deadline) x.credit_until = { date: dec.credit.deadline, kind: dec.credit.kind };
  if (dec?.fee) x.restocking_fee = { percent: dec.fee.pct, amount: dec.fee.fee ?? dec.fee.amount ?? null };
  if (dec?.holiday) x.holiday_extension = { purchased_from: dec.holiday.from, purchased_to: dec.holiday.to, return_by: dec.holiday.by };
  return x;
}

// Find and read the capture that best matches the target day across the retailer's official URLs.
// wantAll reads a second URL from the same period too (holiday pages and exception pages).
export async function readArchive(r, target, deadlineAt, { wantAll = false, second = false } = {}) {
  let urls = [...new Set([...r.urls, ...(r.archive || [])])];
  if (target) {
    // Year-specific pages (a holiday returns page for 2026) also exist for the target's own season.
    const y = Number(target.slice(0, 4));
    const ys = Number(target.slice(5, 7)) <= 2 ? [y - 1, y] : [y];
    urls = [...new Set(urls.flatMap((u) => (/20\d\d/.test(u) ? [...ys.map((v) => u.replace(/20\d\d/, String(v))), u] : [u])))];
  }
  urls = urls.slice(0, second ? 10 : 5);
  // Other likely policy paths on the retailer's own host, tried when the table URLs have no readable capture.
  let host = null;
  try { host = new URL(r.urls[0]).host; } catch { /* none */ }
  const extra = host ? LIKELY_PATHS.map((p) => `https://${host}${p}`).filter((u) => !urls.includes(u)) : [];
  const tried = [];
  const lists = [];
  const today = new Date().toISOString().slice(0, 10);
  const near = (c) => c.side === "before" && (target ? Date.parse(target) - Date.parse(tsIso(c.timestamp)) <= 60 * 86400000 : Date.parse(today) - Date.parse(tsIso(c.timestamp)) <= 120 * 86400000);
  for (const u of urls) {
    if (Date.now() > deadlineAt - 9000) break;
    try {
      let list = await captures(u, target);
      if (!list.length) list = await closestCapture(u, target).catch(() => []);
      lists.push(...list);
      // Stop listing other URLs once a capture close to the target is in hand.
      if (!wantAll && list.some(near)) break;
    } catch (e) {
      tried.push(`${hostOf(u)}: ${e.message}`);
      if (/429|paused/.test(e.message)) break;
    }
  }
  // Prefer captures on or before the target (the policy then in force), nearest first.
  const score = (c) => {
    const d = tsIso(c.timestamp);
    if (!target) return -Date.parse(d);
    return c.side === "before" ? Math.abs(Date.parse(target) - Date.parse(d)) : 4e11 + Math.abs(Date.parse(d) - Date.parse(target));
  };
  lists.sort((a, b) => score(a) - score(b));
  const pages = [];
  let reads = 0;
  for (const c of lists) {
    if (reads >= 5 || Date.now() > deadlineAt - 4000) break;
    const key = (u) => { try { return decodeURIComponent(u).replace(/^https?:\/\/(www\.)?/, "").replace(/:80\//, "/").replace(/\/$/, "").toLowerCase(); } catch { return u; } };
    if (pages.some((p) => key(p.original) === key(c.original))) continue;
    // A second page must come from the same period, unless the page is about one season (its URL names the year).
    const seasonPage = target && new RegExp(`(?:${target.slice(0, 4)}|${Number(target.slice(0, 4)) - 1})`).test(c.original.replace(/^https?:\/\/[^/]+/, ""));
    if (pages.length && !seasonPage && (c.side !== pages[0].side || Math.abs(Date.parse(tsIso(c.timestamp)) - Date.parse(tsIso(pages[0].timestamp))) > 120 * 86400000)) continue;
    reads += 1;
    try {
      const text = await readCapture(c);
      const policy = extractPolicy(text, { refDate: tsIso(c.timestamp) });
      if (policy.readable || (pages.length && policy.holidays.length)) {
        pages.push({ ...c, text, policy });
        if (!wantAll || pages.length >= 2) break;
      } else tried.push(`${tsIso(c.timestamp)} ${hostOf(c.original)}: no policy text`);
    } catch (e) {
      tried.push(`${tsIso(c.timestamp)}: ${e.message}`);
      if (/429|paused/.test(e.message)) break;
    }
  }
  if (!pages.length && extra.length && !second && Date.now() < deadlineAt - 12000) {
    const more = await readArchive({ ...r, urls: extra.slice(0, 10), archive: [] }, target, deadlineAt, { wantAll, second: true });
    return { pages: more.pages, tried: [...tried, ...more.tried], captures: lists.length + more.captures };
  }
  return { pages, tried, captures: lists.length };
}

export async function handle(params = {}) {
  try {
    return await answer(params);
  } catch (e) {
    return finish({
      retailer: String(params.retailer || ""), answer: "The past return window could not be determined because of an internal error, so no number is given.",
      reason: `Error: ${String(e?.message || e).slice(0, 160)}.`, confidence: 0, verified: false, sources: [],
    });
  }
}

async function answer(params) {
  const started = Date.now();
  const deadlineAt = started + 38000;
  const question = questionOf(params);
  const today = nowIso().slice(0, 10);
  let q;
  try {
    q = parseQuestion(question, { retailerParam: params.retailer, today });
  } catch (e) {
    return finish({ retailer: String(params.retailer || ""), answer: "The question could not be parsed, so no return window is given.", reason: `Parse error: ${String(e.message).slice(0, 120)}.`, confidence: 0 });
  }
  const retailer = q.retailerName;
  if (!q.inScope && !q.policyText) {
    return finish({
      retailer, answer: "This question is not about a retailer return policy, so no return window applies.",
      reason: "The question has no return, refund or exchange terms to check.", confidence: 0.3, verified: false, sources: [],
    }, { in_scope: false });
  }

  // 1. Policy carried by the question (any window or rule, for any retailer name) is authoritative for it.
  const ref = { today, refDate: q.purchase || q.asof || today, checkToday: q.check || today };
  const own = answerFromQuestion(q, { ...ref, level: "stated" });
  if (own) return fromQuestion(own, retailer, q, 0.9);

  const r = q.retailer;
  if (!r) {
    const worded = answerFromQuestion(q, { ...ref, level: "asked" });
    if (worded) return fromQuestion(worded, retailer, q, 0.45);
    return finish({
      retailer, answer: `${whose(retailer)} past return window could not be verified because no official policy URL for it is on file and the question gives no policy terms.`,
      reason: "The retailer is not in the table of official policy URLs and the question carries no policy text.", confidence: 0.1, verified: false, sources: [],
    });
  }

  // 2. The capture in force on the target day.
  const target = targetDate(q, today);
  const seasonal = (d) => d && [9, 10, 11, 12, 1].includes(Number(d.slice(5, 7)));
  const wantAll = Boolean(q.askHoliday || seasonal(q.purchase) || seasonal(q.delivery)) && r.urls.length + (r.archive || []).length > 1;
  const { pages, tried, captures: n } = await readArchive(r, target.day, deadlineAt, { wantAll });
  if (pages.length && !decide(pages[0].policy, q, { today }).window) pages.length = 0;
  if (!pages.length) {
    const seen = r.seen;
    if (seen) {
      const policy = extractPolicy(seen.unlimited ? "There is no time limit for returns on most items." : `Most items can be returned within ${seen.days} days of ${seen.basis === "delivery_or_purchase" ? "delivery or purchase" : seen.basis || "purchase"}.`);
      const dec = decide(policy, q, { today });
      const out = render({ policy, q, dec, today, source: `no archived copy could be read, so this is the window the live page showed on ${fmtDate(seen.checked)}` });
      return finish({
        retailer: r.name, ...out, conditions: [], verified: false, sources: r.urls.slice(0, 1),
        reason: `No Wayback Machine capture could be read (${tried.slice(0, 2).join("; ") || "no captures"}), so the window recorded on ${seen.checked} was used.`, confidence: target.day && target.day < "2026-01-01" ? 0.15 : 0.3,
      }, extras(dec, policy, { read_via: "table", target_date: target.day }));
    }
    const worded = answerFromQuestion(q, { ...ref, level: "asked" });
    if (worded) return fromQuestion(worded, r.name, q, 0.2, `No Wayback Machine capture could be read (${tried.slice(0, 2).join("; ") || "no captures"}), so the window the question names was used.`);
    return finish({
      retailer: r.name, answer: `${whose(r.name)} return window on that date could not be verified because no archived policy page could be read.`,
      reason: `Wayback Machine reads failed: ${tried.slice(0, 3).join("; ") || "no captures listed"}.`, confidence: 0.05, verified: false, sources: [],
    }, { target_date: target.day });
  }
  const page = pages[0];
  const snapDay = tsIso(page.timestamp);
  const policy = extractPolicy(pages.map((p) => p.text).join("\n"), { refDate: snapDay, seenDays: target.day ? null : r.seen?.unlimited ? "none" : r.seen?.days });
  const dec = decide(policy, q, { today: q.check || today });
  const snapUrl = `https://web.archive.org/web/${page.timestamp}/${page.original}`;
  const gapDays = target.day ? Math.round(Math.abs(Date.parse(target.day) - Date.parse(snapDay)) / 86400000) : 0;
  const rel = !target.day ? "the latest capture"
    : page.side === "after" ? `the first capture after ${fmtDate(target.day)}`
      : gapDays <= 45 ? `the capture in force on ${fmtDate(target.day)}` : `the latest readable capture before ${fmtDate(target.day)}`;
  const out = render({ policy, q, dec, today, source: `per the Wayback Machine copy of ${hostOf(page.original)} from ${fmtDate(snapDay)}, ${rel}`, retailerName: r.name });
  const gap = gapDays;
  let confidence = 0.8 - (page.side === "after" ? 0.15 : 0) - (gap > 365 ? 0.3 : gap > 180 ? 0.15 : gap > 60 ? 0.05 : 0) - (dec.window.kind !== "standard" ? 0.05 : 0);
  return finish({
    retailer: r.name, ...out, conditions: pickConditions(policy, q, dec.window), verified: true,
    sources: pages.map((p) => `https://web.archive.org/web/${p.timestamp}/${p.original}`),
    reason: `Read Wayback Machine capture ${page.timestamp} of ${page.original} (${rel}, chosen from ${n} listed captures); window sentence: "${(dec.window.text || "").slice(0, 140)}".`,
    confidence: Math.round(confidence * 100) / 100,
  }, extras(dec, policy, { read_via: "archive", snapshot_timestamp: page.timestamp, snapshot_url: snapUrl, target_date: target.day }));
}
