// Retailer return policy URL table and shared helpers for the two return policy miners
// (return_live.mjs reads these pages live, return_archive.mjs reads their Internet Archive snapshots).
// Each entry: key, display name, region, aliases used to match the retailer named in a question,
// urls (official policy pages, best first) and archive (extra official URLs with a long snapshot history).
// "seen" records the standard window the policy page showed when it was last checked by hand; it is a last resort only.

import https from "node:https";
import zlib from "node:zlib";
import { htmlToText } from "./core.mjs";

export const RETAILERS = [
  // United States
  { key: "amazon", name: "Amazon", region: "US", aliases: ["amazon", "amazon.com", "amazon us"],
    urls: ["https://www.amazon.com/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7"] },
  { key: "walmart", name: "Walmart", region: "US", aliases: ["walmart", "walmart.com"],
    urls: ["https://www.walmart.com/help/article/walmart-standard-return-policy/adc0dfb692954e67a4de206fb8d9e03a"],
    archive: ["https://www.walmart.com/cp/returns/1231920"] },
  { key: "target", name: "Target", region: "US", aliases: ["target", "target.com"],
    urls: ["https://www.target.com/help/article/000061980", "https://www.target.com/help/articles/returns-exchanges/returns",
      "https://www.target.com/help/articles/holiday-help/holiday-help-faqs"],
    archive: ["https://help.target.com/help/subcategoryarticle?childcat=Returns&parentcat=Returns+%26+Exchanges"] },
  { key: "bestbuy", name: "Best Buy", region: "US", aliases: ["best buy", "bestbuy", "bestbuy.com"],
    urls: ["https://www.bestbuy.com/site/help-topics/return-exchange-policy/pcmcat260800050014.c?id=pcmcat260800050014"] },
  { key: "costco", name: "Costco", region: "US", aliases: ["costco", "costco wholesale", "costco.com"],
    urls: ["https://customerservice.costco.com/app/answers/answer_view/a_id/1191"],
    archive: ["https://customerservice.costco.com/app/answers/detail/a_id/1191"] },
  { key: "homedepot", name: "The Home Depot", region: "US", aliases: ["home depot", "the home depot", "homedepot"],
    urls: ["https://www.homedepot.com/c/Return_Policy",
      "https://www.homedepot.com/hdus/en_US/DTCCOM/HomePage/Header/fragments/ENT_HFS_Body_Frg_7.htm"] },
  { key: "lowes", name: "Lowe's", region: "US", aliases: ["lowe's", "lowes", "lowe s", "lowes.com"],
    urls: ["https://www.lowes.com/l/help/returns-policy", "https://www.lowes.com/l/about/returns"] },
  { key: "kohls", name: "Kohl's", region: "US", aliases: ["kohl's", "kohls", "kohl s"],
    urls: ["https://www.kohls.com/faq/article/893", "https://www.kohls.com/faq/article/2"],
    archive: ["https://cs.kohls.com/app/answers/detail/a_id/893"] },
  { key: "macys", name: "Macy's", region: "US", aliases: ["macy's", "macys", "macy s"],
    urls: ["https://www.macys.com/customer-service/articles/what-is-macys-return-policy",
      "https://www.macys.com/customer-service/articles/macys-holiday-2026-return-policy"],
    archive: ["https://www.customerservice-macys.com/articles/what-is-macys-return-policy"] },
  { key: "nordstrom", name: "Nordstrom", region: "US", aliases: ["nordstrom"],
    urls: ["https://www.nordstrom.com/browse/services/return-policy"],
    archive: ["https://shop.nordstrom.com/c/return-policy"] },
  { key: "apple", name: "Apple", region: "US", aliases: ["apple", "apple store", "apple.com"],
    urls: ["https://www.apple.com/shop/help/returns_refund"] },
  { key: "sephora", name: "Sephora", region: "US", aliases: ["sephora"],
    urls: ["https://www.sephora.com/beauty/returns-exchanges"] },
  { key: "ulta", name: "Ulta Beauty", region: "US", aliases: ["ulta", "ulta beauty"],
    urls: ["https://www.ulta.com/guestservices/returns-and-exchanges/return-policy", "https://www.ulta.com/company/return-policy"] },
  { key: "gap", name: "Gap", region: "US", aliases: ["gap", "gap inc", "gap.com"],
    urls: ["https://www.gap.com/customer-service/return-policy-faq?cid=1192370"],
    archive: ["https://www.gap.com/customerService/info.do?cid=1192370"] },
  { key: "oldnavy", name: "Old Navy", region: "US", aliases: ["old navy", "oldnavy"],
    urls: ["https://oldnavy.gap.com/customerService/info.do?cid=82724"] },
  { key: "nike", name: "Nike", region: "US", aliases: ["nike", "nike.com"],
    urls: ["https://www.nike.com/help/a/returns-policy"] },
  { key: "ikea_us", name: "IKEA", region: "US", aliases: ["ikea", "ikea us", "ikea usa"],
    urls: ["https://www.ikea.com/us/en/customer-service/returns-claims/return-policy/"] },
  { key: "rei", name: "REI", region: "US", aliases: ["rei", "rei co-op", "recreational equipment"],
    urls: ["https://www.rei.com/help?a=Returns-and-Exchanges-FAQ---id--P5_b_51ZQwq0dxvEZ9MrMw"],
    archive: ["https://www.rei.com/help/return-policy.html"] },
  { key: "zappos", name: "Zappos", region: "US", aliases: ["zappos"],
    urls: ["https://www.zappos.com/c/shipping-and-returns"] },
  { key: "chewy", name: "Chewy", region: "US", aliases: ["chewy", "chewy.com"],
    urls: ["https://www.chewy.com/app/content/return-policy"] },
  { key: "dicks", name: "DICK'S Sporting Goods", region: "US", aliases: ["dick's", "dicks", "dick's sporting goods", "dicks sporting goods"],
    urls: ["https://www.dickssportinggoods.com/s/return-policy"] },
  { key: "tjmaxx", name: "T.J.Maxx", region: "US", aliases: ["tj maxx", "t.j.maxx", "tjmaxx", "t.j. maxx"],
    urls: ["https://tjmaxx.tjx.com/store/jump/topic/Returns/return-policy-for-items-purchased-in-stores/18400007p",
      "https://tjmaxx.tjx.com/store/jump/topic/easy-returns/6800008p"] },
  { key: "lululemon", name: "lululemon", region: "US", aliases: ["lululemon", "lulu lemon", "lululemon athletica"],
    urls: ["https://shop.lululemon.com/help/returns-and-refunds"] },
  { key: "samsclub", name: "Sam's Club", region: "US", aliases: ["sam's club", "sams club", "sam s club", "samsclub"],
    urls: ["https://help.samsclub.com/app/answers/detail/a_id/4072"] },
  { key: "bh", name: "B&H Photo", region: "US", aliases: ["b&h", "b&h photo", "bh photo", "b and h"],
    urls: ["https://www.bhphotovideo.com/find/HelpCenter/Returns.jsp"] },
  { key: "temu", name: "Temu", region: "US", aliases: ["temu"],
    urls: ["https://www.temu.com/return-and-refund-policy.html"] },
  { key: "shein", name: "SHEIN", region: "US", aliases: ["shein"],
    urls: ["https://us.shein.com/Return-Policy-a-281.html"] },
  // United Kingdom
  { key: "amazon_uk", name: "Amazon UK", region: "UK", aliases: ["amazon uk", "amazon.co.uk"],
    urls: ["https://www.amazon.co.uk/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7"] },
  { key: "argos", name: "Argos", region: "UK", aliases: ["argos"],
    urls: ["https://help.argos.co.uk/help/refunds-&-returns/returns-product-support-and-repairs/returnsproductsupportrepairs",
      "https://help.argos.co.uk/help/refunds-&-returns/extended-returns-2026"] },
  { key: "johnlewis", name: "John Lewis", region: "UK", aliases: ["john lewis", "john lewis & partners", "john lewis and partners"],
    urls: ["https://www.johnlewis.com/customer-services/returns"] },
  { key: "mands", name: "Marks & Spencer", region: "UK", aliases: ["marks & spencer", "marks and spencer", "m&s", "m and s"],
    urls: ["https://www.marksandspencer.com/help-and-support/returns-and-refunds"] },
  { key: "currys", name: "Currys", region: "UK", aliases: ["currys", "currys pc world"],
    urls: ["https://www.currys.co.uk/returns-refunds.html", "https://www.currys.co.uk/services/changed-mind-online.html"] },
  { key: "next", name: "Next", region: "UK", aliases: ["next", "next plc", "next.co.uk"],
    urls: ["https://zendesk.next.co.uk/hc/en-gb/articles/16963491072913-Our-Returns-Policy"],
    archive: ["https://www.next.co.uk/help/returns"] },
  { key: "asos", name: "ASOS", region: "UK", aliases: ["asos"],
    urls: ["https://www.asos.com/customer-care/returns-refunds/what-is-your-returns-policy/"] },
  { key: "ikea_uk", name: "IKEA UK", region: "UK", aliases: ["ikea uk"],
    urls: ["https://www.ikea.com/gb/en/customer-service/returns-claims/return-policy/"] },
  // European Union
  { key: "zalando", name: "Zalando", region: "EU", aliases: ["zalando"],
    urls: ["https://en.zalando.de/faq/what-is-your-return-policy.html", "https://en.zalando.de/faq/Returns-and-Refunds/can-i-exchange-an-item.html"] },
  { key: "hm", name: "H&M", region: "EU", aliases: ["h&m", "h & m", "hm", "h and m", "hennes"],
    urls: ["https://www2.hm.com/en_us/customer-service/returns.html", "https://www2.hm.com/en_eur/customer-service/returns.html"] },
  { key: "amazon_de", name: "Amazon.de", region: "EU", aliases: ["amazon.de", "amazon germany", "amazon de"],
    urls: ["https://www.amazon.de/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7&language=en_GB"] },
  // Australia
  { key: "kmart_au", name: "Kmart Australia", region: "AU", aliases: ["kmart", "kmart australia", "kmart au"],
    urls: ["https://www.kmart.com.au/faq/returns/", "https://www.kmart.com.au/change-of-mind-returns-policy"] },
  { key: "jbhifi", name: "JB Hi-Fi", region: "AU", aliases: ["jb hi-fi", "jb hifi", "jbhifi", "jb hi fi"],
    urls: ["https://www.jbhifi.com.au/policies/refund-policy", "https://www.jbhifi.com.au/pages/returns-policy"] },
  { key: "bunnings", name: "Bunnings", region: "AU", aliases: ["bunnings", "bunnings warehouse"],
    urls: ["https://www.bunnings.com.au/policies/returns"] },
  { key: "myer", name: "Myer", region: "AU", aliases: ["myer"],
    urls: ["https://www.myer.com.au/content/returns-policy", "https://www.myer.com.au/content/returns-exchanges"] },
  { key: "bigw", name: "BIG W", region: "AU", aliases: ["big w", "bigw"],
    urls: ["https://www.bigw.com.au/returns-policy", "https://www.bigw.com.au/help/returns"] },
  { key: "amazon_au", name: "Amazon Australia", region: "AU", aliases: ["amazon australia", "amazon.com.au", "amazon au"],
    urls: ["https://www.amazon.com.au/gp/help/customer/display.html?nodeId=GKM69DUUYKQWKWX7"] },
  // India
  { key: "flipkart", name: "Flipkart", region: "IN", aliases: ["flipkart"],
    urls: ["https://www.flipkart.com/pages/returnpolicy"] },
  { key: "amazon_in", name: "Amazon India", region: "IN", aliases: ["amazon india", "amazon.in", "amazon in"],
    urls: ["https://www.amazon.in/gp/help/customer/display.html?nodeId=202115040"] },
  { key: "nykaa", name: "Nykaa", region: "IN", aliases: ["nykaa"],
    urls: ["https://www.nykaa.com/help-center/faq/18"] },
  { key: "myntra", name: "Myntra", region: "IN", aliases: ["myntra"],
    urls: ["https://www.myntra.com/faqs"] },
];

// Standard windows read from each retailer's own page (live or its latest archive capture) on the day shown.
const SEEN = {
  amazon: [30, "delivery"], walmart: [90, "purchase"], target: [90, null], bestbuy: [15, "delivery"], costco: ["none", null],
  homedepot: [90, "purchase"], lowes: [90, "purchase"], kohls: [90, "purchase"], macys: [30, "delivery_or_purchase"], apple: [14, "delivery"],
  sephora: [30, null], gap: [30, "delivery"], nike: [60, "delivery_or_purchase"], ikea_us: [365, null], zappos: [60, "delivery"],
  chewy: [365, "purchase"], bh: [30, "delivery"], temu: [90, "purchase"], amazon_uk: [30, "delivery"], argos: [30, "delivery"],
  mands: [28, "purchase"], next: [28, "delivery"], asos: [28, "delivery"], ikea_uk: [365, null], zalando: [30, "delivery"],
  hm: [30, "delivery_or_purchase"], kmart_au: [60, "purchase"], myer: [30, "purchase"], bigw: [90, "purchase"], jbhifi: [30, null],
  nykaa: [15, "delivery"], currys: [30, null], nordstrom: ["none", null], rei: [90, "purchase"],
};
for (const r of RETAILERS) {
  const v = SEEN[r.key];
  if (v) r.seen = v[0] === "none" ? { unlimited: true, checked: "2026-12-31" } : { days: v[0], basis: v[1], checked: "2026-12-31" };
}

const norm = (s) => String(s || "").toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^a-z0-9&.' ]+/g, " ").replace(/\s+/g, " ").trim();

// Find the retailer named by the parameter or, failing that, by the question text.
// Longer aliases win so "amazon uk" beats "amazon" and "old navy" beats "navy".
export function findRetailer(name, question = "") {
  const tryText = (text) => {
    const t = ` ${norm(text)} `;
    let best = null;
    for (const r of RETAILERS) {
      for (const a of [r.key, ...r.aliases]) {
        const al = norm(a);
        if (al.length < 2) continue;
        const re = new RegExp(`(^|[^a-z0-9])${al.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`);
        if (re.test(t) && (!best || al.length > best.len)) best = { r, len: al.length };
      }
    }
    return best?.r || null;
  };
  // The question is the ground truth; the parameter is used when the question names no listed retailer.
  // "Next", "Target" and "Gap" are common words, so the question needs a capital letter for them.
  let fromQ = tryText(question);
  if (fromQ && ["next", "target", "gap", "apple"].includes(fromQ.key)) {
    const cap = { next: /\bNext\b|NEXT/, target: /\bTarget\b/, gap: /\bGap\b|GAP/, apple: /\bApple\b/ }[fromQ.key];
    if (!cap.test(question)) fromQ = null;
  }
  const fromParam = name ? tryText(name) : null;
  if (fromQ && fromParam && fromQ.key !== fromParam.key && fromQ.key.split("_")[0] === fromParam.key.split("_")[0]) return fromParam.key.length > fromQ.key.length ? fromParam : fromQ;
  return fromQ || fromParam;
}

export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Run promises with a shared deadline; failures and late ones become null. The timer is cleared so a
// finished request does not keep the process waiting.
export function settleAll(tasks, ms) {
  return new Promise((resolve) => {
    const out = new Array(tasks.length).fill(null);
    let left = tasks.length;
    if (!left) return resolve(out);
    const timer = setTimeout(() => resolve(out.slice()), ms);
    tasks.forEach((p, i) => Promise.resolve(p).then((v) => { out[i] = v; }, () => {}).finally(() => {
      left -= 1;
      if (!left) { clearTimeout(timer); resolve(out.slice()); }
    }));
  });
}

// GET for web.archive.org through node:https. The Wayback Machine answers the built-in fetch client from
// this runtime with HTTP 429 while it serves plain HTTPS requests, so archive reads use this helper.
export function archiveGet(url, { timeout = 10000, maxBytes = 8e6, ua } = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    let req;
    const timer = setTimeout(() => { if (req) req.destroy(); finish(reject, new Error("archive timeout")); }, timeout);
    const go = (u, hops) => {
      req = https.get(u, { headers: { "user-agent": ua, accept: "*/*", "accept-encoding": "gzip" } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
          res.resume();
          return go(new URL(res.headers.location, u).href, hops + 1);
        }
        const chunks = [];
        let size = 0;
        const stream = /gzip/i.test(res.headers["content-encoding"] || "") ? res.pipe(zlib.createGunzip()) : res;
        stream.on("data", (c) => { size += c.length; if (size <= maxBytes) chunks.push(c); });
        stream.on("end", () => finish(resolve, { status: res.statusCode, text: Buffer.concat(chunks).toString("utf8"), url: u }));
        stream.on("error", (e) => finish(reject, e));
      });
      req.on("error", (e) => finish(reject, e));
    };
    go(url, 0);
  });
}

// ---------------------------------------------------------------------------------------------
// Rule engine shared by both modules: text cleanup, dates, durations, policy extraction,
// question parsing, the deadline computation and the answer templates. No model calls.
// ---------------------------------------------------------------------------------------------

export const RETURN_RE = /\b(returns?|returned|returnable|returning|refunds?|refunded|exchanges?|exchanged|send (?:it |them |items? )?back|bring (?:it |them )?back|change of mind|changed your mind|money back)\b/i;

const pad = (n) => String(n).padStart(2, "0");
const MONTH_NUM = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_NAME = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

export const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export function addDaysIso(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.round(n));
  return d.toISOString().slice(0, 10);
}
export function addMonthsIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(d, last));
}
export const diffDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export function fmtDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTH_NAME[m - 1]} ${d}, ${y}`;
}
const validDay = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

// Text cleanup: HTML or reader text in, plain lines out. Escaped HTML inside JSON is decoded too.
export function cleanText(raw) {
  let s = String(raw || "");
  const isHtml = /<(html|body|div|p|span|script|meta)\b/i.test(s.slice(0, 20000));
  const decode = (x) => x
    .replace(/&ndash;|&mdash;|&#8211;|&#8212;/g, "-").replace(/&rsquo;|&lsquo;|&#8217;|&#8216;|&#x27;|&#039;/g, "'")
    .replace(/&ldquo;|&rdquo;|&#8220;|&#8221;/g, '"').replace(/&trade;|&reg;|&copy;|&#8482;|&#174;/g, "")
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]{2,4});/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
  const unescape = (x) => x.replace(/\\u003c/gi, "<").replace(/\\u003e/gi, ">").replace(/\\u0026/gi, "&").replace(/\\u0027/gi, "'")
    .replace(/\\r\\n|\\n|\\r/g, "\n").replace(/\\t/g, " ").replace(/\\"/g, '"').replace(/\\\//g, "/");
  let text;
  if (isHtml) {
    text = htmlToText(s, 400000);
    if (/<\/?(p|h\d|li|b|div|span)\b[^>]*>/i.test(text) || /\\r\\n|\\u003c/i.test(text)) text = htmlToText(unescape(text), 400000);
    // Pages that render with JavaScript keep their copy in JSON strings inside scripts.
    const found = [];
    for (const m of s.matchAll(/"((?:[^"\\]|\\.){50,6000})"/g)) {
      const body = m[1];
      if (!RETURN_RE.test(body) || !/\b(days?|weeks?|months?|year)\b/i.test(body)) continue;
      let v;
      try { v = JSON.parse(`"${body}"`); } catch { v = unescape(body); }
      v = htmlToText(v, 8000);
      if (v.length > 40 && !/[{}]|function\(|=>/.test(v.slice(0, 200))) found.push(v);
      if (found.length > 300) break;
    }
    if (found.length) text += "\n" + [...new Set(found)].join("\n");
  } else {
    text = s;
  }
  return decode(text)
    .replace(/[\u2018\u2019\u201b`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\u2122\u00ae\u00a9]/g, "").replace(/\*\*|__|#{1,6} /g, " ")
    .replace(/[ \t\r]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

// Abbreviations with a dot would break the sentence splitter, so drop the dot first.
function protect(s) {
  return s.replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|No|St|Inc|Co|Ltd|approx|vs|Mr|Mrs|Ms|Dr|Ave)\./g, "$1")
    .replace(/\be\.g\./gi, "eg").replace(/\bi\.e\./gi, "ie").replace(/\bU\.S\.(?:A\.)?/g, "US").replace(/\bU\.K\./g, "UK")
    .replace(/\bT\.J\./g, "TJ").replace(/(\d)\.(\d)/g, "$1\u2024$2");
}
export function splitSentences(text) {
  const out = [];
  for (const line of protect(String(text || "")).split(/\n+/)) {
    const l = line.replace(/\s+/g, " ").trim();
    if (!l) continue;
    for (const p of l.split(/(?<=[.!?])\s+(?=["(]?[A-Z0-9])/)) {
      const q = p.trim().replace(/\u2024/g, ".");
      if (q) out.push(q);
    }
  }
  return out;
}

// ---------- numbers and durations ----------
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, "twenty one": 21, "twenty eight": 28, thirty: 30,
  "thirty five": 35, forty: 40, "forty five": 45, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  "one hundred": 100, "one hundred twenty": 120, "one hundred eighty": 180 };
const NUMWORD = "one hundred (?:and )?(?:twenty|eighty)|one hundred|hundred|twenty[- ]one|twenty[- ]eight|thirty[- ]five|forty[- ]five|thirteen|fourteen|fifteen|sixteen|eighteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|eleven|twelve|one|two|three|four|five|six|seven|eight|nine|ten|an?";
const DUR_RE = new RegExp(`\\b(\\d{1,3}|${NUMWORD})(?:\\s*\\(\\d{1,3}\\))?[\\s-]*(calendar[\\s-]+|business[\\s-]+|working[\\s-]+)?(days?|weeks?|months?|years?|hours?|hrs?)\\b`, "gi");
export function wordNum(s) {
  const k = String(s).toLowerCase().replace(/-/g, " ").replace(/\s+and\s+/, " ").replace(/\s+/g, " ").trim();
  if (/^\d+$/.test(k)) return Number(k);
  return WORDS[k] ?? null;
}
export function durations(s) {
  const out = [];
  for (const m of String(s).matchAll(DUR_RE)) {
    const n = wordNum(m[1]);
    if (!n) continue;
    const unit = m[3].toLowerCase();
    if (/^an?$/i.test(m[1]) && /^(day|hour|hr)/.test(unit)) continue;
    let days, months = 0, hours = 0;
    if (unit.startsWith("day")) days = n;
    else if (unit.startsWith("week")) days = n * 7;
    else if (unit.startsWith("month")) { months = n; days = n === 12 ? 365 : n * 30; }
    else if (unit.startsWith("year")) { months = 12 * n; days = 365 * n; }
    else { hours = n; days = n / 24; }
    out.push({ n, unit, days, months, hours, business: /business|working/i.test(m[2] || ""), index: m.index, raw: m[0] });
  }
  return out;
}

// ---------- dates ----------
function nthWeekday(y, month, weekday, nth) {
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  if (nth > 0) return 1 + ((weekday - first + 7) % 7) + 7 * (nth - 1);
  const lastDay = new Date(Date.UTC(y, month, 0)).getUTCDate();
  const lastW = new Date(Date.UTC(y, month - 1, lastDay)).getUTCDay();
  return lastDay - ((lastW - weekday + 7) % 7);
}
function holidayDate(name, y) {
  const n = name.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  const tg = nthWeekday(y, 11, 4, 4);
  if (/^thanksgiving/.test(n)) return [11, tg];
  if (n === "black friday") return [11, tg + 1];
  if (n === "cyber monday") { const d = new Date(Date.UTC(y, 10, tg + 4)); return [d.getUTCMonth() + 1, d.getUTCDate()]; }
  if (n === "christmas eve") return [12, 24];
  if (/^(christmas|xmas)/.test(n)) return [12, 25];
  if (n === "boxing day") return [12, 26];
  if (/^new years? eve/.test(n)) return [12, 31];
  if (/^new years?/.test(n)) return [1, 1];
  if (/^valentines?/.test(n)) return [2, 14];
  if (n === "halloween") return [10, 31];
  if (/independence day|fourth of july|july th/.test(n)) return [7, 4];
  if (n === "memorial day") return [5, nthWeekday(y, 5, 1, -1)];
  if (n === "labor day") return [9, nthWeekday(y, 9, 1, 1)];
  return null;
}

// Every date in a text, with its position. Dates without a year keep y = null for the caller to resolve.
export function findDates(text, { dmy = false, today = null } = {}) {
  const t = String(text || "");
  const hits = [];
  const add = (m, y, mo, d, extra = {}) => {
    mo = Number(mo); d = Number(d);
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return;
    let yy = y == null || y === "" ? null : Number(y);
    if (yy != null && yy < 100) yy += 2000;
    if (yy != null && (yy < 1995 || yy > 2100)) return;
    if (yy != null && !validDay(yy, mo, d)) return;
    hits.push({ index: m.index, end: m.index + m[0].length, raw: m[0], y: yy, m: mo, d, ...extra });
  };
  for (const m of t.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) add(m, m[1], m[2], m[3]);
  for (const m of t.matchAll(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![\\s-]*(?:days?|weeks?|months?|years?|hours?|%|am|pm)\\b)(?:,?\\s+(\\d{4})\\b)?`, "gi")))
    add(m, m[3], MONTH_NUM[m[1].toLowerCase().slice(0, 3)], m[2]);
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\b\\.?(?:,?\\s+(\\d{4})\\b)?`, "gi")))
    add(m, m[3], MONTH_NUM[m[2].toLowerCase().slice(0, 3)], m[1]);
  for (const m of t.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/g)) {
    const a = +m[1], b = +m[2];
    let mo, d;
    if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (dmy) { d = a; mo = b; } else { mo = a; d = b; }
    add(m, m[3], mo, d);
  }
  for (const m of t.matchAll(/\b(black friday|cyber monday|thanksgiving(?: day)?|christmas eve|christmas(?: day)?|xmas|boxing day|new year'?s eve|new year'?s(?: day)?|valentine'?s day|halloween|independence day|fourth of july|july 4th)\b(?:\s+(?:of\s+)?(\d{4})\b)?/gi)) {
    const y = m[2] ? Number(m[2]) : null;
    const md = holidayDate(m[1], y || (today ? Number(today.slice(0, 4)) : new Date().getUTCFullYear()));
    if (md) add(m, y, md[0], md[1], { holiday: m[1], yearFree: !y });
  }
  if (today) {
    for (const m of t.matchAll(/\b(today|tonight|right now|yesterday|tomorrow)\b/gi)) {
      const off = { yesterday: -1, tomorrow: 1 }[m[1].toLowerCase()] || 0;
      const iso = addDaysIso(today, off);
      add(m, iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10), { relative: true });
    }
    const agoRe = new RegExp(`\\b(\\d{1,3}|${NUMWORD})\\s+(days?|weeks?|months?)\\s+ago\\b`, "gi");
    for (const m of t.matchAll(agoRe)) {
      const n = wordNum(m[1]);
      if (!n) continue;
      const iso = /^month/i.test(m[2]) ? addMonthsIso(today, -n) : addDaysIso(today, -n * (/^week/i.test(m[2]) ? 7 : 1));
      add(m, iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10), { relative: true });
    }
  }
  hits.sort((a, b) => a.index - b.index || (b.end - b.index) - (a.end - a.index));
  const kept = [];
  for (const h of hits) if (!kept.some((k) => h.index < k.end && h.end > k.index)) kept.push(h);
  return kept;
}

// Month and year alone ("in March 2024", "November 2023"), used for "as of" questions.
export function findMonthYears(text) {
  const out = [];
  for (const m of String(text).matchAll(new RegExp(`\\b${MON}\\.?,?\\s+(\\d{4})\\b`, "gi"))) out.push({ index: m.index, m: MONTH_NUM[m[1].toLowerCase().slice(0, 3)], y: Number(m[2]) });
  return out;
}

// ---------- policy extraction ----------
const TAGS = {
  electronics: /\b(electronics?|computers?|laptops?|notebooks?|tablets?|ipads?|macbooks?|cameras?|camcorders?|drones?|tvs?|televisions?|monitors?|projectors?|headphones?|earbuds?|airpods|speakers?|smart ?watch(?:es)?|wearables?|consoles?|gaming|video games?|software|printers?|e-?readers?|kindles?|gps|tech accessories)\b/i,
  phone: /\b(phones?|iphones?|cell(?:ular)?|smartphones?|activatable|wireless devices?|mobile (?:phones?|devices?|hotspots?))\b/i,
  appliances: /\b(major appliances?|appliances?|refrigerators?|fridges?|washers?|dryers?|dishwashers?|ovens?|freezers?|microwaves?|generators?)\b/i,
  furniture: /\b(furniture|sofas?|couch(?:es)?|mattress(?:es)?|upholster\w*|rugs?)\b/i,
  beauty: /\b(beauty|cosmetics?|makeup|make-up|fragrances?|perfumes?|skin ?care|lipsticks?)\b/i,
  apparel: /\b(apparel|clothing|clothes|garments?|footwear|swimwear|underwear|lingerie|sunglasses)\b/i,
  jewelry: /\b(jewel(?:le)?ry|watches|fine jewel\w*)\b/i,
  plants: /\b(plants?|trees?|shrubs?|perennials?)\b/i,
  outdoor_power: /\b(outdoor power|lawn ?mowers?|chainsaws?|pressure washers?|power equipment|gas[- ]powered)\b/i,
  grocery: /\b(grocery|groceries|perishables?|fresh food|food)\b/i,
  holiday: /\b(holiday|christmas|festive|xmas|seasonal|extended returns?|extended return period|gift(?:ing)? season|black friday)\b/i,
  membership: /\b(membership|non-?members?|(?:plus|total|premier|prime|executive|gold|elite|co-?op|rewards|loyalty|program|insider|vib|rouge|onepass|encore|walmart\+|circle 360) members?|members? (?:get|have|has|receive|enjoy|can|may|who)|for members|member purchases|card ?holders?|card ?members?|circle card|redcard|store card|credit card purchases|onepass|premier|all-access|my best buy (?:plus|total)|plus (?:and|or) total|walmart\+|kohl's card|with (?:a|your) [a-z']+ card)\b/i,
  marketplace: /\b(marketplace|third[- ]party|sold by (?:a |an |our )?(?:seller|partner|vendor)|partner sellers?|trusted sellers?|independent sellers?|plus partners?|target plus|sold (?:and shipped )?by (?:a )?store|doordash|instacart|uber eats|shipt|sephora at kohl'?s|brand partners?)\b/i,
  sale: /\b(final sale|clearance|sale items?|reduced to clear|outlet|last act|as[- ]is)\b/i,
  opened: /\b(opened|open[- ]box|unopened|used|worn|unworn|unused|seal(?:ed)?|original packaging)\b/i,
  damaged: /\b(damaged?|defective|faulty|broken|not working|wrong item|manufacturing defects?)\b/i,
  gift: /\b(gift receipts?|gift registry|registry|wish lists?)\b/i,
  ebt: /\b(ebt|snap)\b/i,
};
const CATEGORY_TAGS = ["electronics", "phone", "appliances", "furniture", "beauty", "apparel", "jewelry", "plants", "outdoor_power", "grocery"];
// Item words a shopper uses, mapped to the policy categories that cover them.
const ITEM_TAGS = [
  [/\b(iphones?|phones?|smartphones?|cell ?phones?|galaxy s\d+|pixel \d+)\b/i, ["phone", "electronics"]],
  [/\b(laptops?|macbooks?|computers?|pcs?|chromebooks?|tablets?|ipads?|tvs?|televisions?|cameras?|headphones?|earbuds?|airpods|speakers?|monitors?|consoles?|playstation|ps5|xbox|nintendo|switch 2|smart ?watch(?:es)?|apple watch|drones?|printers?|kindles?|electronics?|gaming)\b/i, ["electronics"]],
  [/\b(refrigerators?|fridges?|washers?|dryers?|dishwashers?|ovens?|ranges?|freezers?|microwaves?|appliances?|generators?)\b/i, ["appliances"]],
  [/\b(sofas?|couch(?:es)?|mattress(?:es)?|furniture|rugs?|dressers?|tables?|chairs?)\b/i, ["furniture"]],
  [/\b(lipsticks?|makeup|make-up|cosmetics?|perfumes?|fragrances?|skin ?care|serums?|foundation|mascara|beauty)\b/i, ["beauty"]],
  [/\b(shirts?|dress(?:es)?|jeans|jackets?|coats?|sweaters?|shoes|sneakers|boots|clothes|clothing|apparel|swimwear|underwear|sunglasses)\b/i, ["apparel"]],
  [/\b(rings?|necklaces?|bracelets?|earrings?|jewel(?:le)?ry|watches)\b/i, ["jewelry"]],
  [/\b(plants?|trees?|shrubs?|perennials?)\b/i, ["plants"]],
  [/\b(lawn ?mowers?|chainsaws?|pressure washers?|leaf blowers?)\b/i, ["outdoor_power"]],
];
const PROCESS_RE = /\b(processed?|processing|inspect\w*|to (?:appear|post|reflect|show)|takes? up to|allow (?:up to |approximately |about )?(?:\d|one|two|three)|may take|can take|it takes|post to|credited|arriv\w*|deliver(?:ed|y)? (?:with)?in|ship(?:s|ped|ping)? (?:with)?in|transit|dispatch\w*|business hours|hold (?:period|time)|kept for|pickup window|available \d+|24\/7|price (?:adjustment|match\w*|protection|guarantee|drop|change|reduc\w*)|(?:reduce|lower)s? the price|lowest (?:selling )?price|in the last|expires?|valid for|warranty|guarantees?|report\w*|notify|refunds? (?:will|should|may|can|usually|typically) |refunds? (?:are|is) (?:usually|typically|normally) |to receive (?:your|a) refund|issued within|customer service team|cancel\w*|delivery (?:times?|windows?)|in transit)\b/i;
const COND_RE = /\b(receipts?|proof of purchase|original (?:packaging|condition|box|tags)|unopened|unused|unworn|tags? (?:attached|on)|restocking fee|final sale|non-?returnable|cannot be returned|can't be returned|not (?:be )?(?:eligible|accepted|returnable)|excluded|exclusions?|must be (?:in|returned with|unused|new)|resal(?:e|able)|hygiene|seal(?:ed)?|condition)\b/i;

function tagsOf(s) {
  return Object.keys(TAGS).filter((k) => TAGS[k].test(s));
}
function basisOf(post) {
  const p = post.toLowerCase();
  if (!/^[\s-]*(?:of|from|after|following|since)\b/.test(p)) return null;
  const head = p.slice(0, 70);
  const del = head.search(/deliver|receiv|receipt of|arriv|collect|you get it|dispense/);
  const pur = head.search(/purchas|bought|order date|date of (?:sale|order)|transaction|store purchase|in[- ]store/);
  const ship = head.search(/ship/);
  if (del >= 0 && pur >= 0) return "delivery_or_purchase";
  if (del >= 0) return "delivery";
  if (ship >= 0 && (pur < 0 || ship < pur)) return "shipment";
  if (pur >= 0) return "purchase";
  return null;
}

// Policy units: sentences, plus table rows rebuilt from a label line followed by a bare duration or date line.
function policyUnits(text) {
  const seenText = new Set();
  const sents = splitSentences(text).map((x) => x.replace(/^[>\s]+/, "")).filter((x) => {
    const k = x.toLowerCase();
    if (x.length > 40 && seenText.has(k)) return false;
    seenText.add(k);
    return true;
  });
  const units = [];
  let label = null, col = 0;
  const bareDur = /^\(?(?:up to |within )?(?:\d{1,3}|one|two|three)[\s-]*(?:calendar |business )?(?:days?|weeks?|months?|years?|hours?)\)?[.:*]?$/i;
  const bareDate = new RegExp(`^${MON}\\.?\\s+\\d{1,2},?\\s+\\d{4}\\.?$`, "i");
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i];
    if ((bareDur.test(s) || bareDate.test(s)) && label) {
      col += 1;
      units.push({ text: `${label}: ${s}`, label, col, i });
      continue;
    }
    const hasDur = durations(s).length > 0;
    if (!hasDur && s.length <= 90 && !/[.!?]$/.test(s)) { label = s; col = 0; } else if (hasDur) { label = null; col = 0; }
    units.push({ text: s, label: null, col: 0, i, prev: sents[i - 1] || "" });
  }
  return units;
}

function holidayRules(units, refYear) {
  const rules = [];
  const tagText = (u, s) => tagsOf(`${u.label || ""} ${s.split(/\b(?:exclud\w*|except(?:ing)?|does not apply)\b/i)[0]} ${s.length < 100 ? u.prev || "" : ""}`);
  const until = /(?:until|through|thru|by|up to|no later than|until the end of|extended to|until close of business on|before the end of)\s*(?:the\s+)?(?:end of\s+)?$/i;
  for (const u of units) {
    // Weekday names before a date ("Friday 26th September 2025") would break the range patterns.
    const s = u.text.replace(new RegExp(`\\b(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+(?=\\d{1,2}(?:st|nd|rd|th)?\\s|${MON}\\b)`, "gi"), "");
    if (!RETURN_RE.test(s) && !TAGS.holiday.test(s) && !/purchases? made|bought|purchased/i.test(s)) continue;
    const ds = findDates(s);
    if (ds.length < 2 && !(ds.length === 1 && TAGS.holiday.test(s))) continue;
    let from = null, to = null, by = null, openEnd = false;
    for (let k = 0; k < ds.length; k++) {
      const a = ds[k], b = ds[k + 1];
      const between = b ? s.slice(a.end, b.index) : "";
      if (!from && b && /^\s*(?:,?\s*\d{4})?\s*(?:-|to|through|thru|and|until|till)\s*$/i.test(between) && !until.test(s.slice(Math.max(0, a.index - 30), a.index))) {
        from = a; to = b; k += 1; continue;
      }
      const pre = s.slice(Math.max(0, a.index - 40), a.index);
      if (!from && /(?:on or after|from|starting|beginning|after)\s*$/i.test(pre)) { from = a; openEnd = true; continue; }
      if (!by && (until.test(pre) || (from && /:\s*$/.test(pre)))) by = a;
    }
    if (!by) continue;
    if (!from && !TAGS.holiday.test(s)) continue;
    const resolve = (d, ref) => (d && d.y == null ? { ...d, y: ref } : d);
    // Years: the return-by date anchors the range; a range in the autumn ends before a January deadline.
    let byY = by.y ?? (to?.y != null ? to.y + (by.m < to.m ? 1 : 0) : null);
    let fromD = from, toD = to;
    if (byY == null && (to?.y == null) && (from?.y == null)) {
      rules.push({ yearFree: true, from: from && { m: from.m, d: from.d }, to: to && { m: to.m, d: to.d }, by: { m: by.m, d: by.d }, openEnd, text: s, tags: tagText(u, s) });
      continue;
    }
    if (byY == null) byY = refYear;
    if (toD) toD = resolve(toD, toD.m > by.m || (toD.m === by.m && toD.d > by.d) ? byY - 1 : byY);
    if (fromD) fromD = resolve(fromD, toD ? (fromD.m > toD.m ? toD.y - 1 : toD.y) : (fromD.m > by.m ? byY - 1 : byY));
    rules.push({
      from: fromD ? isoOf(fromD.y, fromD.m, fromD.d) : null, to: toD ? isoOf(toD.y, toD.m, toD.d) : null,
      by: isoOf(byY, by.m, by.d), openEnd, text: s, tags: tagText(u, s),
    });
  }
  const seen = new Set();
  return rules.filter((r) => { const k = JSON.stringify([r.from, r.to, r.by, r.tags]); if (seen.has(k)) return false; seen.add(k); return true; });
}

// Pull the return windows, holiday rules and conditions out of a policy text.
export function extractPolicy(text, { refDate = null, seenDays = null, assumeReturn = false } = {}) {
  const units = policyUnits(text);
  const refYear = Number((refDate || new Date().toISOString()).slice(0, 4));
  const cands = [];
  units.forEach((u, idx) => {
    const s = u.text;
    const ctx = units.slice(Math.max(0, idx - (u.label ? 12 : 6)), idx).map((x) => x.text).join(" ");
    if (!assumeReturn && !RETURN_RE.test(s) && !(u.label && RETURN_RE.test(ctx)) && !(s.length < 140 && RETURN_RE.test(ctx))) return;
    for (const d of durations(s)) {
      const low = s.toLowerCase();
      const pre = low.slice(Math.max(0, d.index - 80), d.index);
      const post = low.slice(d.index + d.raw.length, d.index + d.raw.length + 90);
      const clauseStart = Math.max(pre.lastIndexOf(";"), pre.lastIndexOf(". "), pre.lastIndexOf("•"));
      const clause = pre.slice(clauseStart + 1);
      if (d.business) continue;
      if (PROCESS_RE.test(clause) || /^\s*(?:to (?:process|receive|post|appear|show)|for (?:your |the )?refund|after (?:we|it|your return)|for (?:points|credit) to|business)/.test(post)) continue;
      if (/\b(?:last|past|previous)\s*$/.test(pre) || /^\s*(?:ago|old|or older)\b/.test(post)) continue;
      // Tags and the "most" bonus come from the clause that holds the duration, so "within 60 days, or 30 days
      // for Marketplace sellers" keeps the two windows apart.
      const bounds = [...s.matchAll(/;|,\s*(?:or|but|while|whereas|except|unless)\b|,\s*(?=\d)|\.\s/gi)].map((m) => m.index);
      const segStart = Math.max(0, ...bounds.filter((b) => b < d.index));
      const segEnd = Math.min(s.length, ...bounds.filter((b) => b > d.index + d.raw.length));
      const seg = s.slice(segStart, segEnd);
      const tags = tagsOf(`${u.label || ""} ${seg}`);
      const segLow = seg.toLowerCase();
      let sc = 0;
      if (/\bmost\b/.test(segLow)) sc += 4;
      if (/\b(standard|general(?:ly)?|our return policy|return policy is|return window is|return period is|change of mind)\b/.test(low)) sc += 2;
      if (/\b(all other|everything else|any other|all remaining)\b/.test(low)) sc += 2;
      if (/^[A-Z][\w&'. -]{1,40}\s?:\s/.test(s) && !u.label) sc -= 2;
      if (/(?:within|up to|have|get|gives?|offers?|for)\s*(?:the\s+)?$/.test(pre)) sc += 1;
      const basis = basisOf(post);
      if (basis) sc += 2;
      if (/^\s*(?:free\s+)?(?:return|refund|money[- ]back|change[- ]of[- ]mind|returns?|exchange)\b/.test(post)) sc += 2;
      if (/\b(items?|products?|merchandise|purchases?|orders?|goods|everything)\b/.test(low)) sc += 1;
      if (u.col >= 2) sc -= 3;
      const cats = tags.filter((t) => CATEGORY_TAGS.includes(t));
      sc -= 2 * Math.min(2, cats.length);
      const member = tags.includes("membership") && !/\b(non-?members?|everyone else|all other|all customers|for all)\b/.test(segLow);
      if (member) sc -= 4;
      if (/\bnon-?members?\b|\beveryone else\b/.test(segLow)) sc += 2;
      if (tags.includes("holiday")) sc -= 4;
      if (tags.includes("marketplace")) sc -= 4;
      if (tags.includes("sale")) sc -= 2;
      if (tags.includes("damaged")) sc -= 3;
      if (tags.includes("gift")) sc -= 2;
      if (tags.includes("ebt")) sc -= 4;
      if (/\bafter\s*$/.test(pre)) sc -= 4;
      if (/\bextra|additional\s*$/.test(pre.slice(-12))) sc -= 4;
      if (/\bexchange/.test(low) && !/\b(return|refund)/.test(low)) sc -= 2;
      if (/\bcontact\b/.test(clause)) sc -= 2;
      if (/\b(cash|by check|store credit|merchandise (?:credit|return card)|gift card|refund(?:ed)? (?:to|as|in the form))\b/.test(low)) sc -= 3;
      if (d.hours) sc -= 3;
      let isMember = member;
      if (u.col >= 2) {
        const header = units.slice(Math.max(0, idx - 14), idx).map((x) => x.text).find((x) => TAGS.membership.test(x) && x.length < 160);
        if (header) isMember = true;
      }
      cands.push({ ...d, text: s, label: u.label, col: u.col, tags, cats, member: isMember, basis, score: sc, idx, extra: /\b(extra|additional)\s*$/.test(pre.slice(-14)), header: u.col >= 2 ? units.slice(Math.max(0, idx - 14), idx).map((x) => x.text).find((x) => TAGS.membership.test(x)) : null });
    }
  });
  // Category tags that cover the whole store (beauty at Sephora) are not exceptions.
  const general = cands.filter((c) => !c.member);
  for (const t of CATEGORY_TAGS) {
    const share = general.filter((c) => c.cats.includes(t)).length / Math.max(1, general.length);
    if (general.length >= 6 && share >= 0.4) for (const c of cands) if (c.cats.includes(t)) { c.score += 2; c.cats = c.cats.filter((x) => x !== t); }
  }
  const byValue = new Map();
  for (const c of cands) {
    if (c.extra) continue;
    const v = byValue.get(c.days) || { days: c.days, best: null, count: 0 };
    if (!v.best || c.score > v.best.score) v.best = c;
    if (c.score >= 3) v.count += 1;
    byValue.set(c.days, v);
  }
  const ranked = [...byValue.values()].map((v) => ({ ...v, total: v.best.score + Math.min(2, 0.5 * Math.max(0, v.count - 1)) }))
    .sort((a, b) => b.total - a.total || a.best.idx - b.best.idx);
  let pick = ranked[0] || null;
  let guard = false;
  if (pick && seenDays && pick.days !== seenDays) {
    const alt = ranked.find((v) => v.days === seenDays && v.best.score >= 1);
    if (alt) { pick = alt; guard = true; }
  }
  const textBasis = /\b(?:time period|return (?:window|period)|the \d+[- ]days?|your \d+ days)\b[^.]{0,40}\b(?:begins?|starts?|will start|runs?)\b[^.]{0,30}\b(?:you receive|receiving|(?:is|are|was|were) delivered|delivery|you get|received)/i.test(text) ? "delivery" : null;
  // Some stores set no time limit for most items (Costco, Nordstrom): say so instead of inventing a number.
  const unlimitedRe = /\b(no (?:formal |set |specific |fixed )?(?:time limit|time frame|timeframe|deadline|return window)|(?:there is|has) no (?:time limit|deadline)|risk[- ]free 100% satisfaction guarantee|guarantee your satisfaction on every product|handle returns on a case[- ]by[- ]case basis|case[- ]by[- ]case basis|at any time,? for any reason|returns? (?:are |is )?accepted (?:at )?any ?time)\b/i;
  const unlimitedSentence = units.find((u, i) => unlimitedRe.test(u.text) &&
    !/\b(warranty|assess\w*|consumer (?:guarantees?|law)|faulty|defect\w*|damaged?|reserves? the right|orders?\b(?! (?:can|may) be returned))\b/i.test(u.text) &&
    (RETURN_RE.test(u.text) || (/satisfaction guarantee/i.test(u.text) && RETURN_RE.test([u.prev || "", ...units.slice(i + 1, i + 3).map((x) => x.text)].join(" ")))));
  let standard = pick ? {
    days: pick.days, months: pick.best.months, hours: pick.best.hours, text: pick.best.text, score: pick.total,
    basis: pick.best.basis || cands.find((c) => c.days === pick.days && c.basis && c.score >= 3)?.basis || textBasis, guard,
  } : null;
  const generalStd = standard && /\b(most|standard|all other|everything|any item)\b/i.test(standard.text);
  if (unlimitedSentence && (!standard || standard.score < 3 || seenDays === "none" || (!generalStd && seenDays !== standard.days))) {
    standard = { days: 0, months: 0, hours: 0, unlimited: true, text: unlimitedSentence.text, score: 5, basis: null, guard: false };
  }
  const inclusive = /\bday 1 is the (?:date|day)|including the (?:date|day) of (?:purchase|delivery)/i.test(text);
  const conditions = [];
  for (const u of units) {
    const s = u.text;
    if (s.length < 30 || s.length > 260 || !COND_RE.test(s) || !RETURN_RE.test(s)) continue;
    if (!conditions.includes(s)) conditions.push(s);
    if (conditions.length >= 40) break;
  }
  return {
    standard,
    candidates: cands,
    categories: cands.filter((c) => c.cats.length && c.score > -9),
    tiers: cands.filter((c) => c.member || c.extra),
    holidays: holidayRules(units, refYear),
    conditions,
    inclusive,
    units,
    readable: Boolean(standard && (standard.score >= 0 || standard.unlimited)) || cands.some((c) => c.cats.length && c.score >= 1 && /\breturns?\b/i.test(c.text)),
  };
}

// ---------- question parsing ----------
const ROLE_RES = [
  ["purchase", /\b(bought|buy|buying|purchas\w*|ordered|order (?:was )?placed|placed (?:an |the |my |a )?order|order date|paid for|checked out|picked (?:it |them )?up)\b/gi],
  ["delivery", /\b(deliver\w*|arriv\w*|receiv\w*|came|shipped|ship date|shipment)\b/gi],
  ["check", /\b(returned|return(?:ing)? (?:it|them|this|the [a-z]+)?\s*(?:on|by)|want(?:s|ed)? to return|plan(?:s|ning)? to return|try(?:ing)? to return|bring(?:ing)? (?:it|them) back|take (?:it|them) back|send (?:it|them) back|today(?:'s date)? is|today|it is now|it's now|now|currently|go(?:ing)? (?:back|to the store)|request(?:ed)? a return|start(?:ed)? a return|initiate\w*|if (?:i|we|she|he|they) return|returned (?:it |them )?on|still return|return date)\b/gi],
  ["asof", /\b(as of|in effect on|effective on|on the date|at the time of|back on|was in place on|policy on)\b/gi],
];
const CLAIM_CUE = /\b(is (?:it|that|this) (?:still )?(?:true|correct|right|accurate|the case)|true or false|verify|confirm|fact[- ]check|is (?:\w+'s )?return (?:window|period|policy) (?:really|still|actually)?\s*\d|really|actually|i heard|heard that|someone said|told me|supposedly|claims?|is (?:the|their|its) (?:return )?(?:window|policy|period) (?:\d|still))\b/i;
const NARRATIVE = /\b(I|I'm|I've|I'd|my|me|we|our order|customer|shopper|buyer|she|he|her|his|they|their|today is)\b/;
const POLICY_LIKE = /\b(?:may|can|must|will|should) be (?:returned|exchanged|refunded)|returns? (?:are|is) accepted|accepts? returns|(?:you|customers) (?:have|get|has) (?:up to )?\d+|return (?:window|period) (?:is|of)|refunds? (?:are|is) (?:given|issued|available)|non-?returnable|final sale|\d+[- ]day (?:return|refund|money)|returns? within|extended (?:return|holiday)|holiday return|returned (?:until|through|by)|return(?:ed)? (?:it|items?) within|policy (?:states|says|reads|allows)/i;
const MARKER = /\b(policy (?:text|excerpt|snapshot|page|states|says|reads|read|said|stated|is as follows|below|above)|(?:return|refund) policy:|policy:|terms(?: and conditions)?:|excerpt|snapshot|as published|posted policy|store rules?|the rules?:|according to)\b/i;

function quotedSpans(q) {
  const spans = [];
  const re = /"([^"]{30,6000})"|(?:^|[\s:(])'([^']{40,6000})'(?=[\s.,;:)?!]|$)/g;
  for (const m of q.matchAll(re)) {
    const body = m[1] || m[2];
    if (RETURN_RE.test(body) || /\b(days?|weeks?|months?|final sale|non-?returnable)\b/i.test(body)) spans.push({ start: m.index, end: m.index + m[0].length, text: body });
  }
  return spans;
}

// Split the question into a carried policy text (authoritative) and the facts and ask.
const EVENT_NARRATIVE = new RegExp(`\\b(?:bought|purchased|ordered|received|got|was delivered|were delivered|delivered|arrived|returned|picked up)\\b[^.?!]{0,40}?(?:\\d{1,2}[/.-]\\d|\\d{4}-\\d|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON}|${MON}\\.?\\s+\\d|today|yesterday|ago)`, "i");
const POLICY_MODAL = /\b(?:may|can|must|will|should) be (?:returned|exchanged|refunded)\b/i;
const isNarrative = (s) => NARRATIVE.test(s) || (EVENT_NARRATIVE.test(s) && !POLICY_MODAL.test(s)) || /^(?:question|q|task|ask)\s*[:.]/i.test(s);
const MARKER_LEAD = /^(?:.{0,80}?\b(?:polic(?:y|ies)|terms(?: and conditions)?|excerpt|snapshot|rules?|(?:return|refund)s? (?:windows?|periods?|conditions))\b[^.:?\n]{0,60}:|.{0,40}?\baccording to\b[^,]{0,60},|.{0,60}?\bpolicy (?:states|says|reads|read|said|stated|is as follows)\b:?)\s*/i;

// Split the question into a carried policy text (authoritative) and the facts and ask.
export function splitQuestion(q) {
  let text = String(q || "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-");
  // Table rows "| Electronics | 30 days |" become "Electronics: 30 days".
  text = text.split("\n").map((l) => (/^\s*\|.*\|\s*$/.test(l) ? l.split("|").map((c) => c.trim()).filter(Boolean).join(": ") + "." : l))
    .filter((l) => !/^[\s:.|-]+$/.test(l)).join("\n");
  const spans = quotedSpans(text);
  let rest = text;
  for (const s of [...spans].reverse()) rest = rest.slice(0, s.start) + " [quoted policy] " + rest.slice(s.end);
  const sents = splitSentences(rest);
  const marker = MARKER.test(text) || sents.some((x) => MARKER_LEAD.test(x));
  const claimCue = CLAIM_CUE.test(rest);
  const policy = spans.map((s) => s.text);
  const facts = [];
  let inRegion = false;
  for (const s of sents) {
    const isQ = /\?\s*$/.test(s);
    const narrative = isNarrative(s);
    if (s.includes("[quoted policy]")) { facts.push(s); inRegion = false; continue; }
    const lead = MARKER_LEAD.exec(s);
    if (lead && !isQ && !NARRATIVE.test(s)) {
      const body = s.slice(lead[0].length).trim();
      if (body) policy.push(body);
      inRegion = true;
      continue;
    }
    if (inRegion && !narrative && !isQ) { policy.push(s); continue; }
    inRegion = false;
    const policyish = !isQ && !narrative && (RETURN_RE.test(s) || /final sale|non-?returnable/i.test(s)) &&
      (durations(s).length > 0 || findDates(s).length > 0 || /final sale|non-?returnable/i.test(s));
    if (policyish && ((marker && POLICY_MODAL.test(s)) || (POLICY_LIKE.test(s) && !claimCue))) policy.push(s);
    else facts.push(s);
  }
  return { policyText: policy.join("\n").trim(), factsText: facts.join(" ").trim(), quoted: spans.length > 0, marker };
}

function guessRegion(q, retailer) {
  if (retailer) return retailer.region;
  if (/£|\bUK\b|\bGBP\b/.test(q)) return "UK";
  if (/€|\bEUR\b/.test(q)) return "EU";
  if (/\bA\$|\bAUD\b|Australia/.test(q)) return "AU";
  if (/₹|\bRs\.?\s?\d|\bINR\b|India/.test(q)) return "IN";
  return "US";
}

// A retailer name from the question when it is not in the table (a store invented for the case).
function nameFromQuestion(q) {
  const pats = [
    /\b([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3})(?:'s|')\s+(?:\w+\s+){0,3}?(?:return|refund|exchange|holiday)\b/,
    /\bpolicy[^.:\n]{0,40}?\bfor\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,2})\s*:/,
    /\b(?:at|from|with|to)\s+([A-Z][\w&'.-]*(?:\s+(?:[A-Z][\w&'.-]*|&|and|of))?(?:\s+[A-Z][\w&'.-]*){0,2})/,
  ];
  const stop = /^(I|A|An|The|This|That|It|Is|Can|What|When|How|Policy|Return|Returns|Refund|Today|On|In|If|My|Our|Under|Given|According|Black Friday|Christmas|Cyber Monday|Thanksgiving|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/;
  for (const re of pats) {
    const m = re.exec(q);
    if (m && !stop.test(m[1].trim())) return m[1].trim().replace(/[.,]$/, "").replace(/'s?$/, "");
  }
  return null;
}

export function parseQuestion(question, { retailerParam = "", today } = {}) {
  const q = String(question || "").trim();
  const retailer = findRetailer(retailerParam, q);
  const region = guessRegion(q, retailer);
  const split = splitQuestion(q);
  const facts = split.factsText || q;
  const askText = (facts.match(/[^.?!]*\?/g) || [facts]).join(" ");
  const retailerName = retailer?.name || (retailerParam && String(retailerParam).trim()) || nameFromQuestion(q) || "the retailer";
  const inScope = RETURN_RE.test(q) || /\b(returnable|return window|return policy|restocking|final sale)\b/i.test(q);
  // Dates in the facts, with the role each one plays.
  const ds = findDates(facts, { dmy: region !== "US", today });
  const yearsSeen = ds.filter((d) => d.y != null && !d.relative).map((d) => d.y);
  for (const d of ds) {
    const before = facts.slice(Math.max(0, d.index - 90), d.index);
    const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf("? "), before.lastIndexOf("; "));
    const pre = before.slice(cut + 1);
    const post = facts.slice(d.end, d.end + 35).split(/[.?!;]/)[0];
    let best = null;
    for (const [role, re] of ROLE_RES) {
      for (const m of pre.matchAll(re)) { const dist = pre.length - m.index; if (!best || dist < best.dist) best = { role, dist }; }
      for (const m of post.matchAll(re)) { const dist = m.index + 30; if (!best || dist < best.dist) best = { role, dist }; }
    }
    d.role = d.relative && /^(today|tonight|right now)$/i.test(d.raw) ? "check" : best?.role || null;
    if (/\bago\b/i.test(d.raw) && d.role === "check") d.role = "purchase";
    if (d.y == null) d.y = yearsSeen.length ? yearsSeen[0] : Number(today.slice(0, 4));
  }
  const pick = (role) => ds.find((d) => d.role === role && !d.relative) || ds.find((d) => d.role === role);
  let purchase = pick("purchase"), delivery = pick("delivery"), check = pick("check"), asof = pick("asof");
  const unlabeled = ds.filter((d) => !d.role);
  if (!purchase && !delivery && unlabeled.length) purchase = unlabeled.shift();
  if (!check && unlabeled.length && (purchase || delivery)) check = unlabeled.shift();
  const iso = (d) => (d ? isoOf(d.y, d.m, d.d) : null);
  let P = iso(purchase), D = iso(delivery), C = iso(check), A = iso(asof);
  // A check date without its own year that falls before the purchase belongs to the next year.
  if (C && (P || D) && C < (P || D)) {
    const c = check;
    if (!yearsSeen.includes(c.y) || c.y === (purchase || delivery).y) C = isoOf(c.y + 1, c.m, c.d);
  }
  if (P && !yearsSeen.length && P > today && !purchase.relative) P = isoOf(purchase.y - 1, purchase.m, purchase.d);
  // Offsets such as "40 days after purchase" or "it has been 3 weeks since delivery".
  let elapsed = null;
  const offRe = new RegExp(`\\b(\\d{1,3}|${NUMWORD})\\s+(days?|weeks?|months?)\\s+(?:after|since|from|following|past)\\s+(?:the\\s+|my\\s+|i\\s+|we\\s+|it\\s+was\\s+)?(purchas\\w*|bought|buying|order\\w*|deliver\\w*|receiv\\w*|arriv\\w*|it arrived|getting it)`, "i");
  const om = offRe.exec(facts);
  if (om) {
    const n = wordNum(om[1]);
    const days = /^week/i.test(om[2]) ? n * 7 : /^month/i.test(om[2]) ? n * 30 : n;
    elapsed = { days, months: /^month/i.test(om[2]) ? n : 0, from: /deliver|receiv|arriv/i.test(om[3]) ? "delivery" : "purchase" };
  }
  const since = /\b(?:it'?s been|it has been|been|for)\s+(\d{1,3}|[a-z]+(?:[- ][a-z]+)?)\s+(days?|weeks?|months?)\b(?!\s+ago)/i.exec(facts);
  if (!elapsed && since && wordNum(since[1])) {
    const n = wordNum(since[1]);
    elapsed = { days: /^week/i.test(since[2]) ? n * 7 : /^month/i.test(since[2]) ? n * 30 : n, months: /^month/i.test(since[2]) ? n : 0, from: /deliver|receiv|arriv/i.test(facts.slice(since.index, since.index + 80)) ? "delivery" : "purchase" };
  }
  // A number of days stated in the ask is a claim to verify ("Is Walmart's return window 90 days?"),
  // or, after "can I return", an elapsed time ("Can I return it after 45 days?").
  let claimedDays = null;
  const canAsk = /\b(?:can|could|may|am i able to|will they|would they|is it possible to|do(?:es)?|will|would)\b[^?]{0,60}\b(?:return|refund|exchange|send)/i.test(askText);
  for (const d of durations(askText)) {
    const around = askText.slice(Math.max(0, d.index - 60), d.index + d.raw.length + 30);
    if (/\bago\b|\bsince\b|\bbeen\b|\bafter (?:purchase|delivery|buying|i)|\blater\b/i.test(around)) continue;
    if (!RETURN_RE.test(around) && !/\bwindow|policy|period\b/i.test(around)) continue;
    if (d.business) continue;
    const pre = askText.slice(Math.max(0, d.index - 25), d.index);
    const timing = /\b(after|past|beyond|later than|more than|over|within|before|under|at)\s*(?:the\s+)?(?:first\s+)?$/i.test(pre);
    if (canAsk && !elapsed && timing) {
      const over = /\b(after|past|beyond|later than|more than|over)\s*(?:the\s+)?$/i.test(pre) ? 1 : 0;
      elapsed = { days: d.days + over, months: 0, from: "purchase", fromAsk: true };
      break;
    }
    claimedDays = d.days;
    break;
  }
  if (claimedDays == null && CLAIM_CUE.test(facts)) {
    for (const s of splitSentences(facts)) {
      if (/\?\s*$/.test(s)) continue;
      const d = durations(s).find((x) => !x.business && RETURN_RE.test(s));
      if (d) { claimedDays = d.days; break; }
    }
  }
  const itemTags = new Set();
  for (const [re, tags] of ITEM_TAGS) if (re.test(facts)) tags.forEach((t) => itemTags.add(t));
  const itemWord = (ITEM_TAGS.map(([re]) => re.exec(facts)).find(Boolean) || [null])[0];
  const member = TAGS.membership.test(facts) && !/\bnon-?members?\b|\bnot a member\b|\bwithout (?:a |the )?(?:membership|card)\b/i.test(facts);
  const askDeadline = /\b(last day|deadline|latest (?:date|day)|until when|by when|what date|which date|when (?:is|will|does|do|must|should|can)|how (?:long|many days) (?:do|does|will|would)|days? (?:left|remaining)|how many days (?:are|do I have) left|return by)\b/i.test(askText);
  const askYesNo = /^\s*(?:and\s+|so\s+|but\s+)?(?:can|could|is|are|am|will|would|do|does|did|may|was|should|has|have)\b/i.test(askText.trim()) ||
    /\b(still (?:return|eligible|returnable|able)|eligible|returnable|allowed|accept(?:ed)?|in time|too late|within the (?:return )?window|on time)\b/i.test(askText);
  const askHoliday = /\b(holiday|christmas|festive|xmas|gift(?:s)? (?:return|season)|extended return|black friday|cyber monday)\b/i.test(facts);
  const askDaysLeft = /\bhow many days\b[^?]{0,30}\b(left|remaining|remain)\b|\bdays (?:left|remaining)\b/i.test(askText);
  const askCondition = /\b(receipt|opened|open box|used|worn|without (?:a |the )?(?:tags|box|packaging)|final sale|clearance|restocking|damaged|defective|non-?returnable|condition|exchange only|store credit)\b/i.test(askText);
  return {
    question: q, retailer, retailerName, region, inScope, ...split,
    dates: ds, purchase: P, delivery: D, check: C, asof: A, elapsed, claimedDays,
    itemTags: [...itemTags], itemWord, member, askDeadline, askYesNo, askHoliday, askCondition, askDaysLeft, today,
    monthYears: findMonthYears(facts), years: [...String(facts).matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0])),
  };
}

// ---------- decision ----------
const STOP = new Set("a an the of to for and or in on at by with is are was were be been can could i my me we our you your it its this that what when how which do does did from as if any still within days day return returns returned policy window".split(" "));
const words = (s) => String(s).toLowerCase().match(/[a-z0-9+]+/g)?.filter((w) => !STOP.has(w) && w.length > 1) || [];

function itemSynonyms(word) {
  if (!word) return null;
  const w = word.toLowerCase().replace(/(?:es|s)$/, "");
  const groups = [["tv", "television"], ["laptop", "computer", "notebook", "macbook"], ["phone", "iphone", "cell", "mobile", "wireless", "smartphone"],
    ["headphone", "earbud", "airpod", "audio"], ["mattress"], ["sofa", "couch", "furniture"], ["tablet", "ipad"], ["camera", "drone"]];
  const g = groups.find((x) => x.some((y) => w.startsWith(y) || y.startsWith(w)));
  const list = g || [w];
  return new RegExp(`\\b(?:${list.map((x) => x.replace(/[^a-z0-9]/g, "")).join("|")})`, "i");
}

function chooseWindow(policy, q) {
  const std = policy.standard || { days: 0, months: 0, hours: 0, unlimited: false, missing: true, basis: null, text: "" };
  const qWords = new Set(words(q.factsText || q.question));
  // Membership tier the shopper names.
  if (q.member && policy.tiers.length) {
    let best = null;
    for (const c of policy.tiers) {
      const ov = words(`${c.label || ""} ${c.header || ""} ${c.text}`).filter((w) => qWords.has(w)).length;
      if (ov && (!best || ov > best.ov)) best = { c, ov };
    }
    if (best) {
      const c = best.c;
      const days = c.extra ? std.days + c.days : c.days;
      return { days, months: c.extra ? 0 : c.months, hours: c.hours, basis: c.basis || std.basis, kind: "tier", text: c.text, label: c.label };
    }
  }
  // Item category exceptions.
  if (q.itemTags.length && policy.categories.length) {
    let best = null;
    const syn = itemSynonyms(q.itemWord);
    for (const c of policy.categories) {
      if (c.member || c.extra) continue;
      const shared = c.cats.filter((t) => q.itemTags.includes(t));
      if (!shared.length) continue;
      let sc = shared.reduce((a, t) => a + (t === "electronics" ? 2 : 4), 0) + (c.score >= 0 ? 1 : 0);
      const head = `${c.label || ""} ${c.text}`.slice(0, 60);
      if (shared.some((t) => TAGS[t].test(head))) sc += 3;
      if (syn && syn.test(c.text)) sc += 4;
      if (c.tags.includes("marketplace") || c.tags.includes("sale") || c.tags.includes("damaged")) sc -= 3;
      if (!best || sc > best.sc) best = { c, sc };
    }
    if (best && best.sc >= 4) {
      const c = best.c;
      return { days: c.days, months: c.months, hours: c.hours, basis: c.basis || std.basis, kind: "category", text: c.text, label: c.label, tag: c.cats[0] };
    }
  }
  if (std.missing) return null;
  return { days: std.days, months: std.months, hours: std.hours, basis: std.basis, kind: "standard", text: std.text, unlimited: Boolean(std.unlimited) };
}

function applicableHoliday(policy, q, base) {
  if (!base) return null;
  let best = null;
  for (const r of policy.holidays) {
    let from = r.from, to = r.to, by = r.by;
    if (r.yearFree) {
      const y = Number(base.slice(0, 4));
      const fy = r.from ? (r.from.m > Number(base.slice(5, 7)) + 1 ? y - 1 : y) : y;
      from = r.from ? isoOf(fy, r.from.m, r.from.d) : null;
      to = r.to ? isoOf(fy + (r.to.m < (r.from?.m || r.to.m) ? 1 : 0), r.to.m, r.to.d) : null;
      const ref = to || from || base;
      by = isoOf(Number(ref.slice(0, 4)) + (r.by.m < Number(ref.slice(5, 7)) ? 1 : 0), r.by.m, r.by.d);
    }
    if (from && base < from) continue;
    if (to && base > to) continue;
    if (!from && !to && !(Number(base.slice(5, 7)) >= 10 && base < by)) continue;
    if (r.openEnd && base > by) continue;
    if (r.tags.includes("membership") && !q.member) continue;
    if (r.tags.includes("marketplace") && !/marketplace|third[- ]party|seller|partner|doordash|instacart|target plus/i.test(q.question)) continue;
    const rc = r.tags.filter((t) => CATEGORY_TAGS.includes(t));
    if (rc.length && !rc.some((t) => q.itemTags.includes(t)) && !/\bmost (?:items|purchases|products)\b/i.test(r.text)) continue;
    if (!r.tags.includes("membership") && q.member && policy.holidays.some((x) => x.tags.includes("membership"))) {
      // a member rule exists; prefer it when it applies
    }
    const excl = /\b(?:exclud\w*|except(?:ing)?|does not apply|not apply|not eligible)\b(.*)$/i.exec(r.text);
    if (excl) {
      const e = excl[1];
      const stem = q.itemWord ? q.itemWord.toLowerCase().replace(/e?s$/, "") : null;
      const hit = (stem && stem.length > 2 && e.toLowerCase().includes(stem)) ||
        (q.itemTags.includes("phone") && TAGS.phone.test(e)) ||
        q.itemTags.some((t) => new RegExp(`\\b${t.replace("_", " ")}`, "i").test(e));
      if (hit) continue;
    }
    const cand = { from, to, by, text: r.text, member: r.tags.includes("membership") };
    if (!best || (cand.member && q.member && !best.member) || (cand.by > best.by && cand.member === best.member)) best = cand;
  }
  return best;
}

export function decide(policy, q, { today }) {
  const win = chooseWindow(policy, q);
  const out = { window: win, base: null, baseRole: null, deadline: null, holiday: null, verdict: null, check: null, daysLeft: null, claim: null };
  if (!win) return out;
  const basis = win.basis || "purchase";
  let base = null, baseRole = null;
  if ((basis === "delivery" || basis === "delivery_or_purchase") && q.delivery) { base = q.delivery; baseRole = "delivery"; }
  else if (basis === "shipment" && q.delivery) { base = q.delivery; baseRole = "delivery"; }
  else if (q.purchase) { base = q.purchase; baseRole = "purchase"; }
  else if (q.delivery) { base = q.delivery; baseRole = "delivery"; }
  let check = q.check || null;
  if (q.elapsed) {
    if (base) check = check || (q.elapsed.months ? addMonthsIso(base, q.elapsed.months) : addDaysIso(base, q.elapsed.days));
    else { check = today; base = q.elapsed.months ? addMonthsIso(today, -q.elapsed.months) : addDaysIso(today, -q.elapsed.days); baseRole = q.elapsed.from; out.elapsedOnly = true; }
  }
  if (!base) {
    if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: win.days, holds: !win.unlimited && Math.abs(q.claimedDays - win.days) < 0.5 };
    if (win.unlimited) out.unlimited = true;
    return out;
  }
  if (!check && (q.askYesNo || /\bstill\b/i.test(q.question))) check = today;
  if (win.unlimited) {
    Object.assign(out, { base, baseRole, check, unlimited: true, verdict: check ? true : null });
    if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: 0, holds: false };
    return out;
  }
  let deadline;
  if (win.hours) deadline = addDaysIso(base, Math.ceil(win.hours / 24));
  else if (win.months) deadline = addMonthsIso(base, win.months);
  else deadline = addDaysIso(base, win.days - (policy.inclusive ? 1 : 0));
  const hol = applicableHoliday(policy, q, q.purchase || base);
  if (hol && hol.by > deadline) { out.holiday = hol; deadline = hol.by; }
  Object.assign(out, { base, baseRole, deadline, check });
  if (check) {
    out.verdict = check <= deadline;
    out.daysLeft = diffDays(check, deadline);
  }
  if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: win.days, holds: Math.abs(q.claimedDays - win.days) < 0.5 };
  return out;
}

// ---------- answer templates ----------
const basisWords = (b, role) => (role === "delivery" ? "delivery" : role === "purchase" ? "purchase" : b === "delivery_or_purchase" ? "delivery or purchase" : b === "delivery" ? "delivery" : b === "shipment" ? "shipment" : "purchase");
export const poss = (name) => (/'s$/i.test(name) ? name : /s$/i.test(name) ? `${name}'` : `${name}'s`);
function windowPhrase(win) {
  if (win.hours && win.hours < 72) return `${win.hours}-hour`;
  if (win.months && win.months % 12 === 0) return win.months === 12 ? "one-year (365-day)" : `${win.months / 12}-year`;
  return `${win.days}-day`;
}
function kindPhrase(win) {
  if (win.kind === "tier") return "member";
  if (win.kind === "category") return `${(win.tag || "category").replace("_", " ")}`;
  return "standard";
}
export function bestSentence(policy, q, pool = null) {
  const qWords = words(q.factsText || q.question);
  let best = null;
  for (const u of pool || policy.units) {
    const s = u.text || u;
    if (s.length < 25 || s.length > 300 || !RETURN_RE.test(s)) continue;
    const w = new Set(words(s));
    const ov = qWords.filter((x) => w.has(x)).length;
    if (ov && (!best || ov > best.ov)) best = { s, ov };
  }
  return best?.s || null;
}

// Name of a membership tier as the page writes it ("REI Co-op Members", "Target Circle Card").
function tierLabel(text) {
  const m = /((?:[A-Z][\w'+&-]*\s){1,4})(?:[Mm]embers?|[Cc]ardholders?|[Cc]ard ?[Mm]embers?)\b/.exec(text) ||
    /((?:[A-Z][\w'+&-]*\s){1,3})Card\b/.exec(text);
  if (m) return m[0].trim().replace(/\bmember$/i, "members").replace(/\bcardholder$/i, "cardholders");
  return null;
}

export function render(args) {
  const out = renderRaw(args);
  if (out.answer) out.answer = (out.answer.charAt(0).toUpperCase() + out.answer.slice(1)).replace(/(\. )the retailer\b/g, "$1The retailer");
  return out;
}
function renderRaw({ policy, q, dec, today, source, retailerName }) {
  const R = retailerName || q.retailerName;
  const win = dec.window;
  const sd = policy?.standard;
  const out = { return_window_days: win ? Math.round(win.days) : 0 };
  if (!win) return { ...out, answer: null };
  const wp = windowPhrase(win);
  const basis = basisWords(win.basis, dec.baseRole);
  const tail = source ? ` (${source})` : "";
  if (win.unlimited) {
    const cat = policy.categories.filter((c) => c.days >= 7 && !c.member && /\breturns?\b/i.test(c.text)).sort((a, b) => b.score - a.score)[0];
    const exc = cat ? ` The exception is ${cat.cats[0].replace("_", " ")}, which must be returned within ${Math.round(cat.days)} days.` : "";
    out.no_time_limit = true;
    if (dec.verdict != null) out.answer = `Yes. ${R} sets no fixed time limit for returning most items, so ${fmtDate(dec.check)} is still acceptable${tail}.${exc}`;
    else if (dec.claim) out.answer = `No. ${R} sets no fixed time limit for returning most items, not ${Math.round(dec.claim.claimed)} days${tail}.${exc}`;
    else out.answer = `No fixed limit. ${R} sets no fixed time limit for returning most items${tail}.${exc}`;
    return out;
  }
  if (dec.deadline) {
    const P = fmtDate(dec.base), D = fmtDate(dec.deadline);
    const rule = dec.holiday
      ? `under the holiday extension for purchases made ${dec.holiday.from ? `${fmtDate(dec.holiday.from)}${dec.holiday.to ? ` to ${fmtDate(dec.holiday.to)}` : " or later"}` : "in the holiday season"}`
      : `under the ${wp} ${kindPhrase(win)} return window counted from ${basis}`;
    const what = q.itemWord ? `the ${/^[A-Z]/.test(q.itemWord) && /[A-Z]/.test(q.itemWord.slice(1)) ? q.itemWord : q.itemWord.toLowerCase()}` : "the item";
    if (dec.verdict != null && q.askDaysLeft && !dec.elapsedOnly) {
      const C = fmtDate(dec.check);
      out.answer = dec.verdict
        ? `${dec.daysLeft} day${dec.daysLeft === 1 ? "" : "s"} left. ${R} accepts the return of ${what} ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} until ${D} ${rule}, and ${C} leaves ${dec.daysLeft} day${dec.daysLeft === 1 ? "" : "s"}${tail}.`
        : `No days left. ${R} accepted the return of ${what} ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} only until ${D} ${rule}, so ${C} is ${-dec.daysLeft} day${dec.daysLeft === -1 ? "" : "s"} too late${tail}.`;
    } else if (dec.verdict != null) {
      const C = fmtDate(dec.check);
      out.answer = dec.verdict
        ? `Yes. ${R} accepts the return of ${what} ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} until ${D} ${rule}, so ${C} is within the window with ${dec.daysLeft} day${dec.daysLeft === 1 ? "" : "s"} to spare${tail}.`
        : `No. ${R} accepts the return of ${what} ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} only until ${D} ${rule}, so ${C} is ${-dec.daysLeft} day${dec.daysLeft === -1 ? "" : "s"} too late${tail}.`;
      if (dec.elapsedOnly) {
        const k = diffDays(dec.base, dec.check);
        out.answer = dec.verdict
          ? `Yes. ${k} days after ${basis} is within ${poss(R)} ${wp} ${kindPhrase(win)} return window${tail}.`
          : `No. ${k} days after ${basis} is past ${poss(R)} ${wp} ${kindPhrase(win)} return window${tail}.`;
      }
    } else {
      out.answer = `${D} is the last day to return ${what} to ${R}: it was ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} and ${R} allows returns ${rule}${tail}.`;
    }
    out.return_by = dec.deadline;
    return out;
  }
  if (dec.claim) {
    const c = dec.claim;
    const cw = `${Math.round(c.claimed)} days`;
    out.answer = c.holds
      ? `Yes. ${poss(R)} ${kindPhrase(win)} return window is ${Math.round(win.days)} days${win.basis ? ` from ${basis}` : ""}${win.kind === "standard" ? " for most items" : ""}${tail}.`
      : `No. ${poss(R)} ${kindPhrase(win)} return window is ${Math.round(win.days)} days${win.basis ? ` from ${basis}` : ""}, not ${cw}${tail}.`;
    return out;
  }
  // Plain window question, with one extra fact when the shopper asked about holidays or a condition.
  const lead = win.kind === "standard"
    ? `${Math.round(win.days)} days. ${poss(R)} standard return window is ${Math.round(win.days)} days${win.basis ? ` from ${basis}` : ""} for most items${tail}.`
    : `${Math.round(win.days)} days. ${poss(R)} return window for ${win.kind === "tier" ? "members" : (q.itemWord ? (/[A-Z]/.test(q.itemWord.slice(1)) ? q.itemWord : q.itemWord.toLowerCase()) : kindPhrase(win))} is ${Math.round(win.days)} days${win.basis ? ` from ${basis}` : ""}${sd && !sd.unlimited ? `, against ${Math.round(sd.days)} days as standard` : sd?.unlimited ? ", while most items have no fixed limit" : ""}${tail}.`;
  let extra = "";
  const tier = !q.member && win.kind === "standard" ? policy.tiers.filter((c) => !c.extra && c.days > win.days && c.days <= 400).sort((a, b) => b.score - a.score)[0] : null;
  const tierName = tier ? tierLabel(`${tier.header || ""} ${tier.text}`) : null;
  const activeHol = policy.holidays.filter((h) => !h.yearFree && h.by >= today && !h.tags.includes("membership"))[0] ||
    policy.holidays.find((h) => !h.yearFree && !h.tags.includes("membership"));
  if (q.askHoliday && activeHol) extra = ` Holiday purchases made ${activeHol.from ? `${fmtDate(activeHol.from)}${activeHol.to ? ` to ${fmtDate(activeHol.to)}` : " or later"}` : "in the holiday season"} can be returned until ${fmtDate(activeHol.by)}.`;
  else if (q.askHoliday && policy.holidays.find((h) => h.yearFree)) {
    const h = policy.holidays.find((x) => x.yearFree);
    extra = ` Holiday purchases made ${h.from ? `${MONTH_NAME[h.from.m - 1]} ${h.from.d}${h.to ? ` to ${MONTH_NAME[h.to.m - 1]} ${h.to.d}` : " or later"}` : "in the holiday season"} can be returned until ${MONTH_NAME[h.by.m - 1]} ${h.by.d} of the following year.`;
  } else if (q.askCondition) {
    const s = bestSentence(policy, q, policy.conditions);
    if (s) extra = ` The policy says: "${s.replace(/"/g, "'").slice(0, 220)}"`;
  } else if (tier) {
    extra = tierName ? ` For ${tierName.replace(/\s+/g, " ")} the window is ${Math.round(tier.days)} days.` : ` Members get ${Math.round(tier.days)} days.`;
  }
  out.answer = lead + extra;
  return out;
}
