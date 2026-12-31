// Return policy miner, live source (route return-terms, RETURN_POLICY_VERIFY_GENERAL).
// Reads the retailer's own return policy page as it is today, extracts the standard window, category and
// member exceptions and holiday extensions with rules, and computes purchase-date questions in code.
// Read order per page: direct fetch with a browser user agent, then a public reader service that renders
// JavaScript pages, then the latest Internet Archive snapshot, then other likely policy paths on the same host
// (live or their closest snapshot). A question that carries its own policy (any window or rule, for any store
// name) is answered from that text alone, before any page is read. When every read fails, the window the
// question itself names is used with low confidence. A question that names no store at all ("How long do I have to
// return an unopened item?") is answered from consumer law and common store practice coded as rules below.
// No model calls.

import { http, questionOf, nowIso, UA } from "./core.mjs";
import { BROWSER_UA, cleanText, extractPolicy, parseQuestion, decide, render, fmtDate, bestSentence, archiveGet, settleAll, answerFromQuestion, LIKELY_PATHS, poss,
  addDaysIso, diffDays, splitSentences, durations, maskElapsed, Q_RETURN_RE } from "./return_retailers.mjs";

const whose = (name) => { const t = poss(name); return t.charAt(0).toUpperCase() + t.slice(1); };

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

// The closest capture of any URL through the availability API, used for the other likely policy paths.
async function readArchiveClosest(url) {
  const res = await archiveGet(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { timeout: 8000, ua: UA });
  if (res.status !== 200) throw new Error(`availability HTTP ${res.status}`);
  const c = JSON.parse(res.text || "{}")?.archived_snapshots?.closest;
  if (!c?.available || String(c.status) !== "200") throw new Error("no snapshot");
  const ts = c.timestamp;
  const page = await archiveGet(`https://web.archive.org/web/${ts}id_/${url}`, { timeout: 10000, ua: UA });
  if (page.status !== 200) throw new Error(`snapshot HTTP ${page.status}`);
  return { text: cleanText(page.text), url: `https://web.archive.org/web/${ts}/${url}`, via: "archive", snapshot: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` };
}

// A likely policy path: the live page when it reads as a policy, else its closest Wayback capture.
async function readLikely(url) {
  try {
    const out = await readDirect(url);
    if (extractPolicy(out.text).readable) return out;
  } catch { /* fall through to the archive */ }
  return readArchiveClosest(url);
}

// Other likely policy paths on the retailer's own host, beyond the URLs in the table.
export function likelyUrls(r) {
  const out = [...r.urls.slice(1), ...(r.archive || [])];
  try {
    const host = new URL(r.urls[0]).host;
    for (const p of LIKELY_PATHS) out.push(`https://${host}${p}`);
  } catch { /* no host */ }
  return [...new Set(out)].filter((u) => u !== r.urls[0]);
}

async function tryRead(kind, url) {
  const key = `${kind}:${url}`;
  const hit = cached(key);
  if (hit) return hit;
  const fn = kind === "direct" ? readDirect : kind === "rendered" ? readRendered : kind === "likely" ? readLikely : readArchiveLatest;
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
  // Last: Wayback captures of the other table URLs and of the likely policy paths on the same host.
  if (!pages.length && archive) pages = await stage("likely", likelyUrls(r).slice(0, 8), 14000);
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

  // 1. The question carries its own policy (any window or rule, for any retailer name): answer from it first.
  const own = answerFromQuestion(q, { today, level: "stated" });
  if (own) return fromQuestion(own, retailer, q, 0.9);

  // 2. Live official pages.
  const r = q.retailer;
  if (!r) {
    // A store the question itself names (real or invented), as opposed to a question about returns in general.
    const named = storeNamedIn(q, params, question);
    const generic = genericAnswer(q, question, today, named);
    const cue = Boolean(lawRegion(question) || LAW_CUE.test(question) || TYPICAL_CUE.test(question));
    const who = named || String(params.retailer || "").trim();
    if (!named && cue) return fromGeneric(generic, who, q);
    let worded = answerFromQuestion(q, { today, level: "asked" });
    // "Can I return a final sale item?" asks about a rule; the ask itself is not the store's policy.
    if (worded?.dec?.blocked && /\?\s*$/.test(worded.dec.blocked.text || "")) worded = null;
    if (worded) return fromQuestion(worded, retailer, q, 0.45);
    const loose = looseText(q);
    const lw = loose ? answerFromQuestion({ ...q, loosePolicy: loose }, { today, level: "loose" }) : null;
    if (lw) return fromQuestion(lw, retailer, q, 0.35, "No sentence read as a full policy, so the window was taken from the return terms the question describes.");
    if (!named || generic.topical) return fromGeneric(generic, who, q);
    return finish({
      retailer, answer: `${whose(retailer)} return window could not be verified because no official policy page for it is on file and the question gives no policy terms.`,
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
      }, extras(dec, policy, { read_via: "table" }, out));
    }
    const worded = answerFromQuestion(q, { today, level: "asked" });
    if (worded) return fromQuestion(worded, r.name, q, 0.25, `No policy page could be read (${tried.slice(0, 2).join("; ")}), so the window the question names was used.`);
    return finish({
      retailer: r.name, answer: `${whose(r.name)} return window could not be verified today because its policy page did not return readable text.`,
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
    const worded = answerFromQuestion(q, { today, level: "asked" });
    if (worded) return fromQuestion(worded, r.name, q, 0.25, "The policy page was read but no return window sentence was recognised, so the window the question names was used.");
    return finish({ retailer: r.name, answer: `${whose(r.name)} return window could not be found on its policy page today.`, reason: "The page was read but no return window sentence was recognised.", confidence: 0.1, verified: true, sources: pages.map((p) => p.url) }, { read_via: via });
  }
  const confidence = (via === "direct" ? 0.85 : via === "rendered" ? 0.8 : 0.6) - (policy.standard?.guard ? 0.05 : 0) - (dec.window.kind !== "standard" ? 0.05 : 0);
  return finish({
    retailer: r.name, ...out, conditions: pickConditions(policy, q, dec.window), verified: true,
    sources: pages.map((p) => p.url),
    reason: `Read ${r.name}'s return policy page (${via}${pages.length > 1 ? `, ${pages.length} pages` : ""}); window sentence: "${(dec.window.text || "").slice(0, 150)}".`,
    confidence: Math.round(confidence * 100) / 100,
  }, extras(dec, policy, { read_via: via, elapsed_ms: Date.now() - started }, out));
}

// An answer computed from the question's own policy wording.
function fromQuestion(res, retailer, q, confidence, why = null) {
  const { policy, dec, out, level } = res;
  return finish({
    retailer, ...out, conditions: pickConditions(policy, q, dec.window), verified: level === "stated", sources: [],
    reason: why || `Computed from the policy text given in the question: "${(dec.window.text || "").slice(0, 160)}".`,
    confidence,
  }, extras(dec, policy, { read_via: level === "stated" ? "question" : "question wording" }, out));
}

function storeNamedIn(q, params, question) {
  const n = q.namedInQuestion;
  if (n && !NOT_A_STORE.test(n.trim()) && !lawRegion(n)) return n;
  const p = String(params.retailer || "").trim();
  if (p && String(question).toLowerCase().includes(p.toLowerCase())) return p;
  return null;
}

function extras(dec, policy, more = {}, rendered = null) {
  const x = { ...more };
  if (policy?.standard) x.standard_window_days = Math.round(policy.standard.days);
  if (dec?.window?.kind && dec.window.kind !== "standard") x.window_applied = dec.window.kind;
  if (dec?.base) x.counted_from = { date: dec.base, event: dec.baseRole };
  if (dec?.deadline) x.return_by = dec.deadline;
  if (dec?.check) x.check_date = dec.check;
  // The verdict the answer sentence states wins over the raw date check (a refund refused but store credit given).
  if (rendered?.returnable != null) x.returnable = rendered.returnable;
  else if (dec?.verdict != null) x.returnable = dec.verdict;
  if (dec?.blocked) x.blocked_by = dec.blocked.text.slice(0, 200);
  if (dec?.credit?.deadline) x.credit_until = { date: dec.credit.deadline, kind: dec.credit.kind };
  if (dec?.fee) x.restocking_fee = { percent: dec.fee.pct, amount: dec.fee.fee ?? dec.fee.amount ?? null };
  if (dec?.holiday) x.holiday_extension = { purchased_from: dec.holiday.from, purchased_to: dec.holiday.to, return_by: dec.holiday.by };
  delete x.elapsed_ms;
  return x;
}

// ---------- questions that name no store: consumer law and common store practice as rules ----------
// EU: Consumer Rights Directive 2011/83/EU, 14 days from delivery to withdraw from an online, phone or doorstep
// purchase, then 14 days to send the goods back; faults: at least a 2-year legal guarantee.
// UK: Consumer Contracts Regulations 2013, 14 days from delivery to cancel plus 14 days to return; Consumer Rights
// Act 2015, 30 days to reject a faulty item. Australia: no statutory change-of-mind right (Australian Consumer
// Law). US: no federal right to return non-faulty goods; the FTC Cooling-Off Rule covers 3 business days for some
// sales at home or at temporary locations. India: the Consumer Protection (E-Commerce) Rules, 2020 require a
// displayed policy but set no return window. Store practice values (30 days, 15 days for electronics, January
// holiday deadlines) are stated as typical values, not as law.
const LAW_SOURCES = {
  EU: ["https://europa.eu/youreurope/citizens/consumers/shopping/returns/index_en.htm", "https://eur-lex.europa.eu/eli/dir/2011/83/oj"],
  UK: ["https://www.gov.uk/accepting-returns-and-giving-refunds", "https://www.legislation.gov.uk/uksi/2013/3134/contents"],
  AU: ["https://www.accc.gov.au/consumers/buying-products-and-services/consumer-rights-and-guarantees"],
  US: ["https://consumer.ftc.gov/articles/solving-problems-business-returns-refunds-and-other-resolutions", "https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help"],
  IN: ["https://static.investindia.gov.in/s3fs-public/2020-07/220661_7.pdf"],
  TYPICAL: ["https://consumer.ftc.gov/articles/solving-problems-business-returns-refunds-and-other-resolutions"],
};

export function lawRegion(text) {
  const t = String(text || "");
  if (/\b(?:UK|U\.K\.|United Kingdom|Great Britain|Britain|British|England|Scotland|Scottish|Wales|Welsh|Northern Ireland)\b|£|\bGBP\b|Consumer Contracts Regulations|Consumer Rights Act/.test(t)) return "UK";
  if (/\b(?:EU|E\.U\.|EEA|European Union|Europe|European|Germany|German|France|French|Spain|Spanish|Italy|Italian|Netherlands|Dutch|Belgium|Belgian|Ireland|Irish|Austria|Austrian|Portugal|Portuguese|Poland|Polish|Sweden|Swedish|Denmark|Danish|Finland|Finnish|Greece|Greek|Czechia|Czech Republic|Hungary|Romania|Luxembourg|Slovakia|Slovenia|Croatia|Bulgaria|Estonia|Latvia|Lithuania|Malta|Cyprus)\b|€|\bEUR\b|2011\/83|Consumer Rights Directive|right of withdrawal/.test(t)) return "EU";
  if (/\b(?:Australia|Australian|ACCC)\b|\bA\$|\bAUD\b|Australian Consumer Law/.test(t)) return "AU";
  if (/\b(?:India|Indian)\b|₹|\bINR\b|\bRs\.?\s?\d/.test(t)) return "IN";
  if (/\b(?:US|U\.S\.|USA|U\.S\.A\.|United States|America|American|FTC)\b|\bfederal\b/i.test(t)) return "US";
  return null;
}
const LAW_CUE = /\b(?:law|laws|legal(?:ly)?|statutory|statute|by right|my rights|consumer rights|rights? to|regulations?|directive|obliged|obligated|(?:stores?|shops?|retailers?|sellers?|they) (?:are )?required|have to (?:accept|take|give|refund|offer)|must (?:accept|take|give|refund|offer)|federal|cooling[- ]off|withdraw\w*|right to cancel|entitled)\b/i;
const TYPICAL_CUE = /\b(?:typical(?:ly)?|usual(?:ly)?|common(?:ly)?|standard|average|normal(?:ly)?|most (?:stores|retailers|shops|online stores|merchants|sellers|places|brands)|generally|in general|general rule|rule of thumb|industry)\b/i;
const IN_STORE = /\b(?:in[- ]store|in a (?:shop|store)|in the (?:shop|store)|at (?:the|a) (?:shop|store|mall|counter)|in person|high street|over the counter|bricks?[- ]and[- ]mortar|physical (?:shop|store))\b/i;
const ONLINE = /\b(?:online|internet|website|web ?site|e-?commerce|by (?:mail|phone|post)|mail[- ]order|distance|delivered|delivery|shipped|app|webshop|web shop)\b/i;
const FAULTY = /\b(?:faulty|defective|broken|damaged|doesn'?t work|does not work|stopped working|not as described|has a fault|developed a fault|malfunction\w*)\b/i;
const FINAL = /\b(?:final[- ]sale|clearance|as[- ]is|non-?returnable|sale items?|on sale|bought (?:it |them )?in a sale|discounted|marked down)\b/i;
const NOT_A_STORE = /^(?:EU|UK|US|USA|Europe|European|Australia|Australian|India|Indian|America|American|British|Britain|England|German|Germany|French|France|Spain|Spanish|Italy|Italian|Ireland|Irish|Consumer|Consumers|Law|Black Friday|Christmas|Amazon Prime Day|Prime Day)$/i;

function genericAnswer(q, question, today, storeName = null) {
  const t = String(question || "");
  const region = lawRegion(t);
  const inStore = IN_STORE.test(t);
  const law = LAW_CUE.test(t);
  const typical = TYPICAL_CUE.test(t);
  const faulty = FAULTY.test(t) && !/\b(?:not|isn't|wasn't|nothing) (?:faulty|defective|damaged|broken|wrong)\b/i.test(t);
  const finalSale = FINAL.test(t);
  const gift = /\bgift(?:s|ed)?\b/i.test(t);
  const electronics = q.itemTags.includes("electronics") || q.itemTags.includes("phone");
  const apparel = q.itemTags.includes("apparel");
  const holiday = q.askHoliday;
  const opened = q.opened;
  const unopened = /\b(?:unopened|sealed|unused|unworn|never opened|still in (?:the|its) box|new in box|with (?:the )?tags)\b/i.test(t);
  const topical = Boolean(region || law || typical || faulty || finalSale || gift || q.noReceipt || q.giftReceipt || electronics || holiday || opened || unopened);
  const base = q.delivery || q.purchase || null;
  const baseRole = q.delivery ? "delivery" : q.purchase ? "purchase" : null;
  const yes = q.askYesNo || Boolean(q.check) || Boolean(q.elapsed);
  // The store's obligation ("do shops have to accept"), not the shopper's deadline ("how long do I have to return").
  const mustAsk = /\b(?:stores?|shops?|retailers?|sellers?|merchants?|businesses?|companies?|they|it)\s+(?:legally\s+)?(?:have to|has to|must|(?:is|are) (?:legally )?(?:required|obliged|obligated))\b|\b(?:by law|legally|legal right|statutory|entitled|a right to|the right to)\b/i.test(t);
  const did = baseRole === "delivery" ? "delivered" : "bought";
  const noteFor = storeName ? ` The question gives no return policy for ${storeName}, so this is the general rule.` : "";
  let check = q.check || null;
  // "It stopped working after 3 weeks": time since purchase for a fault question.
  let elapsed = q.elapsed;
  const after = !elapsed && faulty ? /\bafter (?:about |only |just )?(\d{1,3}) (days?|weeks?|months?)\b/i.exec(t) : null;
  if (after) { const n = Number(after[1]); elapsed = { days: /^week/i.test(after[2]) ? n * 7 : /^month/i.test(after[2]) ? n * 30 : n, from: "purchase" }; }
  if (!check && elapsed && base) check = addDaysIso(base, elapsed.days);
  if (!check && base && yes) check = today;
  const res = (o) => ({ topical, region: region || "typical", ...o, answer: `${o.answer}${noteFor}`.replace(/\s+/g, " ").trim() });
  const span = (days, word) => {
    // Date arithmetic for a window of N days: deadline, verdict and the lead sentence.
    if (base) {
      const deadline = addDaysIso(base, days);
      if (check) {
        const left = diffDays(check, deadline);
        return { deadline, verdict: left >= 0, check, lead: left >= 0
          ? `Yes. ${word} for an item ${did} on ${fmtDate(base)} runs until ${fmtDate(deadline)}, so ${fmtDate(check)} is within it with ${left} day${left === 1 ? "" : "s"} to spare.`
          : `No. ${word} for an item ${did} on ${fmtDate(base)} ended on ${fmtDate(deadline)}, so ${fmtDate(check)} is ${-left} day${left === -1 ? "" : "s"} too late.` };
      }
      return { deadline, verdict: null, lead: `${fmtDate(deadline)} is the last day. ${word} for an item ${did} on ${fmtDate(base)} runs until ${fmtDate(deadline)}.` };
    }
    if (elapsed) {
      const k = elapsed.shown ?? elapsed.days;
      const ok = elapsed.days <= days;
      return { deadline: null, verdict: ok, lead: ok ? `Yes. ${k} days is within ${word.toLowerCase()}.` : `No. ${k} days is past ${word.toLowerCase()}.` };
    }
    return null;
  };
  const claimLead = (days, unit = "days") => {
    if (q.claimedDays == null || base || elapsed) return null;
    const c = Math.round(q.claimedDays);
    return days && Math.abs(c - days) < 0.5 ? `Yes, ${days} ${unit}.` : days ? `No, ${days} ${unit}, not ${c}.` : "No.";
  };
  const withLead = (lead, body, claim) => (claim ? `${claim} ${body}` : `${lead} ${body}`);

  // Faulty goods: legal remedies beyond the change-of-mind window.
  if (faulty) {
    if (region === "UK") {
      const sp = span(30, "The 30-day right to reject a faulty item");
      return res({ days: 30, verdict: sp?.verdict ?? (yes ? true : null), deadline: sp?.deadline || null, sources: [LAW_SOURCES.UK[0], "https://www.legislation.gov.uk/ukpga/2015/15/contents"],
        answer: withLead(sp?.lead || "30 days for a full refund.", "Under the Consumer Rights Act 2015 a faulty item can be rejected for a full refund within 30 days. After that the seller may repair or replace it first. Claims can be made for up to 6 years (5 in Scotland).", claimLead(30)),
        rule: "UK Consumer Rights Act 2015: 30-day short-term right to reject faulty goods." });
    }
    if (region === "EU") {
      return res({ days: 730, verdict: yes ? true : null, sources: ["https://europa.eu/youreurope/citizens/consumers/shopping/guarantees-returns/index_en.htm", "https://eur-lex.europa.eu/eli/dir/2019/771/oj"],
        answer: withLead(yes ? "Yes, under the legal guarantee." : "2 years.", "EU law makes the seller liable for faults that show within at least 2 years of delivery (Directive (EU) 2019/771), with repair or replacement first and a price cut or refund if that fails; this is separate from the 14-day right to withdraw from an online purchase.", null),
        rule: "EU legal guarantee: at least 2 years for faults." });
    }
    if (region === "AU") {
      return res({ days: 0, verdict: yes ? true : null, sources: LAW_SOURCES.AU,
        answer: "Yes. Under the Australian Consumer Law a faulty item is covered by the consumer guarantees for a reasonable time with no fixed day limit: for a major problem you can choose a refund or replacement. For a minor one the store may repair it first.",
        rule: "Australian Consumer Law consumer guarantees for faulty goods." });
    }
    if (region === "IN") {
      return res({ days: 0, verdict: yes ? true : null, sources: LAW_SOURCES.IN,
        answer: "Yes. India's Consumer Protection (E-Commerce) Rules, 2020 set no fixed return window, but an online seller may not refuse to take back goods that are defective, deficient, spurious, not as advertised or delivered late. Such goods must be refunded.",
        rule: "India Consumer Protection (E-Commerce) Rules, 2020: defective goods must be taken back." });
    }
    return res({ days: 0, verdict: yes ? true : null, sources: LAW_SOURCES.US,
      answer: "Usually yes, even after the store's window. A defective item is covered first by the store's return policy and then by the manufacturer's warranty and state implied-warranty law, so the maker may take it back after the store's deadline has passed.",
      rule: "US: store policy, then manufacturer warranty for defective goods (FTC guidance)." });
  }

  // EU and UK statutory cancellation right for online, phone and mail orders.
  if ((region === "EU" || region === "UK") && !inStore) {
    const uk = region === "UK";
    const word = uk ? "The 14-day UK cancellation period" : "The 14-day EU withdrawal period";
    const sp = span(14, word);
    let body = uk
      ? "Under the Consumer Contracts Regulations 2013 you can cancel an online, phone or mail order within 14 days of delivery without giving a reason. You then have another 14 days to send the goods back. The refund is due within 14 days of the seller getting them back."
      : "EU law (Consumer Rights Directive 2011/83/EU) gives a 14-day right of withdrawal for goods bought online, by phone or off-premises, counted from delivery and with no reason needed; the goods must then go back within 14 days of telling the seller.";
    if (finalSale) body += uk ? " Sale items have the same rights as full-price items." : " The right applies to sale items too; exempt goods include custom-made, perishable and unsealed hygiene items and unsealed audio, video or software.";
    else if (opened) body += " You may open and inspect the item as you would in a shop; unsealed hygiene items and unsealed audio, video or software are exempt.";
    else if (typical || apparel) body += " Many stores give more time by their own policy, often 30 days (Zalando, for example, gives 30 days).";
    // "Do EU stores have to accept returns?": only online, phone and doorstep sales carry the right.
    const both = !sp && (mustAsk || yes) && !ONLINE.test(t);
    const lead = sp?.lead || (both ? `Only for online, phone and ${uk ? "mail" : "doorstep"} purchases: 14 days.` : yes ? "Yes, within 14 days of delivery." : uk ? "14 days to cancel, then 14 more days to send the item back." : "14 days.");
    if (both) body += uk ? " A non-faulty item bought in a shop can be returned only if the shop's own policy allows it." : " A non-faulty item bought in a shop can be returned only under the shop's own policy.";
    const verdict = sp?.verdict ?? (yes && !both && q.claimedDays == null ? true : null);
    return res({ days: 14, verdict, deadline: sp?.deadline || null, sources: LAW_SOURCES[region],
      answer: withLead(lead, body, claimLead(14)), rule: uk ? "UK Consumer Contracts Regulations 2013: 14 days to cancel plus 14 days to return." : "EU Consumer Rights Directive 2011/83/EU: 14-day right of withdrawal from delivery." });
  }
  if ((region === "EU" || region === "UK") && inStore) {
    const uk = region === "UK";
    const body = uk
      ? "UK law gives no right to return a non-faulty item bought in person because you changed your mind; the 14-day right to cancel covers online, phone and mail orders only. A faulty item can be rejected for a full refund within 30 days under the Consumer Rights Act 2015."
      : "EU law gives the 14-day right of withdrawal only for online, phone and doorstep sales, so a non-faulty item bought in a shop can be returned only under the shop's own policy.";
    return res({ days: 0, verdict: yes || mustAsk ? false : null, sources: LAW_SOURCES[region],
      answer: `${law || mustAsk ? "No legal right." : "Only if the shop's own policy allows it."} ${body}`, rule: "No statutory change-of-mind right for in-store purchases." });
  }
  if (region === "AU") {
    const lead = law || mustAsk || q.claimedDays != null ? "No statutory change-of-mind right." : yes ? "Only if the store's own policy allows it." : "No statutory change-of-mind right.";
    return res({ days: 0, verdict: yes || mustAsk ? false : null, sources: LAW_SOURCES.AU,
      answer: `${lead} Under the Australian Consumer Law a store does not have to give a refund, exchange or credit when you simply change your mind, so it depends on the store's own policy; faulty items are covered separately by the consumer guarantees.`,
      rule: "Australian Consumer Law: no change-of-mind right." });
  }
  if (region === "IN") {
    return res({ days: 0, verdict: mustAsk ? false : null, sources: LAW_SOURCES.IN,
      answer: `${q.claimedDays != null ? "No." : "No statutory window."} India's Consumer Protection (E-Commerce) Rules, 2020 require online sellers to display their return, refund and exchange terms but set no fixed return period, so each platform's own policy decides; a seller may not refuse to take back defective, spurious or wrongly described goods.`,
      rule: "India Consumer Protection (E-Commerce) Rules, 2020: no statutory return window." });
  }
  if (region === "US" && (law || mustAsk) && !typical) {
    return res({ days: 0, verdict: mustAsk || yes ? false : null, sources: LAW_SOURCES.US,
      answer: `${q.claimedDays != null || mustAsk ? "No." : "No federal right."} No US federal law requires a store to take back an item you simply no longer want, so the store's own return policy decides. Many stores set 30 or 90 days. The FTC Cooling-Off Rule only gives 3 business days to cancel certain sales made at your home or at a seller's temporary location.`,
      rule: "US: no federal return right; FTC Cooling-Off Rule for some sales." });
  }

  // No law applies by region: common store practice, labelled as typical.
  const usNote = region === "US" ? " No US federal law sets a return window, so each store's policy decides." : "";
  const refuse = /\b(?:can|may|could|is it legal for|are)\b[^?]{0,30}\b(?:refuse|deny|reject|decline|turn down)\b/i.test(t);
  if (!region && (law || mustAsk || refuse) && !finalSale && !gift && !q.noReceipt) {
    const lead = refuse ? "Yes, for a non-faulty item in most places." : "No, not for a non-faulty item in most places.";
    return res({ days: 0, verdict: refuse ? null : mustAsk || yes ? false : null, sources: [...LAW_SOURCES.US.slice(0, 1), LAW_SOURCES.EU[0], LAW_SOURCES.UK[0]], topical: true,
      answer: `${lead} Most countries do not require a store to take back a non-faulty item bought in person, so the store's own policy decides. The EU and UK give 14 days to cancel online, phone and mail orders. Faulty items are covered separately by consumer law.`,
      rule: "No general change-of-mind right for in-person purchases; EU and UK 14-day right for distance sales." });
  }
  if (/\brestocking\b/i.test(t)) {
    return res({ days: 0, verdict: null, sources: LAW_SOURCES.TYPICAL, topical: true,
      answer: `Often 15%, if any. Many stores charge no restocking fee on most items, but some charge one on opened electronics, appliances or large items, commonly 15% of the price. In the EU and UK a seller may not deduct a fee when you cancel an online order, only an amount for any loss in value from handling beyond inspection.${usNote}`,
      rule: "Typical restocking fee: 15% on opened electronics at stores that charge one." });
  }
  if (/\breceipts?\b/i.test(t) && !q.noReceipt && !q.giftReceipt && !gift) {
    return res({ days: 30, verdict: null, sources: LAW_SOURCES.TYPICAL, topical: true,
      answer: `Usually yes, for a full refund. Most stores want a receipt or other proof of purchase (an order number, card statement or account lookup) to refund the original payment. Without one many give store credit at the lowest recent price or refuse the return. Returns with a receipt are usually accepted within the store's window, often 30 days.${usNote}`,
      rule: "Typical store practice for receipts." });
  }
  if (finalSale) {
    return res({ days: 0, verdict: false, sources: LAW_SOURCES.TYPICAL,
      answer: `No. Final sale and clearance items usually cannot be returned or exchanged; the usual exception is an item that is faulty, damaged or not as described.${usNote}`, rule: "Final sale items are non-returnable by store policy." });
  }
  if (gift || q.noReceipt) {
    let answer;
    if (gift && q.giftReceipt) answer = "Usually yes. A gift receipt lets the recipient return or exchange the item within the store's window, often 30 days, normally for store credit or an exchange rather than a refund to the buyer's card; gifts bought in November and December often get a January deadline.";
    else if (q.noReceipt) answer = `${gift ? "Often yes, but usually only for store credit or an exchange." : "Sometimes, but usually only for store credit."} No law requires a store to take back a non-faulty item without a receipt; many stores accept one for store credit at the item's lowest recent selling price if they can find the purchase, often within their usual 30-day window. Some ask for photo ID.`;
    else answer = "Usually yes, within the store's window. Most stores let a gift be returned or exchanged within their usual window, often 30 days, with a gift receipt; without one it is usually store credit at the lowest recent price.";
    return res({ days: 30, verdict: null, sources: LAW_SOURCES.TYPICAL, answer: `${answer}${usNote}`, rule: "Typical store practice for gifts and returns without a receipt." });
  }
  if (holiday) {
    let lead = "Usually until mid to late January.";
    const p = q.purchase || q.delivery;
    if (p && /-(?:1[0-2])-/.test(p)) lead = `Usually until mid to late January ${Number(p.slice(0, 4)) + 1}.`;
    return res({ days: 30, verdict: null, sources: LAW_SOURCES.TYPICAL,
      answer: `${lead} Many large stores extend returns on items bought from early November to late December until about January 15 to 31 (Amazon, for example, gives until January 31 for items shipped November 1 to December 31); outside the holidays the most common window is 30 days.${usNote}`,
      rule: "Typical holiday return extensions." });
  }
  if (electronics) {
    const sp = span(15, "A typical 15-day electronics window");
    return res({ days: 15, verdict: sp?.verdict ?? null, deadline: sp?.deadline || null, sources: LAW_SOURCES.TYPICAL,
      answer: withLead(sp ? sp.lead.replace(/^(Yes|No)\./, (m, w) => `Usually ${w.toLowerCase()}.`) : "Often 15 days.", `Many large stores give less time for electronics than for other goods, commonly 14 to 15 days (Best Buy gives 15 days and Apple 14 days). Opened electronics may carry a restocking fee. The store's own policy decides.${usNote}`, claimLead(15)),
      rule: "Typical electronics window at large stores." });
  }
  if (opened && !unopened) {
    return res({ days: 30, verdict: null, sources: LAW_SOURCES.TYPICAL,
      answer: `Often yes, within the store's window, but with limits. Many stores accept opened items within their usual window, often 30 days, but some charge a restocking fee (often 15% on opened electronics) and many refuse opened software, media and hygiene items.${usNote}`,
      rule: "Typical store practice for opened items." });
  }
  const sp = span(30, "The most common 30-day store window");
  const lead = sp ? sp.lead.replace(/^(Yes|No)\./, (m, w) => `Usually ${w.toLowerCase()}.`) : "Usually 30 days.";
  const what = unopened ? "an unopened item with its receipt" : "most items";
  return res({ days: 30, verdict: sp?.verdict ?? null, deadline: sp?.deadline || null, sources: LAW_SOURCES.TYPICAL,
    answer: withLead(lead, `Most stores set their own return window and accept ${what} within it, most often 30 days from purchase (a typical value set by store policy, not by law); the store's own policy decides.${usNote}${region ? "" : " In the EU and UK, online purchases can also be cancelled within 14 days of delivery by law."}`, claimLead(30)),
    rule: "Typical store window: 30 days." });
}

// Return terms worded anywhere in the question, read when no sentence was recognised as policy text.
function looseText(q) {
  const out = [];
  const sents = splitSentences(q.question);
  sents.forEach((s, i) => {
    const m = maskElapsed(s);
    if (!durations(m).filter((d) => !/^#/.test(d.raw)).length) return;
    if (Q_RETURN_RE.test(s) || /\b(window|trial|guarantee|policy|period)\b/i.test(s) || Q_RETURN_RE.test(sents[i - 1] || "")) out.push(m);
  });
  return out.join("\n");
}

function fromGeneric(g, retailer, q) {
  return finish({
    retailer, answer: g.answer, return_window_days: g.days, conditions: g.rule ? [g.rule] : [], verified: false, sources: g.sources || [],
    reason: `No store policy applies, so the answer follows ${g.region === "typical" ? "common store practice (a typical value)" : `the ${g.region} consumer rule`}: ${g.rule}`,
    confidence: g.region === "typical" ? 0.5 : 0.7,
  }, { read_via: "rules", rule_region: g.region, ...(g.verdict != null ? { returnable: g.verdict } : {}), ...(g.deadline ? { return_by: g.deadline } : {}), ...(q.check ? { check_date: q.check } : {}) });
}
