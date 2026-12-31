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

// Find every calendar date in the text. Returns [{ start, end, iso, iso2 (for ranges), year_given }] by position.
export function findDates(text, ref = todayIso()) {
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
      if (near) y = near.y;
      else {
        y = +ref.slice(0, 4);
        const cand = ymd(y, r.mo, r.d);
        if (cand && cand < ref) y += 1;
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
const NOT_NAME = new Set(["is", "are", "was", "were", "can", "could", "does", "do", "did", "will", "would", "should", "please", "check", "checking", "what", "whats", "which", "when", "where", "who", "how", "find", "tell", "show", "give", "quote", "book", "i", "we", "my", "our", "you", "your", "yes", "no", "if", "for", "from", "to", "on", "in", "at", "or", "given", "using", "based", "according", "assume", "assuming", "suppose", "note", "here", "this", "that", "these", "those", "there", "today", "tomorrow", "tonight", "next", "last", "also", "then", "price", "prices", "rate", "rates", "lowest", "cheapest", "total", "available", "availability", "room", "rooms", "night", "nights", "stay", "stays", "guest", "guests", "adult", "adults", "child", "children", "check-in", "check-out", "checkin", "checkout", "arrival", "arrivals", "departure", "departures", "date", "dates", "status", "allotment", "allotments", "inventory", "rule", "rules", "restriction", "restrictions", "cta", "ctd", "mlos", "los", "minlos", "maxlos", "min", "max", "minimum", "maximum", "stop-sell", "stop", "sell", "closed", "open", "sold", "out", "request", "requested", "recorded", "search", "snapshot", "result", "results", "offer", "offers", "channel", "channels", "answer", "question", "q", "usd", "eur", "gbp", "sgd", "jpy", "inr", "aud", "cad", "chf", "expedia", "agoda", "tripadvisor", "xotelo", "google", "kayak", "trivago", "priceline", "vio", "booking", "hotels.com", "booking.com", "expedia.com", "agoda.com", "trip.com", "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "wed", "thu", "fri", "sat", "sun", "bar", "n/a", "yes", "none", "total", "per", "lead", "family", "group", "deluxe", "standard", "double", "twin", "king", "queen", "single", "superior", "it", "they", "he", "she", "a", "an", "and", "the hotel", "any", "all", "every", "each", "both", "wants", "want", "need", "needs", "hi", "hello", "dear", "thanks", "pms", "ota", "gds", "net", "tax", "taxes", "vat", "fee", "fees", "free", "cancellation", "breakfast", "verdict", "live", "currently", "now", "right", "also", "however", "but", "after", "before", "between", "during", "only", "just", "nightly", "weekend", "week", "month", "year", "audit", "verify", "confirm", "look", "search", "get", "list", "compare", "see", "lookup", "night-by-night", "kindly", "need", "using"]);
const GENERIC_NAME = /^(?:(?:the|this|that|our|my|your|a|an|same|hotel|h\u00f4tel|hotels|resort|inn|hostel|property|lodge|motel|guest\s?house)\s*)+$/i;
const CONNECT = new Set(["de", "du", "des", "la", "le", "les", "of", "the", "and", "by", "di", "del", "della", "da", "dos", "das", "do", "am", "an", "im", "y", "et", "al", "el", "on", "&"]);
const ABBR = new Set(["st", "ste", "mt", "ft", "dr", "no"]);

function capSpans(text) {
  const s = String(text || "");
  const re = /[\p{L}\p{N}][\p{L}\p{N}'\u2019&.\-]*/gu;
  const toks = [];
  for (let m; (m = re.exec(s));) {
    let w = m[0], brk = false;
    if (w.endsWith(".") && !/\.[a-z]{2,3}\.?$/i.test(w.slice(0, -1) + ".") ) {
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
    while (cur.length && (CONNECT.has(cur[cur.length - 1].w.toLowerCase()) && cur[cur.length - 1].w !== "The" || NOT_NAME.has(cur[cur.length - 1].w.toLowerCase()))) cur.pop();
    while (cur.length && (NOT_NAME.has(cur[0].w.toLowerCase()) || CONNECT.has(cur[0].w.toLowerCase()) && cur[0].w.toLowerCase() !== "the")) cur.shift();
    if (cur.length && !(cur.length === 1 && /^the$/i.test(cur[0].w))) {
      spans.push({ text: s.slice(cur[0].start, cur[cur.length - 1].end), start: cur[0].start, end: cur[cur.length - 1].end });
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
    if (NOT_NAME.has(lw) && !(lw === "the" && isCap(t.w))) {
      // Excluded words split names, except "The" at the start of a name.
      flush();
      continue;
    }
    if (isCap(t.w) || (cur.length && CONNECT.has(lw))) cur.push(t);
    else flush();
  }
  flush();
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

// Pick the hotel name and the city from the question text.
export function findHotelAndCity(text, paramHotel = "") {
  const s = String(text || "");
  let hotel = null, city = null, how = null, topScore = 99;
  const label = /\b(?:hotel(?:\s+name)?|property|accommodation|establishment)\s*[:=]\s*([^\n;|?]{2,90})/i.exec(s);
  if (label) {
    const parts = label[1].split(/,|\s+in\s+|\s+\(|\.\s/);
    hotel = parts[0].trim().replace(/[.\s]+$/, "");
    const rest = (parts[1] || "").trim().replace(/[.)\s]+$/, "");
    if (rest && rest.length < 40) city = cityOf(rest) || (/^[\p{Lu}]/u.test(rest) ? rest : null);
    how = "label";
  }
  const cityLabel = /\b(?:city|location|destination)\s*[:=]\s*([^\n;|,?.]{2,40})/i.exec(s);
  if (cityLabel) city = cityLabel[1].trim();
  if (!hotel) {
    const quoted = /["\u201c\u201d]([\p{Lu}][^"\u201c\u201d\n{}:]{2,80})["\u201c\u201d]/u.exec(s);
    if (quoted && !/^(sold out|stop[- ]sell|closed|available|no availability)$/i.test(quoted[1].trim()) && !GENERIC_NAME.test(quoted[1].trim())) { hotel = quoted[1].trim(); how = "quoted"; }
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
      const before = s.slice(Math.max(0, sp.start - 18), sp.start).toLowerCase();
      if (/(at|stay at|staying at|book|is|does|the|hotel|property|for|of|with)\s*$/.test(before)) score += 1.5;
      if (sp.text.split(/\s+/).length >= 2) score += 1;
      if (/^(the\s+)?(hotel|resort|inn|hostel)$/i.test(sp.text.trim())) score -= 4;
      if (/\.(com|net)\b/i.test(sp.text)) score -= 5;
      score -= i * 0.15;
      return { ...sp, score };
    }).filter((x) => x.score > -1 && !GENERIC_NAME.test(x.text.trim())).sort((a, b) => b.score - a.score);
    if (scored[0]) {
      hotel = scored[0].text;
      if (!/^the\s/i.test(hotel) && /(?:^|\s)the\s+$/i.test(s.slice(Math.max(0, scored[0].start - 5), scored[0].start))) hotel = `the ${hotel}`;
      how = "name in text"; topScore = scored[0].score;
    }
  }
  const ph = String(paramHotel || "").trim();
  if (ph) {
    const inText = nameScore(ph, s) > 0 && tokens(ph).every((t) => normText(s).split(" ").some((u) => lev1(t, u)));
    if (!hotel || inText || (how === "name in text" && topScore < 3)) { hotel = ph; how = inText ? "parameter, named in question" : "parameter"; }
  }
  if (hotel) hotel = hotel.replace(/^(?:is|are|does|can|check)\s+/i, "").replace(/[,.;:\s]+$/, "").trim();
  if (!city && hotel) city = cityTail(hotel);
  return { hotel: hotel || null, city: city || null, hotel_from: how };
}

const LODGING = /\b(hotels?|h[oô]tel|resorts?|inns?|motels?|hostels?|lodges?|lodging|accommodations?|rooms?|suites?|nights?|check[\s-]?in|check[\s-]?out|allotments?|stop[\s-]?sell|guest\s?house|ryokan|b&b|bnb|overnight|vacanc(?:y|ies)|sold[\s-]?out|mlos|cta|ctd)\b/i;
const AVAIL_WORDS = /\b(availab\w*|book\w*|reserv\w*|vacanc\w*|rates?|price|cost|stay)\b/i;
const OTHER_DOMAIN = [
  [/\b(flights?|airfares?|airlines?|plane tickets?|boarding)\b/i, "a flight"],
  [/\b(train|rail|bus) (tickets?|fares?|seats?)\b/i, "a train or bus ticket"],
  [/\b(car rental|rent(?:al)? a car|hire car)\b/i, "a car rental"],
  [/\b(restaurant|table for|dinner reservation)\b/i, "a restaurant"],
  [/\b(concert|show tickets?|event tickets?|stadium)\b/i, "an event"],
  [/\b(stock|shares?|market cap|ticker|nasdaq|nyse|earnings)\b/i, "a market price"],
  [/\b(weather|forecast|temperature)\b/i, "the weather"],
  [/\b(return policy|refund policy)\b/i, "a return policy"],
  [/\b(bitcoin|ethereum|crypto|token|swap|usdc)\b/i, "a crypto price"],
  [/\b(exchange rate|convert currency)\b/i, "an exchange rate"],
];

// Parse the whole question into the stay request and any data it carries.
export function parseQuestion(question, params = {}) {
  const text = String(question || "");
  const notes = [];
  const data = parseCarriedData(text);
  const requestText = data.requestText;

  const other = OTHER_DOMAIN.find(([re]) => re.test(text));
  const lodging = LODGING.test(text);
  const { hotel, city, hotel_from } = findHotelAndCity(requestText.length > 15 ? requestText + "\n" + data.headerText : text, params.hotel);
  const inScope = lodging || (!other && !!hotel && AVAIL_WORDS.test(text)) || (!!params.hotel && !other && !text);
  const outOfScope = !inScope ? (other ? other[1] : "something other than a hotel stay") : null;

  // Stay dates come from the request part of the text, not from table rows.
  const ref = todayIso();
  // Dates that say when data was recorded are not stay dates.
  const META_BEFORE = /(as of|recorded on|recorded|captured on|captured|taken on|taken|snapshot(?:\s+taken)?(?:\s+on)?|searched on|checked on|retrieved on|run on|pulled on|dated|today is|current date is|on)\s*[:=]?\s*$/i;
  const META_AFTER = /^[\s,]*(?:\(?\s*(?:utc|gmt)\s*\)?\s*)?[,]?\s*(?:a|the)?\s*(?:recorded|snapshot|search|captured|check|lookup)\b/i;
  const dates = findDates(requestText, ref).filter((d) => {
    const before = requestText.slice(Math.max(0, d.start - 26), d.start);
    const after = requestText.slice(d.end, d.end + 40);
    if (/(as of|recorded on|captured on|taken on|snapshot(?:\s+taken)?\s+on|searched on|checked on|retrieved on|pulled on|dated|today is|current date is)\s*[:=]?\s*$/i.test(before)) return false;
    if (META_BEFORE.test(before) && META_AFTER.test(after)) return false;
    return true;
  });
  let checkIn = null, checkOut = null, nights = null, dateFrom = null;
  const rel = relativeDate(requestText, ref);
  const roleOf = (d) => {
    const before = requestText.slice(Math.max(0, d.start - 32), d.start).toLowerCase();
    if (/(check[\s-]?out|checking out|depart\w*|leav\w*|until|till|through|thru|to|out)\s*(on\s*)?(the\s*)?[:=]?\s*$/.test(before) || /(-|\u2013)\s*$/.test(before)) return "out";
    if (/(check[\s-]?in|checking in|arriv\w*|from|starting|beginning|on|for|night of|date|in)\s*(on\s*)?(the\s*)?[:=]?\s*$/.test(before)) return "in";
    return null;
  };
  const range = dates.find((d) => d.iso2);
  if (range) { checkIn = range.iso; checkOut = range.iso2; dateFrom = "range"; }
  for (let i = 0; !checkIn && i + 1 < dates.length; i++) {
    const between = requestText.slice(dates[i].end, dates[i + 1].start);
    if (/^\s*(?:-|\u2013|\u2014|to|through|thru|until|till|and|>|=>)\s*$/i.test(between) && dates[i + 1].iso > dates[i].iso) { checkIn = dates[i].iso; checkOut = dates[i + 1].iso; dateFrom = "range"; }
  }
  const ins = dates.filter((d) => !d.iso2 && roleOf(d) === "in");
  const outs = dates.filter((d) => !d.iso2 && roleOf(d) === "out");
  if (!checkIn && ins.length) { checkIn = ins[0].iso; dateFrom = "check-in date"; }
  if (!checkOut && outs.length) { checkOut = outs.find((d) => !checkIn || d.iso > checkIn)?.iso || null; }
  const singles = dates.filter((d) => !d.iso2);
  if (!checkIn && singles.length) { checkIn = singles[0].iso; dateFrom = "first date"; }
  if (checkIn && !checkOut && singles.length >= 2 && !ins.includes(singles[1]) && singles[1].iso > checkIn && daysBetween(checkIn, singles[1].iso) <= 60) checkOut = singles[1].iso;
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
  if (!checkIn && rel) { checkIn = rel.iso; dateFrom = rel.how; if (rel.weekend) nights = 2; }

  const nightRe = new RegExp(`\\b${NUMW}[\\s-]*(?:consecutive\\s+)?nights?\\b`, "gi");
  for (let m; (m = nightRe.exec(requestText));) {
    const before = requestText.slice(Math.max(0, m.index - 30), m.index).toLowerCase();
    const after = requestText.slice(m.index + m[0].length, m.index + m[0].length + 20).toLowerCase();
    if (/(min(imum)?|mlos|max(imum)?|at least|at most|los)\W*(\w+\W+){0,2}$/.test(before)) continue;
    if (/^\s*(min|minimum|max|maximum|stay (?:requirement|minimum|rule))/.test(after)) continue;
    if (/(per|a|each|\/)\s*$/.test(before) && /^(a|one)$/i.test(m[1])) continue;
    nights = toInt(m[1]);
    break;
  }
  const nl = /\b(?:nights|number of nights|length of stay|stay length|los)\s*[:=]\s*(\d{1,2})\b/i.exec(requestText);
  if (!nights && nl) nights = toInt(nl[1]);
  if (!nights) {
    if (/\bfor\s+(?:a|one|1)\s+night\b|\bovernight\b|\bthe night of\b|\btonight\b/i.test(requestText)) nights = 1;
    else if (/\b(?:a|one|1)\s+week\b/i.test(requestText)) nights = 7;
    else if (/\b(?:two|2)\s+weeks\b/i.test(requestText)) nights = 14;
    else if (/\bweekend\b/i.test(requestText) && !nights) nights = 2;
  }
  if (checkIn && checkOut && daysBetween(checkIn, checkOut) > 0) {
    const span = daysBetween(checkIn, checkOut);
    if (!nights) nights = span;
    else if (nights !== span) { notes.push(`the question gives ${nights} nights and dates ${checkIn} to ${checkOut}; the dates were used`); nights = span; }
  }
  const pIn = isoDate(params.check_in) || isoDate(params.checkin) || isoDate(params.date);
  const pNights = toInt(params.nights);
  if (!checkIn && pIn) { checkIn = pIn; dateFrom = "parameter"; }
  if (!nights && pNights && pNights > 0) nights = pNights;
  if (!checkIn && data.rows.length) { checkIn = data.rows[0].date; dateFrom = "first row of the table"; notes.push("no stay date was given, so the first date in the table was used"); }
  if (!checkIn) { checkIn = addDays(ref, 1); dateFrom = "default"; notes.push("no check-in date was given, so tomorrow was used"); }
  if (!nights || nights < 1) { nights = 1; if (dateFrom !== "range") notes.push("no stay length was given, so one night was used"); }
  nights = Math.min(nights, 60);
  checkOut = addDays(checkIn, nights);

  let rooms = 1;
  const rm = new RegExp(`\\b${NUMW}\\s+(?:(?:double|twin|single|king|queen|standard|deluxe|superior|family|connecting|separate)\\s+)?rooms?\\b`, "i").exec(requestText);
  if (rm && !/\b(left|remain|available|only)\b/i.test(requestText.slice(rm.index + rm[0].length, rm.index + rm[0].length + 12))) rooms = Math.max(1, Math.min(50, toInt(rm[1]) || 1));
  const ad = new RegExp(`\\b${NUMW}\\s+(?:adults?|guests?|people|persons|pax|travell?ers)\\b`, "i").exec(requestText);
  const adults = ad ? toInt(ad[1]) : null;

  const curAsked = requestedCurrency(text) || normCurrency(params.currency);
  const curSeen = moneyIn(text)[0]?.currency || null;
  return {
    in_scope: inScope, out_of_scope: outOfScope, hotel, city, hotel_from,
    check_in: checkIn, check_out: checkOut, nights, date_from: dateFrom, rooms, adults,
    currency_asked: curAsked, currency_seen: curSeen, data, notes,
  };
}

// ---------- data carried in the question ----------
const CLOSED_RE = /\b(stop[\s-]?sell(?:ing)?|stopsell|sold[\s-]?out|fully[\s-]?booked|no (?:rooms?|availability|inventory|allotment|offers?|rates?|vacanc\w*)|unavailable|not available|no vacancy|closed(?!\s*(?:to|for)\s*(?:arrivals?|departures?|check))|full\b|none left|0\s*left|blocked|out of order|ooo)\b/i;
const OPEN_RE = /\b(open|available|bookable|on sale|rooms? left|free sale)\b/i;
const CTA_RE = /\b(cta|closed[\s-]+(?:to|for)[\s-]+arrivals?|no[\s-]+arrivals?|no[\s-]+check[\s-]?ins?|arrivals?\s+(?:not allowed|closed|blocked|restricted))\b/i;
const CTD_RE = /\b(ctd|closed[\s-]+(?:to|for)[\s-]+departures?|no[\s-]+departures?|no[\s-]+check[\s-]?outs?|departures?\s+(?:not allowed|closed|blocked|restricted))\b/i;
const MINSTAY_RES = [
  /\b(?:mlos|minlos|min\.?\s*los|min(?:imum)?\.?\s*(?:length[\s-]+of[\s-]+stay|stay(?:\s+through)?|nights?))\s*(?:of|is|=|:)?\s*(\d{1,2}|one|two|three|four|five|six|seven)\b/i,
  /\b(\d{1,2}|two|three|four|five|six|seven)[\s-]*nights?[\s-]+min(?:imum)?(?:\s+stay)?\b/i,
  /\bmin(?:imum)?\s+(?:of\s+)?(\d{1,2}|two|three|four|five|six|seven)\s*nights?\b/i,
  /\b(?:at least|requires?|required)\s+(\d{1,2}|two|three|four|five|six|seven)\s*nights?\b/i,
];
const MAXSTAY_RES = [
  /\b(?:maxlos|max\.?\s*los|max(?:imum)?\.?\s*(?:length[\s-]+of[\s-]+stay|stay|nights?))\s*(?:of|is|=|:)?\s*(\d{1,2}|one|two|three|four|five|six|seven)\b/i,
  /\b(\d{1,2}|one|two|three|four|five|six|seven)[\s-]*nights?[\s-]+max(?:imum)?\b/i,
  /\b(?:at most|no more than|up to)\s+(\d{1,2}|one|two|three|four|five|six|seven)\s*nights?\b/i,
];
const ROOMS_RES = [
  /\b(\d{1,3})\s*(?:rooms?|units?|keys?)\b(?!\s*(?:needed|required|requested|wanted))(?:\s*(?:left|available|remaining|open|free|for sale|on sale))?/i,
  /\b(?:rooms?|allot(?:ment)?s?|inventory|avail(?:ability|able)?|units?|left|remaining|free)\s*(?:of|is|=|:|-)?\s*(\d{1,3})\b(?!\s*(?:nights?|%))/i,
];
function firstInt(res, s) {
  for (const re of res) { const m = re.exec(s); if (m) return toInt(m[1]); }
  return null;
}

// How to say why a night is closed, in the words of the data: "has no offers", "is stop-sell", "is sold out".
export function closedPhrase(word) {
  const w = String(word || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (/^no /.test(w)) return `has ${w}`;
  if (/stop/.test(w)) return "is stop-sell";
  if (/sold|full|booked|none left|0 left/.test(w)) return "is sold out";
  if (/unavailable|not available/.test(w)) return "is unavailable";
  if (/blocked|out of order|ooo/.test(w)) return "is blocked";
  return "is closed";
}

// Read one row segment of free text (the words after a date) into rules for that date.
function readRowText(seg) {
  const s = ` ${seg} `;
  const row = {};
  const cta = CTA_RE.test(s), ctd = CTD_RE.test(s);
  if (cta) row.cta = true;
  if (ctd) row.ctd = true;
  const stripped = s.replace(CTA_RE, " ").replace(CTD_RE, " ");
  const ms = firstInt(MINSTAY_RES, stripped);
  if (ms) row.min_stay = ms;
  const mx = firstInt(MAXSTAY_RES, stripped);
  if (mx) row.max_stay = mx;
  const noStay = stripped.replace(MINSTAY_RES[0], " ").replace(MINSTAY_RES[1], " ").replace(MINSTAY_RES[2], " ").replace(MAXSTAY_RES[0], " ");
  const money = moneyIn(noStay);
  const r = firstInt(ROOMS_RES, noStay.replace(new RegExp(MONEY_RE.source, "gi"), " "));
  if (r != null) row.rooms = r;
  const cm = CLOSED_RE.exec(noStay);
  if (cm) { row.closed = true; row.closed_as = closedPhrase(cm[1]); }
  else if (OPEN_RE.test(noStay)) row.open = true;
  if (money.length) { row.rate = Math.min(...money.map((x) => x.amount)); row.currency = money[0].currency; }
  else {
    const rt = /\b(?:rate|price|bar|cost|from)\s*(?:of|is|=|:)?\s*(\d{2,6}(?:\.\d+)?)\b/i.exec(noStay);
    if (rt) row.rate = toNum(rt[1]);
  }
  if (row.rooms === 0) row.closed = true;
  return row;
}

const ROW_SIGNAL = /\b(rooms?|units?|allot\w*|inventory|avail\w*|left|stop[\s-]?sell|stopsell|sold[\s-]?out|closed|open|cta|ctd|mlos|minlos|min(?:imum)?\s*(?:stay|los|nights?)|max(?:imum)?\s*(?:stay|los)|no arrivals?|no departures?|full|blocked|rate|price|offers?|bar)\b|[$€£¥₹]\s?\d|\b\d+\s*(?:usd|eur|gbp|sgd)\b/i;
const REQUEST_LEAD = /\b(check[\s-]?in|checking in|check[\s-]?out|arriv\w*|depart\w*|from|starting|stay\w*|book\w*|wants?|request\w*|for|until|to|through|leav\w*|night of|on|availab\w*|dates?)\s*(on\s*)?(the\s*)?[:=]?\s*$/i;

function splitCells(line) {
  if (line.includes("|")) return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if ((line.match(/,/g) || []).length >= 2 && !/\b(and|or)\b/i.test(line)) return line.split(",").map((c) => c.trim());
  if ((line.match(/;/g) || []).length >= 2) return line.split(";").map((c) => c.trim());
  return null;
}
const TRUE_CELL = /^(y|yes|true|x|✓|✔|1|closed|on|cta|ctd|stop|stop[\s-]?sell|sold[\s-]?out)$/i;
function headerMap(cells) {
  const map = {};
  cells.forEach((c, i) => {
    const h = normText(c);
    if (!h) return;
    if (map.date == null && /\b(date|night|day|stay date|arrival date)\b/.test(h) && !/min|max|los|cta|ctd/.test(h)) map.date = i;
    else if (/\bcta\b|closed to arrival|no arrival|arrival/.test(h)) map.cta = i;
    else if (/\bctd\b|closed to departure|no departure|departure/.test(h)) map.ctd = i;
    else if (/\bmax\b|maxlos|maximum/.test(h)) map.max_stay = i;
    else if (/\bmin\b|mlos|minlos|minimum|\blos\b|min stay/.test(h)) map.min_stay = i;
    else if (/stop|closed|sold/.test(h)) map.stop = i;
    else if (/room|allot|avail|inventory|units|left|remaining|qty|count/.test(h)) map.rooms = i;
    else if (/rate|price|bar|cost|amount|usd|eur|gbp|sgd/.test(h)) map.rate = i;
    else if (/status|restriction|note|remark|rule|flag|comment/.test(h)) map.status = i;
  });
  return map;
}
function rowFromCells(cells, map, dateIso, headerCur) {
  const row = { date: dateIso };
  const cell = (k) => (map[k] != null ? String(cells[map[k]] ?? "").trim() : "");
  if (map.rooms != null) {
    const v = cell("rooms");
    if (/^\d+/.test(v)) row.rooms = toInt(v);
    else if (CLOSED_RE.test(v) || /^(-|none|0)$/i.test(v)) { row.rooms = 0; row.closed = true; }
  }
  if (map.rate != null) {
    const v = cell("rate");
    const mon = moneyIn(v);
    if (mon.length) { row.rate = mon[0].amount; row.currency = mon[0].currency; }
    else if (toNum(v) != null) { row.rate = toNum(v); row.currency = headerCur || null; }
    if (CLOSED_RE.test(v)) row.closed = true;
  }
  if (map.min_stay != null && toInt(cell("min_stay"))) row.min_stay = toInt(cell("min_stay"));
  if (map.max_stay != null && toInt(cell("max_stay"))) row.max_stay = toInt(cell("max_stay"));
  if (map.cta != null && TRUE_CELL.test(cell("cta"))) row.cta = true;
  if (map.ctd != null && TRUE_CELL.test(cell("ctd"))) row.ctd = true;
  if (map.stop != null && TRUE_CELL.test(cell("stop"))) row.closed = true;
  const rest = cells.filter((_, i) => ![map.date, map.rooms, map.rate, map.min_stay, map.max_stay, map.cta, map.ctd, map.stop].includes(i)).join(" ");
  if (rest.trim()) {
    const extra = readRowText(rest);
    for (const [k, v] of Object.entries(extra)) if (row[k] == null && !(k === "rooms" && map.rooms != null) && !(k === "rate" && map.rate != null)) row[k] = v;
  }
  if (row.rooms === 0) row.closed = true;
  return row;
}

// Rules stated once for the whole stay or for a weekday ("closed to arrival on Saturdays", "minimum stay 2 nights").
function readGlobalRules(text) {
  const rules = { min_stay: null, max_stay: null, min_stay_basis: "arrival", cta_weekdays: [], ctd_weekdays: [], closed_weekdays: [], min_stay_weekday: {}, release_days: null };
  const WD = "(mon|tues|wednes|thurs|fri|satur|sun)(?:day)?s?";
  for (const sentence of String(text || "").split(/(?<=[.;!?\n])\s+/)) {
    const s = sentence.toLowerCase();
    if (/stay[\s-]?through|through[\s-]+stay|min(?:imum)?\s+stay\s+through|applies to (?:every|each|any|all) nights?|any night of the stay|every night of the stay/.test(s)) rules.min_stay_basis = "through";
    if (findDates(sentence).length) continue;
    // Clauses carry one rule each; a clause with weekdays and no rule word inherits the rule before it.
    let last = null;
    const CLAUSE_SPLIT = /[,;]|\b(?:but|while)\b|\band\b(?=\s+(?:is|are|has|have|there|a|an|the|no|closed|min|max|stop|cta|ctd)\b)/;
    for (const clause of s.split(CLAUSE_SPLIT)) {
      const wds = [...clause.matchAll(new RegExp(`\\b${WD}\\b`, "g"))].map((m) => WEEKDAYS[weekdayIndex(m[1])]);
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
      if (!rule && wds.length && last) rule = last;
      if (rule) last = rule;
      if (!rule) continue;
      if (wds.length) {
        if (rule.t === "cta") rules.cta_weekdays.push(...wds);
        else if (rule.t === "ctd") rules.ctd_weekdays.push(...wds);
        else if (rule.t === "min") for (const w of wds) rules.min_stay_weekday[w] = rule.v;
        else if (rule.t === "closed") rules.closed_weekdays.push(...wds);
      } else if (rule.t === "min" && !rules.min_stay) rules.min_stay = rule.v;
      else if (rule.t === "max" && !rules.max_stay) rules.max_stay = rule.v;
    }
    const rel = /\b(?:release|cut[\s-]?off)\s*(?:period|days?)?\s*(?:of|is|:)?\s*(\d{1,3})\s*days?/.exec(s) || /\b(\d{1,3})[\s-]*days?\s+(?:release|cut[\s-]?off)/.exec(s);
    if (rel) rules.release_days = toInt(rel[1]);
  }
  return rules;
}

const CHANNEL_RE = /\b(booking\.com|expedia(?:\.com)?|hotels\.com|agoda(?:\.com)?|trip\.com|ctrip|priceline(?:\.com)?|kayak|vio(?:\.com)?|prestigia(?:\.com)?|stayforlong|zenhotels(?:\.com)?|orbitz|travelocity|hotwire|trivago|google hotels|tripadvisor|official (?:site|website|hotel site)|hotel website|brand\.com|direct(?: booking| rate| channel)?|marriott\.com|hilton\.com|hyatt\.com|ihg\.com|accor(?:hotels)?\.com|makemytrip|goibibo|traveloka|rakuten(?: travel)?|jalan|hostelworld|airbnb|vrbo|lastminute(?:\.com)?|ebookers|super\.com|hopper|amoma|otel\.com|destinia|derbysoft|hotelbeds|getaroom|reservations\.com|skyscanner|momondo|wego|hrs|edreams|opodo|trip advisor|mr ?& ?mrs smith|tablet hotels|kiwi\.com|yatra|cleartrip|ostrovok|yandex travel)\b/gi;

// Recorded search offers: "Booking.com: USD 210", "Agoda sold out", or a JSON blob with rates.
function readOffers(text, nightsHint) {
  const offers = [];
  const json = embeddedJson(text);
  if (json) {
    const list = json?.result?.rates || json?.rates || json?.offers || json?.results || (Array.isArray(json) ? json : null);
    if (Array.isArray(list)) {
      for (const o of list) {
        if (!o || typeof o !== "object") continue;
        const rate = toNum(o.rate ?? o.price ?? o.amount ?? o.nightly ?? o.per_night ?? o.total);
        const avail = o.available ?? o.availability ?? (o.status ? !CLOSED_RE.test(String(o.status)) : null);
        offers.push({ channel: String(o.name || o.channel || o.provider || o.code || o.site || "channel"), rate: avail === false ? null : rate, available: avail === false ? false : rate != null && rate > 0, basis: o.total != null && o.rate == null ? "total" : "night" });
      }
      const cur = json?.result?.currency || json?.currency || null;
      return { offers, currency: normCurrency(cur), from: "json" };
    }
  }
  const s = String(text || "");
  const hits = [...s.matchAll(CHANNEL_RE)];
  hits.forEach((m, i) => {
    const end = Math.min(hits[i + 1]?.index ?? s.length, (() => { const nl = s.indexOf("\n", m.index); return nl < 0 ? s.length : nl; })());
    const seg = s.slice(m.index + m[0].length, end);
    const before = s.slice(Math.max(0, m.index - 3), m.index);
    if (/@\w*$/.test(before)) return;
    const mon = moneyIn(seg);
    const closed = CLOSED_RE.test(seg.slice(0, 60));
    const basis = /\b(total|for the stay|for (?:the )?\d+ nights|in total|stay total)\b/i.test(seg) ? "total" : "night";
    if (!mon.length && !closed) {
      const bare = /^\s*[:=\-]?\s*(\d{2,6}(?:\.\d+)?)\b/.exec(seg);
      if (bare) { offers.push({ channel: m[0], rate: toNum(bare[1]), available: true, basis, currency: null }); }
      return;
    }
    if (closed && (!mon.length || mon[0].index > 40)) offers.push({ channel: m[0], rate: null, available: false, basis });
    else offers.push({ channel: m[0], rate: mon[0].amount, currency: mon[0].currency, available: true, basis });
  });
  const seen = new Set();
  const uniq = offers.filter((offer) => {
    const k = `${offer.channel.toLowerCase()} ${offer.rate}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  for (const o of uniq) if (o.basis === "total" && o.rate != null && nightsHint > 1) { o.total = o.rate; o.rate = money(o.rate / nightsHint); }
  return { offers: uniq, currency: uniq.find((o) => o.currency)?.currency || null, from: uniq.length ? "text" : null };
}

// Summary statements in recorded searches or snapshots: "the search returned no offers", "showed 5 offers from $120".
function readStatement(text) {
  const out = [];
  for (const sentence of String(text || "").split(/(?<=[.;!\n])\s+/)) {
    const s = sentence.trim();
    if (!s || /\?\s*$/.test(s)) continue;
    if (/^(is|are|can|could|does|do|will|would|was|were|check|find|tell|what|which|how)\b/i.test(s)) continue;
    if (!/\b(show(?:ed|s|n)?|display(?:ed|s)?|return(?:ed|s)?|list(?:ed|s)?|report(?:ed|s)?|record(?:ed|s)?|snapshot|search|captured|found|says|said|indicat\w+|page|message|banner|result)\b/i.test(s)) continue;
    const zero = /\b(no|zero|0)\s+(?:offers?|rates?|results?|rooms?|availability|channels?|quotes?|prices?)\b|\bsold[\s-]?out\b|\bfully[\s-]?booked\b|\bno availability\b|\bunavailable\b|\bnot available\b|\bno vacancy\b|\bstop[\s-]?sell\b/i.test(s);
    const count = /\b(\d{1,3})\s+(?:offers?|rates?|channels?|quotes?|results?|providers?)\b/i.exec(s);
    const mon = moneyIn(s);
    const left = /\b(\d{1,3})\s+rooms?\s+(?:left|available|remaining)\b|\bonly\s+(\d{1,3})\s+left\b/i.exec(s);
    if (zero && !(count && +count[1] > 0)) out.push({ available: false, text: s.slice(0, 200) });
    else if ((count && +count[1] > 0) || left || (mon.length && /\b(from|lowest|cheapest|starting|best|available|rate|price)\b/i.test(s))) {
      out.push({ available: true, count: count ? +count[1] : null, lowest: mon.length ? Math.min(...mon.map((x) => x.amount)) : null, currency: mon[0]?.currency || null, text: s.slice(0, 200) });
    }
  }
  return out;
}

// Inventory rows from a JSON blob: an array of objects with a date, or an object holding such an array.
function rowsFromJson(value) {
  const arr = Array.isArray(value) ? value : Object.values(value || {}).find((v) => Array.isArray(v) && v.some((x) => x && typeof x === "object"));
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const o of arr) {
    if (!o || typeof o !== "object") continue;
    const entries = Object.entries(o);
    const dk = entries.find(([k, v]) => /date|day|night/i.test(k) && isoDate(String(v)));
    if (!dk) continue;
    const row = { date: isoDate(String(dk[1])), src: "json" };
    for (const [k0, v] of entries) {
      const k = k0.toLowerCase();
      if (k === dk[0].toLowerCase()) continue;
      const num = typeof v === "number" ? v : toNum(v);
      const yes = v === true || (typeof v === "string" && TRUE_CELL.test(v.trim()));
      if (/cta|closed_?to_?arrival|no_?arrival|arrival_?closed/.test(k)) { if (yes) row.cta = true; }
      else if (/ctd|closed_?to_?departure|no_?departure|departure_?closed/.test(k)) { if (yes) row.ctd = true; }
      else if (/min/.test(k)) { if (num) row.min_stay = num; }
      else if (/max/.test(k)) { if (num) row.max_stay = num; }
      else if (/stop|closed|sold/.test(k)) { if (yes) row.closed = true; }
      else if (/status|restriction|state/.test(k)) { if (CLOSED_RE.test(String(v))) row.closed = true; if (CTA_RE.test(String(v))) row.cta = true; if (CTD_RE.test(String(v))) row.ctd = true; }
      else if (/room|avail|allot|inventory|units|left|remaining|qty|count/.test(k)) {
        if (typeof v === "boolean") { if (!v) row.closed = true; } else if (num != null) row.rooms = num;
      } else if (/rate|price|bar|amount|cost/.test(k)) { if (num != null) row.rate = num; }
      else if (/currency/.test(k)) row.currency = normCurrency(v);
    }
    if (row.rooms === 0) row.closed = true;
    out.push(row);
  }
  return out;
}

// Split the question into data (rows, rules, offers, statements) and the request text that names the stay.
export function parseCarriedData(question) {
  const full = String(question || "");
  const js = embeddedJsonSpan(full);
  const text = js ? `${full.slice(0, js.start)} (recorded data) ${full.slice(js.end)}` : full;
  const lines = text.split(/\r?\n/);
  const rows = js ? rowsFromJson(js.value) : [];
  const dataLines = new Set();
  let header = null;
  // 1. Tables with a header row (markdown, CSV, tab separated).
  if (!rows.length) lines.forEach((line, li) => {
    const cells = splitCells(line);
    if (!cells || cells.length < 2) return;
    if (/^[\s|:\-+]+$/.test(line)) { dataLines.add(li); return; }
    const hm = headerMap(cells);
    if (hm.date != null && Object.keys(hm).length >= 2 && !findDates(line).length) { header = { map: hm, cur: normCurrency((line.match(new RegExp(`\\b${CUR_CODE}\\b|[$€£¥₹]`, "i")) || [])[0]) }; dataLines.add(li); return; }
    if (header) {
      const d = findDates(cells[header.map.date] || "")[0] || findDates(line)[0];
      if (!d) return;
      const dates = d.iso2 ? stayDates(d.iso, daysBetween(d.iso, d.iso2) + 1) : [d.iso];
      for (const iso of dates) rows.push({ ...rowFromCells(cells, header.map, iso, header.cur), src: "table" });
      dataLines.add(li);
    }
  });
  // 2. Free text rows. A date followed by inventory words ("11 Mar: 0 rooms, stop-sell") or rule words placed
  // before a date ("closed to arrival on 12 March"). Dates in a question sentence only count in the first form.
  const consumed = new Map();
  const consume = (li, a, b) => { if (!consumed.has(li)) consumed.set(li, []); consumed.get(li).push([a, b]); };
  if (!rows.length) {
    lines.forEach((line, li) => {
      if (dataLines.has(li)) return;
      const ds = findDates(line);
      ds.forEach((d, i) => {
        const prevEnd = i ? ds[i - 1].end : 0;
        const nextStart = ds[i + 1]?.start ?? line.length;
        const bound = Math.max(line.lastIndexOf(". ", d.start), line.lastIndexOf("? ", d.start), line.lastIndexOf("; ", d.start), line.lastIndexOf("! ", d.start));
        const sStart = Math.max(prevEnd, bound < 0 ? 0 : bound + 2);
        const sEnd = (() => { const m = /[.?!](\s|$)/.exec(line.slice(d.end)); return m ? d.end + m.index + 1 : line.length; })();
        const sentence = line.slice(bound < 0 ? 0 : bound + 2, sEnd).trim();
        const isQuestion = /\?\s*$/.test(sentence) || /^(is|are|can|could|does|do|will|would|was|were|check|find|tell|what|which|how|please)\b/i.test(sentence);
        const before = line.slice(sStart, d.start);
        const lead = line.slice(Math.max(0, d.start - 32), d.start);
        const after = line.slice(d.end, nextStart).split(/(?<=[.!?;])\s+|,?\s+(?=(?:can|could|is|are|will|would|does|do|a guest|the guest|guests?|we|i|please|what|how|which|and (?:can|could|is|a guest|the guest))\b)/i)[0];
        const afterTrim = after.replace(/^\s*[:=\-\u2013(|]?\s*/, "");
        CHANNEL_RE.lastIndex = 0;
        // Channel offers after a date are a per-night row only when the date is not the stay itself
        // ("2027-04-02 to 2027-04-04: Booking.com EUR 410" is a whole-stay search).
        const inPair = (i > 0 && /^\s*(?:-|\u2013|to|through|until|till|and)\s*$/i.test(line.slice(ds[i - 1].end, d.start))) || (ds[i + 1] && /^\s*(?:-|\u2013|to|through|until|till|and)\s*$/i.test(line.slice(d.end, ds[i + 1].start))) || !!d.iso2;
        const channelFirst = !inPair && !REQUEST_LEAD.test(lead) && new RegExp(`^(?:${CHANNEL_RE.source})`, "i").test(afterTrim) && moneyIn(after).length > 0;
        const afterForm = channelFirst || (/^\s*[:=\-\u2013(|]?\s*(\d|stop|closed|sold|cta|ctd|open|mlos|min|max|no\b|full|available|unavailable|blocked|[$\u20ac\u00a3\u00a5\u20b9]|usd|eur|gbp|sgd)/i.test(after) && ROW_SIGNAL.test(after));
        const beforeRule = CTA_RE.test(before) || CTD_RE.test(before) || CLOSED_RE.test(before) || !!firstInt(MINSTAY_RES, before);
        if (/(as of|recorded on|captured on|taken on|snapshot(?:\s+taken)?\s+on|searched on|checked on|retrieved on|pulled on|dated|today is|current date is)\s*[:=]?\s*$/i.test(lead)) return;
        let r = null, a = d.start, b = d.end;
        if (afterForm && !(isQuestion && REQUEST_LEAD.test(lead))) { r = readRowText(after); b = d.end + after.length; }
        else if (!isQuestion && beforeRule) { r = readRowText(before); a = sStart; }
        else if (!isQuestion && !REQUEST_LEAD.test(lead) && after.length < 70 && ROW_SIGNAL.test(after) && !/\b(show(?:ed|s)?|return(?:ed|s)?|list(?:ed|s)?|display(?:ed|s)?|report(?:ed|s)?|said|says)\b/i.test(after)) { r = readRowText(after); b = d.end + after.length; }
        if (!r || !Object.keys(r).length) return;
        const dates = d.iso2 ? stayDates(d.iso, daysBetween(d.iso, d.iso2) + 1) : [d.iso];
        for (const iso of dates) rows.push({ date: iso, ...r, src: "text" });
        consume(li, a, b);
      });
    });
  }
  // Later rows for the same date refine earlier ones.
  const byDate = new Map();
  for (const r of rows) byDate.set(r.date, { ...(byDate.get(r.date) || {}), ...r });
  const merged = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));

  // The request text is everything that is not a table line or a consumed row segment.
  const restLines = lines.map((line, li) => {
    if (dataLines.has(li)) return null;
    const cut = (consumed.get(li) || []).sort((x, y) => y[0] - x[0]);
    let out = line;
    for (const [a, b] of cut) out = `${out.slice(0, a)} ${out.slice(b)}`;
    return out.replace(/\s{2,}/g, " ").replace(/\s+([,.;:?])/g, "$1").replace(/^[\s,;:.]+/, "");
  }).filter((l) => l != null && l.trim());
  const requestText = restLines.join("\n");
  const headerText = lines.slice(0, 2).join(" ");
  const rules = readGlobalRules(restLines.join("\n"));
  const anyRule = rules.min_stay || rules.max_stay || rules.cta_weekdays.length || rules.ctd_weekdays.length || rules.closed_weekdays.length || Object.keys(rules.min_stay_weekday).length;
  const nightsHint = (() => { const m = new RegExp(`\\b${NUMW}[\\s-]*nights?\\b`, "i").exec(requestText); return m ? toInt(m[1]) : null; })();
  const offers = merged.length ? { offers: [], currency: null, from: null } : readOffers(js ? full : text, nightsHint);
  const statements = merged.length || offers.offers.length ? [] : readStatement(text);
  let kind = null;
  if (merged.length) kind = "table";
  else if (offers.offers.length || offers.from === "json") kind = "offers";
  else if (statements.length) kind = "statement";
  else if (anyRule) kind = "rules_only";
  const currency = merged.find((r) => r.currency)?.currency || header?.cur || offers.currency || statements.find((s) => s.currency)?.currency || null;
  const grid = merged.some((r) => r.rooms != null || r.rate != null);
  return { kind, rows: merged, grid, rules, offers: offers.offers, offers_from: offers.from, statements, currency, requestText: requestText.trim() || text, headerText };
}

// Find a JSON blob in the question text (a recorded search). Returns { value, start, end } or null.
export function embeddedJsonSpan(text) {
  const s = String(text || "");
  // The earliest opening bracket that parses wins, so an array is read whole rather than its first object.
  for (let i = 0; i < s.length; i++) {
    const open = s[i];
    if (open !== "{" && open !== "[") continue;
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === open) depth++;
      else if (s[j] === close && --depth === 0) {
        try { const v = JSON.parse(s.slice(i, j + 1)); if (v && typeof v === "object") return { value: v, start: i, end: j + 1 }; } catch { /* keep looking */ }
        break;
      }
    }
  }
  return null;
}
export const embeddedJson = (text) => embeddedJsonSpan(text)?.value ?? null;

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
export async function xoteloListMatch(hotel, g, { city, maxPages = 24, stopAt = 0.92, deadlineMs = 9000 } = {}) {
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
  for (let start = 1; start < pages && best() < stopAt && !(best() >= 0.8 && start > 5) && Date.now() - t0 < deadlineMs; start += 4) {
    const batch = [];
    for (let p = start; p < Math.min(pages, start + 4); p++) batch.push(p * 100);
    const res = await Promise.all(batch.map((off) => xoteloListPage(g, off, "popularity").catch(() => null)));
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
export function questionPolarity(question) {
  const s = String(question || "");
  const neg = /\b(sold[\s-]?out|fully[\s-]?booked|booked[\s-]?up|unavailable|not available|no availability|full)\b(?=[^.?!]*\?|[^.?!]*$)/i.exec(s);
  const askedRate = /\b(lowest|cheapest|price|rate|cost|how much|nightly)\b/i.test(s);
  const yesNo = /(^|[.!?\n]\s*|\b(?:and|or|tell me|check)\s+)(is|are|does|do|can|could|will|would|was|were|has|have)\b/i.test(s) || /\b(whether|if)\b/i.test(s) || /\bavailab\w*\s*\?/i.test(s);
  return { negative: !!neg, term: neg ? neg[1].toLowerCase().replace(/\s+/g, " ") : null, askedRate, yesNo };
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "Yes, X is available" or "No, X is not sold out", matched to the question's own wording.
export function verdictLead(question, available, hotel) {
  const pol = questionPolarity(question);
  const name = hotel || "the hotel";
  if (pol.negative) return available ? `No, ${name} is not ${pol.term}` : `Yes, ${name} is ${pol.term}`;
  return available ? `Yes, ${name} is available` : `No, ${name} is not available`;
}

export const perNight = (q) => (q.rooms > 1 ? "per room per night" : "per night");
export const stayPhrase = (q) => `for ${plural(q.nights, "night")} from ${q.check_in} to ${q.check_out}`;
