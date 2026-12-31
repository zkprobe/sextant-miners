// SEC EDGAR access shared by financial.mjs and filings.mjs: CIK lookup, submissions, XBRL facts and helpers.
// SEC asks for a User-Agent with a contact email and at most 10 requests per second. The SEC gateway rejects a UA
// with a URL, so SEC calls send a short UA with the operator's contact email from the SEC_CONTACT environment variable.
import { http, sleep } from "./core.mjs";

const CONTACT = (process.env.SEC_CONTACT || "").trim();
export const SEC_UA = CONTACT ? `SextantMiners/1.0 (${CONTACT})` : "SextantMiners/1.0";

// One request slot every 125 ms keeps the instance at 8 requests per second or fewer.
let nextSlot = 0;
async function takeSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + 125;
  if (at > now) await sleep(at - now);
}

// Small in-memory cache with a size cap and a time to live per entry.
class Cache {
  constructor(max) { this.max = max; this.map = new Map(); }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() > e.exp) { this.map.delete(k); return undefined; }
    this.map.delete(k); this.map.set(k, e);
    return e.v;
  }
  set(k, v, ttl) {
    this.map.set(k, { v, exp: Date.now() + ttl });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
  delete(k) { this.map.delete(k); }
}
const small = new Cache(200);
const large = new Cache(12); // companyfacts files are 1 to 10 MB each

export async function secJson(url, { ttl = 15 * 60 * 1000, timeout = 12000, big = false } = {}) {
  const store = big ? large : small;
  const hit = store.get(url);
  if (hit) return hit;
  const p = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await takeSlot();
      const res = await http(url, { timeout, headers: { "user-agent": SEC_UA, "accept-encoding": "gzip, deflate" } });
      if (res.ok) return res.json();
      if ((res.status === 429 || res.status === 403) && attempt === 0) { await sleep(1200); continue; }
      throw Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
    }
    throw new Error("SEC request failed");
  })();
  store.set(url, p, ttl);
  p.catch(() => store.delete(url));
  return p;
}

export const pad10 = (cik) => String(cik).replace(/\D/g, "").padStart(10, "0");
export const accnNoDash = (a) => String(a).replace(/-/g, "");
export const filingIndexUrl = (cik, accn) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(String(cik).replace(/\D/g, ""))}/${accnNoDash(accn)}/${accn}-index.htm`;
export const filingDocUrl = (cik, accn, doc) =>
  doc ? `https://www.sec.gov/Archives/edgar/data/${Number(String(cik).replace(/\D/g, ""))}/${accnNoDash(accn)}/${doc}` : filingIndexUrl(cik, accn);
export const submissionsUrl = (cik) => `https://data.sec.gov/submissions/CIK${pad10(cik)}.json`;
export const companyFactsUrl = (cik) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${pad10(cik)}.json`;
export const companyConceptUrl = (cik, tax, concept) => `https://data.sec.gov/api/xbrl/companyconcept/CIK${pad10(cik)}/${tax}/${concept}.json`;

// ---------- company lookup ----------

const SUFFIX = /\b(the|inc|incorporated|corp|corporation|co|company|companies|ltd|limited|plc|llc|lp|l p|holdings?|group|sa|s a|nv|n v|ag|se|asa|ab|oyj|spa|class [abc]|common stock|ordinary shares|adr|ads|de|del|new)\b/g;
export function normName(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/\.com\b/g, " com").replace(/[^a-z0-9 ]+/g, " ")
    .replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
}

// Common names that differ from the SEC registrant name.
const ALIASES = {
  google: "GOOGL", alphabet: "GOOGL", facebook: "META", meta: "META", "meta platforms": "META", berkshire: "BRK-B",
  "berkshire hathaway": "BRK-B", tsmc: "TSM", "taiwan semiconductor": "TSM", amazon: "AMZN", "amazon com": "AMZN",
  jpmorgan: "JPM", "jp morgan": "JPM", "j p morgan": "JPM", "jpmorgan chase": "JPM", exxon: "XOM", "exxon mobil": "XOM",
  exxonmobil: "XOM", "coca cola": "KO", coke: "KO", "procter and gamble": "PG", "p and g": "PG", "johnson and johnson": "JNJ",
  "j and j": "JNJ", "bank of america": "BAC", walmart: "WMT", "wal mart": "WMT", tesla: "TSLA", nvidia: "NVDA", apple: "AAPL",
  microsoft: "MSFT", netflix: "NFLX", "home depot": "HD", "eli lilly": "LLY", lilly: "LLY", "unitedhealth": "UNH",
  "united health": "UNH", visa: "V", mastercard: "MA", broadcom: "AVGO", oracle: "ORCL", salesforce: "CRM", intel: "INTC",
  amd: "AMD", "advanced micro devices": "AMD", ibm: "IBM", cisco: "CSCO", pepsi: "PEP", pepsico: "PEP", disney: "DIS",
  "walt disney": "DIS", boeing: "BA", "goldman sachs": "GS", "morgan stanley": "MS", chevron: "CVX", pfizer: "PFE",
  merck: "MRK", costco: "COST", mcdonalds: "MCD", "mc donalds": "MCD", nike: "NKE", starbucks: "SBUX", uber: "UBER",
  airbnb: "ABNB", paypal: "PYPL", adobe: "ADBE", qualcomm: "QCOM", "texas instruments": "TXN", palantir: "PLTR",
  coinbase: "COIN", microstrategy: "MSTR", strategy: "MSTR", "general motors": "GM", gm: "GM", ford: "F",
  "ford motor": "F", alibaba: "BABA", toyota: "TM", sony: "SONY", shell: "SHEL", novo: "NVO", "novo nordisk": "NVO",
  asml: "ASML", sap: "SAP", samsung: null, "wells fargo": "WFC", citigroup: "C", citi: "C", "at and t": "T", att: "T",
  verizon: "VZ", comcast: "CMCSA", "abbvie": "ABBV", "thermo fisher": "TMO", "american express": "AXP", amex: "AXP",
  caterpillar: "CAT", "3m": "MMM", "general electric": "GE", ge: "GE", "ge aerospace": "GE", "super micro": "SMCI",
  supermicro: "SMCI", "arm holdings": "ARM", arm: "ARM", snowflake: "SNOW", shopify: "SHOP", spotify: "SPOT",
  "lockheed martin": "LMT", lockheed: "LMT", "rtx": "RTX", raytheon: "RTX", "charles schwab": "SCHW", schwab: "SCHW",
  blackrock: "BLK", target: "TGT", "lowes": "LOW", "dell": "DELL", "hp": "HPQ", "micron": "MU", "rivian": "RIVN",
  "lucid": "LCID", "gamestop": "GME", "amc": "AMC", "robinhood": "HOOD", "block": "XYZ", "square": "XYZ",
};

let tickerTable = null; // { rows: [{cik, name, ticker, exchange, n, i}], byTicker: Map, byCik: Map }
export async function loadTickers() {
  if (tickerTable) return tickerTable;
  let rows = [];
  try {
    const d = await secJson("https://www.sec.gov/files/company_tickers_exchange.json", { ttl: 12 * 3600 * 1000, timeout: 15000 });
    rows = (d.data || []).map((r, i) => ({ cik: r[0], name: r[1], ticker: String(r[2] || "").toUpperCase(), exchange: r[3] || null, i }));
  } catch {
    const d = await secJson("https://www.sec.gov/files/company_tickers.json", { ttl: 12 * 3600 * 1000, timeout: 15000 });
    rows = Object.values(d).map((r, i) => ({ cik: r.cik_str, name: r.title, ticker: String(r.ticker || "").toUpperCase(), exchange: null, i }));
  }
  const byTicker = new Map();
  const byCik = new Map();
  for (const r of rows) {
    r.n = normName(r.name);
    if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, r);
    if (!byCik.has(r.cik)) byCik.set(r.cik, r); // first row for a CIK is its main listing
  }
  tickerTable = { rows, byTicker, byCik };
  return tickerTable;
}

function tickerVariants(t) {
  const u = String(t || "").toUpperCase().replace(/^\$/, "").trim();
  return [...new Set([u, u.replace(/[./]/g, "-"), u.replace(/-/g, "."), u.replace(/[.\-/]/g, "")])];
}

// Resolve a company from a name, ticker or CIK. Returns { cik, name, ticker, exchange, via } or null.
export async function resolveCompany(query, { ticker, cik } = {}) {
  const t = await loadTickers().catch(() => null);
  const pick = (r, via) => r && { cik: Number(r.cik), name: r.name, ticker: r.ticker || null, exchange: r.exchange || null, via };
  const cikNum = Number(String(cik || "").replace(/\D/g, "")) || Number((/\bCIK\s*#?\s*0*(\d{1,10})\b/i.exec(String(query || "")) || [])[1]) || 0;
  if (cikNum) {
    const r = t?.byCik.get(cikNum);
    if (r) return pick(r, "cik");
    const s = await getSubmissions(cikNum).catch(() => null);
    if (s) return { cik: cikNum, name: s.name, ticker: s.tickers?.[0] || null, exchange: s.exchanges?.[0] || null, via: "cik" };
  }
  if (t && ticker) {
    for (const v of tickerVariants(ticker)) { const r = t.byTicker.get(v); if (r) return pick(r, "ticker"); }
  }
  const q = String(query || "").trim();
  if (!q) return null;
  const n = normName(q);
  if (t) {
    // Exact ticker when the query looks like one.
    if (/^\$?[A-Za-z]{1,5}([.\-/][A-Za-z])?$/.test(q) && q === q.toUpperCase()) {
      for (const v of tickerVariants(q)) { const r = t.byTicker.get(v); if (r) return pick(r, "ticker"); }
    }
    if (n in ALIASES && ALIASES[n]) { const r = t.byTicker.get(ALIASES[n]); if (r) return pick(r, "alias"); }
    const exact = t.rows.find((r) => r.n === n);
    if (exact) return pick(exact, "name");
    const words = n.split(" ").filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const r of t.rows) {
      if (!r.n) continue;
      let s = 0;
      if (r.n.startsWith(n + " ") || r.n === n) s = 80;
      else if (words.length && words.every((w) => new RegExp(`\\b${w}\\b`).test(r.n))) s = 60;
      else continue;
      s -= Math.min(30, r.i / 400); // the SEC list is ordered roughly by size
      if (s > bestScore) { bestScore = s; best = r; }
    }
    if (best) return pick(best, "fuzzy");
    for (const v of tickerVariants(q)) { const r = t.byTicker.get(v); if (r) return pick(r, "ticker"); }
  }
  // EDGAR company search covers filers without a listed ticker.
  try {
    const d = await secJson(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(q.slice(0, 60))}`, { timeout: 8000 });
    const hits = d?.hits?.hits || [];
    const words = n.split(" ").filter(Boolean);
    const hn = (x) => normName(String(x._source?.entity || "").replace(/\(.*\)/, ""));
    const h = hits.find((x) => hn(x) === n) || hits.find((x) => words.length && words.every((w) => new RegExp(`\\b${w}\\b`).test(hn(x))));
    if (h) {
      const name = String(h._source.entity || "").replace(/\s*\(.*\)\s*$/, "").replace(/\s{2,}.*$/, "").trim();
      return { cik: Number(h._id), name, ticker: (h._source.tickers || "").split(",")[0].trim() || null, exchange: null, via: "edgar-search" };
    }
  } catch { /* none */ }
  return null;
}

// ---------- submissions ----------

function columnsToRows(c) {
  const out = [];
  const n = (c.accessionNumber || []).length;
  for (let i = 0; i < n; i++) {
    out.push({
      accession: c.accessionNumber[i], form: c.form[i], filingDate: c.filingDate[i], reportDate: c.reportDate?.[i] || "",
      acceptance: c.acceptanceDateTime?.[i] || "", items: c.items?.[i] || "", primaryDocument: c.primaryDocument?.[i] || "",
      description: c.primaryDocDescription?.[i] || "", size: c.size?.[i] || 0, isXBRL: !!c.isXBRL?.[i], fileNumber: c.fileNumber?.[i] || "",
    });
  }
  return out;
}

export async function getSubmissions(cik) {
  const d = await secJson(submissionsUrl(cik), { ttl: 10 * 60 * 1000 });
  return d;
}

// All filings for a CIK, newest first. Older pages are read only when `since` (YYYY-MM-DD) reaches past the recent block.
export async function getFilings(cik, { since = null } = {}) {
  const d = await getSubmissions(cik);
  let rows = columnsToRows(d.filings?.recent || {});
  const oldest = rows.length ? rows[rows.length - 1].filingDate : "9999";
  const files = d.filings?.files || [];
  if (files.length && (since === "all" || (since && since < oldest))) {
    const need = files.filter((f) => since === "all" || f.filingTo >= since);
    const pages = await Promise.all(need.map((f) => secJson(`https://data.sec.gov/submissions/${f.name}`, { ttl: 60 * 60 * 1000 }).catch(() => null)));
    for (const p of pages) if (p) rows = rows.concat(columnsToRows(p));
  }
  rows.sort((a, b) => (b.acceptance || b.filingDate).localeCompare(a.acceptance || a.filingDate));
  return { name: d.name, cik: Number(d.cik), tickers: d.tickers || [], exchanges: d.exchanges || [], fiscalYearEnd: d.fiscalYearEnd || null,
    category: d.category || null, entityType: d.entityType || null, formerNames: d.formerNames || [], filings: rows, recentOldest: oldest };
}

// Find which company an accession number belongs to through EDGAR full-text search.
export async function lookupAccession(accn) {
  try {
    const d = await secJson(`https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(accn)}`, { timeout: 9000 });
    const h = (d?.hits?.hits || []).find((x) => x._source?.adsh === accn);
    if (!h) return null;
    const s = h._source;
    return { cik: Number(s.ciks?.[0]), names: s.display_names || [], form: s.form || s.root_forms?.[0] || null, filingDate: s.file_date || null,
      periodEnding: s.period_ending || null, items: s.items || [] };
  } catch {
    return null;
  }
}

// ---------- XBRL facts ----------

export async function getCompanyFacts(cik) {
  return secJson(companyFactsUrl(cik), { ttl: 30 * 60 * 1000, timeout: 15000, big: true });
}

export async function getCompanyConcept(cik, tax, concept) {
  return secJson(companyConceptUrl(cik, tax, concept), { ttl: 30 * 60 * 1000 });
}

// Metric names mapped to XBRL concepts in priority order. "max" picks the largest value when several concepts fit.
export const METRICS = {
  revenue: { label: "revenue", pick: "max", concepts: ["us-gaap:Revenues", "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax", "us-gaap:SalesRevenueNet", "us-gaap:SalesRevenueGoodsNet", "us-gaap:RevenuesNetOfInterestExpense", "us-gaap:SalesRevenueServicesNet", "ifrs-full:Revenue", "ifrs-full:RevenueFromContractsWithCustomers"] },
  net_income: { label: "net income", concepts: ["us-gaap:NetIncomeLoss", "us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic", "us-gaap:ProfitLoss", "ifrs-full:ProfitLossAttributableToOwnersOfParent", "ifrs-full:ProfitLoss"] },
  eps_diluted: { label: "diluted EPS", concepts: ["us-gaap:EarningsPerShareDiluted", "us-gaap:EarningsPerShareBasicAndDiluted", "ifrs-full:DilutedEarningsLossPerShare"] },
  eps_basic: { label: "basic EPS", concepts: ["us-gaap:EarningsPerShareBasic", "us-gaap:EarningsPerShareBasicAndDiluted", "ifrs-full:BasicEarningsLossPerShare"] },
  total_assets: { label: "total assets", concepts: ["us-gaap:Assets", "ifrs-full:Assets"] },
  total_liabilities: { label: "total liabilities", concepts: ["us-gaap:Liabilities", "ifrs-full:Liabilities"] },
  equity: { label: "stockholders' equity", concepts: ["us-gaap:StockholdersEquity", "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "ifrs-full:EquityAttributableToOwnersOfParent", "ifrs-full:Equity"] },
  rd_expense: { label: "research and development expense", concepts: ["us-gaap:ResearchAndDevelopmentExpense", "us-gaap:ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost", "us-gaap:ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost", "ifrs-full:ResearchAndDevelopmentExpense"] },
  operating_cash_flow: { label: "net cash provided by operating activities", concepts: ["us-gaap:NetCashProvidedByUsedInOperatingActivities", "us-gaap:NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "ifrs-full:CashFlowsFromUsedInOperatingActivities"] },
  operating_income: { label: "operating income", concepts: ["us-gaap:OperatingIncomeLoss", "ifrs-full:ProfitLossFromOperatingActivities"] },
  gross_profit: { label: "gross profit", concepts: ["us-gaap:GrossProfit", "ifrs-full:GrossProfit"] },
  cost_of_revenue: { label: "cost of revenue", concepts: ["us-gaap:CostOfRevenue", "us-gaap:CostOfGoodsAndServicesSold", "us-gaap:CostOfGoodsSold", "ifrs-full:CostOfSales"] },
  sga: { label: "selling, general and administrative expense", concepts: ["us-gaap:SellingGeneralAndAdministrativeExpense"] },
  cash: { label: "cash and cash equivalents", concepts: ["us-gaap:CashAndCashEquivalentsAtCarryingValue", "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "ifrs-full:CashAndCashEquivalents"] },
  capex: { label: "capital expenditures", concepts: ["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "us-gaap:PaymentsToAcquireProductiveAssets", "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"] },
  long_term_debt: { label: "long-term debt", concepts: ["us-gaap:LongTermDebtNoncurrent", "us-gaap:LongTermDebt", "us-gaap:LongTermDebtAndCapitalLeaseObligations"] },
  income_tax: { label: "income tax expense", concepts: ["us-gaap:IncomeTaxExpenseBenefit", "ifrs-full:IncomeTaxExpenseContinuingOperations"] },
  inventory: { label: "inventory", concepts: ["us-gaap:InventoryNet", "ifrs-full:Inventories"] },
  current_assets: { label: "total current assets", concepts: ["us-gaap:AssetsCurrent", "ifrs-full:CurrentAssets"] },
  current_liabilities: { label: "total current liabilities", concepts: ["us-gaap:LiabilitiesCurrent", "ifrs-full:CurrentLiabilities"] },
  dividends_per_share: { label: "dividends declared per share", concepts: ["us-gaap:CommonStockDividendsPerShareDeclared", "us-gaap:CommonStockDividendsPerShareCashPaid"] },
  shares_outstanding: { label: "shares outstanding", concepts: ["dei:EntityCommonStockSharesOutstanding", "us-gaap:CommonStockSharesOutstanding"] },
  diluted_shares: { label: "weighted average diluted shares", concepts: ["us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding"] },
  interest_expense: { label: "interest expense", concepts: ["us-gaap:InterestExpense", "us-gaap:InterestExpenseNonoperating"] },
  pretax_income: { label: "income before income taxes", concepts: ["us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"] },
  free_cash_flow: { label: "free cash flow", derived: ["operating_cash_flow", "capex"] },
};

// Map free text such as "R&D spending" or "diluted earnings per share" to a METRICS key.
export function metricKey(text) {
  const s = String(text || "").toLowerCase();
  if (!s) return null;
  if (/free cash flow|\bfcf\b/.test(s)) return "free_cash_flow";
  if (/operating cash|cash (flow )?from operat|cash provided by operat|\bocf\b/.test(s)) return "operating_cash_flow";
  if (/\beps\b|earnings per share|per share earnings/.test(s)) return /basic/.test(s) ? "eps_basic" : "eps_diluted";
  if (/dividend/.test(s)) return "dividends_per_share";
  if (/r\s*&\s*d|r and d|research/.test(s)) return "rd_expense";
  if (/gross (profit|margin)/.test(s)) return "gross_profit";
  if (/operating (income|profit|loss)|income from operations/.test(s)) return "operating_income";
  if (/pre-?tax|before (income )?tax/.test(s)) return "pretax_income";
  if (/income tax|tax expense|provision for tax/.test(s)) return "income_tax";
  if (/net (income|profit|loss|earnings)|\bprofit\b|\bearnings\b/.test(s)) return "net_income";
  if (/cost of (revenue|sales|goods)/.test(s)) return "cost_of_revenue";
  if (/sg&a|selling, general|general and admin/.test(s)) return "sga";
  if (/current assets/.test(s)) return "current_assets";
  if (/current liabilities/.test(s)) return "current_liabilities";
  if (/total assets|\bassets\b/.test(s)) return "total_assets";
  if (/total liabilities|\bliabilities\b/.test(s)) return "total_liabilities";
  if (/equity|book value/.test(s)) return "equity";
  if (/capex|capital expend|purchases? of property/.test(s)) return "capex";
  if (/long[- ]term debt/.test(s)) return "long_term_debt";
  if (/\bcash\b/.test(s)) return "cash";
  if (/inventor/.test(s)) return "inventory";
  if (/interest expense/.test(s)) return "interest_expense";
  if (/diluted shares|weighted/.test(s)) return "diluted_shares";
  if (/shares outstanding|share count/.test(s)) return "shares_outstanding";
  if (/revenue|sales|turnover|top line/.test(s)) return "revenue";
  return null;
}

const DAY = 86400000;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const isOriginal = (form) => !/\/A$/.test(form || "");
const PERIODIC = /^(10-K|10-Q|20-F|40-F|10-KT|10-QT|6-K|8-K)(\/A)?$/;

function unitRows(cf, tagged) {
  const [tax, name] = tagged.includes(":") ? tagged.split(":") : ["us-gaap", tagged];
  const c = cf?.facts?.[tax]?.[name];
  if (!c) return null;
  const units = c.units || {};
  // The reporting currency has the most facts; a foreign filer's USD convenience translation is kept as usd.
  const unit = Object.keys(units).sort((a, b) => units[b].length - units[a].length)[0];
  if (!unit) return null;
  const usdKey = unit !== "USD" && !/\//.test(unit) && units.USD ? "USD" : /\/shares$/.test(unit) && unit !== "USD/shares" && units["USD/shares"] ? "USD/shares" : null;
  return { tax, name, label: c.label || name, unit, rows: units[unit], usd: usdKey ? units[usdKey] : null };
}

// accession -> { fy, fp, form, filed, end } where end is the latest period end the filing reports (its own period).
export function filingPeriods(cf) {
  const map = new Map();
  for (const tax of Object.keys(cf?.facts || {})) {
    for (const c of Object.values(cf.facts[tax])) {
      for (const rows of Object.values(c.units || {})) {
        for (const r of rows) {
          if (!r.accn) continue;
          let m = map.get(r.accn);
          if (!m) { m = { fy: r.fy, fp: r.fp, form: r.form, filed: r.filed, end: null }; map.set(r.accn, m); }
          // Cover page (dei) dates fall after the period end, so only financial facts set the filing's own period.
          if (tax !== "dei" && (!m.end || r.end > m.end)) m.end = r.end;
        }
      }
    }
  }
  return map;
}

// Pick the fact for one concept in one filing's own period.
// target: { accn } or { fy, fp } (fp "FY", "Q1".."Q4"), optional calendar: true uses the SEC frame (CY2023, CY2023Q2).
function factInFiling(u, accn, end, fp) {
  const rows = u.rows.filter((r) => r.accn === accn && r.end === end);
  if (!rows.length) return null;
  const instant = rows.filter((r) => !r.start);
  if (instant.length) return { ...instant[0], duration: 0 };
  const withDur = rows.map((r) => ({ ...r, duration: days(r.start, r.end) }));
  const want = fp === "FY" ? [300, 400] : [70, 110];
  const best = withDur.find((r) => r.duration >= want[0] && r.duration <= want[1]);
  if (best) return best;
  return null;
}

export function findFact(cf, concepts, target, periods = null) {
  periods = periods || filingPeriods(cf);
  const out = [];
  for (const tagged of concepts) {
    const u = unitRows(cf, tagged);
    if (!u) continue;
    let fact = null;
    let ytd = null;
    let derived = null;
    let derivedParts = null;
    if (target.calendar && target.fy) {
      const want = target.fp === "FY" ? `CY${target.fy}` : `CY${target.fy}${target.fp}`;
      fact = u.rows.find((r) => r.frame === want) || u.rows.find((r) => r.frame === `${want}I`) ||
        (target.fp === "FY" ? u.rows.find((r) => r.frame === `CY${target.fy}Q4I`) : null);
      if (fact) {
        // Report the original filing for that period rather than a later comparative copy.
        const same = u.rows.filter((r) => r.end === fact.end && (r.start || null) === (fact.start || null) && periods.get(r.accn)?.end === r.end)
          .sort((a, b) => (isOriginal(a.form) ? 0 : 1) - (isOriginal(b.form) ? 0 : 1) || a.filed.localeCompare(b.filed));
        fact = { ...(same[0] || fact), frame: fact.frame, duration: fact.start ? days(fact.start, fact.end) : 0 };
      }
    } else {
      // Candidate filings: the accession asked for, or every filing tagged with that fiscal year and period.
      let accns = [];
      if (target.accn) accns = [target.accn];
      else {
        const fpWanted = target.fp === "Q4" ? "FY" : target.fp;
        for (const [a, m] of periods) if (m.fy === Number(target.fy) && m.fp === fpWanted && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(m.form)) accns.push(a);
        accns.sort((a, b) => {
          const A = periods.get(a); const B = periods.get(b);
          return (isOriginal(A.form) ? 0 : 1) - (isOriginal(B.form) ? 0 : 1) || A.filed.localeCompare(B.filed);
        });
      }
      for (const a of accns) {
        const m = periods.get(a);
        const end = target.reportDate || m?.end;
        if (!end) continue;
        if (target.fp === "Q4") {
          const annual = factInFiling(u, a, end, "FY");
          if (!annual) continue;
          if (!annual.start) { fact = annual; break; }
          const q4 = u.rows.find((r) => r.end === end && r.start && days(r.start, r.end) >= 70 && days(r.start, r.end) <= 110);
          if (q4) { fact = { ...q4, duration: days(q4.start, q4.end) }; break; }
          const nine = u.rows.find((r) => r.start === annual.start && r.end < end && days(r.start, r.end) >= 250 && days(r.start, r.end) <= 290);
          if (nine && u.unit !== "USD/shares") {
            fact = { ...annual, start: nine.end, val: annual.val - nine.val, duration: days(nine.end, end) };
            derived = `full year ${annual.val} minus nine months ${nine.val} (${nine.accn})`;
            derivedParts = { annual: annual.val, nine: nine.val, nineAccn: nine.accn };
            break;
          }
          continue;
        }
        fact = factInFiling(u, a, end, target.fp || m?.fp);
        if (fact) {
          if (fact.start && target.fp && target.fp !== "FY") {
            const y = u.rows.find((r) => r.accn === a && r.end === end && r.start && days(r.start, r.end) > 110);
            if (y) ytd = { val: y.val, start: y.start, end: y.end };
          }
          break;
        }
        // Filing exists but this concept has no fact for its own period.
      }
    }
    if (fact) {
      const usd = u.usd?.find((r) => r.accn === fact.accn && r.end === fact.end && (r.start || null) === (fact.start || null));
      out.push({ concept: `${u.tax}:${u.name}`, label: u.label, unit: u.unit, val: fact.val, start: fact.start || null, end: fact.end,
        form: fact.form, accn: fact.accn, filed: fact.filed, fy: fact.fy, fp: fact.fp, frame: fact.frame || null, ytd, derived, derivedParts,
        usd: usd ? usd.val : null });
    }
  }
  return out;
}

// Facts whose period ends within a week of a named date ("quarter ended March 31, 2024", "as of December 31, 2023").
// durClass: "Q" three months, "FY" twelve months, "I" instant, null any. Prefers the filing that reports it as its own period.
export function findFactByEnd(cf, concepts, date, durClass, periods = null) {
  periods = periods || filingPeriods(cf);
  const out = [];
  const near = (end) => Math.abs(days(date, end)) <= 7;
  for (const tagged of concepts) {
    const u = unitRows(cf, tagged);
    if (!u) continue;
    let rows = u.rows.filter((r) => near(r.end) && /^(10-K|10-Q|20-F|40-F|10-KT|10-QT|8-K|6-K)(\/A)?$/.test(r.form || ""));
    rows = rows.map((r) => ({ ...r, duration: r.start ? days(r.start, r.end) : 0 }));
    if (durClass === "Q") rows = rows.filter((r) => r.duration === 0 || (r.duration >= 70 && r.duration <= 110));
    else if (durClass === "FY") rows = rows.filter((r) => r.duration === 0 || (r.duration >= 300 && r.duration <= 400));
    if (!rows.length) continue;
    const own = (r) => (periods.get(r.accn)?.end === r.end ? 0 : 1);
    rows.sort((a, b) => own(a) - own(b) || (isOriginal(a.form) ? 0 : 1) - (isOriginal(b.form) ? 0 : 1) ||
      (durClass === "FY" ? b.duration - a.duration : a.duration - b.duration) || a.filed.localeCompare(b.filed));
    const f = rows[0];
    const usd = u.usd?.find((r) => r.accn === f.accn && r.end === f.end && (r.start || null) === (f.start || null));
    out.push({ concept: `${u.tax}:${u.name}`, label: u.label, unit: u.unit, val: f.val, start: f.start || null, end: f.end, form: f.form,
      accn: f.accn, filed: f.filed, fy: f.fy, fp: f.fp, frame: f.frame || null, ytd: null, derived: null, usd: usd ? usd.val : null });
  }
  return out;
}

// The latest fiscal year (10-K style) or quarter that has a value for any of the concepts.
export function latestFiscal(cf, concepts, quarterly = false) {
  const periods = filingPeriods(cf);
  let best = null;
  for (const tagged of concepts) {
    const u = unitRows(cf, tagged);
    if (!u) continue;
    for (const r of u.rows) {
      const m = periods.get(r.accn);
      if (!m || m.end !== r.end || !isOriginal(r.form)) continue;
      if (!quarterly && !/^(10-K|20-F|40-F|10-KT)$/.test(r.form)) continue;
      if (quarterly && !/^(10-K|10-Q|20-F|40-F)$/.test(r.form)) continue;
      if (!best || r.end > best.end) best = { fy: r.fy, fp: /^10-Q/.test(r.form) ? r.fp : (quarterly ? "Q4" : "FY"), end: r.end };
    }
  }
  return best;
}

// Resolve a metric (METRICS key or explicit concept list) for a fiscal target. Returns { best, candidates }.
export function metricValue(cf, key, target, extraConcepts = []) {
  const periods = filingPeriods(cf);
  const spec = METRICS[key] || { label: key, concepts: [] };
  if (spec.derived) {
    const [a, b] = spec.derived.map((k) => metricValue(cf, k, target).best);
    if (a && b) return { best: { ...a, concept: "derived:FreeCashFlow", label: spec.label, val: a.val - b.val, derived: `${a.concept} ${a.val} minus ${b.concept} ${b.val}` }, candidates: [a, b] };
    return { best: null, candidates: [a, b].filter(Boolean) };
  }
  const concepts = [...new Set([...extraConcepts.filter(Boolean).map((c) => (c.includes(":") ? c : `us-gaap:${c}`)), ...spec.concepts])];
  const cands = target.endDate ? findFactByEnd(cf, concepts, target.endDate, target.durClass || null, periods) : findFact(cf, concepts, target, periods);
  if (!cands.length) return { best: null, candidates: [] };
  let best = cands[0];
  if (spec.pick === "max" && !extraConcepts.length) {
    const maxEnd = cands.reduce((m, c) => (c.end > m ? c.end : m), "");
    const sameEnd = cands.filter((c) => c.end === maxEnd && c.unit === cands[0].unit);
    best = sameEnd.reduce((m, c) => (Math.abs(c.val) > Math.abs(m.val) ? c : m), sameEnd[0]);
  }
  return { best, candidates: cands.slice(0, 5) };
}

// Latest shares outstanding from the cover page, summing classes reported under the same filing and date.
export function latestShares(cf) {
  const rows = cf?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares || [];
  if (!rows.length) return null;
  const last = rows.reduce((m, r) => (r.end > m.end || (r.end === m.end && r.filed > m.filed) ? r : m), rows[0]);
  const same = rows.filter((r) => r.accn === last.accn && r.end === last.end);
  const total = same.length > 1 && new Set(same.map((r) => r.val)).size === same.length ? same.reduce((s, r) => s + r.val, 0) : last.val;
  return { shares: total, end: last.end, accn: last.accn, form: last.form, filed: last.filed };
}

// ---------- formatting ----------

export const ITEMS_8K = {
  "1.01": "Entry into a Material Definitive Agreement", "1.02": "Termination of a Material Definitive Agreement",
  "1.03": "Bankruptcy or Receivership", "1.04": "Mine Safety: Reporting of Shutdowns and Patterns of Violations",
  "1.05": "Material Cybersecurity Incidents", "2.01": "Completion of Acquisition or Disposition of Assets",
  "2.02": "Results of Operations and Financial Condition",
  "2.03": "Creation of a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement of a Registrant",
  "2.04": "Triggering Events That Accelerate or Increase a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement",
  "2.05": "Costs Associated with Exit or Disposal Activities", "2.06": "Material Impairments",
  "3.01": "Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing",
  "3.02": "Unregistered Sales of Equity Securities", "3.03": "Material Modification to Rights of Security Holders",
  "4.01": "Changes in Registrant's Certifying Accountant",
  "4.02": "Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review",
  "5.01": "Changes in Control of Registrant",
  "5.02": "Departure of Directors or Certain Officers; Election of Directors; Appointment of Certain Officers; Compensatory Arrangements of Certain Officers",
  "5.03": "Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year",
  "5.04": "Temporary Suspension of Trading Under Registrant's Employee Benefit Plans",
  "5.05": "Amendment to Registrant's Code of Ethics, or Waiver of a Provision of the Code of Ethics",
  "5.06": "Change in Shell Company Status", "5.07": "Submission of Matters to a Vote of Security Holders",
  "5.08": "Shareholder Director Nominations", "6.01": "ABS Informational and Computational Material",
  "6.02": "Change of Servicer or Trustee", "6.03": "Change in Credit Enhancement or Other External Support",
  "6.04": "Failure to Make a Required Distribution", "6.05": "Securities Act Updating Disclosure",
  "7.01": "Regulation FD Disclosure", "8.01": "Other Events", "9.01": "Financial Statements and Exhibits",
};

export function itemList(items) {
  return String(items || "").split(",").map((s) => s.trim()).filter(Boolean).map((code) => ({ code, name: ITEMS_8K[code] || "Unknown item" }));
}

// EDGAR shows acceptance times in US Eastern time; the submissions API gives UTC.
export function toEastern(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "short",
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName}`;
}

export function fmtUsd(v, unit = "USD") {
  if (v == null || !Number.isFinite(Number(v))) return null;
  const n = Number(v);
  const cur = unit && unit !== "USD" && !/^USD/.test(unit) ? `${unit.split("/")[0]} ` : "$";
  if (/\/shares$/.test(unit || "")) return `${cur}${n.toFixed(2)} per share`;
  if (unit === "shares") return `${Math.round(n).toLocaleString("en-US")} shares`;
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e12) return `${sign}${cur}${(a / 1e12).toFixed(2)} trillion`;
  if (a >= 1e9) return `${sign}${cur}${(a / 1e9).toFixed(2)} billion`;
  if (a >= 1e6) return `${sign}${cur}${(a / 1e6).toFixed(2)} million`;
  return `${sign}${cur}${a.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export { PERIODIC, isOriginal };

// ---------- question parsing (rules only) ----------

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MON = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const monNum = (s) => MONTHS[String(s).slice(0, 4).toLowerCase()] || MONTHS[String(s).slice(0, 3).toLowerCase()];
const p2 = (n) => String(n).padStart(2, "0");
function validDay(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${p2(m)}-${p2(d)}` : null;
}
export const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Every full date in the text, in order: [{ iso, index, end }].
export function findDates(text) {
  const s = String(text || "");
  const out = [];
  const add = (iso, m) => { if (iso && !out.some((o) => o.index === m.index)) out.push({ iso, index: m.index, end: m.index + m[0].length, raw: m[0] }); };
  for (const m of s.matchAll(/(?<![\d-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d])/g)) add(validDay(+m[1], +m[2], +m[3]), m);
  for (const m of s.matchAll(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"))) add(validDay(+m[3], monNum(m[1]), +m[2]), m);
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\.?,?\\s+(\\d{4})\\b`, "gi"))) add(validDay(+m[3], monNum(m[2]), +m[1]), m);
  for (const m of s.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) add(validDay(+m[3], +m[1], +m[2]), m);
  return out.sort((a, b) => a.index - b.index);
}

// "March 2024" style month mentions that are not part of a full date.
function findMonths(text, dates) {
  const out = [];
  for (const m of String(text || "").matchAll(new RegExp(`\\b${MON}\\.?,?\\s+(\\d{4})\\b`, "gi"))) {
    if (dates.some((d) => m.index >= d.index && m.index < d.end)) continue;
    out.push({ y: +m[2], m: monNum(m[1]), index: m.index });
  }
  return out;
}

const yr = (s) => { const n = Number(String(s).replace(/\D/g, "")); return n < 100 ? 2000 + n : n; };
const ORD = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4 };

// Parse the period a question names. Returns an object with the parts found:
// { start, end } date range (filing-date style), fy / fp fiscal labels, fiscal true when the text says fiscal or FY,
// endDate for "period ended" / "as of" dates, durClass Q / FY / I, on for a single "on <date>", relative true for last N.
export function parsePeriod(text, today = new Date().toISOString().slice(0, 10)) {
  const s = String(text || "");
  const low = s.toLowerCase();
  const out = { label: null };
  const dates = findDates(s);
  const shift = (unit, n) => {
    const d = new Date(`${today}T00:00:00Z`);
    if (unit.startsWith("day")) d.setUTCDate(d.getUTCDate() - n);
    else if (unit.startsWith("week")) d.setUTCDate(d.getUTCDate() - 7 * n);
    else if (unit.startsWith("month")) d.setUTCMonth(d.getUTCMonth() - n);
    else d.setUTCFullYear(d.getUTCFullYear() - n);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, eighteen: 18, "twenty-four": 24, thirty: 30, ninety: 90 };
  let m;
  // Two dates joined by between/from ... and/to/through.
  if (dates.length >= 2 && (m = /\b(between|from)\b/i.exec(s)) && dates[0].index > m.index && /^\s*(and|to|through|until|-)\s*$/i.test(s.slice(dates[0].end, dates[1].index))) {
    Object.assign(out, { start: dates[0].iso, end: dates[1].iso, label: `${dates[0].iso} to ${dates[1].iso}` });
  } else if ((m = /\b(?:last|past|previous|prior|trailing|preceding)\s+(\d+|[a-z-]+)\s+(days?|weeks?|months?|years?)\b/i.exec(s)) && (NUMW[m[1].toLowerCase()] || /^\d+$/.test(m[1]))) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMW[m[1].toLowerCase()];
    Object.assign(out, { start: shift(m[2].toLowerCase(), n), end: today, relative: true, label: `the last ${n} ${m[2].toLowerCase()}` });
  } else if (/\b(?:in|over|during|within)\s+the\s+(?:last|past)\s+(year|twelve months|12 months|quarter|month)\b/i.test(s)) {
    const w = /\b(?:last|past)\s+(year|twelve months|12 months|quarter|month)\b/i.exec(s)[1].toLowerCase();
    const n = w === "quarter" ? 3 : w === "month" ? 1 : 12;
    Object.assign(out, { start: shift("months", n), end: today, relative: true, label: `the last ${n} months` });
  } else if (/\b(ttm|trailing twelve months|last twelve months|ltm)\b/i.test(s)) {
    Object.assign(out, { start: shift("months", 12), end: today, relative: true, label: "the last 12 months" });
  } else if ((m = /\bsince\s+/i.exec(s)) && dates.length && dates[0].index >= m.index && dates[0].index - m.index < 12) {
    Object.assign(out, { start: dates[0].iso, end: today, label: `since ${dates[0].iso}` });
  } else if (/\b(year to date|year-to-date|ytd|so far this year|this year)\b/i.test(s)) {
    Object.assign(out, { start: `${today.slice(0, 4)}-01-01`, end: today, label: `${today.slice(0, 4)} year to date` });
  }
  // Fiscal quarter: Q3 FY2024, Q3 2024, FY2024 Q3, third quarter of fiscal 2024, fiscal 2024 third quarter.
  const qre = [
    /\bQ([1-4])\s*(?:of\s+)?(?:(fiscal|FY)\s*(?:year\s*)?)?'?(\d{4}|\d{2})\b/i,
    /\b(?:(fiscal|FY)\s*(?:year\s*)?)'?(\d{4}|\d{2})\s*(?:Q([1-4])|(first|second|third|fourth)\s+quarter)\b/i,
    /\b(first|second|third|fourth|1st|2nd|3rd|4th)\s+(fiscal\s+)?quarter\s+(?:of\s+)?(?:(fiscal|FY)\s*(?:year\s*)?)?'?(\d{4}|\d{2})\b/i,
    /\b(\d{4})\s*Q([1-4])\b/i,
  ];
  if ((m = qre[0].exec(s))) Object.assign(out, { fy: yr(m[3]), fp: `Q${m[1]}`, fiscal: !!m[2] });
  else if ((m = qre[1].exec(s))) Object.assign(out, { fy: yr(m[2]), fp: `Q${m[3] || ORD[m[4].toLowerCase()]}`, fiscal: true });
  else if ((m = qre[2].exec(s))) Object.assign(out, { fy: yr(m[4]), fp: `Q${ORD[m[1].toLowerCase()]}`, fiscal: !!(m[2] || m[3]) });
  else if ((m = qre[3].exec(s))) Object.assign(out, { fy: yr(m[1]), fp: `Q${m[2]}`, fiscal: false });
  if (!out.fy) {
    if ((m = /\b(?:fiscal\s*(?:year\s*)?|FY\s*)'?(\d{4}|\d{2})\b/i.exec(s))) Object.assign(out, { fy: yr(m[1]), fp: "FY", fiscal: true });
    else if ((m = /\bcalendar\s+(?:year\s+)?(\d{4})\b/i.exec(s))) Object.assign(out, { fy: +m[1], fp: "FY", calendar: true });
  }
  // "period ended", "quarter ended", "three months ended", "year ended", "as of", "at the end of".
  const ended = /\b(quarter|three months|3 months|thirteen weeks|13 weeks|year|twelve months|12 months|fiscal year|period|months|weeks)\s+(?:ended|ending|that ended)\s*(?:on\s+)?$/i;
  for (const d of dates) {
    const before = s.slice(Math.max(0, d.index - 40), d.index);
    if ((m = ended.exec(before))) {
      const w = m[1].toLowerCase();
      out.endDate = d.iso;
      out.durClass = /quarter|three|^3|thirteen|13/.test(w) ? "Q" : /year|twelve|12/.test(w) ? "FY" : null;
      break;
    }
    if (/\b(as of|as at|at the end of|balance (?:sheet )?(?:date|on)|at)\s*$/i.test(before) && !out.endDate) {
      out.endDate = d.iso; out.asOf = true; out.durClass = "I";
    }
    if (/\bon\s*$/i.test(before) && !out.on) out.on = d.iso;
  }
  // A bare month ("in March 2024") or a bare year ("in 2023", "for 2023").
  if (!out.start && !out.fy && !out.endDate) {
    const months = findMonths(s, dates);
    if (months.length && !dates.length) {
      const { y, m: mo } = months[0];
      Object.assign(out, { start: `${y}-${p2(mo)}-01`, end: `${y}-${p2(mo)}-${lastDayOfMonth(y, mo)}`, label: `${y}-${p2(mo)}` });
    } else if (!dates.length && (m = /\b(?:in|for|during|of|throughout|calendar|year)\s+(\d{4})\b/i.exec(s) || /\b(20\d{2}|19\d{2})\b/.exec(s))) {
      const y = +m[1];
      if (y >= 1990 && y <= Number(today.slice(0, 4)) + 1) Object.assign(out, { fy: y, fp: "FY", yearOnly: true });
    }
  }
  if (out.fy && !out.start) {
    if (out.fp === "FY") Object.assign(out, { start: `${out.fy}-01-01`, end: `${out.fy}-12-31` });
    else {
      const q = Number(out.fp.slice(1));
      Object.assign(out, { start: `${out.fy}-${p2(q * 3 - 2)}-01`, end: `${out.fy}-${p2(q * 3)}-${lastDayOfMonth(out.fy, q * 3)}` });
    }
  }
  if (!out.label) {
    if (out.fy) out.label = out.fp === "FY" ? `${out.fiscal ? "fiscal year " : out.calendar ? "calendar year " : ""}${out.fy}` : `${out.fp} ${out.fiscal ? "fiscal " : ""}${out.fy}`;
    else if (out.endDate) out.label = `the period ended ${out.endDate}`;
    else if (out.on) out.label = out.on;
  }
  out.dates = dates.map((d) => d.iso);
  return out;
}

// SEC form types named in the text, normalised (10-K, 10-K/A, 8-K, 20-F, DEF 14A, 4 ...).
export function findForms(text) {
  const s = String(text || "");
  const out = [];
  const re = /\b(10-K405|10-KT|10-K|10-QT|10-Q|8-K12B|8-K|20-F|40-F|6-K|S-1|S-3|S-4|S-8|F-1|F-3|F-4|DEF\s?14A|DEFA14A|PRE\s?14A|13F-HR|SC\s?13G|SC\s?13D|SC 14D9|11-K|N-CSR|N-PORT|485BPOS|424B[1-8]|10-12B|S-11|SD|CORRESP|UPLOAD|25-NSE|144)(\s*\/\s*A|\s+amendment|\s+amended)?(?:'?s)?(?![\w-])/gi;
  for (const m of s.matchAll(re)) {
    let f = m[1].toUpperCase().replace(/^DEF\s?14A$/, "DEF 14A").replace(/^PRE\s?14A$/, "PRE 14A").replace(/^SC\s?13([GD])$/, "SC 13$1");
    if (m[2]) f += "/A";
    out.push(f);
  }
  for (const m of s.matchAll(/\bForms?\s+([345])(\/A)?\b/gi)) out.push(m[1] + (m[2] ? "/A" : ""));
  for (const m of s.matchAll(/\bForms?\s+D(\/A)?\b/g)) out.push("D" + (m[1] ? "/A" : ""));
  if (/\bannual reports?\b/i.test(s) && !out.some((f) => /^(10-K|20-F|40-F)/.test(f))) out.push("10-K");
  if (/\bquarterly reports?\b/i.test(s) && !out.some((f) => /^10-Q/.test(f))) out.push("10-Q");
  if (/\bcurrent reports?\b/i.test(s) && !out.some((f) => /^8-K/.test(f))) out.push("8-K");
  if (/\bproxy statements?\b/i.test(s) && !out.includes("DEF 14A")) out.push("DEF 14A");
  if (/\binsider (?:trade|trading|transaction)|\bstatements? of changes in beneficial ownership\b/i.test(s) && !out.includes("4")) out.push("4");
  return [...new Set(out)];
}

export const ACCESSION_RE = /\b(\d{10})-(\d{2})-(\d{6})\b|\b(\d{18})\b/g;
export function findAccessions(text) {
  const out = [];
  for (const m of String(text || "").matchAll(ACCESSION_RE)) {
    out.push(m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[4].slice(0, 10)}-${m[4].slice(10, 12)}-${m[4].slice(12)}`);
  }
  return [...new Set(out)];
}

const STOP = new Set(("what which when where who whose how was were is are did does do has have had the a an in on at for of by to from and or " +
  "as according per form forms filing filings filed file report reports reported sec edgar xbrl fy fiscal year quarter q1 q2 q3 q4 " +
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
  "monday tuesday wednesday thursday friday saturday sunday us u.s. usd eps tvl defi gaap item items nasdaq nyse amex federal register " +
  "treasury total net revenue income assets market cap capitalization price current live today latest most recent " +
  "annual quarterly current proxy statement statements amendment amended excerpt snapshot given following based using " +
  "yes no please tell give show find check verify list count number many much does then also its their it this that those these " +
  "dollar dollars billion million trillion thousand").split(" "));

// Capitalised name phrases in the text, longest first, for entity lookup ("Berkshire Hathaway", "JPMorgan Chase & Co.").
export function namePhrases(text) {
  const s = String(text || "").replace(/[\u2019']s\b/g, "").replace(/[“”"]/g, " ");
  const tokens = [...s.matchAll(/[A-Za-z0-9][A-Za-z0-9&.\-]*|&/g)].map((m) => ({ w: m[0].replace(/[.,]+$/, (x) => (/^(Inc|Co|Corp|Ltd|N\.V|S\.A|plc)\.$/i.test(m[0]) ? "." : "")), i: m.index }));
  const phrases = [];
  let cur = [];
  const flush = () => {
    while (cur.length && STOP.has(cur[0].w.toLowerCase())) cur.shift();
    while (cur.length && (STOP.has(cur[cur.length - 1].w.toLowerCase()) || /^(of|and|&)$/i.test(cur[cur.length - 1].w))) cur.pop();
    if (cur.length) phrases.push(cur.map((t) => t.w).join(" "));
    cur = [];
  };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const gap = k > 0 ? s.slice(tokens[k - 1].i + tokens[k - 1].w.length, t.i) : " ";
    if (cur.length && /[,;:?!()\n]/.test(gap) && !/^\s*,\s*(Inc|Co|Corp|Ltd|LLC|L\.P)\b/.test(gap + t.w)) flush();
    const cap = /^[A-Z0-9]/.test(t.w) && !/^\d+$/.test(t.w) && !/^\d{1,2}-[KQF]$/i.test(t.w) && !/^(10|20|40|8|6)-[A-Z]+/.test(t.w);
    const joiner = cur.length && /^(of|and|&|de|la|the)$/i.test(t.w);
    if (cap || joiner) cur.push(t);
    else flush();
  }
  flush();
  const out = [];
  for (const p of phrases) {
    const words = p.split(" ");
    for (let n = words.length; n >= 1; n--) {
      const sub = words.slice(0, n).join(" ");
      if (!STOP.has(sub.toLowerCase()) && !out.includes(sub)) out.push(sub);
    }
  }
  return out;
}

// Strict company match for one phrase: alias, exact SEC name, ticker in capitals, or SEC name starting with the phrase.
export async function matchCompanyPhrase(phrase) {
  const t = await loadTickers().catch(() => null);
  if (!t) return null;
  const n = normName(phrase);
  if (!n) return null;
  const pick = (r, via) => r && { cik: Number(r.cik), name: r.name, ticker: r.ticker || null, exchange: r.exchange || null, via, phrase };
  if (n in ALIASES && ALIASES[n]) { const r = t.byTicker.get(ALIASES[n]); if (r) return pick(r, "alias"); }
  const exact = t.rows.find((r) => r.n === n);
  if (exact) return pick(exact, "name");
  if (/^[A-Z]{2,5}([.\-][A-Z])?$/.test(phrase.replace(/^\$/, ""))) {
    for (const v of tickerVariants(phrase)) { const r = t.byTicker.get(v); if (r) return pick(r, "ticker"); }
  }
  if (n.length >= 4) {
    const r = t.rows.find((x) => x.n.startsWith(n + " "));
    if (r && (n.includes(" ") || /^[A-Z]/.test(phrase))) return pick(r, "prefix");
  }
  return null;
}

// Find the company a question is about. hint is the typed parameter (asset or entity), used when the text agrees or names none.
export async function companyFromQuestion(question, hint) {
  const q = String(question || "");
  const explicit = /\((?:NASDAQ|NYSE(?: American| Arca)?|AMEX|CBOE|OTC|ticker|symbol)?\s*:?\s*\$?([A-Z]{1,5}(?:[.\-][A-Z])?)\)|\$([A-Z]{1,5})\b|\b(?:ticker|symbol)\s*:?\s*([A-Z]{1,5}(?:[.\-][A-Z])?)\b|\bCIK\s*#?\s*(\d{1,10})\b/.exec(q);
  if (explicit) {
    if (explicit[4]) { const c = await resolveCompany(null, { cik: explicit[4] }); if (c) return c; }
    const tk = explicit[1] || explicit[2] || explicit[3];
    const c = tk && (await resolveCompany(null, { ticker: tk }));
    if (c) return { ...c, phrase: null };
  }
  let fromHint = null;
  if (hint) {
    fromHint = (await matchCompanyPhrase(String(hint))) || (await resolveCompany(String(hint)));
    if (fromHint) {
      const first = normName(fromHint.name).split(" ")[0];
      const hintWord = normName(hint).split(" ")[0];
      const ql = normName(q);
      if (!q || (first && ql.includes(first)) || (hintWord && ql.includes(hintWord)) || (fromHint.ticker && new RegExp(`\\b${fromHint.ticker}\\b`).test(q))) {
        for (const p of namePhrases(q)) {
          const c = await matchCompanyPhrase(p);
          if (c && c.cik === fromHint.cik) return c;
        }
        return { ...fromHint, phrase: String(hint) };
      }
    }
  }
  for (const p of namePhrases(q)) {
    if (p.length < 2 || /^(Form|Forms|Item|Items)\b/.test(p)) continue;
    const c = await matchCompanyPhrase(p);
    if (c) return c;
  }
  return fromHint ? { ...fromHint, phrase: String(hint) } : null;
}

// Threshold comparisons in the question: "above $1 trillion", "more than 380 billion".
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12 };
export function parseAmount(numStr, scaleStr) {
  const n = Number(String(numStr).replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return n * (SCALE[String(scaleStr || "").toLowerCase()] || 1);
}
export function findThreshold(text) {
  const m = /\b(above|over|exceed(?:ed|s)?|more than|greater than|higher than|at least|surpass(?:ed|es)?|top(?:ped|s)?|reach(?:ed)?|cross(?:ed)?|below|under|less than|lower than|at most|fewer than)\s+(?:US\s*)?\$?\s?(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|thousand|tn|bn|mn|[tbmk])?\b/i.exec(String(text || ""));
  if (!m) return null;
  const word = m[1].toLowerCase();
  const below = /below|under|less|lower|most|fewer/.test(word);
  const inclusive = /at least|at most|reach/.test(word);
  return { op: below ? (inclusive ? "<=" : "<") : (inclusive ? ">=" : ">"), value: parseAmount(m[2], m[3]), raw: m[0] };
}
export function compare(v, th) {
  if (!th || v == null) return null;
  return th.op === ">" ? v > th.value : th.op === ">=" ? v >= th.value : th.op === "<" ? v < th.value : v <= th.value;
}

export function addDaysSafe(day, n) {
  const d = new Date(`${String(day).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + Number(n));
  return d.toISOString().slice(0, 10);
}

// Like core settle(), but clears its timer so a finished request leaves nothing pending.
export async function settleAll(tasks, ms = 15000) {
  let timer;
  const limit = new Promise((r) => { timer = setTimeout(() => r("__timeout__"), ms); });
  try {
    return await Promise.all(tasks.map((p) => Promise.race([Promise.resolve(p).catch(() => null), limit]).then((v) => (v === "__timeout__" ? null : v))));
  } finally {
    clearTimeout(timer);
  }
}
