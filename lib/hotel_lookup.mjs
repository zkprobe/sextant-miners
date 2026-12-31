// Shared hotel helpers for the stay-rates and night-audit miners. No model calls: every step is rule-based code.
// Parts: date arithmetic and date parsing, question parsing (hotel, city, stay, rooms, currency, scope),
// extraction of data carried in the question (allotment tables, restrictions, recorded searches),
// hotel resolution to a TripAdvisor key (Wikidata P3134 first, Xotelo city list second) and Xotelo rate calls.
// Public sources only. Results are cached in memory for the life of the instance.
import { getJson, sleep } from "./core.mjs";

const WD = "https://www.wikidata.org/w/api.php";
const XO = "https://data.xotelo.com/api";
export const XOTELO_CURRENCIES = ["USD", "GBP", "EUR", "CAD", "CHF", "AUD", "JPY", "CNY", "INR", "THB", "BRL", "HKD", "RUB", "BZD"];
// TripAdvisor and Xotelo open rates roughly this far ahead; later dates come back with no channels.
export const HORIZON_DAYS = 330;

export function questionText(p = {}) {
  return String(p.question || p.query || p.prompt || p.q || p.text || "").trim();
}

// ---------- cache and concurrency ----------
const CACHE = new Map();
function cached(key, ttlMs, fn) {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = Promise.resolve().then(fn);
  CACHE.set(key, { t: Date.now(), v });
  v.catch(() => CACHE.delete(key));
  if (CACHE.size > 3000) CACHE.delete(CACHE.keys().next().value);
  return v;
}

// A small gate so one instance never has more than a few Xotelo calls in flight.
let active = 0;
const waiting = [];
async function gate(fn, max = 5) {
  while (active >= max) await new Promise((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
  }
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await Promise.resolve().then(() => fn(items[k], k)).catch(() => null);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------- numbers ----------
const NUM_WORDS = { a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30 };
const NUMW = "(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty)";
export function toInt(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : null;
  const s = String(v ?? "").trim().toLowerCase();
  if (NUM_WORDS[s] != null) return NUM_WORDS[s];
  const m = /-?\d+/.exec(s);
  return m ? parseInt(m[0], 10) : null;
}
export function toNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = String(v ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}
export function money(n) {
  return n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
}
export const fmtMoney = (n, cur) => (n == null ? "unknown" : `${cur || ""} ${Number.isInteger(money(n)) ? money(n) : money(n).toFixed(2)}`.trim());

// ---------- dates ----------
export const todayIso = () => new Date().toISOString().slice(0, 10);
export function isoDate(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || "").trim());
  if (!m) return null;
  return ymd(+m[1], +m[2], +m[3]);
}
function ymd(y, mo, d) {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const weekdayOf = (iso) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
export const stayDates = (checkIn, nights) => Array.from({ length: nights }, (_, i) => addDays(checkIn, i));
export function weekdayIndex(word) {
  const w = String(word || "").toLowerCase().slice(0, 3);
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(w);
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const MON_NC = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)";
const WDP = "(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?\\.?,?\\s+(?:the\\s+)?)?";
const ORD = "(?:st|nd|rd|th)?";
const YR = "(20\\d{2})";
const RSEP = "\\s*(?:-|\\u2013|\\u2014|to|through|thru|until|till)\\s*";
const NOT_UNIT = "(?!\\s*(?:nights?|rooms?|adults?|guests?|people|persons|pax|units?|keys?|%))";
const DATE_PATTERNS = [
  { kind: "range_md", re: new RegExp(`\\b${WDP}${MON}\\s+(\\d{1,2})${ORD}${RSEP}(\\d{1,2})${ORD}\\b(?!\\s*${MON_NC})${NOT_UNIT}(?:,?\\s+${YR})?`, "gi") },
  { kind: "range_dm", re: new RegExp(`\\b(\\d{1,2})${ORD}${RSEP}(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}(?:,?\\s+${YR})?\\b`, "gi") },
  { kind: "iso", re: /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g },
  { kind: "dmy", re: new RegExp(`\\b${WDP}(\\d{1,2})${ORD}(?:\\s+of)?[\\s-]+${MON}(?:,?[\\s-]+${YR})?\\b`, "gi") },
  { kind: "mdy", re: new RegExp(`\\b${WDP}${MON}\\s+(\\d{1,2})${ORD}(?!\\d)\\b${NOT_UNIT}(?:,?\\s+${YR})?`, "gi") },
  { kind: "num", re: /\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/g },
];

// Find every calendar date in the text. Returns [{ start, end, iso, iso2 (for ranges), year_given, kind, text }] by position.
// A date without a year takes the year of the nearest date in the same text that has one, then opts.yearAt(position)
// (the nearest dated mention in the whole question), then opts.yearHint, otherwise its next occurrence after ref.
// When no year is known anywhere, a weekday written next to the date ("Fri 7 Jun") picks the year.
export function findDates(text, ref = todayIso(), opts = {}) {
  const s = String(text || "");
  const taken = [];
  const raw = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  for (const { kind, re } of DATE_PATTERNS) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(s));) {
      const a = m.index, b = m.index + m[0].length;
      if (!free(a, b)) continue;
      let y = null, mo, d, d2 = null;
      if (kind === "range_md") { mo = MONTHS[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; d2 = +m[3]; y = m[4] ? +m[4] : null; }
      else if (kind === "range_dm") { d = +m[1]; d2 = +m[2]; mo = MONTHS[m[3].slice(0, 3).toLowerCase()]; y = m[4] ? +m[4] : null; }
      else if (kind === "iso") { y = +m[1]; mo = +m[2]; d = +m[3]; }
      else if (kind === "dmy") { d = +m[1]; mo = MONTHS[m[2].slice(0, 3).toLowerCase()]; y = m[3] ? +m[3] : null; }
      else if (kind === "mdy") { mo = MONTHS[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = m[3] ? +m[3] : null; }
      else if (kind === "num") {
        const p = +m[1], q = +m[2];
        y = +m[3];
        if (p > 12) { d = p; mo = q; } else if (q > 12) { mo = p; d = q; } else { mo = p; d = q; }
      }
      if (!mo || !d || d > 31 || (d2 != null && (d2 > 31 || d2 <= d))) continue;
      // "may" is also a verb: only accept it with a day number right next to it.
      if (/^may$/i.test((m[0].match(/[a-z]+/gi) || []).find((w) => MONTHS[w.slice(0, 3).toLowerCase()]) || "") && !/\d/.test(m[0])) continue;
      taken.push([a, b]);
      raw.push({ start: a, end: b, kind, y, mo, d, d2, text: m[0] });
    }
  }
  raw.sort((p, q) => p.start - q.start);
  const given = raw.filter((r) => r.y);
  const out = [];
  for (const r of raw) {
    let y = r.y;
    if (!y) {
      const near = given.length ? given.reduce((best, g) => (Math.abs(g.start - r.start) < Math.abs(best.start - r.start) ? g : best)) : null;
      const docYear = opts.yearAt ? opts.yearAt(r.start) : null;
      if (near) y = near.y;
      else if (docYear) y = docYear;
      else if (opts.yearHint) y = opts.yearHint;
      else {
        y = +ref.slice(0, 4);
        const cand = ymd(y, r.mo, r.d);
        if (cand && cand < ref) y += 1;
        const wd = /^\s*(mon|tue|wed|thu|fri|sat|sun)/i.exec(r.text);
        if (wd) {
          const want = weekdayIndex(wd[1]);
          for (const dy of [0, 1, -1, 2, -2, 3, -3]) {
            const c = ymd(y + dy, r.mo, r.d);
            if (c && new Date(`${c}T00:00:00Z`).getUTCDay() === want) { y += dy; break; }
          }
        }
      }
    }
    const iso = ymd(y, r.mo, r.d);
    if (!iso) continue;
    let iso2 = null;
    if (r.d2 != null) iso2 = ymd(y, r.mo, r.d2);
    out.push({ start: r.start, end: r.end, iso, iso2, year_given: !!r.y, kind: r.kind, text: r.text });
  }
  // A second date before the first one without its own year belongs to the next year (Dec 30 to Jan 2).
  for (let i = 1; i < out.length; i++) {
    if (!out[i].year_given && out[i].iso < out[i - 1].iso && daysBetween(out[i].iso, out[i - 1].iso) > 180) out[i].iso = addDays(out[i].iso, 365);
  }
  return out;
}

function relativeDate(text, ref = todayIso()) {
  const s = String(text || "").toLowerCase();
  if (/\btonight\b|\btoday\b/.test(s)) return { iso: ref, how: "today" };
  if (/\btomorrow\b/.test(s)) return { iso: addDays(ref, 1), how: "tomorrow" };
  let m = /\bin\s+(\d{1,3}|one|two|three|four|five|six|seven|ten)\s+(days?|weeks?)\b/.exec(s);
  if (m) return { iso: addDays(ref, toInt(m[1]) * (/week/.test(m[2]) ? 7 : 1)), how: m[0] };
  m = /\b(next|this|coming)\s+(weekend|mon|tues|wednes|thurs|fri|satur|sun)(?:day)?\b/.exec(s);
  if (m) {
    const target = m[2] === "weekend" ? 5 : weekdayIndex(m[2]);
    const now = new Date(`${ref}T00:00:00Z`).getUTCDay();
    let delta = (target - now + 7) % 7;
    if (m[1] === "next" && delta === 0) delta = 7;
    return { iso: addDays(ref, delta), how: m[0], weekend: m[2] === "weekend" };
  }
  return null;
}

// The weekday stay named in the asking words: "Friday and Saturday night", "Friday to Sunday", "on Saturday".
// Returns { iso, nights } for the next such weekday after ref, or null.
const WD_WORD = "(mon|tues|wednes|thurs|fri|satur|sun)(?:day)?";
export function weekdayStay(text, ref = todayIso()) {
  const s = String(text || "").toLowerCase();
  const next = (w) => {
    const now = new Date(`${ref}T00:00:00Z`).getUTCDay();
    const delta = (weekdayIndex(w) - now + 7) % 7;
    return addDays(ref, delta === 0 ? 7 : delta);
  };
  let m = new RegExp(`\\b${WD_WORD}(?:\\s+nights?)?\\s+(and|&|to|through|thru|until|till|-)\\s+${WD_WORD}(\\s+nights?)?\\b`).exec(s);
  if (m) {
    const a = weekdayIndex(m[1]), b = weekdayIndex(m[3]);
    const span = ((b - a + 7) % 7) || 7;
    const inclusive = /and|&/.test(m[2]) || !!m[4];
    return { iso: next(m[1]), wd: WEEKDAYS[a], nights: inclusive ? span + 1 : span, how: m[0] };
  }
  m = new RegExp(`\\b(?:on|for|this|coming|check(?:ing)?[\\s-]?in(?:\\s+on)?|arriv\\w*(?:\\s+on)?|stay(?:ing)?(?:\\s+on)?|book(?:ing)?(?:\\s+for)?|night of|available)?\\s*(?:a\\s+|the\\s+)?${WD_WORD}(?!s)(\\s+night)?\\b`).exec(s);
  if (m) return { iso: next(m[1]), wd: WEEKDAYS[weekdayIndex(m[1])], nights: m[2] ? 1 : null, how: m[0].trim() };
  return null;
}

// ---------- question normalisation ----------
// Clock times are dropped ("2025-03-14 15:00", "2027-02-01T15:00Z", "at 3 pm", "18:40 CET"): they never change a
// stay date and their digits would read as room counts. Day lists and bare ordinals get their month
// ("the 14th, 15th and 16th of August" -> "14 August, 15 August and 16 August"; "the night of the 14th" takes the
// month written nearby). A dash inside a name becomes a hyphen ("Hotel Acadia \u2013 Astotel" -> "Hotel Acadia - Astotel").
const TZ = "(?:z|utc|gmt|cet|cest|est|edt|cst|cdt|mst|mdt|pst|pdt|bst|ist|jst|kst|sgt|hkt|aest|aedt|awst|nzst|nzdt|wib|ict|gst|eet|eest|wet|msk|hst)";
const TIME_RES = [
  /(?<=\d)T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g,
  new RegExp(String.raw`(?:\bat\s+|@\s*)?\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:am|pm|a\.m\.|p\.m\.))?(?:\s*\(?${TZ}(?:\s*[+-]\s*\d{1,2}(?::?\d{2})?)?\)?)?(?!\w|:\d)`, "gi"),
  new RegExp(String.raw`(?:\bat\s+)?\b(?:1[0-2]|0?[1-9])\s*(?:am|pm|a\.m\.|p\.m\.)(?![a-z])(?:\s*\(?${TZ}\)?(?![a-z]))?`, "gi"),
  /\b(?:[01]?\d|2[0-3])h[0-5]\d\b/gi,
];
const MONX = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (w) => MONTH_FULL[MONTHS[String(w).slice(0, 3).toLowerCase()] - 1];
// A bare ordinal is a day only when a list word, a verb, a preposition or punctuation follows it ("the 14th is sold
// out", "the night of the 14th?"), never before a noun ("the 13th attendee", "the 2nd night").
const ORD_WORDS_AFTER = String.raw`(?=\s*(?:$|[,.;:?!)\]&(]|-\s|(?:and|or|to|through|thru|until|till|is|are|was|were|has|had|have|shows?|showed|open|sold|available|closed|full|booked|at|for|with|in|on|from|only|onwards)\b))`;
export function normalizeQuestion(text, { ref = todayIso(), checkIn = null } = {}) {
  let s = String(text || "");
  s = s.replace(/(?<=\p{L})\s*[\u2013\u2014]\s*(?=\p{L})/gu, " - ");
  // Times are cut out without touching indentation or column spacing elsewhere.
  for (const re of TIME_RES) s = s.replace(re, "\u0000");
  s = s.replace(/[ \t]*\u0000(?:[ \t]*\u0000)*[ \t]*(?=[,.;:)\n]|$)/g, "").replace(/[ \t]*\u0000(?:[ \t]*\u0000)*[ \t]*/g, " ").replace(/,(?:[ \t]*,)+/g, ",");
  // "3, 4 and 6 June", "the 14th, 15th and 16th of August 2027".
  const LIST_DM = new RegExp(String.raw`(?<![\w$\u20ac\u00a3\u00a5\u20b9.,:/-])(?<![-:=|]\s{1,2})(?:the\s+)?((?:\d{1,2}(?:st|nd|rd|th)?(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+))+\d{1,2}(?:st|nd|rd|th)?)\s+(?:of\s+)?(${MONX})\.?(,?\s+20\d{2})?\b`, "gi");
  s = s.replace(LIST_DM, (all, list, mon, yr = "") => {
    const days = list.match(/\d{1,2}/g).map(Number);
    if (days.some((d) => d < 1 || d > 31) || (/^may$/i.test(mon) && mon !== "May")) return all;
    const seps = list.split(/\d{1,2}(?:st|nd|rd|th)?/).slice(1, -1);
    return days.map((d, k) => `${d} ${monthName(mon)}${k === days.length - 1 ? yr : ""}${seps[k] ?? ""}`).join("");
  });
  // "June 3, 4 and 6" and "Mar 12 and 13".
  const LIST_MD = new RegExp(String.raw`\b(${MONX})\.?\s+(\d{1,2})(?:st|nd|rd|th)?((?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)\d{1,2}(?:st|nd|rd|th)?(?![\d:]))+(?!\s*(?:nights?|rooms?|adults?|guests?|people|persons|%|[ap]\.?m\b))`, "gi");
  s = s.replace(LIST_MD, (all, mon) => {
    if (/^may$/i.test(mon) && mon !== "May") return all;
    const nums = all.slice(mon.length).match(/\d{1,2}(?:st|nd|rd|th)?/g);
    const seps = all.slice(mon.length).split(/\d{1,2}(?:st|nd|rd|th)?/).slice(1, -1);
    return nums.map((n, k) => `${monthName(mon)} ${n.replace(/\D+$/, "")}${seps[k] ?? ""}`).join("");
  });
  // Bare ordinals take the month mentioned nearest to them, the month of the check-in parameter, or the next such day.
  const BARE = new RegExp(String.raw`(?<!${MONX}\.?\s{1,2})(?<!\ban?\s)(?<![\w.$\u20ac\u00a3\u00a5\u20b9/-])(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?${MONX}\b)${ORD_WORDS_AFTER}`, "gi");
  if (BARE.test(s)) {
    BARE.lastIndex = 0;
    const mentions = [...s.matchAll(new RegExp(String.raw`\b(${MONX})\.?(?:\s+(20\d{2}))?\b`, "gi"))]
      .filter((m) => !(/^may$/i.test(m[1]) && m[1] !== "May" && !m[2]))
      .map((m) => ({ at: m.index, mon: MONTHS[m[1].slice(0, 3).toLowerCase()], year: m[2] ? +m[2] : null }));
    s = s.replace(BARE, (all, dd, at) => {
      const d = +dd;
      if (d < 1 || d > 31) return all;
      const before = mentions.filter((m) => m.at < at).pop();
      const after = mentions.find((m) => m.at > at);
      const near = before || after;
      let mon, year = null;
      if (near) { mon = near.mon; year = near.year; }
      else if (checkIn && +checkIn.slice(8, 10) === d) { mon = +checkIn.slice(5, 7); year = +checkIn.slice(0, 4); }
      else {
        const [ry, rm, rd] = ref.split("-").map(Number);
        mon = d >= rd ? rm : rm === 12 ? 1 : rm + 1;
        year = d >= rd ? ry : rm === 12 ? ry + 1 : ry;
      }
      return `${d} ${MONTH_FULL[mon - 1]}${year ? ` ${year}` : ""}`;
    });
  }
  return s;
}
// Answer text never carries an en or em dash: ranges read "8 to 10" and other dashes become hyphens.
export function cleanText(s) {
  return String(s || "").replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, "$1 to $2").replace(/\s*[\u2013\u2014]\s*/g, " - ");
}

// ---------- currency ----------
const CUR_WORDS = { "$": "USD", "us$": "USD", usd: "USD", dollar: "USD", dollars: "USD", "£": "GBP", gbp: "GBP", pound: "GBP", pounds: "GBP", sterling: "GBP", "€": "EUR", eur: "EUR", euro: "EUR", euros: "EUR", "¥": "JPY", yen: "JPY", jpy: "JPY", "₹": "INR", inr: "INR", rupee: "INR", rupees: "INR", chf: "CHF", francs: "CHF", cad: "CAD", aud: "AUD", cny: "CNY", rmb: "CNY", yuan: "CNY", thb: "THB", baht: "THB", brl: "BRL", reais: "BRL", hkd: "HKD", rub: "RUB", roubles: "RUB", rubles: "RUB", sgd: "SGD", "s$": "SGD", aed: "AED", dirham: "AED", dirhams: "AED", myr: "MYR", idr: "IDR", krw: "KRW", nzd: "NZD", mxn: "MXN", zar: "ZAR", sek: "SEK", nok: "NOK", dkk: "DKK", try: "TRY" };
export function normCurrency(c) {
  const s = String(c || "").trim();
  if (!s) return null;
  if (CUR_WORDS[s.toLowerCase()]) return CUR_WORDS[s.toLowerCase()];
  return /^[A-Z]{3}$/.test(s) ? s : null;
}
export const xoteloCurrency = (c) => (XOTELO_CURRENCIES.includes(normCurrency(c)) ? normCurrency(c) : "USD");
const CUR_CODE = "(?:usd|eur|gbp|sgd|jpy|inr|chf|cad|aud|cny|rmb|thb|brl|hkd|rub|aed|myr|idr|krw|nzd|mxn|zar|sek|nok|dkk)";
const CUR_SYM = "(?:us\\$|s\\$|\\$|€|£|¥|₹)";
const AMOUNT = "(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)";
const MONEY_RE = new RegExp(`(?:(${CUR_SYM}|\\b${CUR_CODE})\\s?${AMOUNT}|${AMOUNT}\\s?(${CUR_SYM}|${CUR_CODE}\\b|euros?\\b|dollars?\\b|pounds?\\b))`, "gi");
// Every money amount in a piece of text: [{ amount, currency, index }].
export function moneyIn(text) {
  const out = [];
  MONEY_RE.lastIndex = 0;
  for (let m; (m = MONEY_RE.exec(String(text || "")));) {
    const cur = normCurrency(m[1] || m[4]);
    const amount = toNum(m[2] || m[3]);
    if (amount != null) out.push({ amount, currency: cur, index: m.index, end: m.index + m[0].length });
  }
  return out;
}
function requestedCurrency(text) {
  const m = new RegExp(`\\b(?:in|into|as|using|convert(?:ed)? to)\\s+(${CUR_CODE}|euros?|dollars?|us dollars|pounds?(?: sterling)?|sterling|yen|rupees?|swiss francs|baht|yuan)\\b`, "i").exec(text);
  if (m) return normCurrency(m[1].replace(/^us /i, "").replace(/ sterling$/i, "").replace(/^swiss /i, ""));
  return null;
}

// ---------- text matching ----------
const STOP = new Set(["the", "hotel", "hotels", "hotel's", "and", "by", "a", "an", "of", "at", "in", "on", "de", "la", "le", "les", "du", "des", "del", "di", "el", "il", "das", "der", "die", "y", "e", "et", "und", "managed", "collection", "member", "s"]);
const WEAK = new Set(["resort", "resorts", "spa", "suites", "suite", "inn", "residences", "residence", "apartments", "apartment", "hostel", "lodge", "boutique", "grand", "city", "centre", "center", "downtown", "airport", "international", "luxury", "plaza", "palace", "house", "tower", "towers", "park"]);
export function normText(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['\u2019`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function tokens(s, drop = new Set()) {
  return normText(s).split(" ").filter((t) => t && !STOP.has(t) && !drop.has(t));
}
function lev1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
// Similarity of a query hotel name and a candidate name, 0 to 1. City words are ignored on both sides.
export function nameScore(query, candidate, cityWords = []) {
  const drop = new Set(cityWords.flatMap((c) => tokens(c)));
  let q = tokens(query, drop);
  let c = tokens(candidate, drop);
  if (!q.length) q = tokens(query);
  if (!c.length) c = tokens(candidate);
  if (!q.length || !c.length) return 0;
  const jq = q.join(""), jc = c.join("");
  if (jq === jc) return 1;
  const w = (t) => (WEAK.has(t) ? 0.35 : 1);
  const hit = (t, arr, joined) => arr.some((u) => lev1(t, u) || (t.length >= 6 && u.length >= 6 && (t.startsWith(u) || u.startsWith(t)))) || (t.length >= 5 && joined.includes(t));
  let qw = 0, qh = 0, cw = 0, ch = 0;
  for (const t of q) { qw += w(t); if (hit(t, c, jc)) qh += w(t); }
  for (const t of c) { cw += w(t); if (hit(t, q, jq)) ch += w(t); }
  return Math.round((0.6 * (qh / qw) + 0.4 * (ch / cw)) * 1000) / 1000;
}

// ---------- question parsing ----------
const CITIES = ["Singapore", "London", "Paris", "New York", "New York City", "NYC", "Tokyo", "Kyoto", "Osaka", "Dubai", "Abu Dhabi", "Doha", "Hong Kong", "Macau", "Bangkok", "Phuket", "Bali", "Jakarta", "Kuala Lumpur", "Manila", "Seoul", "Busan", "Taipei", "Shanghai", "Beijing", "Shenzhen", "Guangzhou", "Mumbai", "Delhi", "New Delhi", "Bangalore", "Bengaluru", "Goa", "Jaipur", "Chennai", "Hyderabad", "Kolkata", "Sydney", "Melbourne", "Brisbane", "Perth", "Auckland", "Los Angeles", "San Francisco", "Las Vegas", "Chicago", "Miami", "Orlando", "Boston", "Washington", "Seattle", "San Diego", "Honolulu", "New Orleans", "Austin", "Dallas", "Houston", "Atlanta", "Denver", "Nashville", "Toronto", "Vancouver", "Montreal", "Mexico City", "Cancun", "Rio de Janeiro", "Sao Paulo", "São Paulo", "Buenos Aires", "Lima", "Bogota", "Santiago", "Rome", "Milan", "Venice", "Florence", "Naples", "Madrid", "Barcelona", "Seville", "Lisbon", "Porto", "Berlin", "Munich", "Frankfurt", "Hamburg", "Vienna", "Zurich", "Geneva", "Amsterdam", "Brussels", "Prague", "Budapest", "Warsaw", "Krakow", "Copenhagen", "Stockholm", "Oslo", "Helsinki", "Dublin", "Edinburgh", "Manchester", "Athens", "Istanbul", "Nice", "Cannes", "Monaco", "Monte Carlo", "Marrakech", "Cairo", "Cape Town", "Johannesburg", "Nairobi", "Tel Aviv", "Jerusalem", "Riyadh", "Jeddah", "Muscat", "Maldives", "Male", "Hanoi", "Ho Chi Minh City", "Da Nang", "Siem Reap", "Colombo", "Kathmandu", "Reykjavik", "Lyon", "Marseille", "Bordeaux", "Salzburg", "Dubrovnik", "Santorini", "Mykonos", "Sapporo", "Okinawa", "Langkawi", "Penang", "Chiang Mai", "Pattaya", "Sentosa", "Cebu", "Boracay", "Moscow", "St Petersburg", "Saint Petersburg", "Lagos", "Accra", "Casablanca", "Tunis", "Havana", "Punta Cana", "Nassau", "Philadelphia", "Phoenix", "Scottsdale", "Napa", "Aspen", "Lake Tahoe", "Macao", "Zermatt", "St. Moritz", "Interlaken", "Lucerne", "Bruges", "Antwerp", "Rotterdam", "The Hague", "Glasgow", "Bath", "Oxford", "Cambridge", "York", "Liverpool", "Birmingham", "Brighton"];
const CITY_SET = new Map(CITIES.map((c) => [normText(c), c]));
const BRANDS = /\b(hilton|hyatt|marriott|sheraton|westin|ritz|carlton|four seasons|intercontinental|novotel|ibis|mandarin oriental|shangri[- ]?la|sofitel|raffles|fairmont|peninsula|savoy|radisson|holiday inn|crowne plaza|kempinski|aman|rosewood|st\.? regis|waldorf|astoria|conrad|andaz|kimpton|wyndham|best western|premier inn|travelodge|yotel|citizenm|motel one|moxy|aloft|hampton|courtyard|renaissance|jw|banyan tree|taj|oberoi|jumeirah|atlantis|bellagio|caesars|mgm|venetian|wynn|sands|mercure|pullman|swissotel|m[eé]ridien|meli[aá]|barcel[oó]|iberostar|riu|hard rock|m[oö]venpick|rotana|anantara|dusit|centara|okura|toyoko|langham|belmond|edition|bulgari|armani|mondrian|nobu|hoxton|generator|selina|adlon|regent|capella|lotte|shilla|ascott|citadines|accor|ihg|omni|loews|kimpton|sonesta|drury|embassy suites|doubletree|tru by|staybridge|candlewood|four points|le m[eé]ridien|gaylord|plaza|palace|grand|hostel|hôtel|hotel|resort|inn|suites|lodge|motel|ryokan|guesthouse|residences)\b/i;
const NOT_NAME = new Set(["is", "are", "was", "were", "can", "could", "does", "do", "did", "will", "would", "should", "please", "check", "checking", "what", "whats", "which", "when", "where", "who", "how", "find", "tell", "show", "give", "quote", "book", "i", "we", "my", "our", "you", "your", "yes", "no", "if", "for", "from", "to", "on", "in", "at", "or", "given", "using", "based", "according", "assume", "assuming", "suppose", "supposing", "note", "here", "this", "that", "these", "those", "there", "today", "tomorrow", "tonight", "next", "last", "also", "then", "price", "prices", "rate", "rates", "lowest", "cheapest", "total", "available", "availability", "room", "rooms", "night", "nights", "stay", "stays", "guest", "guests", "adult", "adults", "child", "children", "check-in", "check-out", "checkin", "checkout", "arrival", "arrivals", "departure", "departures", "date", "dates", "status", "allotment", "allotments", "inventory", "rule", "rules", "restriction", "restrictions", "cta", "ctd", "mlos", "los", "minlos", "maxlos", "min", "max", "minimum", "maximum", "stop-sell", "stop", "sell", "closed", "open", "sold", "out", "request", "requested", "recorded", "search", "snapshot", "result", "results", "offer", "offers", "channel", "channels", "answer", "question", "q", "usd", "eur", "gbp", "sgd", "jpy", "inr", "aud", "cad", "chf", "expedia", "agoda", "tripadvisor", "xotelo", "google", "kayak", "trivago", "priceline", "vio", "booking", "hotels.com", "booking.com", "expedia.com", "agoda.com", "trip.com", "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "wed", "thu", "fri", "sat", "sun", "bar", "n/a", "none", "per", "lead", "family", "group", "deluxe", "standard", "double", "twin", "king", "queen", "single", "superior", "classic", "junior", "suite", "it", "they", "he", "she", "a", "an", "and", "the hotel", "any", "all", "every", "each", "both", "wants", "want", "need", "needs", "hi", "hello", "dear", "thanks", "pms", "ota", "gds", "net", "tax", "taxes", "vat", "fee", "fees", "free", "cancellation", "breakfast", "verdict", "live", "currently", "now", "right", "however", "but", "after", "before", "between", "during", "only", "just", "nightly", "weekend", "week", "month", "year", "audit", "verify", "confirm", "look", "get", "list", "compare", "see", "lookup", "night-by-night", "kindly", "compute", "calculate", "determine", "decide", "evaluate", "assess", "identify", "estimate", "explain", "consider", "provide", "report", "state", "return", "output", "respond", "use", "apply", "review", "analyze", "analyse", "figure", "work", "imagine", "pretend", "let", "say", "whether", "option", "options", "choice", "choices", "case", "scenario", "context", "task", "data", "extract", "table", "below", "above", "following", "policy", "policies", "feed", "response", "reply", "message", "engine", "api", "manager", "block", "planner", "front", "desk", "website", "page", "banner", "properties", "quotes", "ok", "error", "sorry", "good", "news", "unfortunately", "true", "false", "null", "night", "pickup", "picked", "sold-out", "unavailable", "bookable", "full", "complet", "waitlist", "requires", "require", "required", "applies", "apply"]);
const GENERIC_NAME = /^(?:(?:the|this|that|our|my|your|a|an|same)\s+)*(?:(?:hotel|h\u00f4tel|hotels|resort|inn|hostel|property|lodge|motel|guest\s?house)\s*)*$/i;
const CONNECT = new Set(["de", "du", "des", "la", "le", "les", "of", "the", "and", "by", "di", "del", "della", "da", "dos", "das", "do", "am", "an", "im", "y", "et", "al", "el", "on", "&"]);
const ABBR = new Set(["st", "ste", "mt", "ft", "dr", "no"]);
// Words that make a capitalised phrase a lodging name ("Pine Ridge Cabins", "The Thornfield Arms").
const LODGING_NOUN = /\b(?:hotels?|h[oô]tel|inns?|lodges?|resorts?|motels?|hostels?|suites|cabins|cottages?|guest\s?house|guesthouse|b&b|bnb|residency|residences|arms|court|grange|manor|haven|retreat|villas?|chalets?|aparthotel|ryokan|pension|rest|house|camp|tavern|palace|plaza)\b/i;
const LODGING_HEAD = /^(?:hotel|h[oô]tel|property|inn|resort|lodge|motel|hostel|villa|cabin|house)$/i;
// Option labels and single letters are never hotel names ("B", "Option A", "(C)").
const LABEL_NAME = /^(?:(?:option|choice|answer|case|scenario|candidate)\s+)?\(?[A-Za-z]\)?$|^(?:option|choice|answer|case|scenario)\s+\w{1,2}$/i;

function capSpans(text) {
  const s = String(text || "");
  const re = /[\p{L}\p{N}][\p{L}\p{N}'\u2019&.\-]*/gu;
  const toks = [];
  for (let m; (m = re.exec(s));) {
    let w = m[0], brk = false;
    if (w.endsWith(".") && !/\.[a-z]{2,3}\.?$/i.test(w.slice(0, -1) + ".")) {
      const core = w.slice(0, -1);
      if (!ABBR.has(core.toLowerCase()) && core.length > 1) brk = true;
      w = core;
    } else if (w.endsWith(".")) { w = w.slice(0, -1); brk = true; }
    toks.push({ w, start: m.index, end: m.index + w.length, brk });
  }
  const isCap = (w) => /^[\p{Lu}]/u.test(w) || /^\p{Ll}+\p{Lu}/u.test(w) || /^(ibis|citizenm|easyhotel|hotel)$/i.test(w) || /^\d+[\p{L}]+$/u.test(w);
  const spans = [];
  let cur = [];
  const flush = () => {
    while (cur.length && (CONNECT.has(cur[cur.length - 1].w.toLowerCase()) && cur[cur.length - 1].w !== "The" || NOT_NAME.has(cur[cur.length - 1].w.toLowerCase()) && !cur[cur.length - 1].keep)) cur.pop();
    while (cur.length && (NOT_NAME.has(cur[0].w.toLowerCase()) || CONNECT.has(cur[0].w.toLowerCase()) && cur[0].w.toLowerCase() !== "the")) cur.shift();
    if (cur.length && !(cur.length === 1 && /^the$/i.test(cur[0].w))) {
      const text = s.slice(cur[0].start, cur[cur.length - 1].end);
      if (!LABEL_NAME.test(text.trim())) spans.push({ text, start: cur[0].start, end: cur[cur.length - 1].end });
    }
    cur = [];
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const prev = toks[i - 1];
    const gap = prev ? s.slice(prev.end, t.start) : "";
    const gapOk = /^[ \t]*(?:&[ \t]*)?$|^[ \t]*-[ \t]*$/.test(gap) && !(prev && prev.brk);
    if (cur.length && !gapOk) flush();
    const lw = t.w.toLowerCase();
    // A single capital letter or a number right after a lodging word is part of the name ("Hotel B", "Inn 7").
    const nextLower = toks[i + 1] && /^\p{Ll}/u.test(toks[i + 1].w) && /^[ \t]+$/.test(s.slice(t.end, toks[i + 1].start));
    const letterAfterHead = /^(?:[A-Z]|\d{1,3})$/.test(t.w) && cur.length && LODGING_HEAD.test(cur[cur.length - 1].w) && !(/^\d/.test(t.w) && nextLower);
    if (letterAfterHead) { cur.push({ ...t, keep: true }); continue; }
    if (NOT_NAME.has(lw) && !(lw === "the" && isCap(t.w))) {
      // Excluded words split names, except "The" at the start of a name.
      flush();
      continue;
    }
    if (isCap(t.w) || (cur.length && CONNECT.has(lw))) cur.push(t);
    else flush();
  }
  flush();
  // "Wren and Willow Inn": two spans joined by "and" or "&" form one name when only the second has a lodging word.
  for (let i = 0; i + 1 < spans.length; i++) {
    const a = spans[i], b = spans[i + 1];
    if (/^\s+(?:and|&)\s+$/i.test(s.slice(a.end, b.start)) && LODGING_NOUN.test(b.text) && !LODGING_NOUN.test(a.text) && !cityOf(a.text) && !/^(?:hotel|h[oô]tel|inn|resort|lodge|motel|hostel)\b/i.test(b.text)) {
      spans.splice(i, 2, { text: s.slice(a.start, b.end), start: a.start, end: b.end });
      i--;
    }
  }
  return spans;
}

function cityOf(span) {
  const n = normText(span);
  if (CITY_SET.has(n)) return CITY_SET.get(n);
  return null;
}
function cityTail(span) {
  const words = normText(span).split(" ");
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const tail = words.slice(-k).join(" ");
    if (CITY_SET.has(tail)) return CITY_SET.get(tail);
  }
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    for (let i = 1; i + k <= words.length; i++) {
      const mid = words.slice(i, i + k).join(" ");
      if (CITY_SET.has(mid)) return CITY_SET.get(mid);
    }
  }
  return null;
}

// A plausible hotel name: not a single letter or option label, not an instruction word, not a status phrase.
export function plausibleName(name) {
  const s = String(name || "").trim();
  if (!s || s.length < 2 || s.length > 90) return false;
  if (LABEL_NAME.test(s) || GENERIC_NAME.test(s)) return false;
  if (/^\d+$/.test(s) || /^(?:the\s+)?\d{1,2}(?:st|nd|rd|th)$/i.test(s) || /\d{4}-\d{2}|->|=|\/\d/.test(s)) return false;
  const words = normText(s).split(" ").filter(Boolean);
  if (!words.length || words.every((w) => NOT_NAME.has(w) || CONNECT.has(w))) return false;
  if (words.length === 1 && NOT_NAME.has(words[0])) return false;
  if (CLOSED_RE.test(s) || /^(?:available|open|bookable|yes|no|n\/a)$/i.test(s)) return false;
  CHANNEL_RE.lastIndex = 0;
  if (new RegExp(`^(?:${CHANNEL_RE.source})$`, "i").test(s)) return false;
  return true;
}
// A quoted phrase that reads as a name (mostly capitalised words, no sentence or status words).
function quotedName(q) {
  const s = q.trim();
  if (!plausibleName(s) || s.split(/\s+/).length > 8) return false;
  if (/\b(?:is|are|was|were|has|have|no|not|only|left|available|sorry|your|our|we|you|for|rooms?|nights?|dates?)\b/i.test(s) && !LODGING_NOUN.test(s)) return false;
  if (OPEN_RE.test(s) && !LODGING_NOUN.test(s)) return false;
  const caps = s.split(/\s+/).filter((w) => /^[\p{Lu}\d]/u.test(w)).length;
  return caps >= Math.ceil(s.split(/\s+/).filter((w) => !CONNECT.has(w.toLowerCase())).length / 2);
}

// Pick the hotel name and the city from the question text. hint is a name found in data carried by the question.
export function findHotelAndCity(text, paramHotel = "", { hint = null, asked = null } = {}) {
  const s = String(text || "");
  let hotel = null, city = null, how = null, topScore = 99;
  const label = /(?:^|[\n;|(,{]\s*)["']?(?:hotel(?:\s+name)?|property(?:\s+name)?|accommodation|establishment)["']?\s*[:=]\s*["']?([^\n;|?"']{2,90})/i.exec(s);
  if (label) {
    const parts = label[1].split(/,|\s+in\s+|\s+\(|\.\s/);
    const cand = parts[0].trim().replace(/[.\s]+$/, "");
    if (plausibleName(cand)) {
      hotel = cand;
      const rest = (parts[1] || "").trim().replace(/[.)\s]+$/, "");
      if (rest && rest.length < 40) city = cityOf(rest) || (/^[\p{Lu}]/u.test(rest) ? rest : null);
      how = "label";
    }
  }
  const cityLabel = /\b(?:city|location|destination)\s*[:=]\s*([^\n;|,?.]{2,40})/i.exec(s);
  if (cityLabel) city = cityLabel[1].trim();
  if (!hotel && asked && plausibleName(asked)) { hotel = asked; how = "named in the question"; topScore = 10; }
  if (!hotel && hint && plausibleName(hint)) { hotel = hint; how = "data"; }
  if (!hotel) {
    const qre = /["\u201c\u201d]([\p{Lu}][^"\u201c\u201d\n{}:]{1,80})["\u201c\u201d]/gu;
    for (let m; (m = qre.exec(s));) if (quotedName(m[1])) { hotel = m[1].trim(); how = "quoted"; break; }
  }
  const spans = capSpans(s);
  if (!city) {
    const inCity = /\b(?:in|at|near|around)\s+((?:[\p{Lu}][\p{L}'.\-]+)(?:\s+(?:de\s+|da\s+)?[\p{Lu}][\p{L}'.\-]+){0,3})/gu;
    for (let m; (m = inCity.exec(s));) {
      const c = cityOf(m[1]) || cityTail(m[1]);
      if (c) { city = c; break; }
    }
  }
  if (!city) {
    for (const sp of spans) { const c = cityOf(sp.text); if (c) { city = c; break; } }
  }
  if (!hotel) {
    const scored = spans.map((sp, i) => {
      let score = 0;
      if (cityOf(sp.text)) score -= 5;
      if (BRANDS.test(sp.text)) score += 3;
      else if (LODGING_NOUN.test(sp.text)) score += 3;
      const before = s.slice(Math.max(0, sp.start - 18), sp.start).toLowerCase();
      if (/(at|stay at|staying at|book|is|does|the|hotel|property|for|of|with|whether|if|has)\s*$/.test(before)) score += 1.5;
      if (sp.text.split(/\s+/).length >= 2) score += 1;
      if (/^(the\s+)?(hotel|resort|inn|hostel)$/i.test(sp.text.trim())) score -= 4;
      if (/\.(com|net)\b/i.test(sp.text)) score -= 5;
      score -= i * 0.15;
      return { ...sp, score };
    }).filter((x) => x.score > -1 && !GENERIC_NAME.test(x.text.trim()) && plausibleName(x.text)).sort((a, b) => b.score - a.score);
    if (scored[0]) {
      hotel = scored[0].text;
      if (!/^the\s/i.test(hotel) && /(?:^|\s)the\s+$/i.test(s.slice(Math.max(0, scored[0].start - 5), scored[0].start))) hotel = `the ${hotel}`;
      how = "name in text"; topScore = scored[0].score;
    }
  }
  if (!hotel) {
    const lc = /\b(?:the|at)\s+((?!(?:same|following|above|below|requested|selected|chosen|given|this|that|your|our|my|their|its|any|other|next|said|named)\b)(?:[a-z][a-z'\u2019-]+\s+){1,3}(?:inn|hotel|lodge|motel|hostel|resort|suites|cabins|b&b|guesthouse|guest house|arms|court|manor|retreat|villa))\b/.exec(s);
    if (lc) { hotel = lc[1]; how = "lowercase name"; topScore = 1; }
  }
  // The typed parameter is used when the question names no hotel, or names the same one. A wrong or label-like
  // parameter ("B", "Option A") never replaces a name written in the question.
  const ph = plausibleName(paramHotel) ? String(paramHotel).trim() : "";
  if (ph) {
    const inText = nameScore(ph, s) > 0 && tokens(ph).every((t) => normText(s).split(" ").some((u) => lev1(t, u)));
    const weak = how === "name in text" && topScore < 2.5 && !LODGING_NOUN.test(hotel || "") && !BRANDS.test(hotel || "");
    if (!hotel || inText || weak) { hotel = ph; how = inText ? "parameter, named in question" : "parameter"; }
  }
  if (hotel) hotel = hotel.replace(/^(?:is|are|does|can|check)\s+/i, "").replace(/[,.;:\s]+$/, "").replace(/['\u2019]s$/i, "").trim();
  if (hotel && !plausibleName(hotel)) hotel = null;
  // "Pine Ridge Cabins, Banff": a short capitalised tail after a comma is the place, not part of the name.
  const tail = hotel && /^(.+?),\s*([\p{Lu}][\p{L}.'\u2019 -]{1,30})$/u.exec(hotel);
  if (tail && plausibleName(tail[1]) && tail[2].split(/\s+/).length <= 3) { hotel = tail[1].trim(); city = city || cityOf(tail[2]) || tail[2].trim(); }
  if (!city && hotel) city = cityTail(hotel);
  return { hotel: hotel || null, city: city || null, hotel_from: how };
}

const LODGING = /\b(hotels?|h[oô]tel|resorts?|inns?|motels?|hostels?|lodges?|lodging|accommodations?|rooms?|suites?|nights?|check[\s-]?in|check[\s-]?out|allotments?|stop[\s-]?sell|guest\s?house|ryokan|b&b|bnb|overnight|vacanc(?:y|ies)|sold[\s-]?out|fully[\s-]?booked|mlos|cta|ctd|cabins?|cottages?)\b/i;
const AVAIL_WORDS = /\b(availab\w*|book\w*|reserv\w*|vacanc\w*|rates?|price|cost|stay)\b/i;
const OTHER_DOMAIN = [
  [/\b(flights?|airfares?|airlines?|plane tickets?|boarding)\b/i, "a flight"],
  [/\b(train|rail|bus) (tickets?|fares?|seats?)\b/i, "a train or bus ticket"],
  [/\b(car rental|rental car|rent(?:al)? a car|hire car|car hire)\b/i, "a car rental"],
  [/\b(restaurant|table for|dinner reservation)\b/i, "a restaurant"],
  [/\b(concert|show tickets?|event tickets?|stadium)\b/i, "an event"],
  [/\b(stock|shares?|market cap|ticker|nasdaq|nyse|earnings)\b/i, "a market price"],
  [/\b(weather|forecast|temperature)\b/i, "the weather"],
  [/\b(return policy|refund policy)\b/i, "a return policy"],
  [/\b(bitcoin|ethereum|crypto|token|swap|usdc)\b/i, "a crypto price"],
  [/\b(exchange rate|convert currency)\b/i, "an exchange rate"],
];

// Request clauses: questions and instructions. Their dates name the stay, their words are not data.
const REQ_START = /^(?:is|are|can|could|does|do|did|will|would|was|were|has|have|had|should|may|might|check|find|tell|what|which|how|when|please|compute|calculate|determine|verify|confirm|decide|evaluate|assess|identify|estimate|work out|figure out|give|list|show me|i\s+(?:want|need|would)|we\s+(?:want|need|would)|let me know|answer|report)\b/i;
const REQ_INSIDE = /\b(?:whether|want(?:s)? to know|wonder(?:ing)?|find out|let me know)\b/i;
// Sentences and clauses of a text with their offsets. A trailing question after a comma ("Given X, can a guest book Y?")
// is split off so the premise before it reads as data.
export function textPieces(text) {
  const s = String(text || "");
  const out = [];
  // A dot followed by a letter or digit stays inside the piece ("Booking.com", "$1.5", "St.Moritz").
  // Punctuation that closes a quote inside a sentence stays in it ("shows 'Last room!' with a rate of 275 USD").
  const re = /(?:[^.;!?\n]|\.(?=[^\s.;!?])|[.!?]+(?=['"\u201d\u2019][ \t]*[\p{Ll}\d(,]))+(?:[.;!?]+|(?=\n)|$)|\n/gu;
  for (let m; (m = re.exec(s));) {
    if (m[0] === "\n" || !m[0].trim()) { if (!m[0]) re.lastIndex++; continue; }
    const str = m[0], start = m.index;
    const lead = str.match(/^\s*/)[0].length;
    const body = str.slice(lead);
    const st = start + lead;
    const split = /,\s+(?=(?:can|could|is|are|will|would|does|do|should|what|which|how|may|was|were|has|have)\b[^,]*\?\s*$)/i.exec(body);
    if (split) {
      out.push({ text: body.slice(0, split.index), start: st, end: st + split.index, question: false });
      const qs = split.index + split[0].length;
      out.push({ text: body.slice(qs), start: st + qs, end: st + body.length, question: true });
    } else {
      const t = body.trim();
      // "When we looked on 1 March, Booking.com said ..." is a statement; "when" asks only with a question mark.
      out.push({ text: body, start: st, end: st + body.length, question: /\?\s*$/.test(t) || (REQ_START.test(t) && !/^when\b/i.test(t)) || REQ_INSIDE.test(t) });
    }
  }
  return out;
}

// ---------- hotels named in the question ----------
const nameKey = (n) => tokens(String(n || "").replace(LODGING_NOUN, " ")).join(" ") || normText(n);
export function sameHotel(a, b) {
  const ka = nameKey(a).split(" ").filter(Boolean), kb = nameKey(b).split(" ").filter(Boolean);
  if (!ka.length || !kb.length) return normText(a) === normText(b);
  const [x, y] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  return x.every((t) => y.some((u) => lev1(t, u)));
}
function hotelMentions(text) {
  return capSpans(text).filter((sp) => LODGING_NOUN.test(sp.text) && !GENERIC_NAME.test(sp.text.trim()) && plausibleName(sp.text) && !/^the\s+\w+$/i.test(sp.text) || /^(?:Hotel|H[oô]tel|Inn|Resort|Lodge|Motel|Hostel)\s+(?:[A-Z]|\d{1,3})$/.test(sp.text));
}

// When the question names several hotels (options, a comparison), keep only the parts about the one it asks about.
export function scopeToHotel(text, paramHotel) {
  const s = String(text || "");
  const mentions = hotelMentions(s);
  const distinct = [];
  for (const m of mentions) if (!distinct.some((d) => sameHotel(d.text, m.text))) distinct.push(m);
  if (distinct.length < 2) return { text: s, asked: distinct[0]?.text || null, others: [] };
  const pieces = textPieces(s);
  const inQuestion = distinct.filter((d) => pieces.some((p) => p.question && mentions.some((m) => sameHotel(m.text, d.text) && m.start >= p.start && m.end <= p.end)));
  let asked = null;
  if (plausibleName(paramHotel)) asked = distinct.find((d) => sameHotel(d.text, paramHotel))?.text || null;
  if (!asked && inQuestion.length === 1) asked = inQuestion[0].text;
  if (!asked) return { text: s, asked: null, others: distinct.map((d) => d.text) };
  const others = distinct.filter((d) => !sameHotel(d.text, asked)).map((d) => d.text);
  const mentionsIn = (str, off) => mentions.filter((m) => m.start >= off && m.end <= off + str.length);
  // Split each line into clauses at boundaries that start another hotel ("; Option B: Hotel Birch", ", and Hotel C").
  const lines = s.split("\n");
  let off = 0;
  const kept = lines.map((line) => {
    const lineOff = off;
    off += line.length + 1;
    if (splitCells(line)) return line;
    const cuts = [0];
    const re = /(?<=[.;!?])\s+|,\s+(?=(?:and\s+|while\s+|but\s+)?(?:option\s+\w\b|the\s+|hotel\b|h[oô]tel\b|\p{Lu}))|,\s+(?=(?:can|could|is|are|will|would|does|do|should|what|which|how|may)\b)|\s+(?:and|while|whereas|but)\s+(?=(?:option\s+\w\b|the\s+)?\p{Lu})/giu;
    for (let m; (m = re.exec(line));) cuts.push(m.index);
    cuts.push(line.length);
    const parts = [];
    for (let i = 0; i + 1 < cuts.length; i++) parts.push({ str: line.slice(cuts[i], cuts[i + 1]), at: lineOff + cuts[i] });
    return parts.filter((p) => {
      const ms = mentionsIn(p.str, p.at);
      if (!ms.length) return true;
      return ms.some((m) => sameHotel(m.text, asked)) || !ms.some((m) => others.some((o) => sameHotel(o, m.text)));
    }).map((p) => p.str).join("");
  });
  return { text: kept.join("\n"), asked, others };
}

// Parse the whole question into the stay request and any data it carries.
export function parseQuestion(question, params = {}) {
  const ref = todayIso();
  const notes = [];
  // A yearless date in the question takes the parameter's year when the month and day agree.
  const pIn = isoDate(params.check_in) || isoDate(params.checkin) || isoDate(params.date);
  const text = normalizeQuestion(question, { ref, checkIn: pIn });
  let yearHint = null;
  if (pIn) {
    const md = pIn.slice(5);
    const yl = findDates(text, ref).filter((d) => !d.year_given);
    if (yl.some((d) => d.iso.slice(5) === md)) yearHint = +pIn.slice(0, 4);
  }
  const scope = scopeToHotel(text, params.hotel);
  const scoped = scope.text;
  const data = parseCarriedData(scoped, { ref, yearHint, asked: scope.asked });
  const requestText = data.requestText;

  const other = OTHER_DOMAIN.find(([re]) => re.test(text));
  const lodging = LODGING.test(text);
  const nameText = requestText.length > 15 ? `${requestText}\n${data.headerText}` : scoped;
  const { hotel, city: city0, hotel_from } = findHotelAndCity(nameText, params.hotel, { hint: data.hotel_hint, asked: scope.others.length ? scope.asked : null });
  const city = city0 || data.city_hint || null;
  const inScope = lodging || (!other && !!hotel && AVAIL_WORDS.test(text)) || (!!params.hotel && !other && !text) || (!other && data.kind != null);
  const outOfScope = !inScope ? (other ? other[1] : "something other than a hotel stay") : null;

  // Stay dates come from the request part of the text, not from table rows. Dates that say when data was
  // recorded are not stay dates.
  const fd = (t) => findDates(t, ref, { yearHint, yearAt: data.yearAt });
  const META_AFTER = /^[\s,]*(?:\(?\s*(?:utc|gmt)\s*\)?\s*)?[,]?\s*(?:(?:a|the)\s+)?(?:(?:i|we|they|you|someone|a user|the user|the agent|the guest)\s+)?(?:recorded|snapshot|search(?:ed)?|captured|check(?:ed)?\b(?![\s-]?(?:in|out))|lookup|looked|ran|run|queried|pulled|took|did a search|performed)\b/i;
  const META_CTX = /\b(?:snapshot|screenshot|search(?:ed)?|recorded|captured|checked|queried|retrieved|pulled|taken|run|ran|page|lookup|looked up|extract(?:ed)?|export(?:ed)?)\b[^.;?!]{0,60}?\bon\s*$/i;
  const all = fd(requestText);
  const dates = all.filter((d, i) => {
    const before = requestText.slice(Math.max(0, d.start - 26), d.start);
    const after = requestText.slice(d.end, d.end + 40);
    if (META_LEAD.test(before)) return false;
    if (/\bon\s*$/i.test(before) && META_AFTER.test(after)) return false;
    if (i + 1 < all.length && META_CTX.test(requestText.slice(Math.max(0, d.start - 90), d.start))) return false;
    return true;
  });
  let checkIn = null, checkOut = null, nights = null, dateFrom = null, dateHit = null;
  // Dates in the asking clauses name the stay; other dates only when the asking clauses have none.
  const asking = textPieces(requestText).filter((p) => p.question);
  const askDates = dates.filter((d) => asking.some((p) => d.start >= p.start && d.end <= p.end + 1));
  if (askDates.length && askDates.length < dates.length) dates.splice(0, dates.length, ...askDates);
  const rel = relativeDate(requestText, ref);
  const roleOf = (d) => {
    // A weekday may sit between the label and the date ("check-in Thursday 2025-02-20").
    const before = requestText.slice(Math.max(0, d.start - 44), d.start).toLowerCase().replace(/\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?\.?,?\s*$/, "");
    if (/(check[\s_-]?out|chk[\s_-]?out|checking out|depart\w*|leav\w*|until|till|through|thru|to|out)\s*(on\s*)?(the\s*)?[:=]?\s*$/.test(before) || /(-|\u2013)\s*$/.test(before)) return "out";
    if (/(check[\s_-]?in|chk[\s_-]?in|checking in|arriv\w*|from|starting|beginning|on|for|night of|date|in|stay)\s*(on\s*)?(the\s*)?[:=]?\s*$/.test(before)) return "in";
    return null;
  };
  // A date that names when a search or record was made ("the 2026-09-09 search", "recorded on ...") is not the stay.
  const metaDate = (d) => /^\s*(?:search|snapshot|record|lookup|query|crawl|scrape|capture|reading|check\b(?!-?\s*in))/i.test(requestText.slice(d.end, d.end + 14))
    || /(?:searched|recorded|captured|observed|retrieved|logged|archived|as of|snapshot(?:\s+(?:of|on|from))?|run on|ran on|made on|taken on|pulled on|dated)\s*(?:on\s*)?(?:the\s*)?$/i.test(requestText.slice(Math.max(0, d.start - 30), d.start));
  if (dates.length > 1 && dates.some((d) => !metaDate(d))) dates.splice(0, dates.length, ...dates.filter((d) => !metaDate(d)));
  // Explicit arrival words outrank weak ones ("in", "on", "for", "date").
  const strongIn = (d) => /(?:check[\s_-]?in|chk[\s_-]?in|checking in|arriv\w*|starting|beginning|night of|stay(?:ing)?(?:\s+from)?)\s*(?:on\s*)?(?:the\s*)?[:=]?\s*$/i
    .test(requestText.slice(Math.max(0, d.start - 44), d.start).replace(/\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?\.?,?\s*$/i, ""));
  const range = dates.find((d) => d.iso2);
  if (range) { checkIn = range.iso; checkOut = range.iso2; dateFrom = "range"; dateHit = range; }
  for (let i = 0; !checkIn && i + 1 < dates.length; i++) {
    const between = requestText.slice(dates[i].end, dates[i + 1].start);
    if (/^\s*(?:-|\u2013|\u2014|\/|to|through|thru|until|till|and|>|=>|->)\s*$/i.test(between) && dates[i + 1].iso > dates[i].iso) {
      checkIn = dates[i].iso; checkOut = dates[i + 1].iso; dateFrom = "range"; dateHit = dates[i];
      // "the nights of 14 and 15 March" names both nights, so the stay ends the morning after the second.
      if (/^\s*(?:and|&)\s*$/i.test(between) && /\bnights?\s+of\s+(?:the\s+)?$/i.test(requestText.slice(Math.max(0, dates[i].start - 16), dates[i].start))) checkOut = addDays(dates[i + 1].iso, 1);
    }
  }
  const ins = dates.filter((d) => !d.iso2 && roleOf(d) === "in").sort((a, b) => (strongIn(b) ? 1 : 0) - (strongIn(a) ? 1 : 0));
  const outs = dates.filter((d) => !d.iso2 && roleOf(d) === "out");
  if (!checkIn && ins.length) { checkIn = ins[0].iso; dateFrom = "check-in date"; dateHit = ins[0]; }
  if (!checkOut && outs.length) { checkOut = outs.find((d) => !checkIn || d.iso > checkIn)?.iso || null; }
  const singles = dates.filter((d) => !d.iso2);
  if (!checkIn && singles.length) { checkIn = singles[0].iso; dateFrom = "first date"; dateHit = singles[0]; }
  const statedNights = new RegExp(`(?<![\\d/.:-])\\b${NUMW}[ \\t-]*(?:consecutive\\s+)?nights?\\b`, "i").test(requestText) || /\b(?:nights|number of nights|length of stay)\s*[:=]\s*\d/i.test(requestText) || /\bfor\s+(?:a|one|1)\s+night\b|\bthe night of\b|\bweek(?:end)?\b/i.test(requestText);
  if (checkIn && !checkOut && !statedNights && singles.length >= 2 && !ins.includes(singles[1]) && singles[1].iso > checkIn && daysBetween(checkIn, singles[1].iso) <= 60) checkOut = singles[1].iso;
  if (!checkIn) {
    const hol = /\b(christmas eve|christmas day|christmas|boxing day|new year'?s eve|new year'?s day|valentine'?s day|halloween|independence day|fourth of july)\b(?:,?\s+(20\d{2}))?/i.exec(requestText);
    if (hol) {
      const md = { "christmas eve": [12, 24], "christmas day": [12, 25], christmas: [12, 25], "boxing day": [12, 26], "new years eve": [12, 31], "new years day": [1, 1], "valentines day": [2, 14], halloween: [10, 31], "independence day": [7, 4], "fourth of july": [7, 4] }[hol[1].toLowerCase().replace(/'/g, "")];
      let y = hol[2] ? +hol[2] : +ref.slice(0, 4);
      if (!hol[2] && ymd(y, md[0], md[1]) < ref) y += 1;
      checkIn = ymd(y, md[0], md[1]);
      dateFrom = hol[1];
    }
  }
  // Stay dates written inside carried data (a JSON or YAML stay, a stay table row).
  if (!checkIn && data.stay?.check_in) {
    checkIn = data.stay.check_in; dateFrom = "data";
    if (data.stay.check_out && data.stay.check_out > checkIn) checkOut = data.stay.check_out;
    if (data.stay.nights) nights = data.stay.nights;
  }
  if (!checkIn && rel) { checkIn = rel.iso; dateFrom = rel.how; if (rel.weekend) nights = 2; }
  // A weekday stay in the asking words ("Can I stay Friday and Saturday night?") when no date or parameter names it:
  // the first table date on that weekday, otherwise the next such weekday.
  let wdStay = null;
  if (!checkIn && !pIn) {
    wdStay = weekdayStay(asking.map((p) => p.text).join(" \n "), ref);
    // "We tried to book the inn for Friday and Saturday night." names the stay outside a question.
    if (!wdStay) {
      const m = new RegExp(`\\b(?:book|booking|stay|staying|reserve|reserving|for)\\s+(?:it\\s+|a room\\s+|rooms\\s+)?(?:on\\s+|for\\s+)?${WD_WORD}(?:\\s+nights?)?\\s+(?:and|&|to|through)\\s+${WD_WORD}(?:\\s+nights?)?\\b`, "i").exec(requestText);
      if (m) wdStay = weekdayStay(m[0].replace(/^\S+\s+/, ""), ref);
    }
    if (wdStay) {
      checkIn = data.rows.find((r) => weekdayOf(r.date) === wdStay.wd)?.date || wdStay.iso;
      dateFrom = "weekday";
    }
  }

  // A labelled stay length wins over other mentions ("Nights: 2"). Numbers that belong to dates are skipped.
  const nl = /\b(?:nights|number of nights|length of stay|stay length|los)\s*[:=]\s*(\d{1,2})\b/i.exec(requestText);
  if (nl) nights = toInt(nl[1]);
  // Stay length: the asking clauses first, then the rest of the request text.
  const nightRe = new RegExp(`(?<![\\d/.:-])\\b${NUMW}[ \\t-]*(?:consecutive\\s+)?nights?\\b`, "gi");
  const askText = asking.map((p) => p.text).join(" \n ");
  for (const src of nl ? [] : [askText, requestText]) {
    nightRe.lastIndex = 0;
    for (let m; !nights && (m = nightRe.exec(src));) {
      const before = src.slice(Math.max(0, m.index - 30), m.index).toLowerCase();
      const after = src.slice(m.index + m[0].length, m.index + m[0].length + 20).toLowerCase();
      if (/(min(imum)?|mlos|max(imum)?|at least|at most|\blos|no more than|up to)\W*(\w+\W+){0,2}$/.test(before)) continue;
      if (/\b(?:min(?:imum)?|max(?:imum)?)\s+(?:length\s+of\s+)?stay\b[^.;\d]{0,40}$/.test(src.slice(Math.max(0, m.index - 70), m.index).toLowerCase())) continue;
      if (/^\s*(min|minimum|max|maximum|stay (?:requirement|minimum|rule))/.test(after)) continue;
      if (/(per|a|each|\/)\s*$/.test(before) && /^(a|one)$/i.test(m[1])) continue;
      nights = toInt(m[1]);
    }
    if (nights) break;
  }
  if (!nights && wdStay?.nights) nights = wdStay.nights;
  if (!nights) {
    if (/\bfor\s+(?:a|one|1)\s+night\b|\bovernight\b|\bthe night of\b|\btonight\b|\bthat night\b|\bone night\b/i.test(requestText)) nights = 1;
    else if (/\b(?:a|one|1)\s+week\b/i.test(requestText)) nights = 7;
    else if (/\b(?:two|2)\s+weeks\b/i.test(requestText)) nights = 14;
    else if (/\bweekend\b/i.test(requestText) && !nights) nights = 2;
  }
  if (checkIn && checkOut && daysBetween(checkIn, checkOut) > 0) {
    const span = daysBetween(checkIn, checkOut);
    if (!nights) nights = span;
    else if (nights !== span) { notes.push(`the question gives ${nights} nights and dates ${checkIn} to ${checkOut}; the dates were used`); nights = span; }
  }
  const pNights = toInt(params.nights);
  if (!checkIn && pIn) { checkIn = pIn; dateFrom = "parameter"; }
  if (!nights && pNights && pNights > 0) nights = pNights;
  if (!checkIn && data.rows.length) { checkIn = data.rows[0].date; dateFrom = "first row of the table"; notes.push("no stay date was given, so the first date in the table was used"); }
  if (!checkIn && data.row_hint) { checkIn = data.row_hint; dateFrom = "first row of the table"; }
  if (!checkIn) { checkIn = addDays(ref, 1); dateFrom = "default"; notes.push("no check-in date was given, so tomorrow was used"); }
  if (!nights || nights < 1) { nights = 1; if (dateFrom !== "range") notes.push("no stay length was given, so one night was used"); }
  nights = Math.min(nights, 60);
  checkOut = addDays(checkIn, nights);

  // Rooms requested: only a number with a request word ("needs 3 more rooms", "for 2 rooms"), never rooms on sale.
  let rooms = 1;
  const rq = new RegExp(`\\b(?:needs?|needed|wants?|for|book|booking|reserve|request(?:ing|ed|s)?|requires?|required|looking for|block of|group of|asks? for|add|get|secure|take)\\s+(?:(?:a|an|the)\\s+)?(?:total of\\s+)?${NUMW}\\s+(?:more\\s+|additional\\s+|extra\\s+|separate\\s+)?(?:(?:double|twin|single|king|queen|standard|deluxe|superior|family|connecting|separate|adjoining)\\s+)?rooms?\\b`, "i").exec(requestText)
    || new RegExp(`\\b${NUMW}\\s+rooms?\\s+(?:needed|required|requested|wanted)\\b`, "i").exec(requestText)
    || new RegExp(`\\b${NUMW}\\s+(?:more|additional|extra)\\s+rooms?\\b`, "i").exec(requestText)
    || /\brooms?\s+(?:needed|required|requested)\s*[:=]\s*(\d{1,2})\b/i.exec(requestText)
    || new RegExp(`\\b${NUMW}[\\s-]rooms?\\s+(?:booking|reservation|request|block|stay)\\b`, "i").exec(requestText)
    || new RegExp(`\\b(?:host|accommodate|house|put|fit|place|sleep)\\b[^.?!]{0,40}?\\b(?:in|into|across)\\s+${NUMW}\\s+(?:separate\\s+)?rooms?\\b`, "i").exec(requestText);
  if (rq) rooms = Math.max(1, Math.min(50, toInt(rq[1]) || 1));
  const ad = new RegExp(`\\b${NUMW}\\s+(?:adults?|guests?|people|persons|pax|travell?ers)\\b`, "i").exec(requestText);
  const adults = ad ? toInt(ad[1]) : null;

  // A room type named in the question ("Is a Standard room available?").
  let roomType = null;
  for (const p of textPieces(requestText)) {
    if (!p.question) continue;
    ROOM_TYPE_RE.lastIndex = 0;
    const m = ROOM_TYPE_RE.exec(p.text);
    if (m) { roomType = m[1]; break; }
  }

  // "$110 on Friday and $135 on Saturday", "Monday available, Wednesday sold out": weekday rows for the stay nights.
  if (!data.rows.length && !data.night_rows.length && data.weekday_rows.length) {
    const byWd = new Map();
    for (const w of data.weekday_rows) byWd.set(w.wd, { ...(byWd.get(w.wd) || {}), ...w.row });
    const ds = stayDates(checkIn, nights);
    const hit = ds.filter((d) => byWd.has(weekdayOf(d)));
    if (hit.length) {
      data.rows = hit.map((d) => ({ ...byWd.get(weekdayOf(d)), date: d, src: "weekday" }));
      data.kind = "table"; data.units = []; data.offers = []; data.statements = [];
      data.grid = hit.length === ds.length && data.rows.some((r) => r.rooms != null || r.rate != null);
      data.currency = data.currency || data.rows.find((r) => r.currency)?.currency || null;
    }
  }
  // "Night 1: available at GBP 80. Night 3: sold out": numbered nights count from the check-in date.
  if (!data.rows.length && data.night_rows.length) {
    data.rows = data.night_rows.map((r) => ({ ...r.row, date: addDays(checkIn, r.n - 1), src: "numbered night" }));
    data.kind = "table"; data.grid = data.rows.some((r) => r.rooms != null || r.rate != null); data.units = []; data.offers = []; data.statements = [];
    data.currency = data.currency || data.rows.find((r) => r.currency)?.currency || null;
  }
  // A group block or allotment: the rooms left in it (size minus pickup) on every night it covers, and no rooms once
  // its release (cut-off) date has passed.
  const blk = data.block;
  if (blk && blk.left != null) {
    const ds = stayDates(checkIn, nights);
    const release = blk.release || (blk.release_days != null ? addDays(checkIn, -blk.release_days) : null);
    const asOf = data.as_of || ref;
    const released = !!release && asOf > release;
    const outside = blk.dates && blk.dates.length ? ds.filter((d) => !blk.dates.includes(d)) : [];
    const byDate = new Map(data.rows.map((r) => [r.date, r]));
    for (const d of ds) {
      if (outside.includes(d)) continue;
      const old = byDate.get(d) || {};
      byDate.set(d, {
        ...old, date: d, rooms: released || blk.left === 0 ? null : blk.left, open: !released && blk.left > 0, src: "block",
        closed: released || blk.left === 0,
        closed_as: released ? `is no longer held: the block was released on ${release}` : blk.left === 0 ? "has no rooms left in the block" : undefined,
      });
    }
    data.rows = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    data.kind = "table"; data.grid = true; data.units = unitsOf(data.rows); data.offers = []; data.statements = [];
    data.block_release = release; data.block_released = released;
  }
  // Totals in carried offers become nightly rates now that the stay length is known.
  for (const o of data.offers) if (o.basis === "total" && o.rate != null && !o.total) { o.total = o.rate; o.rate = money(o.rate / nights); }
  for (const st of data.statements) if (st.total != null && st.lowest == null) st.lowest = money(st.total / (st.total_nights || nights));

  const curAsked = requestedCurrency(text) || normCurrency(params.currency);
  const curSeen = moneyIn(text)[0]?.currency || null;
  const yearGiven = dateHit ? dateHit.year_given || dates.some((d) => d.year_given) : !["default", "first row of the table"].includes(dateFrom);
  const dateStyle = !dateHit || /iso|num/.test(dateHit.kind) ? "iso" : /md/.test(dateHit.kind) ? "md" : "dm";
  return {
    in_scope: inScope, out_of_scope: outOfScope, hotel, city, hotel_from,
    check_in: checkIn, check_out: checkOut, nights, date_from: dateFrom, rooms, adults, room_type: roomType,
    currency_asked: curAsked, currency_seen: curSeen, data, notes, year_given: yearGiven, date_style: dateStyle,
    norm_question: text, past: checkIn < ref,
  };
}

// ---------- data carried in the question ----------
// Words that close a night or a stay. Underscores count as spaces (SOLD_OUT, NO_AVAILABILITY).
const CLOSED_WORDS = String.raw`stop[\s-]?sell(?:ing)?|stopsell|sold[\s-]?out|fully[\s-]?booked|booked[\s-]?(?:up|solid)|no (?:more )?(?:rooms?|availability|inventory|allotments?|offers?|rates?|vacanc(?:y|ies)|units?|beds?|results?)(?! (?:restrictions?|limits?|minimum|min\b|needed|required))|unavailable|not (?:available|bookable|open for (?:booking|sale))|(?:is|are|was|were)n'?t available|cannot be booked|can'?t be booked|no vacancy|closed(?!\s*(?:to|for)\s*(?:arrivals?|departures?|check[\s-]?(?:ins?|outs?)))|full(?!\s+(?:board|price|refund|payment|rate|amount|breakfast|kitchen|day|week|stay|name|details|year|month|night))|none left|0\s*(?:rooms?\s*)?left|blocked|out of order|ooo|wait[\s-]?list(?:ed)?(?: only)?|complet|ausgebucht|completo|esaurito|agotado|lleno|no longer available|fully (?:committed|occupied|reserved|allocated)|at (?:full )?capacity|no (?:space|beds?)|(?:unable to|cannot|can'?t|could not|couldn'?t) (?:accommodate|offer|confirm|book)|not (?:possible|bookable)|(?:already|is|are|was|were) (?:fully )?(?:booked|reserved|occupied|taken)|(?:has|have) (?:already )?been (?:booked|reserved|taken)|occupied|reserved by (?:another|others)|(?:available\s+)?(?:up)?on[\s-]request|request only|(?:found|returned|showed|shows|had|has) nothing|nothing (?:was )?(?:found|available|offered|bookable)|(?:plus|aucune|pas) de disponibilit|indisponible|keine verf\u00fcgbarkeit|nicht verf\u00fcgbar|no hay disponibilidad|sin disponibilidad|nessuna disponibilit|non disponibile|esgotado|lotado|sem disponibilidade`;
const CLOSED_RE = new RegExp(String.raw`(?<!\b(?:almost|nearly|not|never)\s)\b(${CLOSED_WORDS})(?!\w)`, "i");
const OPEN_RE = /\b(open(?!\s+to\b)|available|bookable|on sale|rooms? left|free sale|has availability|vacanc(?:y|ies)|can be booked|in stock|last (?:room|rooms|unit|units)|limited availability|(?:almost|nearly) (?:full|sold out|booked)|few rooms|selling fast|rooms? remaining|re-?open(?:ed|s|ing)?)\b/i;
const CTA_RE = /\b(cta|closed[\s-]+(?:to|for)[\s-]+arrivals?|no[\s-]+arrivals?|no[\s-]+check[\s-]?ins?|arrivals?\s+(?:not allowed|closed|blocked|restricted))\b/i;
const CTD_RE = /\b(ctd|closed[\s-]+(?:to|for)[\s-]+departures?|no[\s-]+departures?|no[\s-]+check[\s-]?outs?|departures?\s+(?:not allowed|closed|blocked|restricted))\b/i;
const MINSTAY_RES = [
  /\b(?:mlos|minlos|min\.?\s*los|min(?:imum)?\.?\s*(?:length[\s-]+of[\s-]+stay|stay(?:\s+through)?|nights?))\s*(?:of|is|=|:)?\s*(\d{1,2}|one|two|three|four|five|six|seven)\b/i,
  /\b(\d{1,2}|two|three|four|five|six|seven)[\s-]*nights?[\s-]+min(?:imum)?(?:\s+stay)?\b/i,
  /\bmin(?:imum)?\s+(?:of\s+)?(\d{1,2}|two|three|four|five|six|seven)\s*nights?\b/i,
  /\b(?:at least|requires?|required)\s+(\d{1,2}|two|three|four|five|six|seven)\s*nights?\b/i,
  /\bmin(?:imum)?\s+(?:length\s+of\s+)?stay\b[^.;\d]{0,40}?\b(?:is|of|=|:|requires?)\s*(\d{1,2}|two|three|four|five|six|seven)\s*nights?\b/i,
];
const MAXSTAY_RES = [
  /\b(?:maxlos|max\.?\s*los|max(?:imum)?\.?\s*(?:length[\s-]+of[\s-]+stay|stay|nights?))\s*(?:of|is|=|:)?\s*(\d{1,2}|one|two|three|four|five|six|seven)\b/i,
  /\b(\d{1,2}|one|two|three|four|five|six|seven)[\s-]*nights?[\s-]+max(?:imum)?\b/i,
  /\b(?:at most|no more than|up to)\s+(\d{1,2}|one|two|three|four|five|six|seven)\s*nights?\b/i,
];
const NUMR = "(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)";
const ROOMS_RES = [
  new RegExp(`\\b${NUMR}\\s*(?:more\\s+)?(?:rooms?|units?|keys?|beds?|cabins?|chambres?)\\b(?!\\s*(?:needed|required|requested|wanted))`, "i"),
  /\b(?:rooms?|allot(?:ment)?s?|inventory|avail(?:ability|able)?|units?|left|remaining|free|vacanc(?:y|ies))\s*(?:of|is|=|:|-)?\s*(\d{1,3})\b(?!\s*(?:nights?|%|[.:]\d))/i,
  new RegExp(`\\b${NUMR}\\s*(?:left|remaining|avail(?:able)?|free)\\b`, "i"),
];
function firstInt(res, s) {
  for (const re of res) { const m = re.exec(s); if (m) { const v = toInt(m[1]); if (v != null) return v; } }
  return null;
}

// Rooms left from an allotment and its pickup: "allotment of 20 rooms, 18 picked up", "18 of 20 rooms sold".
function allotmentLeft(s) {
  const m = /\b(\d{1,4})\s+(?:of|out of)\s+(?:the\s+)?(\d{1,4})\s+(?:rooms?\s+)?(?:(?:are|have been|already|were|been)\s+)*(?:sold|booked|picked[\s-]?up|taken|used|reserved|occupied)\b/i.exec(s);
  if (m) return Math.max(0, +m[2] - +m[1]);
  const a = /\b(?:allot(?:ment|ted)?|room block|group block|block(?:ed)?|contracted)\s*(?:of|is|=|:)?\s*(\d{1,4})\b(?![-/.]\d)/i.exec(s) || /\b(\d{1,4})\s+rooms?\s+(?:in|on)\s+(?:its|the|a|their|our)\s+(?:room\s+|group\s+)?(?:block|allotment)\b/i.exec(s);
  const p = /\b(\d{1,4})\s+(?:rooms?\s+)?(?:(?:are|have been|already|were|been)\s+)*(?:picked[\s-]?up|sold|booked|taken|used|consumed|reserved)\b/i.exec(s)
    || /\bpick[\s-]?up\s*(?:of|is|=|:)?\s*(\d{1,4})\b/i.exec(s) || /\b(?:sold|booked|picked[\s-]?up)\s*(?:=|:)\s*(\d{1,4})\b/i.exec(s);
  if (a && p && +p[1] <= +a[1]) return +a[1] - +p[1];
  return null;
}

// The availability a piece of text states: { available: true | false | null, cue, rooms }.
export function statePolarity(text) {
  const s = ` ${String(text || "").replace(/_/g, " ")} `;
  const left = allotmentLeft(s);
  if (left != null) return { available: left > 0, cue: `${left} rooms left in the allotment`, rooms: left };
  const zero = /\b(?:rooms?(?: left| available| remaining)?|availability|inventory|avail\w*|left|remaining|allotment|vacanc(?:y|ies)|units?)\s*[:=]\s*(?:0|none|no|nil|zero|false)\b/i.exec(s)
    || /\b(?:0|zero)\s+(?:rooms?|units?|offers?|rates?|results?|channels?|quotes?|vacanc\w*)\b/i.exec(s);
  if (zero) return { available: false, cue: zero[0].trim(), rooms: 0 };
  const neg = CLOSED_RE.exec(s);
  if (neg) return { available: false, cue: neg[1].replace(/\s+/g, " ").toLowerCase(), rooms: null };
  const cnt = new RegExp(String.raw`\b${NUMR}\s+(?:more\s+)?(?:rooms?|units?|cabins?|beds?)\s+(?:left|available|remaining|free|open|on sale)\b|\bonly\s+${NUMR}\s+(?:rooms?\s+)?left\b|\b(?:rooms?(?: left| available| remaining)?|availability|inventory|left|remaining|vacanc(?:y|ies))\s*[:=]\s*(\d{1,3})\b|\b(?:there (?:are|is|were|was)|has|have|had|shows?|showed|showing|with|offers?|quotes?|lists?)\s+(?:only\s+)?${NUMR}\s+(?:more\s+)?rooms?\b(?!\s+(?:needed|required|requested))|\b(\d{1,3})\s+rooms?\s+(?:at|for|from)\s+(?:us\$|s\$|\$|\u20ac|\u00a3|\u00a5|\u20b9|usd|eur|gbp|aud|cad|sgd|chf|jpy|inr)|\b${NUMR}\s+(?:left|remaining)\b`, "i").exec(s);
  if (cnt) {
    const n = toInt(cnt.slice(1).find((x) => x != null));
    if (n != null) return { available: n > 0, cue: cnt[0].trim(), rooms: n };
  }
  const offers = /\b(\d{1,3})\s+(?:offers?|rates?|channels?|quotes?|results?|providers?|options?)\b/i.exec(s);
  if (offers && +offers[1] > 0) return { available: true, cue: offers[0].trim(), rooms: null };
  const open = OPEN_RE.exec(s) || /\b(?:has|have|with)\s+(?:rooms|availability|vacanc\w+|space)\b|\bcan (?:be )?(?:book|booked|accommodate|take|host)\b|\bconfirm(?:ed|able)\b|\bis possible\b|\b(?:offered|listed|priced|quoted|advertised|going)\s+(?:at|for|from)\s+(?:us\$|s\$|\$|\u20ac|\u00a3|\u00a5|\u20b9|[a-z]{3}\s?)?\d/i.exec(s);
  if (open) return { available: true, cue: open[0].trim().toLowerCase(), rooms: null };
  return { available: null, cue: null, rooms: null };
}

// How to say why a night is closed, in the words of the data: "has no offers", "is stop-sell", "is sold out".
export function closedPhrase(word) {
  const w = String(word || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (/^no /.test(w)) return `has ${w}`;
  if (/stop/.test(w)) return "is stop-sell";
  if (/already|reserved|occupied|taken|been booked|is booked|are booked/.test(w)) return "is already booked";
  if (/sold|full|booked|none left|0 left|complet|ausgebucht|agotado|lleno|esaurito/.test(w)) return "is sold out";
  if (/unavailable|not available|n.t available/.test(w)) return "is unavailable";
  if (/blocked|out of order|ooo/.test(w)) return "is blocked";
  if (/wait/.test(w)) return "is on a waitlist only";
  if (/request/.test(w)) return "is on request only, not instantly bookable";
  if (/disponib|verf|esgot|lotad/.test(w)) return "has no availability";
  if (/nothing/.test(w)) return "has no offers";
  return "is closed";
}

// Room types: "Standard Double", "Deluxe room", "Junior Suite", "Twin".
const ROOM_QUAL = String.raw`standard|deluxe|superior|classic|executive|premium|premier|junior|family|economy|budget|comfort|luxury|garden|sea[\s-]?view|ocean[\s-]?view|city[\s-]?view|pool[\s-]?view|lake[\s-]?view|accessible|club|basic|grand|double|twin|single|king|queen|triple|quad|large|small`;
const ROOM_BASE = String.raw`rooms?|suites?|doubles?|twins?|singles?|kings?|queens?|triples?|studios?|cabins?|villas?|chalets?|apartments?|bungalows?|lofts?|dorm(?:itory)?(?:\s+beds?)?`;
const ROOM_STRONG = String.raw`suites?|studios?|dorm(?:itory)?(?:\s+beds?)?|bungalows?|villas?|chalets?`;
const ROOM_TYPE_RE = new RegExp(String.raw`\b((?:(?:${ROOM_QUAL})[\s-]+)+(?:${ROOM_BASE})(?:\s+rooms?)?|(?:${ROOM_STRONG})|(?:standard|deluxe|superior|classic|executive|premium|economy|family|budget|twin|double|single|king|queen)(?=\s*[:=]))\b`, "gi");
export const roomKey = (s) => normText(s).replace(/\b(?:rooms?|the|a|an)\b/g, " ").replace(/\s+/g, " ").trim();
export function unitMatches(unit, wanted) {
  const u = roomKey(unit).split(" "), w = roomKey(wanted).split(" ").filter(Boolean);
  return w.length > 0 && w.every((t) => u.some((x) => x === t || x === `${t}s` || `${x}s` === t));
}

// Read one row segment of free text (the words before or after a date) into rules and state for that date.
function readRowText(seg) {
  const raw = String(seg || "");
  // "1 room, 2 adults" describes the party searched for, not rooms on sale.
  const s = ` ${raw.replace(/_/g, " ").replace(/\b\d{1,2}\s+rooms?\s*(?:,|and|for|with|\/|x)?\s*\d{1,2}\s+(?:adults?|guests?|people|persons|pax)\b|\b\d{1,2}\s+(?:adults?|guests?|people|persons|pax)\s*(?:,|and|in|\/|x)?\s*\d{1,2}\s+rooms?\b/gi, " ")} `;
  const row = {};
  if (CTA_RE.test(s)) row.cta = true;
  if (CTD_RE.test(s)) row.ctd = true;
  const stripped = s.replace(CTA_RE, " ").replace(CTD_RE, " ");
  const ms = firstInt(MINSTAY_RES, stripped);
  if (ms) row.min_stay = ms;
  const mx = firstInt(MAXSTAY_RES, stripped);
  if (mx) row.max_stay = mx;
  let noStay = stripped;
  for (const re of [...MINSTAY_RES, ...MAXSTAY_RES]) noStay = noStay.replace(re, " ");
  const mon = moneyIn(noStay);
  const left = allotmentLeft(noStay);
  const r = left != null ? left : firstInt(ROOMS_RES, noStay.replace(new RegExp(MONEY_RE.source, "gi"), " ").replace(/\(\s*\d+\s*nights?\s*\)/gi, " "));
  if (r != null) row.rooms = r;
  const cm = CLOSED_RE.exec(noStay);
  if (cm) { row.closed = true; row.closed_as = closedPhrase(cm[1]); }
  else if (/^[\s:=|,(\-\u2013]*(?:n\/a|na|none|nil|-|\u2014|x)\s*[|).,;]?\s*$/i.test(raw)) { row.closed = true; row.closed_as = "has no rate"; }
  else if (/^[\s:=|,(\-\u2013]*(?:no|n|false|\u2717|\u2718)\s*[|).,;]?\s*$/i.test(raw)) { row.closed = true; row.closed_as = "is marked as not available"; }
  else if (/^[\s:=|,(\-\u2013]*(?:yes|y|true|ok|\u2713|\u2714)\s*[|).,;]?\s*$/i.test(raw)) row.open = true;
  else if (OPEN_RE.test(noStay) || /\bhas\s+(?:rooms|availability)\b/i.test(noStay)) row.open = true;
  if (mon.length) { row.rate = Math.min(...mon.map((x) => x.amount)); row.currency = mon[0].currency; }
  else {
    const rt = /\b(?:rate|price|bar|cost|from|at)\s*(?:of|is|=|:)?\s*(\d{2,6}(?:\.\d+)?)\b(?!\s*(?:rooms?|nights?|%))/i.exec(noStay);
    if (rt) row.rate = toNum(rt[1]);
  }
  if (row.rooms === 0) row.closed = true;
  return row;
}

// Cells of a header-less row after a date ("| Booking.com | 2 | CAD 210"): a channel or room type, rooms, rate, state.
function readRowCells(seg) {
  const cells = seg.split("|").map((c) => c.trim()).filter(Boolean);
  if (cells.length < 2) return null;
  const row = {};
  const nums = [];
  for (const c of cells) {
    CHANNEL_RE.lastIndex = 0;
    if (!row.unit && new RegExp(`^(?:${CHANNEL_RE.source})$`, "i").test(c)) { row.unit = c; row.unit_kind = "channel"; continue; }
    ROOM_TYPE_RE.lastIndex = 0;
    if (!row.unit && ROOM_TYPE_RE.test(c) && !/\d/.test(c)) { row.unit = c; row.unit_kind = "room type"; continue; }
    if (/^\d{1,5}(?:\.\d+)?$/.test(c)) { nums.push(+c); continue; }
    Object.assign(row, readRowText(c));
  }
  if (nums.length >= 2) { const [a, b] = [...nums].sort((x, y) => x - y); if (row.rooms == null) row.rooms = a; if (row.rate == null) row.rate = b; }
  else if (nums.length === 1) { if (nums[0] <= 30 && row.rooms == null) row.rooms = nums[0]; else if (row.rate == null) row.rate = nums[0]; }
  if (row.rooms === 0) row.closed = true;
  return row;
}

const ROW_SIGNAL = /\b(rooms?|units?|allot\w*|inventory|avail\w*|left|stop[\s-]?sell|stopsell|sold[\s-]?out|closed|open|cta|ctd|mlos|minlos|min(?:imum)?\s*(?:stay|los|nights?)|max(?:imum)?\s*(?:stay|los)|no arrivals?|no departures?|full|blocked|rate|price|offers?|bar|complet|n\/a|wait[\s-]?list|unavailable|chambres?)\b|[$€£¥₹]\s?\d|\b\d+\s*(?:usd|eur|gbp|sgd|aud|cad)\b/i;
const REQUEST_LEAD = /\b(check[\s_-]?in|checking in|check[\s_-]?out|chk[\s_-]?(?:in|out)|arriv\w*|depart\w*|from|starting|stay\w*|book\w*|wants?|request\w*|for|until|to|through|leav\w*|night of|on|availab\w*|dates?)\s*(on\s*)?(the\s*)?[:=]?\s*$/i;
const META_LEAD = /(?:as of|recorded(?: on| at)?|captured(?: on)?|taken(?: on)?|snapshot(?: taken)?(?: on)?|search(?:ed)?(?: it)? on|checked(?: it)? on|looked(?: it up)? on|ran(?: it| a search| the search)? on|retrieved(?: on)?|pulled(?: on)?|run on|queried(?: on)?|asked(?: on)?|sent(?: on)?|received(?: on)?|dated|today is|today'?s date is|current date is|it is now|generated(?: on)?|updated(?: on)?|exported(?: on)?|extracted(?: on)?|release(?:d)?(?: date)?(?: of| on| is| was)?|cut[\s-]?off(?: date)?(?: of| on| is| was)?|deadline(?: of| on| is| was)?)\s*[:=]?\s*$/i;
// Words after a search date ("On 2025-02-03 I searched ...", "on 2025-01-10, the search showed ...").
const META_AFTER_RE = /^[\s,]*(?:\(?\s*(?:utc|gmt)\s*\)?\s*)?[,]?\s*(?:(?:a|the|another|our|my)\s+)?(?:(?:same|second|new|later|latest|repeat|next|first|third|follow-up|fresh)\s+)?(?:(?:i|we|they|you|someone|a user|the user|the agent|the guest)\s+)?(?:recorded|snapshot|search(?:ed)?|captured|check(?:ed)?\b(?![\s-]?(?:in|out))|lookup|looked|ran|run|queried|pulled|took|did a search|performed)\b/i;
// A result verb right after a date ("the search returned", "it showed", "showed").
const RESULT_AFTER_RE = /^\s*[,:]?\s*(?:(?:the|a|our|my|its|their)\s+(?:search|page|site|website|hotel|engine|calendar|lookup|query|check|result|listing|booking engine|channel manager|system|app|property|inn|resort)\s+|it\s+|they\s+|this\s+|that\s+|(?:the\s+)?(?:\p{Lu}[\p{L}'\u2019.-]*\s+){1,5})?(?:showed|shows|show|returned|returns|listed|lists|displayed|displays|said|says|gave|gives|reported|reports|indicated|indicates|came back(?: with)?|produced|found|offered|offers|had|has|have|was|were|is|are)\b/iu;
// "As of 2027-01-15", "Today is 2027-02-01": the date the data describes, used for release dates.
const AS_OF_LEAD = /(?:as of|today is|today'?s date is|current date is|it is now|date today\s*[:=]?)\s*[:=]?\s*$/i;
// A state phrase before a date ("has 3 rooms left on", "is sold out on", "shows 2 rooms at EUR 95 on").
const STATE_BEFORE = new RegExp(String.raw`\b(?:has|have|had|with|there (?:are|is|were|was)|shows?|showed|showing|offers?|quotes?|lists?|and|but|only)\s+(?:only\s+)?${NUMR}\s+(?:more\s+)?(?:rooms?|units?|cabins?|beds?)\b|\b${NUMR}\s+(?:rooms?|units?)\s+(?:left|available|remaining|free|open)\b|\b(?:has|have|had)\s+(?:rooms|availability|vacanc\w+|space)\b|\b(?:is|are|was|were)\s+(?:open|available|bookable)\b|\bopen\s+for\s+(?:booking|sale)\b|\b(?:open|available|bookable)(?:\s+again)?\s+(?:on|for|from)\s*(?:the\s+)?$|\bre-?open(?:ed|s|ing)?\s+(?:on|from)\s*(?:the\s+)?$|\ballot(?:ment|ted)?\b|\b\d{1,3}\s+left\b`, "i");
const REQUEST_WORDS = /\b(?:needs?|needed|wants?|wanted|requires?|request(?:s|ed)?|books?(?![.\w])|to book|reserve|looking for|asks?|asked|planner|would like)\b/i;

function splitCells(line) {
  if (line.includes("|")) return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if ((line.match(/\S {2,}(?=\S)/g) || []).length >= 2 && !/[.?!]\s+\p{Lu}/u.test(line)) return line.trim().split(/ {2,}/).map((c) => c.trim());
  if ((line.match(/,/g) || []).length >= 2 && !/\b(and|or)\b/i.test(line) && !/[.?!]\s+\S/.test(line)) return line.split(",").map((c) => c.trim());
  if ((line.match(/;/g) || []).length >= 2 && !/\s(?:is|are|has|have)\s/i.test(line)) return line.split(";").map((c) => c.trim());
  return null;
}
const TRUE_CELL = /^(y|yes|true|x|✓|✔|1|closed|on|cta|ctd|stop|stop[\s-]?sell|sold[\s-]?out)$/i;
function headerMap(cells) {
  const map = {};
  cells.forEach((c, i) => {
    const h = normText(c);
    if (!h) return;
    const set = (k) => { if (map[k] == null) map[k] = i; };
    if (/\bcta\b|closed to arrival|no arrivals?\b|arrival closed/.test(h)) set("cta");
    else if (/\bctd\b|closed to departure|no departures?\b|departure closed/.test(h)) set("ctd");
    else if (/^(?:check ?in|checkin|arrival|chk in|from|start)(?: date)?$/.test(h)) set("check_in");
    else if (/^(?:check ?out|checkout|departure|chk out|to|end)(?: date)?$/.test(h)) set("check_out");
    else if (/\bmax\b|maxlos|maximum/.test(h)) set("max_stay");
    else if (/\bmin\b|mlos|minlos|minimum|\blos\b|min stay/.test(h)) set("min_stay");
    else if (/\b(date|night|day|stay date|stay night)\b/.test(h) && !/\bnights\b|per night|nightly/.test(h)) set("date");
    else if (/^(?:hotel|property|accommodation|hotel name|property name)$/.test(h)) set("hotel");
    else if (/\b(channel|provider|site|ota|source|seller|platform|vendor|agency|supplier|website|portal)\b/.test(h)) { set("unit"); map.unit_kind = "channel"; }
    else if (/room ?type|room name|room category|\bcategory\b|^type$|^unit type$|rate plan|^plan$|^room$|^unit$/.test(h)) { set("unit_or_rooms"); map.unit_kind = "room type"; }
    else if (/^(?:nights|number of nights|length of stay)$/.test(h)) set("nights");
    else if (/\btotal\b|stay price|stay total|stay cost/.test(h)) set("total");
    else if (/stop|sold|closed/.test(h)) set("stop");
    else if (/rooms?|allot|avail|inventory|units|left|remaining|qty|count|vacanc|open/.test(h)) set("rooms");
    else if (/rate|price|bar|cost|amount|nightly|tariff|usd|eur|gbp|sgd|aud|cad|jpy|chf|inr/.test(h)) set("rate");
    else if (/status|restriction|note|remark|rule|flag|comment|result|state|message/.test(h)) set("status");
  });
  return map;
}
const VALUE_COLS = ["rooms", "rate", "status", "stop", "total", "cta", "ctd", "min_stay", "max_stay"];
function isHeader(hm, cells = []) {
  // Header cells are short labels without values ("Date", "Rooms left", "Rate (EUR)").
  if (cells.some((c) => c.length > 32 || /\d{2,}|[$€£¥₹]\s?\d|:\s*\S/.test(c))) return false;
  const keyed = hm.date != null || hm.unit != null || hm.unit_or_rooms != null || (hm.check_in != null && (hm.check_out != null || hm.nights != null));
  return keyed && VALUE_COLS.some((k) => hm[k] != null);
}
const headerCurrency = (line) => normCurrency((normText(line).match(new RegExp(`\\b${CUR_CODE}\\b`, "i")) || String(line).match(/[$€£¥₹]/) || [])[0]);
function rowFromCells(cells, map, dateIso, headerCur) {
  const row = dateIso ? { date: dateIso } : {};
  const cell = (k) => (map[k] != null ? String(cells[map[k]] ?? "").trim() : "");
  if (map.rooms != null) {
    const v = cell("rooms");
    if (/^\d+/.test(v)) row.rooms = toInt(v);
    else if (CLOSED_RE.test(v) || /^(-|none|0|n\/a|no|false)$/i.test(v)) { row.rooms = 0; row.closed = true; }
    else if (/^(yes|true|open|available|y)$/i.test(v)) row.open = true;
    else if (v) Object.assign(row, readRowText(v));
  }
  if (map.unit_or_rooms != null && /^\d+$/.test(cell("unit_or_rooms"))) row.rooms = toInt(cell("unit_or_rooms"));
  if (map.rate != null) {
    const v = cell("rate");
    const mon = moneyIn(v);
    if (mon.length) { row.rate = mon[0].amount; row.currency = mon[0].currency; }
    else if (toNum(v) != null) { row.rate = toNum(v); row.currency = headerCur || null; }
    if (CLOSED_RE.test(v)) row.closed = true;
  }
  if (map.total != null) {
    const v = cell("total");
    const mon = moneyIn(v);
    if (mon.length) { row.total = mon[0].amount; row.currency = row.currency || mon[0].currency; }
    else if (toNum(v) != null) row.total = toNum(v);
  }
  if (map.min_stay != null && toInt(cell("min_stay"))) row.min_stay = toInt(cell("min_stay"));
  if (map.max_stay != null && toInt(cell("max_stay"))) row.max_stay = toInt(cell("max_stay"));
  if (map.cta != null && TRUE_CELL.test(cell("cta"))) row.cta = true;
  if (map.ctd != null && TRUE_CELL.test(cell("ctd"))) row.ctd = true;
  if (map.stop != null && TRUE_CELL.test(cell("stop"))) row.closed = true;
  const skip = [map.date, map.rooms, map.rate, map.min_stay, map.max_stay, map.cta, map.ctd, map.stop, map.unit, map.unit_or_rooms, map.hotel, map.check_in, map.check_out, map.total, map.nights];
  const rest = cells.filter((_, i) => !skip.includes(i)).join(" ");
  if (rest.trim()) {
    const extra = readRowText(rest);
    for (const [k, v] of Object.entries(extra)) if (row[k] == null && !(k === "rooms" && map.rooms != null) && !(k === "rate" && map.rate != null)) row[k] = v;
  }
  if (!row.currency && headerCur && row.rate != null) row.currency = headerCur;
  if (row.rooms === 0) row.closed = true;
  return row;
}

// Rules stated once for the whole stay or for a weekday ("closed to arrival on Saturdays", "minimum stay 2 nights",
// "a 2-night minimum applies on Saturday nights", "3-night minimum for Friday arrivals").
function readGlobalRules(text) {
  const rules = { min_stay: null, max_stay: null, min_stay_basis: "arrival", cta_weekdays: [], ctd_weekdays: [], closed_weekdays: [], min_stay_weekday: {}, min_stay_through_weekday: {}, release_days: null };
  const WD = "(mon|tues|wednes|thurs|fri|satur|sun)(?:day)?s?";
  for (const sentence of String(text || "").split(/(?<=[.;!?\n])\s+/)) {
    const s = sentence.toLowerCase();
    if (/stay[\s-]?through|through[\s-]+stay|min(?:imum)?\s+stay\s+through|applies to (?:every|each|any|all) nights?|any night of the stay|every night of the stay/.test(s)) rules.min_stay_basis = "through";
    // Clauses carry one rule each; a clause with weekdays and no rule word inherits the rule before it.
    let last = null;
    const CLAUSE_SPLIT = /[,;]|\b(?:but|while)\b|\band\b(?=\s+(?:is|are|has|have|there|a|an|the|no|closed|min|max|stop|cta|ctd)\b)/;
    for (const clause0 of s.split(CLAUSE_SPLIT)) {
      // A clause with its own date holds a rule for that date (read as a row) unless the rule names weekdays.
      const dts = findDates(clause0);
      const dated = dts.length > 0;
      // A weekday written as part of a date ("between fri 14 mar and sun 16 mar") names no weekday rule.
      let clause = clause0;
      for (const d of [...dts].reverse()) clause = `${clause.slice(0, d.start)} (date) ${clause.slice(d.end)}`;
      clause = clause.replace(/\bweekends?\b/g, "friday and saturday");
      const wds = [...clause.matchAll(new RegExp(`\\b${WD}\\b`, "g"))].map((m) => WEEKDAYS[weekdayIndex(m[1])]);
      if (dated && !wds.length) { last = null; continue; }
      const cta = CTA_RE.test(clause), ctd = CTD_RE.test(clause);
      const ms = firstInt(MINSTAY_RES, clause);
      const mx = firstInt(MAXSTAY_RES, clause);
      const closed = !cta && !ctd && !ms && CLOSED_RE.test(clause);
      let rule = null;
      if (cta) rule = { t: "cta" };
      else if (ctd) rule = { t: "ctd" };
      else if (ms && /min|mlos|los|at least|require/.test(clause)) rule = { t: "min", v: ms };
      else if (mx) rule = { t: "max", v: mx };
      else if (closed) rule = { t: "closed" };
      // A weekday clause without a rule word inherits the rule before it, unless it states its own open state.
      if (!rule && wds.length && last && statePolarity(clause).available !== true) rule = last;
      if (rule) last = rule;
      if (!rule) continue;
      if (wds.length) {
        if (rule.t === "cta") rules.cta_weekdays.push(...wds);
        else if (rule.t === "ctd") rules.ctd_weekdays.push(...wds);
        else if (rule.t === "min") {
          // "on Saturday nights", "stays that include a Saturday", "weekend" apply to every night; "arrivals" to arrival.
          const through = !/arriv|check[\s-]?in|starting|start/.test(clause) && (/nights?\b(?![\s-]*min)|includ|over|span|weekend|friday and saturday/.test(clause.replace(/\b\d+[\s-]*nights?\b/g, "")));
          for (const w of wds) (through ? rules.min_stay_through_weekday : rules.min_stay_weekday)[w] = rule.v;
        }
        else if (rule.t === "closed") rules.closed_weekdays.push(...wds);
      } else if (rule.t === "min" && !rules.min_stay) rules.min_stay = rule.v;
      else if (rule.t === "max" && !rules.max_stay) rules.max_stay = rule.v;
    }
    const rel = /\b(?:release|cut[\s-]?off)\s*(?:period|days?)?\s*(?:of|is|:)?\s*(\d{1,3})\s*days?/.exec(s) || /\b(\d{1,3})[\s-]*days?\s+(?:release|cut[\s-]?off)/.exec(s);
    if (rel) rules.release_days = toInt(rel[1]);
  }
  return rules;
}

const CHANNEL_RE = /\b(booking\.com|expedia(?:\.com)?|hotels\.com|agoda(?:\.com)?|trip\.com|ctrip|priceline(?:\.com)?|kayak|vio(?:\.com)?|prestigia(?:\.com)?|stayforlong|zenhotels(?:\.com)?|orbitz|travelocity|hotwire|trivago|google hotels|tripadvisor|official (?:site|website|hotel site)|hotel(?:'s)? (?:own )?(?:site|website|booking engine)|own website|brand\.com|direct(?: booking| rate| channel)?|marriott\.com|hilton\.com|hyatt\.com|ihg\.com|accor(?:hotels)?\.com|makemytrip|goibibo|traveloka|rakuten(?: travel)?|jalan|hostelworld|airbnb|vrbo|lastminute(?:\.com)?|ebookers|super\.com|hopper|amoma|otel\.com|destinia|derbysoft|hotelbeds|getaroom|reservations\.com|skyscanner|momondo|wego|hrs|edreams|opodo|trip advisor|mr ?& ?mrs smith|tablet hotels|kiwi\.com|yatra|cleartrip|ostrovok|yandex travel)\b/gi;

// Channel offers written in text: "Booking.com: USD 210", "Agoda sold out", "Expedia - $189 per night".
function readOffers(text) {
  const offers = [];
  const s = String(text || "");
  const hits = [...s.matchAll(CHANNEL_RE)];
  hits.forEach((m, i) => {
    const end = Math.min(hits[i + 1]?.index ?? s.length, (() => { const nl = s.indexOf("\n", m.index); return nl < 0 ? s.length : nl; })());
    // A channel's words end at its sentence and before a later contrast ("..., but the second search showed ...").
    const seg = s.slice(m.index + m[0].length, end).split(/(?<=[.!?])\s+(?=[\p{Lu}"'(])|,?\s+(?:but|however|whereas|although)\s+/u)[0];
    const before = s.slice(Math.max(0, m.index - 3), m.index);
    if (/@\w*$/.test(before)) return;
    const mon = moneyIn(seg);
    const closed = CLOSED_RE.test(seg.slice(0, 60));
    const basis = /\b(total|for the stay|for (?:the )?\d+ nights|in total|stay total)\b/i.test(seg) ? "total" : "night";
    if (!mon.length && !closed) {
      const bare = /^\s*[:=\-]?\s*(\d{2,6}(?:\.\d+)?)\b/.exec(seg);
      if (bare) { offers.push({ channel: m[0], unit_kind: "channel", rate: toNum(bare[1]), available: true, basis, currency: null }); }
      return;
    }
    const rooms = statePolarity(seg).rooms;
    if (closed && (!mon.length || mon[0].index > 40)) offers.push({ channel: m[0], unit_kind: "channel", rate: null, available: false, basis });
    else offers.push({ channel: m[0], unit_kind: "channel", rate: mon[0].amount, currency: mon[0].currency, available: true, basis, ...(rooms != null ? { rooms } : {}) });
  });
  const seen = new Set();
  return offers.filter((offer) => {
    const k = `${offer.channel.toLowerCase()} ${offer.rate}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Room types with a state or a price, outside any date: "Standard room sold out, Deluxe room 1 left at $180".
// The data part of a question piece: what follows its last colon ("... across these options: Classic Room $150;").
function dataTail(p) {
  if (!p.question) return p;
  const i = p.text.lastIndexOf(": ");
  if (i < 0) return null;
  const tail = p.text.slice(i + 2);
  return /\?\s*$/.test(tail) || !(moneyIn(tail).length || CLOSED_RE.test(tail) || OPEN_RE.test(tail) || statePolarity(tail).available != null) ? null : { ...p, text: tail, start: p.start + i + 2, question: false };
}
function readRoomTypes(text) {
  const out = [];
  for (const p0 of textPieces(text)) {
    const p = dataTail(p0);
    if (!p) continue;
    ROOM_TYPE_RE.lastIndex = 0;
    const ms = [...p.text.matchAll(ROOM_TYPE_RE)];
    ms.forEach((m, i) => {
      let seg = p.text.slice(m.index + m[0].length, ms[i + 1]?.index ?? p.text.length);
      // A room type's words end where the next channel starts ("... at 289 EUR and the hotel website said sold out").
      CHANNEL_RE.lastIndex = 0;
      const cm = new RegExp(CHANNEL_RE.source, "i").exec(seg);
      if (cm) seg = seg.slice(0, cm.index);
      if (findDates(seg).length) return;
      if (!/\s/.test(m[0].trim()) && /[\p{Lu}][\p{L}'\u2019-]*\s+$/u.test(p.text.slice(Math.max(0, m.index - 30), m.index))) return;
      const pol = statePolarity(seg);
      const mon = moneyIn(seg);
      if (pol.available == null && !mon.length) return;
      const basis = /\btotal\b|for the stay|for (?:the )?(?:\d+|two|three|four|five|six|seven) nights|in total/i.test(seg) ? "total" : "night";
      const rate = mon.length ? Math.min(...mon.map((x) => x.amount)) : null;
      const available = pol.available === false ? false : pol.available === true || rate != null;
      out.push({ channel: m[0].trim(), unit_kind: "room type", rate: available ? rate : null, available, basis, currency: mon[0]?.currency || null, rooms: pol.rooms });
    });
  }
  return out;
}

// Quoted snippets: booking engine replies, page banners ("Only 2 rooms left", "No rooms available").
function quotedSnippets(text) {
  const out = [];
  const re = /["\u201c]([^"\u201c\u201d\n]{2,240})["\u201d]|(?:^|[\s(:])'([^'\n]{2,160})'(?=[\s.,;:)?!]|$)/g;
  for (let m; (m = re.exec(String(text || "")));) out.push({ text: (m[1] || m[2]).trim(), start: m.index });
  return out;
}

// Statements of availability: recorded searches, booking engine replies, front-desk notes, quotes with totals.
const RECORD_VERB = /\b(show(?:ed|s|n|ing)?|display(?:ed|s)?|return(?:ed|s)?|list(?:ed|s)?|report(?:ed|s)?|record(?:ed|s)?|snapshot|search|captured|found|says|said|indicat\w+|page|message|banner|result|repl(?:y|ied|ies)|respon(?:se|ded|ds)|error|confirm(?:ed|s)?|quote[sd]?|offers?|states?|stated|notes?|noted|according|feed|api|engine|extract)\b/i;
function readStatements(text) {
  const out = [];
  const push = (st, piece, at) => out.push({ ...st, text: piece.trim().slice(0, 200), at });
  const pieces = [...textPieces(text).filter((p) => !p.question).map((p) => ({ text: p.text, at: p.start, quoted: false })), ...quotedSnippets(text).map((q) => ({ text: q.text, at: q.start, quoted: true }))];
  for (const p of textPieces(text).filter((x) => x.question)) {
    const tail = dataTail(p);
    if (tail) pieces.push({ text: tail.text, at: tail.start, quoted: false });
    const c = /(?<!\b(?:verify|check|determine|see|know|tell|ask|confirm|find out|wonder|say|establish|decide|assess|work out|me|us)\s)\b(?:if|given(?: that)?|assuming(?: that)?|provided(?: that)?|since|because|as|when|while|where)\s+(.{6,220}?)\s*\??\s*$/i.exec(p.text);
    if (c && /\b(?:was|were|is|are|shows?|showed|has|had|reports?|reported|returned|lists?|listed|quoted)\b/i.test(c[1]) && !/\b(?:can|could|will|would|should|may|might)\b/i.test(c[1])) pieces.push({ text: c[1], at: p.start + c.index, quoted: false });
  }
  for (const p of pieces) {
    const s = p.text;
    if (!s.trim()) continue;
    if (!p.quoted && !RECORD_VERB.test(s) && !/\b(?:has|have|had|there (?:are|is|were|was)|is|are|was|were)\b/i.test(s) && !moneyIn(s).length && !/^\s*(?:inventory|availability|status|rooms?(?: left| available)?|allotment|result|vacancy)\s*[:=]/i.test(s)) continue;
    const pol = statePolarity(s);
    const mon = moneyIn(s);
    const count = /\b(\d{1,3})\s+(?:offers?|rates?|channels?|quotes?|results?|providers?)\b/i.exec(s);
    const totalM = /\b(?:total|for the stay|in total|stay total|altogether|for (?:the )?(?:\d+|two|three|four|five|six|seven) nights|for (?:the|a|one|1) week|per week|weekly|for the (?:whole |entire )?stay)\b/i.test(s);
    const tn = /\bfor\s+(?:the\s+)?(\d{1,2}|two|three|four|five|six|seven)\s+nights\b/i.exec(s) || (/\bfor (?:the|a|one|1) week\b|\bper week\b|\bweekly\b/i.test(s) ? [null, "7"] : null);
    const perNightM = /\b(?:per night|a night|\/\s*night|nightly|each night|per room per night)\b/i.test(s);
    if (pol.available === false) { push({ available: false, cue: pol.cue, rooms: pol.rooms }, s, p.at); continue; }
    if (pol.available === true || (count && +count[1] > 0) || (mon.length && /\b(from|lowest|cheapest|starting|best|available|rate|price|quote|total)\b/i.test(s))) {
      const amount = mon.length ? Math.min(...mon.map((x) => x.amount)) : null;
      const isTotal = amount != null && totalM && !perNightM;
      push({ available: true, cue: pol.cue || (count ? count[0] : "a quoted price"), count: count ? +count[1] : null, rooms: pol.rooms, lowest: isTotal ? null : amount, total: isTotal ? amount : null, total_nights: isTotal && tn ? toInt(tn[1]) : null, currency: mon[0]?.currency || null }, s, p.at);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- structured data: JSON, Python-style dicts and YAML ----------
const DATE_KEY = /^(?:date|day|night|stay ?date|stay ?night|for ?date|calendar ?date|dt)$/i;
const IN_KEY = /^(?:check ?in|checkin|arrival|arrive|chk ?in|start|from|arrival ?date|check ?in ?date|checkin ?date|start ?date)$/i;
const OUT_KEY = /^(?:check ?out|checkout|departure|depart|chk ?out|end|to|departure ?date|check ?out ?date|checkout ?date|end ?date)$/i;
const HOTEL_KEY = /^(?:hotel|hotel ?name|property|property ?name|accommodation|establishment|lodging)$/i;
const UNIT_KEY = /^(?:channel|provider|site|ota|source|vendor|seller|supplier|agency|platform|name|room ?type|type|room|room ?name|category|code|rate ?plan|plan)$/i;
const keyOf = (k) => String(k).replace(/[_-]+/g, " ").trim().toLowerCase();

function unitOf(o) {
  for (const [k, v] of Object.entries(o || {})) {
    if (!UNIT_KEY.test(keyOf(k)) || typeof v !== "string" || !v.trim() || isoDate(v)) continue;
    if (/^code$/i.test(keyOf(k)) && Object.keys(o).some((x) => /^name$/i.test(x))) continue;
    CHANNEL_RE.lastIndex = 0;
    const kind = /channel|provider|site|ota|source|vendor|seller|supplier|agency|platform/.test(keyOf(k)) || new RegExp(`^(?:${CHANNEL_RE.source})$`, "i").test(v.trim()) || /^code$/.test(keyOf(k)) ? "channel" : "room type";
    return { unit: v.trim(), unit_kind: kind };
  }
  return null;
}
function rowFromObject(o, skip = []) {
  const row = {};
  for (const [k0, v0] of Object.entries(o || {})) {
    let v = v0;
    if (v && typeof v === "object" && !Array.isArray(v) && /rate|price|cost|amount|total|tariff/.test(keyOf(k0))) {
      const amt = v.amount ?? v.value ?? v.price ?? v.total ?? v.nightly;
      if (amt == null) continue;
      v = `${v.currency || v.ccy || ""} ${amt}`.trim();
    }
    if (skip.includes(k0) || (v && typeof v === "object")) continue;
    const k = keyOf(k0);
    if (HOTEL_KEY.test(k) || DATE_KEY.test(k) || IN_KEY.test(k) || OUT_KEY.test(k)) continue;
    if (UNIT_KEY.test(k) && typeof v === "string" && !/^\d+$/.test(v.trim())) continue;
    const num = typeof v === "number" ? v : typeof v === "string" && /^\s*[^\d\s]{0,4}\s*\d/.test(v) ? toNum(v) : null;
    const str = typeof v === "string" ? v.replace(/_/g, " ").trim() : "";
    const yes = v === true || (str && TRUE_CELL.test(str));
    if (/\bcta\b|closed to arrival|no arrival|arrival closed/.test(k)) { if (yes) row.cta = true; }
    else if (/\bctd\b|closed to departure|no departure|departure closed/.test(k)) { if (yes) row.ctd = true; }
    else if (/\bmin\b|minimum|mlos|minlos|min stay|min los/.test(k)) { if (num) row.min_stay = num; }
    else if (/\bmax\b|maximum|maxlos/.test(k)) { if (num) row.max_stay = num; }
    else if (/stop|closed|sold ?out|soldout/.test(k)) { if (yes) row.closed = true; }
    else if (/^(?:available|availability|is available|bookable|open|has availability)$/.test(k) && typeof v === "boolean") { if (v) row.open = true; else row.closed = true; }
    else if (/status|restriction|state|note|message|remark|result|comment|availability status/.test(k) || (/^availability$/.test(k) && str && num == null)) {
      const r = readRowText(str);
      for (const f of ["closed", "closed_as", "open", "cta", "ctd", "min_stay", "max_stay"]) if (r[f] != null && row[f] == null) row[f] = r[f];
    } else if (/room|avail|allot|inventory|units|left|remaining|qty|count|vacanc|free/.test(k)) {
      if (typeof v === "boolean") { if (v) row.open = true; else row.closed = true; }
      else if (num != null) row.rooms = num;
      else if (str) { const r = readRowText(str); if (r.closed) { row.closed = true; row.closed_as = r.closed_as; } else if (r.rooms != null) row.rooms = r.rooms; }
    } else if (/total/.test(k)) { if (num != null) row.total = num; }
    else if (/rate|price|bar|amount|cost|nightly|tariff|per night/.test(k)) {
      if (num != null) { row.rate = num; const c = moneyIn(String(v))[0]?.currency || (/(usd|eur|gbp|aud|cad|sgd|jpy|chf|inr)/.exec(k) || [])[1]; if (c) row.currency = normCurrency(c); }
      else if (str && CLOSED_RE.test(str)) row.closed = true;
    } else if (/currency|ccy/.test(k)) row.currency = normCurrency(v);
  }
  if (row.rooms === 0) row.closed = true;
  return row;
}
function rowFromScalar(x, parentKey) {
  const pk = keyOf(parentKey || "");
  if (typeof x === "boolean") return x ? { open: true } : { closed: true };
  if (typeof x === "number") {
    if (/rate|price|cost|amount|tariff/.test(pk)) return { rate: x };
    if (/avail|room|inventory|allot|left|units/.test(pk) || (Number.isInteger(x) && x <= 30)) return x === 0 ? { rooms: 0, closed: true } : { rooms: x };
    return { rate: x };
  }
  if (typeof x === "string") return readRowText(x);
  return {};
}
// The stay-level result of an object: { available, total, lowest, rooms, cue } or null when it states nothing.
function stayStatus(o) {
  const st = { available: null, total: null, lowest: null, rooms: null, cue: null, currency: null };
  let any = false;
  for (const [k0, v] of Object.entries(o || {})) {
    const k = keyOf(k0);
    if (Array.isArray(v) && /^(?:rates|offers|results|providers|channels|availability|rooms)$/.test(k) && !v.length) { st.available = false; st.cue = `no ${k}`; any = true; continue; }
    if (v && typeof v === "object") continue;
    const str = typeof v === "string" ? v.replace(/_/g, " ").trim() : "";
    if (/^(?:available|availability|is available|bookable|has availability|open)$/.test(k)) {
      any = true;
      if (typeof v === "boolean") { st.available = v; st.cue = `${k0}: ${v}`; }
      else if (typeof v === "number") { st.rooms = v; st.available = v > 0; st.cue = `${k0}: ${v}`; }
      else { const p = statePolarity(`${k} ${str}`); if (/^(?:yes|true|y)$/i.test(str)) { st.available = true; st.cue = str; } else if (/^(?:no|false|n)$/i.test(str)) { st.available = false; st.cue = str; } else if (p.available != null) { st.available = p.available; st.cue = p.cue; } }
    } else if (/^(?:error|errors|error ?code|fault)$/.test(k) && str && !/^(?:none|null|ok|false|0|no)$/i.test(str)) {
      any = true; st.available = false; st.cue = `${k0}: ${v}`;
    } else if (/^(?:status|result|state|message|availability status|response|code)$/.test(k) && str) {
      const p = statePolarity(str);
      if (p.available != null) { any = true; if (st.available !== false) st.available = p.available; st.cue = st.cue || `${k0}: ${v}`; }
      else if (/^(?:ok|success|confirmed|confirmable|bookable|instant)$/i.test(str)) { any = true; if (st.available == null) st.available = true; st.cue = st.cue || `${k0}: ${v}`; }
    } else if (/^rooms?$|rooms? ?left|rooms? ?available|rooms? ?remaining|inventory|allotment|units/.test(k) && toNum(v) != null && /^\s*\d+\s*$/.test(String(v))) {
      const v1 = toNum(v);
      any = true; st.rooms = v1; if (st.available !== false) st.available = v1 > 0; st.cue = st.cue || `${k0}: ${v}`;
    } else if (/total/.test(k) && toNum(v) != null) { any = true; st.total = toNum(v); const c = moneyIn(String(v))[0]?.currency || (/(usd|eur|gbp|aud|cad|sgd|jpy|chf|inr)/.exec(k) || [])[1]; if (c) st.currency = normCurrency(c); }
    else if (/^(?:rate|price|nightly|nightly rate|per night|lowest|lowest rate|rate per night|price per night|amount)$/.test(k) && toNum(v) != null) { any = true; st.lowest = toNum(v); const c = moneyIn(String(v))[0]?.currency; if (c) st.currency = normCurrency(c); }
    else if (/^(?:currency|ccy)$/.test(k) && str) st.currency = normCurrency(str);
  }
  if (!any) return null;
  if (st.available == null && (st.total != null || st.lowest != null)) { st.available = true; st.cue = "a quoted price"; }
  return st.available == null ? null : st;
}

// Read rows (per date), offers (per channel or room type), stays (whole-stay results) and stay details from parsed data.
function readStructured(root, dateOf) {
  const out = { rows: [], offers: [], stays: [], stay: {}, hotel: null, city: null, currency: null };
  const isDateKey = (k) => { const d = dateOf(k); return d && String(k).replace(/^\s*(?:mon|tue|wed|thu|fri|sat|sun)\w*\.?,?\s*/i, "").length <= String(d.text || k).length + 4 ? d : null; };
  const visit = (v, key, depth) => {
    if (depth > 6) return;
    if (Array.isArray(v)) { v.forEach((x) => (x && typeof x === "object" ? visit(x, key, depth + 1) : null)); return; }
    if (!v || typeof v !== "object") return;
    const entries = Object.entries(v);
    for (const [k, x] of entries) {
      const kk = keyOf(k);
      if (HOTEL_KEY.test(kk) && typeof x === "string" && !out.hotel) out.hotel = x.trim();
      else if (/^(?:city|location|destination)$/.test(kk) && typeof x === "string" && !out.city) out.city = x.trim();
      else if (/^(?:currency|ccy)$/.test(kk) && typeof x === "string" && !out.currency) out.currency = normCurrency(x);
    }
    const inK = entries.find(([k, x]) => IN_KEY.test(keyOf(k)) && typeof x === "string" && dateOf(x));
    const outK = entries.find(([k, x]) => OUT_KEY.test(keyOf(k)) && typeof x === "string" && dateOf(x));
    const nK = entries.find(([k, x]) => /^(?:nights|los|length of stay|number of nights|stay length)$/.test(keyOf(k)) && toInt(x) > 0);
    const dK = entries.find(([k, x]) => DATE_KEY.test(keyOf(k)) && typeof x === "string" && dateOf(x));
    const dateKeys = entries.filter(([k]) => /\d/.test(k) && isDateKey(k));
    const unitArr = entries.find(([, x]) => Array.isArray(x) && x.some((u) => u && typeof u === "object" && unitOf(u)));
    for (const [k, x] of dateKeys) {
      const d = isDateKey(k);
      const iso = d.iso;
      if (Array.isArray(x)) { for (const u of x) if (u && typeof u === "object") out.rows.push({ ...rowFromObject(u), date: iso, ...(unitOf(u) || {}), src: "data" }); }
      else if (x && typeof x === "object") {
        const ua = Object.entries(x).find(([, y]) => Array.isArray(y) && y.some((u) => u && typeof u === "object" && unitOf(u)));
        if (ua) for (const u of ua[1]) out.rows.push({ ...rowFromObject(x), ...rowFromObject(u), date: iso, ...(unitOf(u) || {}), src: "data" });
        else out.rows.push({ ...rowFromObject(x), date: iso, ...(unitOf(x) || {}), src: "data" });
      } else out.rows.push({ ...rowFromScalar(x, key), date: iso, src: "data" });
    }
    if (dK) {
      const iso = dateOf(dK[1]).iso;
      if (unitArr) for (const u of unitArr[1]) { if (u && typeof u === "object") out.rows.push({ ...rowFromObject(v), ...rowFromObject(u), date: iso, ...(unitOf(u) || {}), src: "data" }); }
      else out.rows.push({ ...rowFromObject(v), date: iso, ...(unitOf(v) || {}), src: "data" });
    } else if (inK && (outK || nK)) {
      const ci = dateOf(inK[1]).iso;
      const co = outK ? dateOf(outK[1]).iso : addDays(ci, toInt(nK[1]));
      if (!out.stay.check_in && co > ci) out.stay = { check_in: ci, check_out: co, nights: daysBetween(ci, co) };
      const st = stayStatus(v);
      if (st) out.stays.push({ ...st, check_in: ci, check_out: co });
    } else if (!dateKeys.length && unitOf(v) && (key == null || !HOTEL_KEY.test(keyOf(key)))) {
      const r = rowFromObject(v);
      const st = stayStatus(v) || {};
      const avail = r.closed ? false : st.available === false ? false : r.rooms != null ? r.rooms > 0 : r.rate != null || r.total != null || !!r.open || st.available === true;
      const u = unitOf(v);
      out.offers.push({ channel: u.unit, unit_kind: u.unit_kind, rate: avail ? (r.rate ?? null) : null, total: avail && r.total != null ? r.total : undefined, basis: r.rate == null && r.total != null ? "total" : "night", available: avail, rooms: r.rooms ?? null, currency: r.currency || null });
      if (avail && r.rate == null && r.total != null) out.offers[out.offers.length - 1].rate = r.total;
    } else if (!dateKeys.length && !unitArr) {
      const st = stayStatus(v);
      if (st) out.stays.push(st);
    }
    for (const [k, x] of entries) {
      if (!x || typeof x !== "object" || isDateKey(k)) continue;
      if (!Array.isArray(x) && (x.amount != null || x.value != null) && /rate|price|cost|amount|total|tariff/.test(keyOf(k))) continue;
      if ((dK || dateKeys.length) && x === unitArr?.[1]) continue;
      visit(x, k, depth + 1);
    }
  };
  visit(root, null, 0);
  return out;
}

// JSON in the question, also with single quotes and Python literals. Returns every top-level blob with its span.
function parseJsonish(str) {
  try { return JSON.parse(str); } catch { /* try a looser form */ }
  const fixed = str.replace(/'((?:[^'\\\n]|\\.)*)'/g, (m, inner) => JSON.stringify(inner)).replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "null").replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(fixed); } catch { return null; }
}
export function embeddedJsonSpans(text) {
  const s = String(text || "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const open = s[i];
    if (open !== "{" && open !== "[") continue;
    const close = open === "{" ? "}" : "]";
    let depth = 0, inStr = null;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (inStr) { if (c === "\\") j++; else if (c === inStr) inStr = null; continue; }
      if (c === '"') { inStr = c; continue; }
      if (c === open) depth++;
      else if (c === close && --depth === 0) {
        const v = parseJsonish(s.slice(i, j + 1));
        if (v && typeof v === "object" && (Array.isArray(v) ? v.length >= 0 && v.some((x) => x && typeof x === "object") || v.length === 0 && false : Object.keys(v).length)) { out.push({ value: v, start: i, end: j + 1 }); i = j; }
        break;
      }
    }
  }
  return out;
}
export function embeddedJsonSpan(text) { return embeddedJsonSpans(text)[0] || null; }
export const embeddedJson = (text) => embeddedJsonSpan(text)?.value ?? null;

// A small YAML reader for blocks of "key: value" lines with indentation and "- " list items.
const YAML_LINE = /^\s*(?:-\s+)?(?:"[^"]{1,40}"|'[^']{1,40}'|[\p{L}\p{N}_][\p{L}\p{N}_ .()\/&+-]{0,40}?)\s*:(?:\s+\S.*)?\s*$|^\s*-\s+\S.*$/u;
function yamlParse(lines) {
  const items = lines.map((l) => ({ ind: l.match(/^\s*/)[0].length, text: l.trim() })).filter((x) => x.text && !x.text.startsWith("#"));
  let i = 0;
  const scalar = (v) => {
    const t = v.trim().replace(/\s+#.*$/, "");
    if (/^".*"$|^'.*'$/.test(t)) return t.slice(1, -1);
    if (/^(?:true|false)$/i.test(t)) return /^true$/i.test(t);
    if (/^(?:null|~)$/i.test(t)) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
    return t;
  };
  const block = (ind) => (items[i] && /^-(?:\s|$)/.test(items[i].text) ? list(items[i].ind) : map(items[i] ? items[i].ind : ind));
  function map(ind) {
    const obj = {};
    while (i < items.length && items[i].ind === ind && !/^-(?:\s|$)/.test(items[i].text)) {
      const m = /^("?)([^:"]+?)\1\s*:(?:\s+(.*))?$/.exec(items[i].text);
      i++;
      if (!m) continue;
      const key = m[2].trim(), val = m[3];
      if (val == null || val === "") {
        if (i < items.length && (items[i].ind > ind || (items[i].ind === ind && /^-(?:\s|$)/.test(items[i].text)))) obj[key] = block(items[i].ind);
        else obj[key] = null;
      } else obj[key] = scalar(val);
    }
    return obj;
  }
  function list(ind) {
    const arr = [];
    while (i < items.length && items[i].ind === ind && /^-(?:\s|$)/.test(items[i].text)) {
      const dash = items[i].text.match(/^-\s*/)[0].length;
      const rest = items[i].text.slice(dash);
      if (/^[^:]+:(?:\s|$)/.test(rest)) {
        items[i] = { ind: ind + dash, text: rest };
        arr.push(map(ind + dash));
      } else { arr.push(scalar(rest)); i++; }
    }
    return arr;
  }
  const root = {};
  while (i < items.length) {
    const before = i;
    const v = block(items[i].ind);
    if (Array.isArray(v)) root[`items${before}`] = v; else Object.assign(root, v);
    if (i === before) i++;
  }
  return root;
}
// Line ranges that form YAML blocks: two or more key lines with nesting, list items or dates as keys.
function yamlBlocks(lines, skip, dateOf) {
  const blocks = [];
  let cur = [];
  const flush = () => {
    if (cur.length >= 2) {
      const ls = cur.map((li) => lines[li]);
      const nested = ls.some((l) => /^\s{2,}\S/.test(l) || /^\s*-\s+/.test(l));
      const dateKeys = ls.filter((l) => { const k = /^\s*(?:-\s+)?([^:]+):/.exec(l); return k && /\d/.test(k[1]) && dateOf(k[1]) && k[1].trim().length <= dateOf(k[1]).text.length + 4; }).length;
      if (nested || dateKeys >= 2) blocks.push([...cur]);
    }
    cur = [];
  };
  lines.forEach((l, i) => { if (!skip.has(i) && YAML_LINE.test(l) && !(l.includes("|") && splitCells(l))) cur.push(i); else flush(); });
  flush();
  return blocks;
}

// ---------- tables ----------
function isDateCell(c, fdc) {
  const t = String(c || "").trim();
  if (!t) return null;
  const d = fdc(t)[0];
  return d && t.length - d.text.length <= 5 ? d : null;
}
const METRIC = [["cta", /^(?:cta|closed to arrivals?)$/], ["ctd", /^(?:ctd|closed to departures?)$/], ["min_stay", /^(?:min|mlos|minlos|min los|min stay|minimum stay|minimum|los)(?: nights)?$/], ["max_stay", /^(?:max|maxlos|max stay|maximum stay|maximum)(?: nights)?$/], ["stop", /^(?:stop ?sell|stop|sold out|closed)$/], ["rate", /^(?:rates?|prices?|bar|cost|tariff|nightly rate|rate per night)(?: (?:usd|eur|gbp|aud|cad|sgd|chf|jpy|inr))?$/], ["rooms", /^(?:rooms?(?: left| available| remaining| open)?|avail(?:ability|able)?|allotments?|inventory|left|units|remaining)$/], ["status", /^(?:status|restrictions?|notes?)$/]];
function pivotCell(v, header) {
  const t = String(v || "").trim();
  if (!t) return {};
  if (/^\d{1,5}(?:\.\d+)?$/.test(t)) {
    const n = +t;
    if (/rate|price|bar|cost|tariff/.test(header.label) || header.cur || n > 30) return { rate: n, currency: header.cur || null };
    return n === 0 ? { rooms: 0, closed: true } : { rooms: n };
  }
  if (/^(?:-|n\/a|x|none|\u2014)$/i.test(t)) return { closed: true, closed_as: "has no availability" };
  return readRowText(t);
}
function readTables(lines, fdLine, asked) {
  const res = { rows: [], offers: [], stays: [], dataLines: new Set(), hotelNames: [] };
  let header = null;
  lines.forEach((line, li) => {
    const cells = splitCells(line);
    if (!cells || cells.length < 2) { header = null; return; }
    if (/^[\s|:\-+=]+$/.test(line)) { res.dataLines.add(li); return; }
    const fdc = (t) => fdLine(t, li);
    const dcs = cells.map((c) => isDateCell(c, fdc));
    const nDates = dcs.filter(Boolean).length;
    if (nDates >= 2 && !dcs[0] && nDates >= cells.filter((c) => c).length - 1) { header = { pivot: true, dates: dcs, label: normText(cells[0]), cur: headerCurrency(line) }; res.dataLines.add(li); return; }
    if (!nDates) {
      const hm = headerMap(cells);
      if (isHeader(hm, cells)) { header = { map: hm, cur: headerCurrency(line) }; res.dataLines.add(li); return; }
    }
    if (!header) return;
    if (header.pivot) {
      const label = String(cells[0] || "").trim();
      const metric = METRIC.find(([, re]) => re.test(normText(label)))?.[0] || null;
      CHANNEL_RE.lastIndex = 0;
      const kind = new RegExp(`^(?:${CHANNEL_RE.source})$`, "i").test(label) ? "channel" : "room type";
      header.dates.forEach((d, i) => {
        if (!d || i === 0) return;
        const v = String(cells[i] ?? "").trim();
        const dates = d.iso2 ? stayDates(d.iso, daysBetween(d.iso, d.iso2) + 1) : [d.iso];
        for (const iso of dates) {
          let row;
          if (metric === "rooms") row = /^\d+$/.test(v) ? { rooms: +v } : pivotCell(v, header);
          else if (metric === "rate") { const mon = moneyIn(v); row = mon.length ? { rate: mon[0].amount, currency: mon[0].currency } : toNum(v) != null ? { rate: toNum(v), currency: header.cur || null } : CLOSED_RE.test(v) || /^(?:-|n\/a)$/i.test(v) ? { closed: true } : {}; }
          else if (metric === "cta") row = TRUE_CELL.test(v) ? { cta: true } : {};
          else if (metric === "ctd") row = TRUE_CELL.test(v) ? { ctd: true } : {};
          else if (metric === "min_stay") row = toInt(v) ? { min_stay: toInt(v) } : {};
          else if (metric === "max_stay") row = toInt(v) ? { max_stay: toInt(v) } : {};
          else if (metric === "stop") row = TRUE_CELL.test(v) ? { closed: true } : {};
          else if (metric === "status") row = readRowText(v);
          else row = { ...pivotCell(v, header), unit: label, unit_kind: kind };
          if (row.rooms === 0) row.closed = true;
          res.rows.push({ date: iso, ...row, src: "table" });
        }
      });
      res.dataLines.add(li);
      return;
    }
    const m = header.map;
    res.dataLines.add(li);
    const hotelCell = m.hotel != null ? String(cells[m.hotel] || "").trim() : "";
    if (hotelCell) res.hotelNames.push(hotelCell);
    if (hotelCell && asked && !sameHotel(hotelCell, asked)) return;
    let unit = null;
    if (m.unit != null && cells[m.unit]) unit = cells[m.unit].trim();
    if (m.unit_or_rooms != null && cells[m.unit_or_rooms] && !/^\d+$/.test(cells[m.unit_or_rooms].trim())) unit = cells[m.unit_or_rooms].trim();
    const unitFields = unit ? { unit, unit_kind: m.unit_kind || "room type" } : {};
    if (m.date != null) {
      const d = fdc(cells[m.date] || "")[0] || fdc(line)[0];
      if (!d) return;
      const dates = d.iso2 ? stayDates(d.iso, daysBetween(d.iso, d.iso2) + 1) : [d.iso];
      for (const iso of dates) res.rows.push({ ...rowFromCells(cells, m, iso, header.cur), ...unitFields, src: "table" });
    } else if (m.check_in != null) {
      const ci = fdc(cells[m.check_in] || "")[0]?.iso;
      if (!ci) return;
      const co = m.check_out != null ? fdc(cells[m.check_out] || "")[0]?.iso : m.nights != null && toInt(cells[m.nights]) ? addDays(ci, toInt(cells[m.nights])) : null;
      const r = rowFromCells(cells, m, ci, header.cur);
      const available = r.closed ? false : r.rooms != null ? r.rooms > 0 : r.open || r.total != null || r.rate != null ? true : null;
      const statusCell = m.status != null ? String(cells[m.status] || "").trim() : "";
      if (available != null) res.stays.push({ check_in: ci, check_out: co, available, total: r.total ?? null, lowest: r.rate ?? null, rooms: r.rooms ?? null, currency: r.currency || header.cur || null, cue: statusCell ? `status ${statusCell}` : r.closed ? r.closed_as || "closed" : r.rooms != null ? `${r.rooms} rooms` : "a quoted price" });
    } else if (unit) {
      const r = rowFromCells(cells, m, null, header.cur);
      const avail = !r.closed && (r.rooms == null || r.rooms > 0) && (r.rate != null || r.total != null || !!r.open || (r.rooms ?? 0) > 0);
      res.offers.push({ channel: unit, unit_kind: m.unit_kind || "room type", rate: avail ? (r.rate ?? r.total ?? null) : null, basis: r.rate == null && r.total != null ? "total" : "night", available: avail, rooms: r.rooms ?? null, currency: r.currency || header.cur || null });
    }
  });
  return res;
}

// ---------- free-text rows ----------
// A date with state words after it ("11 Mar: 0 rooms, stop-sell"), or state words before it ("has 3 rooms left on
// 12 March", "is closed for renovation from 1 to 15 January"). Dates inside a request clause only count in the
// first form and never when the words before them name the stay ("arriving on", "for").
function readTextRows(lines, skip, fdLine) {
  const rows = [];
  const consumed = new Map();
  const consume = (li, a, b) => { if (!consumed.has(li)) consumed.set(li, []); consumed.get(li).push([a, b]); };
  lines.forEach((line, li) => {
    if (skip.has(li)) return;
    const ds = fdLine(line, li);
    if (!ds.length) return;
    const pieces = textPieces(line);
    const quotes = quotedSnippets(line).map((qs) => {
      const start = qs.start, end = qs.start + qs.text.length + 3;
      const pc = pieces.find((p) => start >= p.start && start < p.end + 1);
      CHANNEL_RE.lastIndex = 0;
      return { start, end, channel: new RegExp(CHANNEL_RE.source, "i").test(line.slice(pc ? pc.start : 0, start)) };
    });
    let prevState = null, prevPiece = null, lastB = 0;
    let label = line.slice(0, ds[0].start);
    if (!label.trim() && li > 0 && !fdLine(lines[li - 1], li - 1).length) label = lines[li - 1];
    // The context word ("allotments", "rates") is the last one before each date, so a list that starts after the
    // asked stay ("... from 2027-02-04: allotments Feb 4: 2, Feb 5: 0") still reads as room counts.
    const ctxOf = (upto) => {
      const text = (label.length > upto ? label : line.slice(0, upto));
      const lastIdx = (re) => { let k = -1; for (const m of text.matchAll(re)) k = m.index; return k; };
      const roomsAt = lastIdx(/\b(?:inventory|availability|avail|allotments?|rooms|vacanc\w*|units|left)\b/gi), rateAt = lastIdx(/\b(?:rates?|prices?|bar|tariffs?|nightly|costs?)\b/gi);
      return { kind: roomsAt < 0 && rateAt < 0 ? null : roomsAt > rateAt ? "rooms" : "rate",
        cur: normCurrency((normText(text).match(new RegExp(`\\b${CUR_CODE}\\b`, "i")) || [])[0]) };
    };
    // Two dates form a range with "to", "through" or a dash, and with "and" only after "between".
    const pairAt = (k) => {
      if (!ds[k + 1]) return false;
      const between = line.slice(ds[k].end, ds[k + 1].start);
      if (/^\s*(?:-|\u2013|to|through|thru|until|till)\s*$/i.test(between)) return true;
      return /^\s*and\s*$/i.test(between) && /\bbetween\s+(?:the\s+)?(?:nights?\s+of\s+)?$/i.test(line.slice(Math.max(0, ds[k].start - 24), ds[k].start));
    };
    const pieceOf = (dd) => pieces.find((p) => dd.start >= p.start && dd.start < p.end + 1) || { start: 0, end: line.length, question: false, text: line };
    const afterOf = (k) => {
      const pc = pieceOf(ds[k]);
      const ns = ds[k + 1] && ds[k + 1].start < pc.end ? ds[k + 1].start : pc.end;
      return line.slice(ds[k].end, ns).split(/(?<=[.!?;])\s+|,\s+(?=(?:can|could|will|would|does|do|a guest|the guest|guests?|we|i|please|what|how|and (?:can|could|is|a guest|the guest))\b)/i)[0];
    };
    // Lists of dates that share one state written after the last of them ("June 3 and June 4 as available at $199 and
    // $219", "except March 12 and March 13, which are sold out").
    const group = new Map();
    for (let k = 0; k < ds.length; k++) {
      let j = k;
      while (ds[j + 1] && !pairAt(j) && !ds[j].iso2 && /^\s*(?:,|,?\s*(?:and|&|or)|\/)\s*$/i.test(line.slice(ds[j].end, ds[j + 1].start))) j++;
      if (j > k) for (let x = k; x <= j; x++) group.set(x, { first: k, last: j });
      k = j;
    }
    for (let i = 0; i < ds.length; i++) {
      const d = ds[i];
      const { kind: ctxKind, cur: ctxCur } = i === 0 ? ctxOf(ds[0].start) : ctxOf(d.start);
      const g = group.get(i);
      if (g && g.first === i && !pieceOf(d).question && !META_LEAD.test(line.slice(Math.max(0, d.start - 32), d.start))) {
        let pre = line.slice(Math.max(pieceOf(d).start, i ? ds[i - 1].end : 0, lastB), d.start).replace(/_/g, " ");
        if (i > 0 && pre.includes(", ")) pre = pre.slice(pre.lastIndexOf(", ") + 2);
        const preState = (CTA_RE.test(pre) || CTD_RE.test(pre) || CLOSED_RE.test(pre) || STATE_BEFORE.test(pre)) && !REQUEST_WORDS.test(pre);
        const tail = afterOf(g.last).replace(/^\s*,\s*/, " ").split(/,?\s+(?:but|while|whereas|however)\s+|;|,\s+(?=(?:\w+\s+){0,3}?(?:sold|closed|open|available|full|no\b|stop))/i)[0];
        const tailOk = (statePolarity(tail).available != null || moneyIn(tail).length) && !/\b(?:show(?:ed|s)?|return(?:ed|s)?|list(?:ed|s)?|said|says)\b/i.test(tail);
        // State before the list ("open on the 1st, 2nd and 3rd at $159") with a rate after it, or state after it.
        let tailRow = null;
        if (preState) {
          const pr = readRowText(pre);
          const tr = tailOk ? readRowText(tail) : {};
          tailRow = { ...pr, ...(tr.rate != null && !tr.closed ? { rate: tr.rate, currency: tr.currency } : {}) };
        } else if (tailOk) tailRow = readRowText(tail);
        if (tailRow && Object.keys(tailRow).length) {
          const mon = moneyIn(tail);
          const n = g.last - g.first + 1;
          for (let x = g.first; x <= g.last; x++) {
            const own = mon.length === n ? { rate: mon[x - g.first].amount, currency: mon[x - g.first].currency || tailRow.currency } : {};
            rows.push({ date: ds[x].iso, ...tailRow, ...own, src: "text" });
          }
          const bEnd = ds[g.last].end + (tailOk ? tail.replace(/[.!?,\s]+$/, "").length : 0);
          consume(li, preState ? d.start - pre.length : d.start, bEnd);
          lastB = Math.max(lastB, bEnd);
          prevState = tailRow; prevPiece = pieceOf(d);
          i = g.last;
          continue;
        }
      }
      const piece = pieces.find((p) => d.start >= p.start && d.start < p.end + 1) || { start: 0, end: line.length, question: false, text: line };
      if (piece !== prevPiece) { prevState = null; prevPiece = piece; }
      const isQuestion = piece.question;
      // The words before this date start after the previous date and after the segment read for it.
      const prevEnd = Math.min(d.start, Math.max(piece.start, i ? ds[i - 1].end : 0, lastB));
      const nextStart = ds[i + 1] && ds[i + 1].start < piece.end ? ds[i + 1].start : piece.end;
      // After an earlier date in the same sentence, only the words after the last comma belong to this date.
      let before = line.slice(prevEnd, d.start);
      if (i > 0 && before.includes(", ")) before = before.slice(before.lastIndexOf(", ") + 2);
      const lead = line.slice(Math.max(0, d.start - 32), d.start);
      // The words after a date end at a sentence end or where a question starts. "is" and "are" without a comma are
      // the verb of the data ("the 12 April night is closed to arrival").
      const after = line.slice(d.end, nextStart).split(/(?<=[.!?;])\s+|,\s+(?=(?:can|could|is|are|will|would|does|do|a guest|the guest|guests?|we|i|please|what|how|which|and (?:can|could|is|a guest|the guest))\b)|\s+(?=(?:can|could|will|would|does|do|a guest|the guest|guests?|please|what|how|which|and (?:can|could|a guest|the guest))\b)/i)[0];
      const afterTrim = after.replace(/^\s*[:=\-\u2013(|]?\s*/, "");
      const afterClause = after.split(/\s+(?:and|but|while|whereas)\s+|[,;]/i)[0].replace(/[.!?]+\s*$/, "");
      const afterLen = after.replace(/[.!?]+\s*$/, "").length;
      if (META_LEAD.test(lead)) continue;
      // A date inside a channel's quoted message ("Booking.com said 'We have no availability here between ...'") is
      // that channel's result, read with the other channel offers.
      if (quotes.some((qs) => d.start > qs.start && d.end <= qs.end && qs.channel)) continue;
      // "On 2025-02-03 I searched ...": the date of the search, not a stay night.
      if (/\bon\s*$/i.test(lead) && META_AFTER_RE.test(after)) continue;
      // Range pairs: "from 2025-01-01 to 2025-01-15", "between 4 and 6 May".
      const pairNext = pairAt(i) ? ds[i + 1] : null;
      const inPair = (i > 0 && pairAt(i - 1)) || !!pairNext || !!d.iso2;
      CHANNEL_RE.lastIndex = 0;
      const channelFirst = !inPair && !REQUEST_LEAD.test(lead) && new RegExp(`^(?:${CHANNEL_RE.source})`, "i").test(afterTrim) && moneyIn(after).length > 0;
      // The second date of a pair ("2025-06-02 to 2025-06-04: ...") ends a stay; what follows describes the stay.
      const secondOfPair = i > 0 && pairAt(i - 1);
      const yesNoCell = /^\s*[:=\-\u2013|]\s*(?:yes|no|y|n|true|false|ok)\s*(?:[|,;.]|$)/i.test(after);
      const labelCell = /^\s*[:=]\s*(?:inventory|rooms?(?:\s+left|\s+available)?|avail\w*|allot\w*|left|status|vacanc\w*)\b/i.test(after) && ROW_SIGNAL.test(after) && /\d|closed|sold|full|none|no\b|open|available/i.test(after);
      const afterForm = !secondOfPair && (channelFirst || yesNoCell || labelCell || /^\s*[:=\-\u2013(|]?\s*(\d|stop|closed|sold|cta|ctd|open|mlos|min|max|no\b|full|available|unavailable|blocked|complet|n\/a|wait|[$\u20ac\u00a3\u00a5\u20b9]|usd|eur|gbp|sgd|aud|cad|\|)/i.test(after) && ROW_SIGNAL.test(after));
      const beforeN = before.replace(/_/g, " ");
      const beforeRule = (CTA_RE.test(beforeN) || CTD_RE.test(beforeN) || CLOSED_RE.test(beforeN) || !!firstInt(MINSTAY_RES, beforeN) || STATE_BEFORE.test(beforeN) || /\b(?:rooms?(?: left| available| remaining)?|availability|inventory|left|remaining)\s*[:=]\s*\d/i.test(beforeN)) && !REQUEST_WORDS.test(beforeN);
      // "5 rooms on 10 Feb, 0 on 11 Feb and 3 on 12 Feb": a bare count after a counted state keeps that state.
      const countConn = prevState && prevState.rooms != null && /^[\s,;]*(?:and\s+|but\s+)?(\d{1,3})\s+(?:rooms?\s+)?(?:left\s+|available\s+|remaining\s+)?(?:on|for)\s*(?:the\s+)?$/i.exec(before);
      const connector = /^[\s,;]*(?:and|&|as well as|plus|or)?\s*(?:also\s+)?(?:again\s+)?(?:on|for|from)?\s*(?:the\s+)?$/i.test(before);
      let r = null, a = d.start, b = d.end, units = null;
      // A result written after a date: "for 2027-03-10 the search returned no rooms", "check-in 19 May showed 4 rooms
      // at SGD 280", and after a range: "2027-06-01 to 2027-06-03 sold out" (the nights of that stay).
      CHANNEL_RE.lastIndex = 0;
      const resClause = after.replace(/^\s*[,:]\s*/, " ").split(/,?\s+(?:but|while|whereas|however)\s+|;|,\s+(?=(?:check|for|on|and on|while|whereas|then)\b)/i)[0];
      // "On 2025-01-10 the search showed rooms from $142 for 2025-02-07": the next date is the one the result is for.
      const nextIsTarget = ds[i + 1] && line.slice(d.end, ds[i + 1].start) === after && resClause.trim() === after.replace(/^\s*[,:]\s*/, "").trim() && /\b(?:for|on|from|between|of|check[\s-]?in|arriv\w*)\s*[:=]?\s*(?:the\s*)?(?:night\s+of\s+)?$/i.test(after);
      ROOM_TYPE_RE.lastIndex = 0;
      const manyUnits = [...resClause.matchAll(ROOM_TYPE_RE)].length >= 2 || /\broom types?\b|\bchannels\b|\bproviders\b/i.test(resClause);
      const outLabel = /(?:check[\s_-]?out|chk[\s_-]?out|checking out|depart\w*)\s*(?:on\s*)?(?:the\s*)?[:=]?\s*(?:\b(?:mon|tue|wed|thu|fri|sat|sun)\w*\.?,?\s*)?$/i.test(lead);
      const resultAfter = !isQuestion && !beforeRule && !nextIsTarget && !afterForm && !manyUnits && !outLabel && RESULT_AFTER_RE.test(after) && !new RegExp(CHANNEL_RE.source, "i").test(resClause) && (statePolarity(resClause).available != null || moneyIn(resClause).length > 0);
      const rangeOf = secondOfPair && ds[i - 1].iso < d.iso ? [ds[i - 1].iso, d.iso] : d.iso2 && !afterForm ? [d.iso, d.iso2] : null;
      const pairResult = !!rangeOf && !isQuestion && !resultAfter && /^\s*[:=\-\u2013]?\s*(?:(?:is|are|was|were)\s+)?(?:sold[\s-]?out|fully booked|booked up|closed|no (?:rooms|availability|vacanc\w*)|available|open|unavailable|full|stop[\s-]?sell|wait[\s-]?list|on request|\d+\s+rooms?|[$\u20ac\u00a3\u00a5\u20b9]|(?:usd|eur|gbp|sgd|aud|cad|chf|jpy|inr)\b)/i.test(after);
      if ((resultAfter && !inPair) || ((resultAfter || pairResult) && rangeOf)) {
        r = readRowText(resultAfter ? resClause : afterClause);
        if (r.rate == null) { const t2 = readRowText(after); if (t2.rate != null) { r.rate = t2.rate; r.currency = t2.currency; } }
        if (!Object.keys(r).length) continue;
        const nightsOf = rangeOf ? stayDates(rangeOf[0], Math.max(1, daysBetween(rangeOf[0], rangeOf[1]))) : [d.iso];
        for (const iso of nightsOf) rows.push({ date: iso, ...r, src: "text" });
        // The words of the result are data; the dates stay in the request text so a range can still name the stay.
        const bEnd = d.end + (resultAfter ? after.indexOf(resClause.trim()) + resClause.trim().length : afterLen);
        consume(li, rangeOf ? d.end : d.start, bEnd);
        lastB = Math.max(lastB, bEnd);
        prevState = r;
        continue;
      }
      if (afterForm && !(isQuestion && REQUEST_LEAD.test(lead) && !/^\s*[:=]/.test(after))) {
        if (/^\s*\|/.test(after) && after.split("|").length >= 3) r = readRowCells(after) || readRowText(after);
        else {
          ROOM_TYPE_RE.lastIndex = 0;
          const rts = [...after.matchAll(ROOM_TYPE_RE)];
          if (rts.length >= 2 || (rts.length === 1 && rts[0].index < 8)) {
            units = rts.map((m, k) => ({ unit: m[0].trim(), seg: after.slice(m.index + m[0].length, rts[k + 1]?.index ?? after.length) }));
          }
          r = readRowText(after);
        }
        b = d.end + afterLen;
      } else if (ctxKind && !secondOfPair && !(isQuestion && REQUEST_LEAD.test(lead)) && new RegExp(`^\\s*[:=\\-\\u2013]?\\s*(?:(?:${CUR_CODE}|[$\u20ac\u00a3\u00a5\u20b9])\\s*)?\\d{1,5}(?:[.,]\\d{1,2})?\\s*(?:[|,;\\/]|\\.(?:\\s|$)|$)`, "i").test(after)) {
        const curHere = normCurrency((after.match(new RegExp(`\\b${CUR_CODE}\\b`, "i")) || after.match(/[$\u20ac\u00a3\u00a5\u20b9]/) || [])[0]);
        const n = toNum(after.replace(new RegExp(`(?:${CUR_CODE}|[$\u20ac\u00a3\u00a5\u20b9])`, "i"), ""));
        r = ctxKind === "rooms" && !curHere ? (n === 0 ? { rooms: 0, closed: true } : { rooms: n }) : { rate: n, ...((curHere || ctxCur) ? { currency: curHere || ctxCur } : {}) };
        b = d.end + (new RegExp(`^\\s*[:=\\-\\u2013]?\\s*(?:(?:${CUR_CODE}|[$\u20ac\u00a3\u00a5\u20b9])\\s*)?\\d{1,5}(?:[.,]\\d{1,2})?`, "i").exec(after) || [""])[0].length;
      } else if (!isQuestion && beforeRule) {
        const sentenceRest = line.slice(d.end).split(/[.!?](?:\s|$)/)[0];
        const seg = /allot|block|contracted/i.test(before) ? `${before} ${sentenceRest}` : before;
        r = readRowText(seg);
        const tail = readRowText(afterClause);
        if (r.rate == null && tail.rate != null) { r.rate = tail.rate; r.currency = tail.currency; }
        const idx = [CTA_RE, CTD_RE, CLOSED_RE, STATE_BEFORE, ...MINSTAY_RES].map((re) => { const m = re.exec(before); return m ? m.index : Infinity; });
        a = prevEnd + Math.min(...idx.filter(Number.isFinite), 0 + before.length);
        b = d.end + (seg === before ? (Object.keys(tail).length ? afterClause.length : 0) : sentenceRest.length);
        prevState = r;
      } else if (!isQuestion && countConn) {
        const n = +countConn[1];
        r = { ...prevState, rooms: n, ...(n === 0 ? { closed: true, closed_as: undefined } : { closed: undefined, open: true }) };
        const tail = readRowText(afterClause);
        if (tail.rate != null) { r.rate = tail.rate; r.currency = tail.currency; }
        a = prevEnd;
        b = d.end + afterClause.length;
      } else if (!isQuestion && connector && prevState) {
        const tail = readRowText(afterClause);
        // A date with its own state after it ("June 5 as sold out") keeps that state, not the one before.
        r = tail.closed || tail.open ? tail : { ...prevState, ...(tail.rate != null ? { rate: tail.rate, currency: tail.currency } : {}), ...(tail.rooms != null ? { rooms: tail.rooms } : {}) };
        a = prevEnd;
        b = d.end + afterClause.length;
      } else if (!isQuestion && !REQUEST_LEAD.test(lead) && after.length < 70 && ROW_SIGNAL.test(after) && !/\b(show(?:ed|s)?|return(?:ed|s)?|list(?:ed|s)?|display(?:ed|s)?|report(?:ed|s)?|said|says)\b/i.test(after)) {
        r = readRowText(after);
        b = d.end + afterLen;
      }
      if (!r || (!Object.keys(r).length && !units)) continue;
      let dates = d.iso2 ? stayDates(d.iso, daysBetween(d.iso, d.iso2) + 1) : [d.iso];
      // A state read before a range covers every date of the range.
      if (pairNext && (beforeRule || (connector && prevState)) && !afterForm && pairNext.iso > d.iso && daysBetween(d.iso, pairNext.iso) <= 62) {
        dates = stayDates(d.iso, daysBetween(d.iso, pairNext.iso) + 1);
        // "fully booked for 17 to 19 January": the range is the stay itself, so its dates stay in the request text.
        // The range dates stay in the request text: a range with a state before it may be the stay itself.
        b = Math.min(b, d.start);
        i++;
      }
      for (const iso of dates) {
        if (units) for (const u of units) rows.push({ date: iso, ...readRowText(u.seg), unit: u.unit, unit_kind: "room type", src: "text" });
        else rows.push({ date: iso, ...r, src: "text" });
      }
      consume(li, a, b);
      lastB = Math.max(lastB, b);
    }
  });
  return { rows, consumed };
}

// Merge rows: later rows for the same date (and the same channel or room type) refine earlier ones.
function mergeRows(rows) {
  const byKey = new Map();
  for (const r of rows) {
    const k = `${r.date}|${r.unit ? roomKey(r.unit) || normText(r.unit) : ""}`;
    byKey.set(k, { ...(byKey.get(k) || {}), ...r });
  }
  return [...byKey.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
// Channels or room types present in the rows, and the rows for one of them (rows without a unit apply to all).
export function unitsOf(rows) {
  const seen = new Map();
  for (const r of rows) if (r.unit && !seen.has(roomKey(r.unit) || normText(r.unit))) seen.set(roomKey(r.unit) || normText(r.unit), { unit: r.unit, unit_kind: r.unit_kind || "room type" });
  return [...seen.values()];
}
export function rowsForUnit(rows, unit) {
  const k = roomKey(unit) || normText(unit);
  const shared = rows.filter((r) => !r.unit);
  const own = rows.filter((r) => r.unit && (roomKey(r.unit) || normText(r.unit)) === k);
  const byDate = new Map();
  for (const r of [...shared, ...own]) byDate.set(r.date, { ...(byDate.get(r.date) || {}), ...r });
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ---------- later results ----------
const LATER_RE = /\b(?:but|however|then|later|now|afterwards|subsequently|by the time|second (?:search|check|look|attempt|time)|latest|updated|re-?(?:ran|run|checked|searched|loaded)|again|after (?:a )?refresh(?:ing)?|on refresh|minutes later|hours later|next (?:search|check)|no longer|(?:the )?same (?:day|evening|night|afternoon)|that (?:evening|afternoon)|later that day|by (?:the )?(?:evening|afternoon|noon|night))\b/i;
function laterResult(text, ref) {
  const s = String(text || "");
  let lastChannel = -1;
  CHANNEL_RE.lastIndex = 0;
  for (const m of s.matchAll(CHANNEL_RE)) lastChannel = m.index;
  let best = null;
  // Clauses that start with a search date ("on 2027-02-05 the same search returned ..."): the latest such date wins.
  const searchDate = (clause) => {
    const d = findDates(clause, ref)[0];
    return d && /\b(?:on|at|by)\s*$/i.test(clause.slice(0, d.start)) && META_AFTER_RE.test(clause.slice(d.end)) ? d : null;
  };
  let firstSearch = null;
  for (const p of textPieces(s).filter((x) => !x.question)) {
    const re = /,?\s+(?=(?:but|however|then|yet|although|whereas)\b)|;\s+|,?\s+(?=and\b[^,;.]*?\b(?:the )?same (?:day|evening|night|afternoon)\b)/gi;
    const cuts = [0];
    for (let m; (m = re.exec(p.text));) cuts.push(m.index);
    cuts.push(p.text.length);
    for (let k = 0; k < cuts.length - 1; k++) {
      const clause = p.text.slice(cuts[k], cuts[k + 1]);
      const at = p.start + cuts[k];
      const sd = searchDate(clause.replace(/^[,;\s]+/, ""));
      if (sd && !firstSearch) { firstSearch = sd.iso; continue; }
      const laterSearch = sd && firstSearch && sd.iso > firstSearch;
      if (k === 0 && !laterSearch) continue;
      const own = findDates(clause, ref).filter((d) => !(laterSearch && d.iso === sd.iso));
      if (at < lastChannel || !(LATER_RE.test(clause) || laterSearch) || own.length) continue;
      CHANNEL_RE.lastIndex = 0;
      if (new RegExp(CHANNEL_RE.source, "i").test(clause)) continue;
      const pol = statePolarity(clause);
      if (pol.available == null) continue;
      const mon = moneyIn(clause);
      best = { available: pol.available, cue: pol.cue, rooms: pol.rooms, lowest: pol.available && mon.length ? Math.min(...mon.map((x) => x.amount)) : null, total: null, currency: mon[0]?.currency || null, text: clause.replace(/^[,;\s]*(?:(?:but|however|then|yet|although|whereas|and)\b[,\s]*)?/i, "").trim(), at, later: true };
    }
  }
  return best;
}

// ---------- group blocks ----------
// A group block or allotment written in prose: its size, the rooms picked up or left, the release (cut-off) date
// and the nights it covers. Returns { size, picked, left, release, dates } or null when no block is described.
const BLOCK_WORD = /\b(?:block|allot(?:ment|ted)|allocation|contracted rooms|courtesy hold|room hold)\b/i;
function readBlock(text, fd) {
  const pieces = textPieces(text).filter((p) => !p.question);
  const s = pieces.map((p) => p.text).join(" ").replace(/_/g, " ");
  if (!BLOCK_WORD.test(s)) return null;
  const NOT_SIZE = String.raw`(?!\s+(?:are\s+|were\s+|have\s+been\s+|had\s+been\s+|already\s+)?(?:picked|sold|booked|taken|used|left|remaining|unsold|still|open|available|reserved|needed|required|requested|more))`;
  const sizeM = new RegExp(String.raw`\b(?:block|allot(?:ment|ted)|allocation|hold)\b[^.;]{0,80}?(?:\b(?:of|has|had|with|holds?|held|is|was|contains|totals?|totalling)|:)\s+(\d{1,4})[\s-]+rooms?\b${NOT_SIZE}`, "i").exec(s)
    || /\b(\d{1,4})[\s-]+rooms?\s+(?:are\s+|were\s+|have been\s+)?(?:blocked|held|allotted|contracted|set aside|reserved for the group|in (?:the|a|its|our|their) (?:group |room )?(?:block|allotment))\b/i.exec(s)
    || /\b(\d{1,4})[\s-]+room\s+(?:group\s+)?(?:block|allotment|allocation|hold)\b/i.exec(s)
    || /\b(?:block|allotment|allocation)\s*(?:size)?\s*(?:of|is|=|:)\s*(\d{1,4})\b(?![-/.]\d)/i.exec(s);
  const pickM = /\b(\d{1,4})\s+(?:rooms?\s+)?(?:(?:are|have been|had been|already|were|was|been|is)\s+)*(?:picked[\s-]?up|sold|booked|taken|used|reserved|consumed|claimed)\b/i.exec(s)
    || /\bpick[\s-]?up\s*(?:of|is|was|=|:)?\s*(\d{1,4})\b/i.exec(s) || /\b(?:picked[\s-]?up|sold|booked)\s*(?:=|:)\s*(\d{1,4})\b/i.exec(s);
  const leftM = /\b(\d{1,4})\s+(?:rooms?\s+)?(?:(?:are|were|is|remain)\s+)?(?:unsold|remaining|left|still available|still open|unused|not yet picked up)\b/i.exec(s);
  const size = sizeM ? +sizeM[1] : null;
  const picked = pickM && (!sizeM || pickM.index !== sizeM.index) ? +pickM[1] : null;
  let left = null;
  if (size != null && picked != null && picked <= size) left = size - picked;
  else if (leftM) left = +leftM[1];
  else left = allotmentLeft(` ${s} `);
  let release = null;
  const ds = fd(s);
  for (const d of ds) if (/(?:release(?:d)?|cut[\s-]?off|cutoff|deadline)(?:\s+date)?(?:\s+(?:of|on|is|was|by))?\s*[:=]?\s*$/i.test(s.slice(Math.max(0, d.start - 40), d.start))) { release = d.iso; break; }
  // A block with a release date but no pickup: its size is what it holds until that date.
  if (left == null && size != null && release) left = size;
  if (left == null) return null;
  // The nights the block covers: the dates of the sentence that gives its size, other than release and as-of dates.
  let dates = null;
  if (sizeM) {
    const piece = pieces.find((p) => p.text.includes(sizeM[0].trim().slice(0, 30))) || null;
    if (piece) {
      const own = fd(piece.text).filter((d) => !META_LEAD.test(piece.text.slice(Math.max(0, d.start - 40), d.start)));
      const r = own.find((d) => d.iso2);
      const pair = own.findIndex((d, i) => own[i + 1] && /^\s*(?:-|to|through|thru|until|till)\s*$/i.test(piece.text.slice(d.end, own[i + 1].start)));
      if (r) dates = stayDates(r.iso, Math.max(1, daysBetween(r.iso, r.iso2)));
      else if (pair >= 0 && own[pair + 1].iso > own[pair].iso) dates = stayDates(own[pair].iso, daysBetween(own[pair].iso, own[pair + 1].iso));
      else if (own.length) dates = own.map((d) => d.iso);
    }
  }
  return { size, picked, left, release, dates };
}

// Split the question into data (rows, rules, offers, statements) and the request text that names the stay.
export function parseCarriedData(question, opts = {}) {
  const full = String(question || "");
  const ref = opts.ref || todayIso();
  const jsons = embeddedJsonSpans(full);
  let text = full;
  for (const js of [...jsons].reverse()) text = `${text.slice(0, js.start)} (recorded data) ${text.slice(js.end)}`;
  const kvObjects = [];
  // Inline key=value pairs ("status=AVAILABLE; nights=2; total_price=EUR 410").
  const KV = /\b([a-z][a-z_ -]{1,24}?)\s*=\s*([^;,|\n=]+?)\s*(?=[;,|\n]|$|\s+[a-z_]+\s*=)/gi;
  const QKV = /['"]([a-z][a-z_ -]{1,24})['"]\s*:\s*['"]?([^,;}'"\n]+)['"]?/gi;
  text = text.split("\n").map((line) => {
    const qp = [...line.matchAll(QKV)];
    if (qp.length >= 2 && qp.some((m) => /status|avail|room|left|rate|price|total|night|check|chk|currency/i.test(m[1]))) {
      kvObjects.push(Object.fromEntries(qp.map((m) => [m[1].trim(), m[2].trim()])));
      line = `${line.slice(0, qp[0].index)} (recorded data) ${line.slice(qp[qp.length - 1].index + qp[qp.length - 1][0].length)}`;
    }
    const pairs = [...line.matchAll(KV)];
    if (pairs.length < 2 || !pairs.some((m) => /status|avail|room|left|rate|price|total|night|check|chk|arriv|depart|date|currency|min|max|cta|ctd/i.test(m[1]))) return line;
    kvObjects.push(Object.fromEntries(pairs.map((m) => [m[1].trim(), m[2].trim()])));
    return `${line.slice(0, pairs[0].index)} (recorded data) ${line.slice(pairs[pairs.length - 1].index + pairs[pairs.length - 1][0].length)}`;
  }).join("\n");
  const ORD_N = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7 };
  const nightRows = [];
  for (const m of text.matchAll(/\b(?:night\s*(\d{1,2})|(first|second|third|fourth|fifth|sixth|seventh)\s+night)\s*[:=\-\u2013]\s*([^.;\n]{2,80})/gi)) {
    const n = m[1] ? +m[1] : ORD_N[m[2].toLowerCase()];
    const row = readRowText(m[3]);
    if (n && Object.keys(row).length) nightRows.push({ n, row });
  }
  const weekdayRows = [];
  {
    const WDN = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day)?s?";
    const MT = `(?:${CUR_SYM}\\s?\\d[\\d,.]*|\\b${CUR_CODE}\\s?\\d[\\d,.]*|\\d[\\d,.]*\\s?${CUR_CODE}\\b)`;
    const A = new RegExp(`(${MT})\\s+(?:a night\\s+|per night\\s+|nightly\\s+)?(?:on|for)\\s+(?:the\\s+)?${WDN}(?:\\s+nights?)?\\b`, "gi");
    const B = new RegExp(`\\b${WDN}(?:\\s+nights?)?\\s*(?:[:=\\-\\u2013]|\\bis\\b|\\bare\\b)?\\s*(${MT}|available|open|sold[\\s-]?out|closed|full|no rooms|unavailable|(?:\\d{1,3}\\s+rooms?(?:\\s+left)?))(?![\\w-])`, "gi");
    for (const m of text.matchAll(A)) weekdayRows.push({ wd: WEEKDAYS[weekdayIndex(m[2])], row: readRowText(m[1]) });
    for (const m of text.matchAll(B)) if (!/^\s*\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text.slice(m.index + m[1].length, m.index + m[1].length + 12))) weekdayRows.push({ wd: WEEKDAYS[weekdayIndex(m[1])], row: readRowText(m[2]) });
    // Clauses with one weekday and a state ("has rooms on Friday but is sold out on Saturday", "Saturday has rooms").
    const seenWd = new Set(weekdayRows.map((w) => w.wd));
    for (const p of textPieces(text).filter((x) => !x.question)) {
      for (const clause of p.text.split(/,|;|\bbut\b|\bwhile\b|\bwhereas\b|\band\b(?=\s+(?:is|are|was|were|has|have|had|on|the)\b)/i)) {
        const wds = [...clause.matchAll(new RegExp(`\\b${WDN}\\b`, "gi"))];
        if (wds.length !== 1 || /s$/i.test(wds[0][0]) && !/^(?:tues|thurs)$/i.test(wds[0][0]) || findDates(clause).length) continue;
        if (/\b(?:spa|restaurant|pool|gym|bar|breakfast|parking|shuttle|reception|front desk|lounge|kitchen|bistro|club|museum|office)\b/i.test(clause) || CTA_RE.test(clause) || CTD_RE.test(clause) || firstInt(MINSTAY_RES, clause)) continue;
        const wd = WEEKDAYS[weekdayIndex(wds[0][1])];
        if (seenWd.has(wd) || statePolarity(clause).available == null) continue;
        const row = readRowText(clause);
        if (Object.keys(row).length) { weekdayRows.push({ wd, row }); seenWd.add(wd); }
      }
    }
  }
  const lines = text.split(/\r?\n/);
  const lineOff = [];
  { let o = 0; for (const l of lines) { lineOff.push(o); o += l.length + 1; } }
  // A yearless date takes the year of the nearest dated mention anywhere in the question.
  const given = findDates(text, ref, { yearHint: opts.yearHint }).filter((d) => d.year_given);
  const yearAt = (pos) => {
    if (!given.length) return null;
    let best = given[0];
    for (const g of given) if (Math.abs(g.start - pos) < Math.abs(best.start - pos)) best = g;
    return +best.iso.slice(0, 4);
  };
  const fdLine = (t, li) => findDates(t, ref, { yearHint: opts.yearHint, yearAt: (p) => yearAt((lineOff[li] || 0) + p) });
  const fdAny = (t) => { const d = findDates(String(t), ref, { yearHint: opts.yearHint, yearAt: (p) => yearAt(p) })[0]; return d || null; };

  const struct = { rows: [], offers: [], stays: [], stay: {}, hotel: null, city: null, currency: null };
  const addStruct = (v) => {
    const r = readStructured(v, fdAny);
    struct.rows.push(...r.rows); struct.offers.push(...r.offers); struct.stays.push(...r.stays);
    if (!struct.stay.check_in && r.stay.check_in) struct.stay = r.stay;
    struct.hotel = struct.hotel || r.hotel; struct.city = struct.city || r.city; struct.currency = struct.currency || r.currency;
  };
  for (const js of jsons) addStruct(js.value);
  for (const v of kvObjects) addStruct(v);
  // 1. Tables with a header row (markdown, CSV, tab separated), including date-column and room-type tables.
  const tab = readTables(lines, fdLine, opts.asked);
  const dataLines = new Set(tab.dataLines);
  // 2. YAML blocks.
  for (const blk of yamlBlocks(lines, dataLines, (k) => fdAny(k))) {
    addStruct(yamlParse(blk.map((li) => lines[li])));
    for (const li of blk) dataLines.add(li);
  }
  // 3. Free-text rows.
  const tr = readTextRows(lines, dataLines, fdLine);
  const merged = mergeRows([...struct.rows, ...tab.rows, ...tr.rows]);

  // The request text is everything that is not a table line, a data block or a consumed row segment.
  const restLines = lines.map((line, li) => {
    if (dataLines.has(li)) return null;
    const cut = (tr.consumed.get(li) || []).sort((x, y) => y[0] - x[0]);
    let out = line;
    for (const [a, b] of cut) out = `${out.slice(0, a)} ${out.slice(b)}`;
    return out.replace(/\s{2,}/g, " ").replace(/\s+([,.;:?])/g, "$1").replace(/^[\s,;:.]+/, "");
  }).filter((l) => l != null && l.trim());
  const requestText = restLines.join("\n");
  const restText = restLines.join("\n");
  const headerText = lines.slice(0, 2).filter((_, li) => !dataLines.has(li)).join(" ");
  const rules = readGlobalRules(restText);
  const anyRule = rules.min_stay || rules.max_stay || rules.cta_weekdays.length || rules.ctd_weekdays.length || rules.closed_weekdays.length || Object.keys(rules.min_stay_weekday).length || Object.keys(rules.min_stay_through_weekday).length;
  // 4. Offers per channel or room type, then whole-stay statements.
  let offers = [];
  if (!merged.length) {
    const ch = readOffers(restText.replace(/\(recorded data\)/g, " "));
    const rt = readRoomTypes(restText);
    // One channel named next to priced room types is where the search ran ("the hotel website listed: Classic sold
    // out, Junior Suite EUR 410"); the room types are the offers.
    // With two or more channels, the channels are the offers and room types named inside them are their details.
    offers = [...struct.offers, ...tab.offers, ...(rt.length && ch.length === 1 ? [] : ch), ...(ch.length >= 2 ? [] : rt)];
  }
  let statements = [];
  if (!merged.length && !offers.length) {
    statements = [...struct.stays, ...tab.stays].map((s0) => ({ ...s0, text: [s0.cue || "status", s0.total != null ? `total ${s0.total}${s0.currency ? ` ${s0.currency}` : ""}` : null, s0.lowest != null ? `rate ${s0.lowest}${s0.currency ? ` ${s0.currency}` : ""}` : null].filter(Boolean).join(", "), from: "data" }));
    if (!statements.length) statements = readStatements(restText.replace(/\(recorded data\)/g, " "));
  }
  // A later result replaces earlier offers or text rows: "..., but the second search showed no availability",
  // "the page now says sold out". It must come after every channel named and carry no date of its own.
  const later = laterResult(restText.replace(/\(recorded data\)/g, " "), ref);
  let rowHint = null;
  if (later && (offers.length || (merged.length && merged.every((r) => r.src === "text"))) && (later.available === false || later.lowest != null)) {
    rowHint = merged[0]?.date || null;
    merged.length = 0; offers = []; statements = [later];
  }
  let kind = null;
  if (merged.length) kind = "table";
  else if (offers.length) kind = "offers";
  else if (statements.length) kind = "statement";
  else if (anyRule) kind = "rules_only";
  const currency = merged.find((r) => r.currency)?.currency || struct.currency || offers.find((o) => o.currency)?.currency || statements.find((s0) => s0.currency)?.currency || moneyIn(text)[0]?.currency || null;
  const grid = merged.some((r) => r.rooms != null || r.rate != null);
  const hotelHint = struct.hotel || ([...new Set(tab.hotelNames.map(normText))].length === 1 ? tab.hotelNames[0] : null);
  const fdLoose = (t) => findDates(t, ref, { yearHint: opts.yearHint, yearAt: (p) => yearAt(p) });
  // The block is read from every line that is not a table or data block, before row words were cut out.
  const block = readBlock(lines.filter((_, li) => !dataLines.has(li)).join("\n"), fdLoose);
  if (block && rules.release_days != null && !block.release) block.release_days = rules.release_days;
  const asOfD = findDates(text, ref, { yearHint: opts.yearHint }).find((d) => AS_OF_LEAD.test(text.slice(Math.max(0, d.start - 30), d.start)));
  const stay = struct.stay.check_in ? struct.stay : (tab.stays[0]?.check_in && tab.stays[0]?.check_out ? { check_in: tab.stays[0].check_in, check_out: tab.stays[0].check_out, nights: daysBetween(tab.stays[0].check_in, tab.stays[0].check_out) } : {});
  return {
    kind, rows: merged, grid, rules, offers, offers_from: offers.length ? "question" : null, statements, currency,
    requestText: requestText.trim() || text, headerText, hotel_hint: hotelHint, city_hint: struct.city, stay, yearAt,
    block, as_of: asOfD?.iso || null, row_hint: rowHint,
    units: unitsOf(merged), any_rule: !!anyRule, night_rows: merged.length ? [] : nightRows, weekday_rows: merged.length ? [] : weekdayRows.filter((w) => w.wd && Object.keys(w.row).length),
  };
}

// ---------- Wikidata ----------
const wdUrl = (params) => `${WD}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`;
async function wdSearch(text) {
  if (!text) return [];
  return cached(`wbse:${text}`, 6 * 3600e3, async () => {
    const d = await getJson(wdUrl({ action: "wbsearchentities", search: text, language: "en", uselang: "en", type: "item", limit: "7" }), { timeout: 7000 });
    return (d.search || []).map((x) => ({ id: x.id, label: x.label || "", description: x.description || "" }));
  });
}
async function wdCirrus(text) {
  if (!text) return [];
  return cached(`cirrus:${text}`, 6 * 3600e3, async () => {
    const d = await getJson(wdUrl({ action: "query", list: "search", srsearch: `haswbstatement:P3134 ${text}`, srlimit: "6", srnamespace: "0" }), { timeout: 7000 });
    return (d.query?.search || []).map((x) => ({ id: x.title, label: "", description: String(x.snippet || "").replace(/<[^>]+>/g, "") }));
  });
}
async function wdClaim(id, prop) {
  return cached(`claim:${id}:${prop}`, 24 * 3600e3, async () => {
    const d = await getJson(wdUrl({ action: "wbgetclaims", entity: id, property: prop }), { timeout: 7000 });
    return (d.claims?.[prop] || []).filter((c) => c.rank !== "deprecated").map((c) => c.mainsnak?.datavalue?.value).filter(Boolean)
      .map((v) => (typeof v === "object" ? v.id : String(v)));
  });
}
async function wdLabels(ids) {
  if (!ids.length) return {};
  return cached(`labels:${ids.join("|")}`, 24 * 3600e3, async () => {
    const d = await getJson(wdUrl({ action: "wbgetentities", ids: ids.join("|"), props: "labels|descriptions|aliases", languages: "en|fr|de|es|it", languagefallback: "1" }), { timeout: 8000 });
    const out = {};
    for (const [id, e] of Object.entries(d.entities || {})) {
      const labels = Object.values(e.labels || {}).map((l) => l.value);
      const aliases = Object.values(e.aliases || {}).flat().map((a) => a.value);
      out[id] = { label: e.labels?.en?.value || labels[0] || "", names: [...new Set([...labels, ...aliases])], description: e.descriptions?.en?.value || Object.values(e.descriptions || {})[0]?.value || "" };
    }
    return out;
  });
}

// TripAdvisor geo ids for large destinations, each checked against the Xotelo list. Wikidata lacks some (Dubai).
const CITY_GEO = { "singapore": 294265, "london": 186338, "paris": 187147, "dubai": 295424, "new york": 60763, "new york city": 60763, "nyc": 60763, "manhattan": 60763, "tokyo": 298184, "hong kong": 294217, "bangkok": 293916, "rome": 187791, "barcelona": 187497, "amsterdam": 188590, "berlin": 187323, "madrid": 187514, "lisbon": 189158, "sydney": 255060, "los angeles": 32655, "las vegas": 45963, "san francisco": 60713, "istanbul": 293974, "kuala lumpur": 298570, "seoul": 294197, "bali": 294226, "vienna": 190454, "prague": 274707, "milan": 187849, "venice": 187870, "florence": 187895, "dublin": 186605, "edinburgh": 186525, "miami": 34438, "chicago": 35805, "toronto": 155019, "mumbai": 304554, "new delhi": 304551, "delhi": 304551, "shanghai": 308272, "beijing": 294212, "taipei": 293913, "osaka": 298566, "kyoto": 298564, "doha": 294009, "abu dhabi": 294013, "cairo": 294201, "cape town": 1722390, "mexico city": 150800, "rio de janeiro": 303506, "buenos aires": 312741, "athens": 189400, "budapest": 274887, "copenhagen": 189541, "stockholm": 189852, "zurich": 188113, "geneva": 188057, "munich": 187309, "brussels": 188644, "macau": 664891, "macao": 664891, "hanoi": 293924, "ho chi minh city": 293925, "phuket": 293920, "washington": 28970, "washington dc": 28970, "boston": 60745, "orlando": 34515, "honolulu": 60982, "seattle": 60878, "melbourne": 255100, "auckland": 255106, "vancouver": 154943, "montreal": 155032, "marrakech": 293734, "tel aviv": 293984, "jakarta": 294229, "manila": 298573, "oslo": 190479, "helsinki": 189934, "warsaw": 274856, "krakow": 274772, "porto": 189180, "seville": 187443, "naples": 187785, "nice": 187234, "lyon": 187265, "frankfurt": 187337, "hamburg": 187331, "manchester": 187069, "riyadh": 293995, "jeddah": 295419, "muscat": 294006, "bangalore": 297628, "bengaluru": 297628, "goa": 297604, "jaipur": 304555, "chennai": 304556, "hyderabad": 297586, "kolkata": 304558, "brisbane": 255068, "perth": 255103, "san diego": 60750, "new orleans": 60864, "austin": 30196, "dallas": 55711, "houston": 56003, "atlanta": 60898, "denver": 33388, "nashville": 55229, "philadelphia": 60795, "cancun": 150807, "sao paulo": 303631, "lima": 294316, "bogota": 294074, "santiago": 294305, "reykjavik": 189970, "salzburg": 190441, "dubrovnik": 295371, "santorini": 189433, "mykonos": 189430, "sapporo": 298560, "penang": 298302, "chiang mai": 293917, "pattaya": 293919, "cebu": 294261, "moscow": 298484, "saint petersburg": 298507, "st petersburg": 298507, "shenzhen": 297415, "guangzhou": 298555, "busan": 297884, "da nang": 298085, "siem reap": 297390, "colombo": 293962, "kathmandu": 293890, "johannesburg": 312578, "nairobi": 294207, "jerusalem": 293983, "casablanca": 293732, "havana": 147271, "punta cana": 147293, "glasgow": 186534, "liverpool": 186337, "birmingham": 186402, "bath": 186370, "oxford": 186361, "cambridge": 186225, "york": 186346, "brighton": 186273, "rotterdam": 188632, "antwerp": 188636, "bruges": 188671, "lucerne": 188064, "zermatt": 188098, "monaco": 190405, "monte carlo": 190405, "cannes": 187221, "marseille": 187253, "bordeaux": 187079, "langkawi": 298283, "maldives": 293953, "phoenix": 31310, "scottsdale": 31350 };

// City name -> TripAdvisor geo id: the table above first, then P3134 on the Wikidata city item.
export async function cityGeo(city) {
  const name = String(city || "").trim();
  if (!name) return null;
  const known = CITY_GEO[normText(name).replace(/^the /, "")];
  if (known) return { g: String(known), via: "table" };
  return cached(`city:${normText(name)}`, 24 * 3600e3, async () => {
    const hits = (await wdSearch(name)).slice(0, 4);
    for (const h of hits) {
      if (/hotel|restaurant|film|album|song|band|ship|person|footballer|painting|novel|surname|given name/i.test(h.description)) continue;
      const ids = await wdClaim(h.id, "P3134").catch(() => []);
      if (ids[0] && /^\d+$/.test(ids[0])) return { g: ids[0], wikidata: h.id, label: h.label, description: h.description };
    }
    return null;
  });
}

// Walk the hotel's P131 chain (up to 3 steps) to the first area with a TripAdvisor geo id.
async function geoFromChain(qid) {
  let frontier = [qid];
  for (let step = 0; step < 3 && frontier.length; step++) {
    const parents = (await Promise.all(frontier.slice(0, 2).map((id) => wdClaim(id, "P131").catch(() => [])))).flat();
    for (const p of parents) {
      const g = (await wdClaim(p, "P3134").catch(() => []))[0];
      if (g && /^\d+$/.test(g)) return { g, wikidata: p };
    }
    frontier = parents;
  }
  return null;
}

const CITY_ALIASES = { "new york": ["new york city", "manhattan", "brooklyn"], "new york city": ["new york", "manhattan"], nyc: ["new york", "manhattan"], "washington": ["washington dc", "district of columbia"], "bangalore": ["bengaluru"], "bengaluru": ["bangalore"], "delhi": ["new delhi"], "macau": ["macao"], "macao": ["macau"], "saint petersburg": ["st petersburg"], "st petersburg": ["saint petersburg"], "ho chi minh city": ["saigon"], "vienna": ["wien"], "munich": ["munchen"], "prague": ["praha"], "lisbon": ["lisboa"], "rome": ["roma"], "florence": ["firenze"], "venice": ["venezia"], "milan": ["milano"], "bali": ["badung", "nusa dua", "ubud", "seminyak", "kuta"], "dubai": ["jumeirah", "palm jumeirah"], "tokyo": ["shinjuku", "minato", "chiyoda", "chuo", "shibuya"] };
const LODGING_DESC = /hotel|resort|inn\b|hostel|motel|lodge|guest ?house|casino|ryokan|accommodation|serviced apartment/i;
const NOT_LODGING_DESC = /restaurant|observation deck|shopping|mall|museum|stadium|film|album|song|station|airport\b|nightclub|company|chain|brand|book|television|office|patisserie|bakery|caf[eé]|bar\b|shop|store|theat(?:er|re)|attraction|pool|garden|club|ship|painting|episode/i;

async function wikidataCandidates(hotel, city) {
  const bare = hotel.replace(/^(the|hotel|h\u00f4tel)\s+/i, "");
  const withCity = city && !normText(hotel).includes(normText(city)) ? `${hotel} ${city}` : null;
  const variants = [...new Set([hotel, withCity, bare !== hotel ? bare : null].filter(Boolean))];
  const lists = await Promise.all(variants.flatMap((v) => [wdSearch(v).catch(() => []), wdCirrus(v).catch(() => [])]));
  const byId = new Map();
  for (const h of lists.flat()) if (!byId.has(h.id)) byId.set(h.id, h);
  // Only lodging-like items (or items without a description) are asked for their TripAdvisor id, at most 8.
  const ids = [...byId.keys()].filter((id) => {
    const desc = byId.get(id).description || "";
    const head = desc.split(/\b(?:in|on|at|near|located|of|from)\b|,/i)[0];
    return !desc || LODGING_DESC.test(head);
  }).slice(0, 8);
  if (!ids.length) return [];
  const [labels, taIds] = await Promise.all([wdLabels(ids).catch(() => ({})), Promise.all(ids.map((id) => wdClaim(id, "P3134").catch(() => [])))]);
  const cityWords = city ? [city] : [];
  const out = [];
  ids.forEach((id, i) => {
    const dAll = taIds[i].filter((v) => /^\d+$/.test(v));
    const d = dAll[0];
    if (!d) return;
    const info = labels[id] || { label: byId.get(id).label, names: [byId.get(id).label], description: byId.get(id).description };
    const description = info.description || byId.get(id).description || "";
    const names = info.names.length ? info.names : [info.label];
    const raw = Math.max(0, ...names.map((n) => nameScore(hotel, n, cityWords)));
    let score = raw;
    if (LODGING_DESC.test(description)) score += 0.08;
    if (NOT_LODGING_DESC.test(description) && !LODGING_DESC.test(description)) score -= 0.4;
    // A description that places the hotel in another city rules the item out (Hotel Savoy Florence vs London).
    const cityForms = city ? [city, ...(CITY_ALIASES[normText(city)] || [])].map(normText) : [];
    const where = normText(`${description} ${names.join(" ")}`);
    const cityMatch = city ? cityForms.some((c) => where.includes(c)) : null;
    const mismatch = !!city && !cityMatch && /\b(in|at|on|near)\b/i.test(description);
    if (cityMatch) score += 0.1;
    else if (mismatch) score -= 0.5;
    // The head of the description must name lodging: "patisserie in the Bellagio hotel" is not a hotel.
    const head = description.split(/\b(?:in|on|at|near|located|of|from|inside|within)\b|,/i)[0];
    const lodging = description ? LODGING_DESC.test(head) && !NOT_LODGING_DESC.test(head.replace(LODGING_DESC, "")) : raw >= 0.9;
    out.push({ wikidata: id, d, other_ds: dAll.slice(1), name: info.label || names[0], description, raw, lodging, mismatch, score: Math.round(score * 1000) / 1000 });
  });
  return out.sort((a, b) => b.score - a.score);
}

// ---------- Xotelo ----------
async function xoteloGet(url, timeout = 12000) {
  return gate(async () => {
    let last;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await getJson(url, { timeout });
      } catch (e) {
        last = e;
        if (e.status && e.status < 500 && e.status !== 429) {
          // Xotelo puts its error message in a 400 body; read it so the caller can explain.
          try { const res = await fetch(url, { headers: { accept: "application/json" } }); return await res.json(); } catch { /* fall through */ }
          break;
        }
        await sleep(400 + attempt * 600);
      }
    }
    throw last;
  });
}

async function xoteloListPage(g, offset, sort) {
  return cached(`list:${g}:${sort}:${offset}`, 12 * 3600e3, async () => {
    const d = await xoteloGet(`${XO}/list?location_key=g${g}&offset=${offset}&limit=100&sort=${sort}`, 10000);
    return { total: d?.result?.total_count || 0, list: d?.result?.list || [] };
  });
}

// Page through the city's Xotelo hotel list and return the best fuzzy name matches.
export async function xoteloListMatch(hotel, g, { city, maxPages = 24, stopAt = 0.92, deadlineMs = 9000, batch = 4 } = {}) {
  const t0 = Date.now();
  const first = await xoteloListPage(g, 0, "popularity");
  const pages = Math.min(maxPages, Math.ceil((first.total || 0) / 100));
  const cityWords = city ? [city] : [];
  const scored = [];
  const take = (list) => {
    for (const h of list) scored.push({ key: h.key, name: h.name, url: h.url, reviews: h.review_summary?.count, score: nameScore(hotel, h.name, cityWords) });
  };
  take(first.list);
  const best = () => Math.max(0, ...scored.map((x) => x.score));
  for (let start = 1; start < pages && best() < stopAt && !(best() >= 0.8 && start > 5) && Date.now() - t0 < deadlineMs; start += batch) {
    const offs = [];
    for (let p = start; p < Math.min(pages, start + batch); p++) offs.push(p * 100);
    const res = await Promise.all(offs.map((off) => xoteloListPage(g, off, "popularity").catch(() => null)));
    for (const r of res) if (r) take(r.list);
  }
  const seen = new Set();
  return scored.sort((a, b) => b.score - a.score || (b.reviews || 0) - (a.reviews || 0)).filter((x) => !seen.has(x.key) && seen.add(x.key)).slice(0, 5);
}

export function ratesUrl({ key, chkIn, chkOut, currency = "USD", rooms, adults }) {
  const p = new URLSearchParams({ hotel_key: key, chk_in: chkIn, chk_out: chkOut, currency: xoteloCurrency(currency) });
  // Xotelo needs at least one adult per room; with no adult count, two per room is the usual search default.
  if (rooms && rooms > 1) { p.set("rooms", String(rooms)); p.set("adults", String(Math.max(adults || rooms * 2, rooms))); }
  else if (adults && adults > 0) p.set("adults", String(adults));
  return `${XO}/rates?${p}`;
}

// One Xotelo rate call. Returns { ok, offers: [{channel, code, rate}] cheapest first, currency, error, url }.
export async function xoteloRates({ key, chkIn, chkOut, currency = "USD", rooms, adults }) {
  const url = ratesUrl({ key, chkIn, chkOut, currency, rooms, adults });
  return cached(`rates:${url}`, 15 * 60e3, async () => {
    try {
      const d = await xoteloGet(url, 12000);
      if (d?.error && (rooms > 1 || adults) && !/past|hotel_key/i.test(d.error.message || "")) return xoteloRates({ key, chkIn, chkOut, currency });
      if (d?.error) return { ok: false, offers: [], currency: xoteloCurrency(currency), error: d.error.message || "Xotelo error", url };
      const all = (d?.result?.rates || []).map((r) => ({ channel: r.name, code: r.code, rate: toNum(r.rate) }))
        .filter((r) => r.rate != null && r.rate > 0).sort((a, b) => a.rate - b.rate);
      // A rate under half the median of three or more channels is treated as a feed error, not the lowest price.
      const median = all.length >= 3 ? all[Math.floor(all.length / 2)].rate : null;
      const offers = median ? all.filter((r) => r.rate >= median * 0.5) : all;
      const outliers = median ? all.filter((r) => r.rate < median * 0.5) : [];
      return { ok: true, offers, outliers, currency: d?.result?.currency || xoteloCurrency(currency), url };
    } catch (e) {
      return { ok: false, offers: [], currency: xoteloCurrency(currency), error: String(e?.message || e), url };
    }
  });
}

// ---------- wider areas ----------
// A hotel outside the city lists (a suburb such as Arvada next to Denver) is found in the list of a wider area: the
// TripAdvisor geo of a place named in the hotel name, or of the areas above it or above the city (Wikidata P131).
const PLACE_DESC = /\b(?:city|town|village|municipality|commune|county|borough|census[- ]designated place|suburb|district|neighbou?rhood|capital|metropolis|region|state|province|prefecture|island|ward|locality|settlement|hamlet|parish|comune|gemeinde)\b/i;
const NOT_PLACE_DESC = /\b(?:hotel|restaurant|company|person|film|album|song|band|ship|family name|given name|surname|sports|team|school|university|station|airport|church|river|mountain|lake|park|brand|chain|novel|episode|character)\b/i;
const NOT_PLACE_WORD = new Set(["north", "south", "east", "west", "central", "midtown", "uptown", "downtown", "old", "new", "town", "city", "centre", "center", "airport", "station", "marriott", "hilton", "hyatt", "ihg", "accor", "wyndham", "choice", "radisson", "sonesta", "historic", "beach", "bay", "lake", "river", "park", "square", "gardens", "garden", "hills", "valley", "harbour", "harbor", "riverside", "lakeside", "waterfront", "conference", "convention", "tech", "medical", "university"]);
async function placeItem(word) {
  const hits = (await wdSearch(word).catch(() => [])).slice(0, 5);
  return hits.find((h) => normText(h.label) === normText(word) && PLACE_DESC.test(h.description) && !NOT_PLACE_DESC.test(h.description.split(/\b(?:in|of|on)\b/i)[0])) || null;
}
// TripAdvisor geo ids of a Wikidata place and the areas above it, nearest first.
async function geoChain(qid, maxSteps = 4) {
  const out = [];
  const own = (await wdClaim(qid, "P3134").catch(() => []))[0];
  if (own && /^\d+$/.test(own)) out.push(own);
  let frontier = [qid];
  const seen = new Set([qid]);
  for (let step = 0; step < maxSteps && frontier.length && out.length < 3; step++) {
    const parents = [...new Set((await Promise.all(frontier.slice(0, 2).map((id) => wdClaim(id, "P131").catch(() => [])))).flat())].filter((x) => !seen.has(x));
    parents.forEach((x) => seen.add(x));
    const gs = await Promise.all(parents.slice(0, 3).map((x) => wdClaim(x, "P3134").catch(() => [])));
    for (const g of gs.flat()) if (/^\d+$/.test(g) && !out.includes(g)) out.push(g);
    frontier = parents;
  }
  return out;
}
function placeWords(hotel, city) {
  const cityN = normText(city || "");
  return [...new Set(String(hotel || "").split(/[\s,/()&]+|\s-\s/).map((w) => w.replace(/['\u2019]s$/i, "").replace(/[^\p{L}.'-]/gu, "")).filter((w) => /^\p{Lu}\p{Ll}{3,}/u.test(w)))]
    .filter((w) => { const n = normText(w); return !STOP.has(n) && !WEAK.has(n) && !NOT_PLACE_WORD.has(n) && !LODGING_NOUN.test(w) && !BRANDS.test(w) && n !== cityN && !CITY_SET.has(n); })
    .slice(0, 2);
}
// Wider TripAdvisor areas to search, nearest first. With a city in the question, only areas above that city and places
// in the hotel name that lie in the same region count; a city that resolves nowhere gives no wider search.
async function widerGeos(hotel, city, cityG) {
  const words = placeWords(hotel, city);
  const chainOf = async (w) => { const it = await placeItem(w).catch(() => null); return it ? geoChain(it.id).catch(() => []) : []; };
  const [cityChain, ...wordChains] = await Promise.all([city ? chainOf(city) : Promise.resolve([]), ...words.map(chainOf)]);
  const out = [];
  const add = (g) => { if (g !== cityG && !out.includes(g)) out.push(g); };
  if (city) {
    const region = cityChain.filter((g) => g !== cityG);
    if (!cityG && !cityChain.length) return [];
    for (const ch of wordChains) if (ch.some((g) => region.includes(g) || g === cityG)) ch.forEach(add);
    region.forEach(add);
  } else wordChains.flat().forEach(add);
  return out.slice(0, 3);
}

// ---------- resolution ----------
// Resolve a hotel name (and city) to a TripAdvisor key g<geo>-d<id>.
// Path 1: Wikidata search, then P3134 on the hotel item. Path 2: Xotelo city list with fuzzy name match.
export async function resolveHotel({ hotel, city, key } = {}) {
  const name = String(hotel || "").trim();
  const km = /g(\d+)-d(\d+)/.exec(`${key || ""} ${name}`);
  if (km) return { found: true, key: `g${km[1]}-d${km[2]}`, name, via: "key given", score: 1, candidates: [] };
  if (!name) return { found: false, name, via: "none", score: 0, candidates: [], note: "no hotel name was found in the question" };

  return cached(`resolve:${normText(name)}|${normText(city)}`, 6 * 3600e3, async () => {
    const [wd, geo] = await Promise.all([wikidataCandidates(name, city).catch(() => []), cityGeo(city).catch(() => null)]);
    const top = wd[0];
    let pick = null;
    if (top && top.raw >= 0.8 && top.lodging && !top.mismatch) pick = { ...top, via: "Wikidata P3134" };
    let list = [];
    const g = geo?.g;
    if (!pick && g) {
      list = await xoteloListMatch(name, g, { city }).catch(() => []);
      if (list[0] && list[0].score >= 0.6) pick = { name: list[0].name, key: list[0].key, url: list[0].url, score: list[0].score, via: "Xotelo city list" };
    }
    if (!pick && top && top.raw >= 0.6 && top.lodging && !top.mismatch) pick = { ...top, via: "Wikidata P3134 (weak name match)" };
    // Wider areas before a weak city-list match: a place in the hotel name or the region above the city.
    // Only a close name match counts in these larger lists, and the search stops after about 10 seconds.
    if (!pick && !(list[0] && list[0].score >= 0.7)) {
      const t0 = Date.now();
      for (const wg of await widerGeos(name, city, g || null).catch(() => [])) {
        const left = 10000 - (Date.now() - t0);
        if (left < 2500) break;
        const wl = await xoteloListMatch(name, wg, { city, maxPages: 32, deadlineMs: left - 1500, batch: 6 }).catch(() => []);
        if (wl[0] && wl[0].score >= 0.8) { pick = { name: wl[0].name, key: wl[0].key, url: wl[0].url, score: wl[0].score, via: "Xotelo area list" }; list = wl; break; }
      }
    }
    if (!pick && list[0] && list[0].score >= 0.45) pick = { name: list[0].name, key: list[0].key, url: list[0].url, score: list[0].score, via: "Xotelo city list (weak name match)" };
    if (!pick) {
      return { found: false, name, via: "none", score: 0, city_geo: g || null, candidates: [...wd.slice(0, 3), ...list.slice(0, 3)].map((c) => ({ name: c.name, score: c.score })), note: g ? "no close name match in Wikidata or the city hotel list" : "no close Wikidata match and the city was not resolved" };
    }
    if (!pick.key) {
      const geoId = g || (await geoFromChain(pick.wikidata).catch(() => null))?.g || "1";
      pick.key = `g${geoId}-d${pick.d}`;
    }
    const [, gg, dd] = /g(\d+)-d(\d+)/.exec(pick.key);
    return {
      found: true, key: pick.key, name: pick.name, via: pick.via, score: pick.score, wikidata: pick.wikidata || null,
      city_geo: g || null, tripadvisor_url: pick.url || `https://www.tripadvisor.com/Hotel_Review-g${gg}-d${dd}`,
      other_keys: (pick.other_ds || []).map((x) => `g${gg}-d${x}`),
      wikidata_url: pick.wikidata ? `https://www.wikidata.org/wiki/${pick.wikidata}` : null,
    };
  });
}

// Second chance when a resolved key returns no offers: another listing with the same name in the city list.
export async function alternateKey(resolved, hotel, city) {
  const g = resolved?.city_geo || (city ? (await cityGeo(city).catch(() => null))?.g : null);
  if (!g) return null;
  const list = await xoteloListMatch(hotel, g, { city, maxPages: 12, deadlineMs: 6000 }).catch(() => []);
  const d = String(resolved?.key || "").split("-")[1];
  const alt = list.find((c) => c.score >= 0.75 && c.key.split("-")[1] !== d);
  return alt ? { key: alt.key, name: alt.name, url: alt.url, score: alt.score } : null;
}

// ---------- answer wording ----------
// Does the question ask in the negative ("Is it sold out?") and which word does it use?
// The request clauses of a question (its questions and instructions), without carried JSON or quoted data.
function requestClauses(question) {
  let s = String(question || "");
  for (const js of [...embeddedJsonSpans(s)].reverse()) s = `${s.slice(0, js.start)} ${s.slice(js.end)}`;
  const asks = textPieces(s).filter((p) => p.question).map((p) => (dataTail(p) ? p.text.slice(0, p.text.lastIndexOf(": ")) : p.text)).join(" ").replace(/["\u201c][^"\u201d]*["\u201d]|(?:^|\s)'[^'\n]*'(?=[\s.,;:)?!]|$)/g, " ");
  return { text: s, asks };
}
export function questionPolarity(question) {
  const { text: s, asks } = requestClauses(question);
  const neg = /\b(sold[\s-]?out|fully[\s-]?booked|booked[\s-]?up|unavailable|full)\b/i.exec(asks);
  const askedRate = /\b(lowest|cheapest|price|rate|cost|how much|nightly)\b/i.test(s);
  const askedLowest = /\b(?:lowest|cheapest|minimum|least expensive|best)\s+(?:nightly\s+|available\s+|room\s+)?(?:rate|price|night|nightly|cost|offer|deal)\b|\bcheapest\b/i.test(s);
  const yesNo = /(^|[.!?\n]\s*|\b(?:and|or|tell me|check)\s+)(is|are|does|do|can|could|will|would|was|were|has|have)\b/i.test(s) || /\b(whether|if)\b/i.test(s) || /\bavailab\w*\s*\?/i.test(s);
  return { negative: !!neg, term: neg ? neg[1].toLowerCase().replace(/\s+/g, " ") : null, askedRate, askedLowest, yesNo };
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "Yes, X is available" or "No, X is not sold out", matched to the question's own wording and tense.
export function verdictLead(question, available, hotel, past = false) {
  const pol = questionPolarity(question);
  const name = hotel || "the hotel";
  const was = past || /(?:^|[.!?\n]\s*|,\s*)(?:was|were)\b/i.test(requestClauses(question).asks.trim()) ? "was" : "is";
  if (pol.negative) return available ? `No, ${name} ${was} not ${pol.term}` : `Yes, ${name} ${was} ${pol.term}`;
  return available ? `Yes, ${name} ${was} available` : `No, ${name} ${was} not available`;
}
// Rate questions without a yes or no ("Calculate the lowest nightly rate") lead with the number.
export function rateFirst(q) {
  const pol = questionPolarity(q.question);
  return !pol.yesNo && pol.askedRate;
}

export const perNight = (q) => (q.rooms > 1 ? "per room per night" : "per night");
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// A stay date in the question's own style: ISO when the question wrote ISO dates, "12 March" or "March 12" when it
// wrote month names, without the year when the question gave none.
export function dateLabel(iso, q = {}) {
  if (!iso || q.date_style === "iso" || !q.date_style) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  const md = q.date_style === "md" ? `${MONTH_NAMES[m - 1]} ${d}` : `${d} ${MONTH_NAMES[m - 1]}`;
  return q.year_given ? (q.date_style === "md" ? `${md}, ${y}` : `${md} ${y}`) : md;
}
export const stayPhrase = (q) => (q.date_from === "default"
  ? `for ${plural(q.nights, "night")} on the requested dates`
  : `for ${plural(q.nights, "night")} from ${dateLabel(q.check_in, q)} to ${dateLabel(q.check_out, q)}`);

// The best supported verdict from the question's own words when no data or live rate decides it. Statements in the
// question come first ("the inn is fully booked"), then the words of the question itself ("Is it sold out?").
export function wordingVerdict(question) {
  const s = String(question || "");
  const pieces = textPieces(s);
  const tails = pieces.filter((x) => x.question).map(dataTail).filter(Boolean);
  for (const p of [...pieces.filter((x) => !x.question), ...tails, ...quotedSnippets(s)]) {
    const pol = statePolarity(p.text);
    if (pol.available != null) return { available: pol.available, cue: pol.cue, from: "statement" };
  }
  for (const p of pieces.filter((x) => x.question)) {
    const neg = /\b(sold[\s-]?out|fully[\s-]?booked|booked[\s-]?up|no (?:rooms?|availability|vacanc(?:y|ies))|unavailable|not available|stop[\s-]?sell|closed|full)\b/i.exec(p.text);
    const pos = /\b(available|availability|bookable|rooms? left|vacanc(?:y|ies)|book(?:ed|ing)?|reserve|accommodate|host|stay|room)\b/i.exec(p.text);
    if (neg && (!pos || neg.index <= pos.index || /not available|unavailable|no /.test(neg[1].toLowerCase()))) return { available: false, cue: neg[1].toLowerCase(), from: "question" };
    if (pos) return { available: true, cue: pos[1].toLowerCase(), from: "question" };
  }
  return { available: true, cue: null, from: "default" };
}
