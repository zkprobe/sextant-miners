// Market data miner (route market-cap, FINANCIAL_DATA_GENERAL). Rules only, no model calls.
// The question is classified in code: US public debt (Treasury FiscalData), DeFi TVL (DefiLlama), a listed company
// (SEC EDGAR XBRL fundamentals and Nasdaq quote) or a token (CoinPaprika, then CoinLore, then CoinGecko).
// market_cap_usd always carries the best live value for the asset; the figure the question asks comes first in the
// answer and in metrics.
import { getJson, questionOf, nowIso } from "./core.mjs";
import * as sec from "./sec_edgar.mjs";

const BUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const BROWSER = { "user-agent": BUA, accept: "application/json, text/plain, */*", "accept-language": "en-US,en;q=0.9" };
const today = () => new Date().toISOString().slice(0, 10);

// ---------- small caches ----------
const memo = new Map();
function cached(key, ttl, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() < hit.exp) return hit.p;
  const p = Promise.resolve().then(fn);
  memo.set(key, { p, exp: Date.now() + ttl });
  p.catch(() => memo.delete(key));
  if (memo.size > 300) memo.delete(memo.keys().next().value);
  return p;
}

// ---------- formatting ----------
const money = (v, unit) => sec.fmtUsd(v, unit);
const exactUsd = (v) => (v == null ? null : `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const price = (v) => (v == null ? null : `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 6 : 2 })}`);
const num = (s) => { const n = Number(String(s ?? "").replace(/[$,%\s]/g, "")); return Number.isFinite(n) ? n : null; };
const cap1 = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);

function displayName(c) {
  if (!c) return null;
  const phrase = c.phrase && (!/^[A-Z]{1,5}$/.test(c.phrase) || c.phrase !== String(c.ticker || "").replace("-", ".")) ? c.phrase.replace(/[\s&]+$/, "") : null;
  let name = phrase || c.name;
  if (!phrase && name === name.toUpperCase()) {
    name = name.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()).replace(/\b(Inc|Corp|Co|Ltd|Plc)\b/g, (x) => x);
  }
  return c.ticker ? `${name} (${c.ticker.replace("-", ".")})` : name;
}

// ---------- tokens ----------
const TOKENS = [
  ["bitcoin", "BTC", "bitcoin"], ["ethereum", "ETH", "ethereum"], ["ether", "ETH", "ethereum"], ["tether", "USDT", "tether"],
  ["usd coin", "USDC", "usd-coin"], ["usdc", "USDC", "usd-coin"], ["bnb", "BNB", "binancecoin"], ["binance coin", "BNB", "binancecoin"],
  ["solana", "SOL", "solana"], ["xrp", "XRP", "ripple"], ["ripple", "XRP", "ripple"], ["dogecoin", "DOGE", "dogecoin"],
  ["cardano", "ADA", "cardano"], ["tron", "TRX", "tron"], ["toncoin", "TON", "the-open-network"], ["avalanche", "AVAX", "avalanche-2"],
  ["shiba inu", "SHIB", "shiba-inu"], ["chainlink", "LINK", "chainlink"], ["polkadot", "DOT", "polkadot"],
  ["bitcoin cash", "BCH", "bitcoin-cash"], ["litecoin", "LTC", "litecoin"], ["polygon", "POL", "polygon-ecosystem-token"],
  ["uniswap", "UNI", "uniswap"], ["dai", "DAI", "dai"], ["near protocol", "NEAR", "near"], ["aptos", "APT", "aptos"], ["sui", "SUI", "sui"],
  ["pepe", "PEPE", "pepe"], ["stellar", "XLM", "stellar"], ["monero", "XMR", "monero"], ["ethereum classic", "ETC", "ethereum-classic"],
  ["hedera", "HBAR", "hedera-hashgraph"], ["arbitrum", "ARB", "arbitrum"], ["optimism", "OP", "optimism"], ["cosmos", "ATOM", "cosmos"],
  ["aave", "AAVE", "aave"], ["maker", "MKR", "maker"], ["filecoin", "FIL", "filecoin"], ["internet computer", "ICP", "internet-computer"],
  ["kaspa", "KAS", "kaspa"], ["hyperliquid", "HYPE", "hyperliquid"], ["wrapped bitcoin", "WBTC", "wrapped-bitcoin"],
  ["render", "RENDER", "render-token"], ["injective", "INJ", "injective-protocol"], ["algorand", "ALGO", "algorand"],
  ["vechain", "VET", "vechain"], ["mantle", "MNT", "mantle"], ["cronos", "CRO", "crypto-com-chain"], ["stacks", "STX", "blockstack"],
  ["bittensor", "TAO", "bittensor"], ["ethena", "ENA", "ethena"], ["worldcoin", "WLD", "worldcoin-wld"], ["bonk", "BONK", "bonk"],
  ["jupiter", "JUP", "jupiter-exchange-solana"], ["celestia", "TIA", "celestia"], ["tezos", "XTZ", "tezos"], ["ondo", "ONDO", "ondo-finance"],
  ["sei", "SEI", "sei-network"], ["lido dao", "LDO", "lido-dao"], ["the graph", "GRT", "the-graph"], ["fetch.ai", "FET", "fetch-ai"],
  ["first digital usd", "FDUSD", "first-digital-usd"], ["usde", "USDE", "ethena-usde"], ["official trump", "TRUMP", "official-trump"],
  ["pi network", "PI", "pi-network"], ["zcash", "ZEC", "zcash"], ["dash", "DASH", "dash"], ["eos", "EOS", "eos"],
];
const CRYPTO_WORDS = /\b(token|coin|crypto|cryptocurrency|stablecoin|altcoin|memecoin|circulating supply|on-?chain)\b/i;

function tokenFromText(q, hint) {
  const tryOne = (s, strictCase) => {
    if (!s) return null;
    const low = s.toLowerCase();
    let best = null;
    for (const [name, sym, gecko] of TOKENS) {
      const re = new RegExp(`(^|[^a-z0-9])${name.replace(/[.]/g, "\\.")}([^a-z0-9]|$)`, "i");
      if (re.test(low) && (!best || name.length > best.name.length)) best = { name, symbol: sym, gecko };
    }
    for (const [name, sym, gecko] of TOKENS) {
      const re = new RegExp(`(^|[^A-Za-z0-9$])\\$?${sym}([^A-Za-z0-9]|$)`, strictCase ? "" : "i");
      if (re.test(s) && sym.length >= 3 && !best) best = { name, symbol: sym, gecko };
    }
    return best;
  };
  return tryOne(hint, false) || tryOne(q, true);
}

async function paprikaToken(query, symbol) {
  const q = symbol && symbol.length >= 2 ? query || symbol : query;
  const d = await getJson(`https://api.coinpaprika.com/v1/search?q=${encodeURIComponent(q)}&c=currencies&limit=10`, { timeout: 8000 });
  const list = (d?.currencies || []).filter((c) => c.is_active !== false && c.rank > 0);
  const lowQ = String(query || "").toLowerCase();
  const scored = list.map((c) => ({ c, s: (symbol && c.symbol.toUpperCase() === symbol.toUpperCase() ? 2 : 0) + (c.name.toLowerCase() === lowQ ? 2 : 0) + (c.symbol.toLowerCase() === lowQ ? 1 : 0) }));
  scored.sort((a, b) => b.s - a.s || a.c.rank - b.c.rank);
  const pick = scored[0]?.c;
  if (!pick) return null;
  const t = await getJson(`https://api.coinpaprika.com/v1/tickers/${pick.id}`, { timeout: 8000 });
  const u = t?.quotes?.USD || {};
  return { source: "CoinPaprika", url: `https://api.coinpaprika.com/v1/tickers/${pick.id}`, id: pick.id, name: t.name, symbol: t.symbol, rank: t.rank,
    price: u.price, market_cap: u.market_cap, volume_24h: u.volume_24h, circulating_supply: t.circulating_supply, total_supply: t.total_supply,
    max_supply: t.max_supply, change_24h: u.percent_change_24h, ath_price: u.ath_price, ath_date: u.ath_date, as_of: t.last_updated };
}

async function coinloreToken(query, symbol) {
  const pages = await sec.settleAll([0, 100, 200].map((start) => getJson(`https://api.coinlore.net/api/tickers/?start=${start}&limit=100`, { timeout: 8000 })), 9000);
  const rows = pages.flatMap((p) => p?.data || []);
  const lowQ = String(query || "").toLowerCase();
  const r = rows.find((x) => symbol && x.symbol.toUpperCase() === symbol.toUpperCase()) || rows.find((x) => x.name.toLowerCase() === lowQ || x.nameid === lowQ);
  if (!r) return null;
  return { source: "CoinLore", url: `https://api.coinlore.net/api/ticker/?id=${r.id}`, id: r.id, name: r.name, symbol: r.symbol, rank: r.rank,
    price: num(r.price_usd), market_cap: num(r.market_cap_usd), volume_24h: num(r.volume24), circulating_supply: num(r.csupply),
    total_supply: num(r.tsupply), max_supply: num(r.msupply), change_24h: num(r.percent_change_24h), as_of: nowIso() };
}

async function geckoToken(query, symbol, geckoId) {
  let id = geckoId;
  if (!id) {
    const s = await getJson(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(query || symbol)}`, { timeout: 8000 });
    const c = (s?.coins || []).find((x) => symbol && x.symbol.toUpperCase() === symbol.toUpperCase()) || s?.coins?.[0];
    id = c?.id;
  }
  if (!id) return null;
  const d = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true`, { timeout: 8000 });
  const r = d?.[id];
  if (!r) return null;
  return { source: "CoinGecko", url: `https://api.coingecko.com/api/v3/simple/price?ids=${id}`, id, name: query, symbol: symbol || null,
    price: r.usd, market_cap: r.usd_market_cap, volume_24h: r.usd_24h_vol, as_of: r.last_updated_at ? new Date(r.last_updated_at * 1000).toISOString() : nowIso() };
}

async function liveToken(name, symbol, gecko) {
  return cached(`tok:${name}:${symbol}`, 60000, async () => {
    for (const f of [() => paprikaToken(name, symbol), () => coinloreToken(name, symbol), () => geckoToken(name, symbol, gecko)]) {
      try { const r = await f(); if (r && r.market_cap) return r; } catch { /* next source */ }
    }
    return null;
  });
}

// Token value on a past date: CoinPaprika daily history (last 365 days), else DefiLlama price times current supply.
async function tokenOnDate(tok, live, date) {
  if (live?.source === "CoinPaprika" && live.id) {
    try {
      const h = await getJson(`https://api.coinpaprika.com/v1/tickers/${live.id}/historical?start=${date}&interval=1d&limit=1`, { timeout: 8000 });
      const r = Array.isArray(h) ? h[0] : null;
      if (r && r.timestamp.slice(0, 10) === date) return { source: "CoinPaprika historical", url: `https://api.coinpaprika.com/v1/tickers/${live.id}/historical?start=${date}&interval=1d&limit=1`, date, price: r.price, market_cap: r.market_cap, volume_24h: r.volume_24h, exact: true };
    } catch { /* older than the free window */ }
  }
  if (tok?.gecko) {
    try {
      const ts = Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000);
      const d = await getJson(`https://coins.llama.fi/prices/historical/${ts}/coingecko:${tok.gecko}`, { timeout: 8000 });
      const p = d?.coins?.[`coingecko:${tok.gecko}`]?.price;
      if (p) return { source: "DefiLlama coins price", url: `https://coins.llama.fi/prices/historical/${ts}/coingecko:${tok.gecko}`, date, price: p,
        market_cap: live?.circulating_supply ? p * live.circulating_supply : null, exact: false };
    } catch { /* none */ }
  }
  return null;
}

// ---------- stocks ----------
async function nasdaqOnly(sym) {
  const s = String(sym || "").toUpperCase().replace("-", ".");
  return cached(`nq:${s}`, 60000, async () => {
    for (const cls of ["stocks", "etf"]) {
      const base = `https://api.nasdaq.com/api/quote/${encodeURIComponent(s)}`;
      const [info, summary, hist] = await sec.settleAll([
        getJson(`${base}/info?assetclass=${cls}`, { headers: BROWSER, timeout: 8000 }),
        getJson(`${base}/summary?assetclass=${cls}`, { headers: BROWSER, timeout: 8000 }),
        getJson(`${base}/historical?assetclass=${cls}&limit=1&fromdate=${addDaysIso(today(), -10)}&todate=${today()}`, { headers: BROWSER, timeout: 8000 }),
      ], 9000);
      const d = info?.data;
      if (!d?.primaryData) continue;
      const open = /market open/i.test(d.marketStatus || "");
      const prim = num(d.primaryData.lastSalePrice);
      const sec2 = num(d.secondaryData?.lastSalePrice);
      const row = hist?.data?.tradesTable?.rows?.[0];
      const close = num(row?.close) ?? sec2 ?? prim;
      const mc = num(summary?.data?.summaryData?.MarketCap?.value);
      return { source: "Nasdaq", url: `${base}/info?assetclass=${cls}`, symbol: d.symbol, company: d.companyName, exchange: d.exchange,
        price: open ? prim : (sec2 ?? close ?? prim), last: prim, close, close_date: row?.date || null, market_status: d.marketStatus,
        price_time: open ? d.primaryData.lastTradeTimestamp : (d.secondaryData?.lastTradeTimestamp || d.primaryData.lastTradeTimestamp),
        market_cap: mc || null, volume_shares: num(row?.volume), assetclass: cls };
    }
    return null;
  });
}

async function nasdaqCloseOnly(sym, date) {
  const s = String(sym || "").toUpperCase().replace("-", ".");
  // Nasdaq returns rows only when the window runs to the present, so ask from the date to today and pick the row.
  const d = await getJson(`https://api.nasdaq.com/api/quote/${encodeURIComponent(s)}/historical?assetclass=stocks&limit=9999&fromdate=${addDaysIso(date, -7)}&todate=${today()}`, { headers: BROWSER, timeout: 10000 });
  const rows = (d?.data?.tradesTable?.rows || []).map((r) => { const [mm, dd, yyyy] = r.date.split("/"); return { date: `${yyyy}-${mm}-${dd}`, close: num(r.close), volume: num(r.volume) }; });
  return rows.filter((r) => r.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}


// Yahoo Finance chart data: the fallback when Nasdaq refuses the request (it blocks some cloud networks).
async function yahoo(sym) {
  const s = String(sym || "").toUpperCase().replace(".", "-");
  return cached(`yh:${s}`, 60000, async () => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=5d&interval=1d`;
    const d = await getJson(url, { headers: BROWSER, timeout: 8000 });
    const m = d?.chart?.result?.[0]?.meta;
    if (!m || !num(m.regularMarketPrice)) return null;
    return { source: "Yahoo Finance", url, symbol: m.symbol, company: m.longName || m.shortName || m.symbol, exchange: m.fullExchangeName,
      price: num(m.regularMarketPrice), last: num(m.regularMarketPrice), close: num(m.chartPreviousClose), close_date: null,
      market_status: null, price_time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null,
      market_cap: null, volume_shares: num(m.regularMarketVolume), assetclass: m.instrumentType === "ETF" ? "etf" : "stocks" };
  });
}

// CNBC's public quote service: a second fallback with its own market cap view (for example "3.432T").
function viewToNumber(v) {
  const m = /^\s*([\d.,]+)\s*([KMBT])?\s*$/i.exec(String(v || ""));
  if (!m) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || "").toUpperCase()] || 1;
  return Number(m[1].replace(/,/g, "")) * mult;
}
async function cnbc(sym) {
  const s = String(sym || "").toUpperCase().replace("-", ".");
  return cached(`cn:${s}`, 60000, async () => {
    const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(s)}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
    const d = await getJson(url, { headers: BROWSER, timeout: 8000 });
    const q = d?.FormattedQuoteResult?.FormattedQuote?.[0];
    const last = num(q?.last);
    if (!q || !last) return null;
    return { source: "CNBC", url, symbol: q.symbol, company: q.name, exchange: q.exchange || null, price: last, last,
      close: num(q.previous_day_closing), close_date: q.last_time || null, market_status: q.curmktstatus || null,
      price_time: q.last_time || null, market_cap: null, market_cap_view: viewToNumber(q.mktcapView),
      volume_shares: num(String(q.volume || "").replace(/,/g, "")), assetclass: "stocks" };
  });
}

async function nasdaq(sym) {
  const q = await nasdaqOnly(sym).catch(() => null);
  if (q) return q;
  const y = await yahoo(sym).catch(() => null);
  if (y) return y;
  return cnbc(sym).catch(() => null);
}

async function yahooCloseOn(sym, date) {
  const s = String(sym || "").toUpperCase().replace(".", "-");
  const p1 = Math.floor(Date.parse(`${addDaysIso(date, -7)}T00:00:00Z`) / 1000);
  const p2 = Math.floor(Date.parse(`${addDaysIso(date, 1)}T00:00:00Z`) / 1000);
  const d = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?period1=${p1}&period2=${p2}&interval=1d`, { headers: BROWSER, timeout: 10000 });
  const r = d?.chart?.result?.[0];
  const ts = r?.timestamp || [];
  const closes = r?.indicators?.quote?.[0]?.close || [];
  const vols = r?.indicators?.quote?.[0]?.volume || [];
  const rows = ts.map((t, i) => ({ date: new Date((t + (r.meta?.gmtoffset || 0)) * 1000).toISOString().slice(0, 10), close: num(closes[i]), volume: num(vols[i]) }))
    .filter((x) => x.close && x.date <= date);
  return rows.sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}

async function nasdaqCloseOn(sym, date) {
  const h = await nasdaqCloseOnly(sym, date).catch(() => null);
  return h || yahooCloseOn(sym, date).catch(() => null);
}

function addDaysIso(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- DefiLlama ----------
const CHAIN_ALIASES = { "binance smart chain": "BSC", "bnb smart chain": "BSC", "bnb chain": "BSC", bsc: "BSC", optimism: "OP Mainnet",
  "op mainnet": "OP Mainnet", "avalanche c-chain": "Avalanche", "polygon pos": "Polygon", zksync: "zkSync Era", "zksync era": "zkSync Era",
  hyperliquid: "Hyperliquid L1", "arbitrum one": "Arbitrum", "tron network": "Tron", eth: "Ethereum", "ethereum mainnet": "Ethereum" };

async function llamaChains() {
  return cached("llama:chains", 10 * 60 * 1000, () => getJson("https://api.llama.fi/v2/chains", { timeout: 10000 }));
}

function chainInText(q, chains) {
  const low = q.toLowerCase();
  let best = null;
  const consider = (label, name) => {
    const re = new RegExp(`(^|[^a-z0-9])${label.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
    if (re.test(low) && (!best || label.length > best.label.length)) best = { label, name };
  };
  for (const [a, n] of Object.entries(CHAIN_ALIASES)) consider(a, n);
  for (const c of chains || []) if (c.name && c.name.length >= 3 && (c.tvl > 1e6 || c.name.length >= 5)) consider(c.name, c.name);
  return best;
}

function nearestDaily(series, date, key = "tvl") {
  const target = Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000);
  let exact = null;
  let before = null;
  for (const r of series) {
    if (r.date === target) exact = r;
    if (r.date <= target && (!before || r.date > before.date)) before = r;
  }
  const r = exact || before;
  return r ? { date: new Date(r.date * 1000).toISOString().slice(0, 10), value: r[key], exact: !!exact } : null;
}

// ---------- Treasury ----------
async function debtOn(date) {
  const base = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny";
  const url = date ? `${base}?filter=record_date:lte:${date}&sort=-record_date&page[size]=1` : `${base}?sort=-record_date&page[size]=1`;
  const d = await getJson(url, { timeout: 10000 });
  const r = d?.data?.[0];
  if (!r) return null;
  return { url, record_date: r.record_date, total: num(r.tot_pub_debt_out_amt), public: num(r.debt_held_public_amt), intragov: num(r.intragov_hold_amt) };
}

// ---------- question data ----------
// A question that gives its own price and supply (or shares) gets its market cap computed from them.
function ownMarketData(q) {
  const s = String(q || "");
  const pm = /\b(?:price|priced at|trad(?:ing|es|ed) at|last (?:sale|price)|share price|closing price|close)\b[^$\d]{0,25}\$\s?(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|thousand|[tbmk])?\b/i.exec(s);
  const sm = /\b(circulating supply|total supply|supply|shares outstanding|outstanding shares|share count)\b[^\d]{0,25}(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|thousand|[tbmk])?\b/i.exec(s) ||
    /(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|thousand|[bmk])?\s+(?:shares outstanding|shares|coins|tokens)\b/i.exec(s);
  if (!pm || !sm) return null;
  const p = sec.parseAmount(pm[1], pm[2]);
  const supply = sm.length === 4 && /\d/.test(sm[2]) ? sec.parseAmount(sm[2], sm[3]) : sec.parseAmount(sm[1], sm[2]);
  if (!p || !supply) return null;
  const unitWord = /share/i.test(sm[0]) ? "shares" : /coin/i.test(sm[0]) ? "coins" : /token/i.test(sm[0]) || /\btoken\b/i.test(s) ? "tokens" : "units";
  return { price: p, supply, market_cap: p * supply, supplyLabel: unitWord };
}

const LABELS = {
  revenue: /(total net sales|net sales|total revenues?|revenues?|net revenues?)/i, net_income: /(net income|net earnings|net profit)/i,
  eps_diluted: /(diluted(?: earnings per share| eps)?)/i, total_assets: /(total assets)/i, rd_expense: /(research and development)/i,
  operating_cash_flow: /(cash (?:generated|provided) by operating activities|net cash from operating activities|operating cash flow)/i,
};
// A question that carries a table or excerpt with the asked line item.
function ownFigure(q, key) {
  const s = String(q || "");
  if (!LABELS[key] || !/(\n|\|| excerpt|snapshot|table|given|following|below|statement shows|reported:)/i.test(s)) return null;
  const re = new RegExp(`${LABELS[key].source}\\s*[:|=\\-]?\\s*\\(?\\$?\\s?(-?\\d[\\d,]*(?:\\.\\d+)?)\\)?\\s*(trillion|billion|million|thousand|bn|mn|[tbmk])?`, "i");
  const m = re.exec(s);
  if (!m) return null;
  let v = sec.parseAmount(m[2], m[3]);
  if (!m[3] && /in millions/i.test(s) && key !== "eps_diluted") v *= 1e6;
  else if (!m[3] && /in thousands/i.test(s) && key !== "eps_diluted") v *= 1e3;
  return { value: v, raw: m[0].trim() };
}

// ---------- solvers ----------
function wantsField(q) {
  const s = q.toLowerCase();
  if (/\b(price|trading at|trade at|worth per|cost per)\b/.test(s) && !/market cap/.test(s)) return "price";
  if (/\b(volume)\b/.test(s)) return "volume";
  if (/\bcirculating supply|total supply|max(imum)? supply\b/.test(s)) return "supply";
  return "market_cap";
}

function verdictPrefix(th, v) {
  const r = sec.compare(v, th);
  return r == null ? "" : r ? "Yes. " : "No. ";
}

async function solveDebt(q, per) {
  let date = per.on || per.endDate || (per.dates && per.dates[per.dates.length - 1]) || null;
  const fyEnd = /\bend of (?:the )?fiscal year\s*(\d{4})|\bfiscal year\s*(\d{4})\s*end/i.exec(q);
  if (!date && fyEnd) date = `${fyEnd[1] || fyEnd[2]}-09-30`;
  const ye = /\b(?:end of|year-?end|close of)\s*(\d{4})\b/i.exec(q);
  if (!date && ye) date = `${ye[1]}-12-31`;
  if (!date && per.fy && per.yearOnly) date = `${per.fy}-12-31`;
  const twoDates = per.start && per.end && per.dates?.length >= 2 ? [per.dates[0], per.dates[1]] : null;
  const [rec, latest, rec2] = await sec.settleAll([debtOn(twoDates ? twoDates[0] : date), debtOn(null), twoDates ? debtOn(twoDates[1]) : null], 12000);
  const r = rec || latest;
  if (!r) throw new Error("Treasury FiscalData did not answer");
  const measure = /held by the public|public debt held|debt held by public/i.test(q) ? "public" : /intragovernmental/i.test(q) ? "intragov" : "total";
  const mLabel = { total: "Total public debt outstanding", public: "Debt held by the public", intragov: "Intragovernmental holdings" }[measure];
  const asked = r[measure];
  let answer;
  if (twoDates && rec2) {
    const ch = rec2[measure] - r[measure];
    answer = `${mLabel} ${ch >= 0 ? "rose" : "fell"} by ${exactUsd(Math.abs(ch))} (about ${money(Math.abs(ch))}), from ${exactUsd(r[measure])} on ${r.record_date} to ${exactUsd(rec2[measure])} on ${rec2.record_date} (Treasury FiscalData Debt to the Penny).`;
  } else {
    const th = sec.findThreshold(q);
    const rest = measure === "total" ? `, made up of ${money(r.public)} held by the public and ${money(r.intragov)} in intragovernmental holdings` : `, with total public debt outstanding of ${money(r.total)}`;
    const when = date && r.record_date !== date ? `on ${r.record_date} (the last Debt to the Penny record on or before ${date})` : `on ${r.record_date}`;
    answer = `${verdictPrefix(th, asked)}${mLabel} was ${exactUsd(asked)} (about ${money(asked)}) ${when}${rest} (Treasury FiscalData Debt to the Penny).`;
  }
  const live = latest || r;
  return {
    answer, asset: "US federal debt (total public debt outstanding)", market_cap_usd: live.total, volume_24h_usd: null,
    metrics: [...new Set([`${mLabel.toLowerCase()} ${r.record_date}: ${exactUsd(asked)}`, rec2 ? `${mLabel.toLowerCase()} ${rec2.record_date}: ${exactUsd(rec2[measure])}` : null,
      `total public debt outstanding ${r.record_date}: ${exactUsd(r.total)}`, `debt held by the public ${r.record_date}: ${exactUsd(r.public)}`,
      `intragovernmental holdings ${r.record_date}: ${exactUsd(r.intragov)}`, `latest total public debt ${live.record_date}: ${exactUsd(live.total)}`].filter(Boolean))].join("; "),
    as_of: `${live.record_date}T00:00:00Z`, reason: `Read the Treasury FiscalData debt_to_penny record for ${r.record_date} and the latest record ${live.record_date}.`,
    confidence: date && r.record_date !== date ? 0.8 : 0.93, sources: [rec?.url, latest?.url, rec2?.url].filter(Boolean),
    debt: { record_date: r.record_date, total: r.total, public: r.public, intragov: r.intragov },
  };
}

async function solveTvl(q, per, hint) {
  const chains = await llamaChains().catch(() => []);
  const chain = chainInText(`${q} ${hint || ""}`, chains);
  const date = per.on || per.endDate || per.dates?.[0] || null;
  // A protocol named in the question (Aave, Lido, Uniswap) wins over the chain it runs on.
  const chainNames = new Set((chains || []).map((c) => c.name.toLowerCase()).concat(Object.keys(CHAIN_ALIASES)));
  const cand = [hint, ...sec.namePhrases(q)].filter(Boolean).map((p) => String(p).trim())
    .filter((p) => p.length >= 3 && !chainNames.has(p.toLowerCase()) && !/^(tvl|defi|defillama|total value locked|value|locked|chain|protocol)$/i.test(p))
    .slice(0, 4);
  let protocol = null;
  if (/\bprotocol\b|\b(aave|lido|uniswap|eigenlayer|maker|sky|curve|compound|pendle|ethena|morpho|spark|jito|rocket pool|pancakeswap|gmx|jupiter|raydium|kamino|convex|balancer|sushi|hyperliquid|venus|justlend|binance staked eth|ether\.fi|etherfi)\b/i.test(q) || !chain) {
    const tries = await sec.settleAll(cand.map((p) => {
      const slug = p.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");
      return getJson(`https://api.llama.fi/tvl/${slug}`, { timeout: 6000 }).then((v) => (typeof v === "number" ? { slug, name: p, tvl: v } : null));
    }), 7000);
    protocol = tries.find(Boolean) || null;
  }
  if (protocol) {
    let dated = null;
    let mcap = null;
    let detail = null;
    if (date || chain) {
      detail = await getJson(`https://api.llama.fi/protocol/${protocol.slug}`, { timeout: 15000 }).catch(() => null);
      mcap = detail?.mcap || null;
      if (detail && date) {
        const series = chain && detail.chainTvls?.[chain.name]?.tvl ? detail.chainTvls[chain.name].tvl : detail.tvl || [];
        dated = nearestDaily(series, date, "totalLiquidityUSD");
      }
    }
    const curChain = chain && detail?.currentChainTvls?.[chain.name];
    const name = detail?.name || protocol.name;
    const sym = detail?.symbol && detail.symbol !== "-" ? detail.symbol : null;
    const tokenLive = sym ? await liveToken(name, sym, detail?.gecko_id).catch(() => null) : null;
    const where = chain ? ` on ${chain.name}` : "";
    const v = dated ? dated.value : curChain ?? protocol.tvl;
    const th = sec.findThreshold(q);
    const when = dated ? `on ${dated.date}${dated.exact ? "" : ` (the last daily value on or before ${date})`}` : "as of today";
    return {
      answer: `${verdictPrefix(th, v)}${name}${where} had a TVL of ${money(v)} (${exactUsd(Math.round(v))}) ${when}, per DefiLlama.`,
      asset: `${name}${where} (DeFi protocol TVL)`, market_cap_usd: tokenLive?.market_cap || mcap || protocol.tvl, volume_24h_usd: tokenLive?.volume_24h ?? null,
      metrics: [`TVL${where} ${dated ? dated.date : "current"}: ${exactUsd(Math.round(v))}`, `current TVL: ${exactUsd(Math.round(protocol.tvl))}`,
        tokenLive ? `${tokenLive.symbol} market cap: ${exactUsd(Math.round(tokenLive.market_cap))} (${tokenLive.source})` : null].filter(Boolean).join("; "),
      as_of: dated ? `${dated.date}T00:00:00Z` : nowIso(), reason: `Read the DefiLlama protocol TVL series for ${protocol.slug}${where}.`,
      confidence: dated ? (dated.exact ? 0.88 : 0.75) : 0.85,
      sources: [`https://api.llama.fi/protocol/${protocol.slug}`, `https://api.llama.fi/tvl/${protocol.slug}`, tokenLive?.url].filter(Boolean),
    };
  }
  const chainName = chain?.name || null;
  const url = chainName ? `https://api.llama.fi/v2/historicalChainTvl/${encodeURIComponent(chainName)}` : "https://api.llama.fi/v2/historicalChainTvl";
  const series = await cached(`llama:hist:${chainName}`, 10 * 60 * 1000, () => getJson(url, { timeout: 12000 }));
  if (!Array.isArray(series) || !series.length) throw new Error("DefiLlama returned no TVL series");
  const last = series[series.length - 1];
  const point = date ? nearestDaily(series, date) : { date: new Date(last.date * 1000).toISOString().slice(0, 10), value: last.tvl, exact: true };
  const info = chainName ? (chains || []).find((c) => c.name === chainName) : null;
  const current = info?.tvl ?? last.tvl;
  const tokenLive = info?.tokenSymbol ? await liveToken(info.gecko_id ? info.name : info.tokenSymbol, info.tokenSymbol, info.gecko_id).catch(() => null) : null;
  const label = chainName ? `${chainName}` : "Total DeFi (all chains)";
  const th = sec.findThreshold(q);
  const when = date ? `on ${point.date}${point.exact ? "" : ` (the last daily value on or before ${date})`}` : `as of ${point.date}`;
  return {
    answer: `${verdictPrefix(th, point.value)}${chainName ? `The DeFi TVL on ${chainName}` : "Total DeFi TVL across all chains"} was ${money(point.value)} (${exactUsd(Math.round(point.value))}) ${when}, per DefiLlama historicalChainTvl (daily value at 00:00 UTC).`,
    asset: chainName ? `${chainName} (DeFi chain TVL)` : "DeFi total value locked (all chains)",
    market_cap_usd: tokenLive?.market_cap || current, volume_24h_usd: tokenLive?.volume_24h ?? null,
    metrics: [`TVL ${point.date}: ${exactUsd(Math.round(point.value))}`, `current TVL: ${exactUsd(Math.round(current))}`,
      tokenLive ? `${tokenLive.symbol} market cap: ${exactUsd(Math.round(tokenLive.market_cap))} (${tokenLive.source})` : null].filter(Boolean).join("; "),
    as_of: `${point.date}T00:00:00Z`, reason: `Read the DefiLlama historicalChainTvl series${chainName ? ` for ${chainName}` : ""} at ${point.date}.`,
    confidence: point.exact ? 0.9 : 0.75, sources: [url, "https://api.llama.fi/v2/chains", tokenLive?.url].filter(Boolean),
  };
}

async function solveToken(q, per, tok, hint) {
  const name = tok?.name || hint;
  const live = await liveToken(name, tok?.symbol, tok?.gecko);
  if (!live) throw new Error(`no token data for ${name}`);
  const nm = cap1(live.name || name);
  const sy = live.symbol || tok?.symbol;
  const label = sy && sy.toUpperCase() !== nm.toUpperCase() ? `${nm} (${sy})` : nm;
  const want = wantsField(q);
  const date = per.on || per.endDate || (per.dates || [])[0];
  const th = sec.findThreshold(q);
  const metrics = [`market cap: ${exactUsd(Math.round(live.market_cap))}`, `price: ${price(live.price)}`, live.volume_24h != null ? `24h volume: ${exactUsd(Math.round(live.volume_24h))}` : null,
    live.circulating_supply ? `circulating supply: ${Math.round(live.circulating_supply).toLocaleString("en-US")}` : null, live.rank ? `rank: ${live.rank}` : null];
  let answer;
  let conf = 0.88;
  const sources = [live.url];
  let first = null;
  if (date && date < today()) {
    const h = await tokenOnDate(tok || { gecko: null }, live, date);
    if (h) {
      sources.unshift(h.url);
      if (want === "price" || !h.market_cap) {
        answer = `${verdictPrefix(th, h.price)}${label} was priced at ${price(h.price)} on ${date} (${h.source}); its live market cap is about ${money(live.market_cap)} (${live.source}).`;
        first = `price ${date}: ${price(h.price)}`;
      } else {
        answer = `${verdictPrefix(th, h.market_cap)}${label} had a market cap of about ${money(h.market_cap)} on ${date} at a price of ${price(h.price)} (${h.source}${h.exact ? "" : ", price times current circulating supply"}).`;
        first = `market cap ${date}: ${exactUsd(Math.round(h.market_cap))}`;
        conf = h.exact ? 0.85 : 0.6;
      }
    }
  }
  if (!answer) {
    const time = String(live.as_of || nowIso()).replace("T", " ").slice(0, 16) + " UTC";
    if (want === "price") answer = `${verdictPrefix(th, live.price)}${label} trades at ${price(live.price)}, for a market cap of about ${money(live.market_cap)} (${live.source}, ${time}).`;
    else if (want === "volume") answer = `${verdictPrefix(th, live.volume_24h)}${label} has 24-hour trading volume of about ${money(live.volume_24h)}, with a market cap of about ${money(live.market_cap)} (${live.source}, ${time}).`;
    else if (want === "supply") answer = `${label} has a circulating supply of ${Math.round(live.circulating_supply || 0).toLocaleString("en-US")} ${live.symbol}${live.max_supply ? ` out of a maximum of ${Number(live.max_supply).toLocaleString("en-US")}` : ""} (${live.source}, ${time}).`;
    else answer = `${verdictPrefix(th, live.market_cap)}${label} has a market cap of about ${money(live.market_cap)} (${exactUsd(Math.round(live.market_cap))}) at a price of ${price(live.price)}, with 24-hour volume of ${money(live.volume_24h)} (${live.source}, ${time}).`;
  }
  if (want === "price") metrics.unshift(`price: ${price(live.price)}`);
  if (first) metrics.unshift(first);
  return { answer, asset: label, market_cap_usd: live.market_cap, volume_24h_usd: live.volume_24h ?? null, metrics: [...new Set(metrics.filter(Boolean))].join("; "),
    as_of: live.as_of || nowIso(), reason: `Read the live ${live.source} ticker for ${label}.`, confidence: conf, sources };
}

function periodText(f, per) {
  const fyLabel = f.fy ? (f.fp === "FY" ? `fiscal year ${f.fy}` : `${f.fp} fiscal ${f.fy}`) : null;
  if (!f.start) return `as of ${f.end}${fyLabel ? ` (${f.fp === "FY" ? "end of " : ""}${fyLabel})` : ""}`;
  const dur = Math.round((Date.parse(f.end) - Date.parse(f.start)) / 86400000);
  const kind = dur <= 110 ? "three months" : dur <= 200 ? "six months" : dur <= 290 ? "nine months" : "twelve months";
  const label = per.wantQ4 ? `Q4 fiscal ${per.fy}` : (dur <= 110 && f.fp === "FY") ? "the fourth quarter" : fyLabel;
  return `${label ? `${label}, ` : ""}the ${kind} from ${f.start} to ${f.end}`;
}

async function solveCompany(q, per, comp, key) {
  const wantsFundamental = !!key;
  const [quote, cf] = await sec.settleAll([comp.ticker ? nasdaq(comp.ticker) : null, sec.getCompanyFacts(comp.cik)], 15000);
  const name = displayName(comp);
  let shares = cf ? sec.latestShares(cf) : null;
  if (shares && Date.parse(shares.end) < Date.now() - 400 * 86400000) shares = null; // stale cover-page count, for example one class only
  // Live market cap: Nasdaq's own figure, else SEC cover-page shares times the Nasdaq price.
  let mc = quote?.market_cap || null;
  let mcBasis = mc ? "Nasdaq" : null;
  if (!mc && quote?.price && shares?.shares) { mc = quote.price * shares.shares; mcBasis = `SEC shares outstanding times ${quote.source} price`; }
  if (!mc && quote?.market_cap_view) { mc = quote.market_cap_view; mcBasis = quote.source; }
  const vol = quote?.volume_shares && quote?.close ? quote.volume_shares * quote.close : null;
  const sources = [];
  if (quote) sources.push(quote.url);
  const live = [mc ? `market cap: ${exactUsd(Math.round(mc))} (${mcBasis})` : null, quote?.price ? `price: ${price(quote.price)} (${quote.price_time || quote.close_date || ""})` : null,
    shares ? `shares outstanding: ${shares.shares.toLocaleString("en-US")} (cover page ${shares.end}, ${shares.form})` : null].filter(Boolean);
  const th = sec.findThreshold(q);

  if (wantsFundamental) {
    const own = ownFigure(q, key);
    const spec = sec.METRICS[key];
    if (own) {
      return { answer: `${verdictPrefix(th, own.value)}${name} ${spec.label} was ${key.startsWith("eps") ? `$${own.value.toFixed(2)} per share` : money(own.value)}, as stated in the data given in the question ("${own.raw}").`,
        asset: name, market_cap_usd: mc || 0, volume_24h_usd: vol, metrics: [`${spec.label} (from question): ${own.value}`, ...live].join("; "), as_of: nowIso(),
        reason: "Took the figure from the excerpt carried in the question.", confidence: 0.8, sources };
    }
    if (!cf) throw new Error("SEC companyfacts unavailable");
    sources.unshift(sec.companyFactsUrl(comp.cik));
    const concepts = spec.concepts || [];
    let target;
    const quarterWords = /\b(quarter|quarterly|three months|10-Q)\b/i.test(q);
    if (per.endDate) target = { endDate: per.endDate, durClass: per.durClass === "I" ? null : per.durClass || (quarterWords ? "Q" : "FY") };
    else if (per.fy) target = { fy: per.fy, fp: per.fp, calendar: !!per.calendar };
    else {
      const lt = sec.latestFiscal(cf, concepts.length ? concepts : ["us-gaap:Revenues"], quarterWords && !/\b(year|annual|10-K)\b/i.test(q));
      target = lt ? { fy: lt.fy, fp: lt.fp } : null;
    }
    let res = target ? sec.metricValue(cf, key, target) : { best: null };
    // Fiscal-year labels that do not line up with the XBRL tag: try the annual period ending in that year.
    if (!res.best && target?.fy && target.fp === "FY") {
      for (const end of [`${target.fy}-12-31`, `${target.fy}-09-30`, `${target.fy}-06-30`, `${target.fy}-03-31`, `${target.fy + 1}-01-31`]) {
        res = sec.metricValue(cf, key, { endDate: end, durClass: "FY" });
        if (res.best) break;
      }
    }
    if (!res.best && target?.fy && /^Q[1-3]$/.test(target.fp) && !target.calendar) res = sec.metricValue(cf, key, { ...target, calendar: true });
    const f = res.best;
    if (!f) {
      return { answer: `No ${spec.label} figure for ${per.label || "that period"} was found in ${name}'s SEC XBRL filings; its live market cap is about ${money(mc)}.`,
        asset: name, market_cap_usd: mc || 0, volume_24h_usd: vol, metrics: live.join("; "), as_of: nowIso(),
        reason: "SEC companyfacts had no matching fact for the period asked.", confidence: 0.3, sources };
    }
    const isEps = /\/shares$/.test(f.unit);
    const usdNote = f.usd != null ? `; ${money(f.usd, isEps ? "USD/shares" : "USD")} as the filing's US dollar translation` : "";
    const valText = isEps ? `${money(f.val, f.unit)}${f.usd != null ? ` (${money(f.usd, "USD/shares")} in the US dollar translation)` : ""}` : f.unit === "shares" ? money(f.val, f.unit) : `${money(f.val, f.unit)} (${f.unit === "USD" ? exactUsd(f.val) : `${f.val.toLocaleString("en-US")} ${f.unit}`}${usdNote})`;
    const pt = periodText(f, { ...per, wantQ4: target?.fp === "Q4" });
    const fcf = res.candidates?.length === 2 && f.concept === "derived:FreeCashFlow" ? res.candidates : null;
    const formText = fcf
      ? `computed as net cash from operating activities of ${money(fcf[0].val)} minus capital expenditures of ${money(fcf[1].val)}, from its Form ${fcf[0].form} filed ${fcf[0].filed}`
      : f.derivedParts
      ? `computed as the fiscal year total of ${money(f.derivedParts.annual, f.unit)} in its Form ${f.form} filed ${f.filed} minus ${money(f.derivedParts.nine, f.unit)} for the first nine months in its Q3 Form 10-Q`
      : f.derived ? `derived from SEC filings (${f.derived})` : `in its Form ${f.form} filed ${f.filed}`;
    const tag = fcf ? `${fcf[0].concept.split(":")[1]} and ${fcf[1].concept.split(":")[1]}` : f.concept.split(":")[1];
    const answer = `${verdictPrefix(th, f.val)}${name} ${fcf ? "had" : "reported"} ${spec.label} of ${valText} ${f.start ? "for " : ""}${pt}, ${formText} (SEC EDGAR XBRL ${tag}).`;
    const plabel = target?.fp === "Q4" ? `Q4 FY${target.fy}` : f.fp === "FY" && (!f.start || Math.round((Date.parse(f.end) - Date.parse(f.start)) / 86400000) > 300) ? `FY${f.fy}` : f.fp ? `${f.fp} FY${f.fy}` : "";
    const metrics = [`${spec.label} ${plabel} (${f.start ? `${f.start} to ` : "as of "}${f.end}): ${isEps ? f.val : f.val.toLocaleString("en-US")} ${f.unit} (${f.form} ${f.accn}, filed ${f.filed})`,
      f.ytd ? `year to date to ${f.ytd.end}: ${f.ytd.val.toLocaleString("en-US")} ${f.unit}` : null, ...live].filter(Boolean);
    return { answer, asset: name, market_cap_usd: mc || 0, volume_24h_usd: vol, metrics: metrics.join("; "), as_of: nowIso(),
      reason: `Read ${f.concept} from SEC companyfacts for the filing ${f.accn} and the live Nasdaq quote.`, confidence: f.derived ? 0.75 : 0.9, sources,
      filing: { form: f.form, accession: f.accn, filed: f.filed, period_start: f.start, period_end: f.end, concept: f.concept, value: f.val, unit: f.unit },
      fiscal: { fy: f.fy, fp: f.fp } };
  }

  // Market cap or price question.
  const date = per.on || per.endDate || null;
  if (date && date < today() && comp.ticker) {
    const h = await nasdaqCloseOn(comp.ticker, date).catch(() => null);
    const rows = cf?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares || [];
    const prior = rows.filter((r) => r.end <= date).sort((a, b) => b.end.localeCompare(a.end))[0];
    if (h?.close && prior) {
      const hmc = h.close * prior.val;
      return { answer: `${verdictPrefix(th, hmc)}${name} had a market cap of about ${money(hmc)} on ${h.date}, from a closing price of ${price(h.close)} (Nasdaq) and ${prior.val.toLocaleString("en-US")} shares outstanding (SEC cover page as of ${prior.end}).`,
        asset: name, market_cap_usd: mc || hmc, volume_24h_usd: vol, metrics: [`market cap ${h.date}: ${exactUsd(Math.round(hmc))}`, `close ${h.date}: ${price(h.close)}`, ...live].join("; "),
        as_of: `${h.date}T21:00:00Z`, reason: "Multiplied the Nasdaq closing price by SEC cover-page shares outstanding.", confidence: 0.7, sources: [...sources, sec.companyFactsUrl(comp.cik)] };
    }
  }
  if (!mc && !quote) throw new Error("no live quote");
  const want = wantsField(q);
  const when = quote?.price_time ? ` (${quote.price_time})` : "";
  let answer;
  if (want === "price") answer = `${verdictPrefix(th, quote.price)}${name} last traded at ${price(quote.price)}${when}, for a market cap of about ${money(mc)} (Nasdaq).`;
  else if (want === "volume") answer = `${name} traded ${Number(quote.volume_shares || 0).toLocaleString("en-US")} shares in the session of ${quote.close_date}, about ${money(vol)} at the ${price(quote.close)} close (Nasdaq).`;
  else answer = `${verdictPrefix(th, mc)}${name} has a market cap of about ${money(mc)} (${exactUsd(Math.round(mc))}) at a share price of ${price(quote?.price)}${when}, per ${mcBasis === "Nasdaq" || mcBasis === "CNBC" ? mcBasis : `SEC shares outstanding and the ${quote?.source || "market"} price`}.`;
  if (shares) sources.push(sec.companyFactsUrl(comp.cik));
  return { answer, asset: name, market_cap_usd: mc || 0, volume_24h_usd: vol, metrics: live.join("; "), as_of: nowIso(),
    reason: `Read the live Nasdaq quote for ${comp.ticker}${shares ? " and SEC cover-page shares outstanding" : ""}.`, confidence: mc ? 0.88 : 0.5, sources };
}

// ---------- entry ----------
const FIN_CUE = /\b(market cap|capitali[sz]ation|price|priced|worth|valu(e|ation)|revenues?|sales|income|earnings|eps|profit|loss|assets|liabilit\w*|equity|cash|debt|tvl|volume|supply|shares?|stocks?|tokens?|coins?|crypto\w*|dividends?|r&d|research|expenses?|margin|10-K|10-Q|20-F|fiscal|quarter\w*|trad(e|es|ed|ing)|ticker|nasdaq|nyse|defi|treasury)\b/i;
const FORECAST = /\b(will|forecast|predict|prediction|next (year|month|week)|by 20\d\d|price target|should i|buy or sell|invest in)\b/i;

async function solve(q, hint) {
  const text = q || hint;
  if (q && !FIN_CUE.test(q) && !hint) {
    return { answer: "This question does not ask for market or financial data about a company, token, DeFi chain or the US debt, so no figure is given.",
      asset: null, market_cap_usd: 0, volume_24h_usd: null, metrics: "", as_of: nowIso(), reason: "No financial term or asset was found in the question.",
      confidence: 0.1, sources: [] };
  }
  const per = sec.parsePeriod(text, today());
  const key = sec.metricKey(text.replace(/market cap(italization)?/gi, " "));
  if (/\b(debt to the penny|debt_to_penny|national debt|federal debt|public debt|government debt|treasury debt|u\.?s\.? debt|us government debt|united states debt|debt of the united states)\b/i.test(text) &&
      !/\blong[- ]term debt\b/i.test(text)) return solveDebt(text, per);
  if (/\btvl\b|total value locked/i.test(text)) return solveTvl(text, per, hint);
  const own = ownMarketData(q);
  const tok = tokenFromText(q, hint);
  const comp = await sec.companyFromQuestion(q, hint).catch(() => null);
  const forecast = FORECAST.test(q) && !/\bwill\b.*\b(report|file)\b/i.test(q);
  const companyContext = !!key || /\b(stocks?|shares?|equity|inc\.?|corp\.?|corporation|company|10-K|10-Q|20-F|nasdaq|nyse|ticker|listed)\b/i.test(q);
  const crypto = CRYPTO_WORDS.test(q);
  if (own) {
    const th = sec.findThreshold(q);
    const useComp = comp && !crypto && (companyContext || !tok);
    const label = useComp ? displayName(comp) : tok ? `${cap1(tok.name)} (${tok.symbol})` : hint || sec.namePhrases(q).find((p) => !/^snapshot/i.test(p)) || "The asset";
    const live = tok && !useComp ? await liveToken(tok.name, tok.symbol, tok.gecko).catch(() => null) : useComp && comp.ticker ? await nasdaq(comp.ticker).catch(() => null) : null;
    return { answer: `${verdictPrefix(th, own.market_cap)}${label} has a market cap of ${money(own.market_cap)} (${exactUsd(Math.round(own.market_cap))}), computed as the given price of ${price(own.price)} times ${own.supply.toLocaleString("en-US")} ${own.supplyLabel} from the question.`,
      asset: label, market_cap_usd: own.market_cap, volume_24h_usd: live?.volume_24h ?? null,
      metrics: [`market cap (question data): ${exactUsd(Math.round(own.market_cap))}`, `price: ${price(own.price)}`, `${own.supplyLabel}: ${own.supply.toLocaleString("en-US")}`,
        live?.market_cap ? `live market cap: ${exactUsd(Math.round(live.market_cap))} (${live.source})` : null].filter(Boolean).join("; "),
      as_of: nowIso(), reason: "Multiplied the price and supply given in the question.", confidence: 0.85, sources: live?.url ? [live.url] : [] };
  }
  // A token named in the question wins unless the question is plainly about a listed company: an explicit ticker
  // such as $COIN or (NASDAQ: COIN). Company words such as stock, shares, revenue or 10-K count too.
  const explicitTicker = comp && /\(\s*(?:NASDAQ|NYSE[\w ]*|AMEX|ticker|symbol)?\s*:?\s*\$?[A-Z]{1,5}\)|\$[A-Z]{1,5}\b/.test(q);
  let res;
  if (tok && (crypto || !comp || (!explicitTicker && !companyContext))) res = await solveToken(q, per, tok, hint);
  else if (comp) res = await solveCompany(q, per, comp, key);
  else if (hint || sec.namePhrases(q)[0]) res = await solveToken(q, per, null, hint || sec.namePhrases(q)[0]);
  else throw new Error("no asset named");
  if (forecast) {
    const body = res.answer.replace(/^(Yes|No)\. /, "");
    res.answer = `No forecast is given because this service reports observed market data only. ${body}`;
    res.confidence = Math.min(res.confidence, 0.4);
  }
  return res;
}

export async function handle(params = {}) {
  const q = questionOf(params);
  const hint = String(params.asset || "").trim();
  try {
    let timer;
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("time limit")), 40000); });
    const out = await Promise.race([solve(q, hint), limit]).finally(() => clearTimeout(timer));
    return {
      answer: out.answer, asset: out.asset || hint || null,
      market_cap_usd: Number.isFinite(Number(out.market_cap_usd)) ? Math.round(Number(out.market_cap_usd) * 100) / 100 : 0,
      volume_24h_usd: out.volume_24h_usd == null || !Number.isFinite(Number(out.volume_24h_usd)) ? null : Math.round(Number(out.volume_24h_usd)),
      metrics: out.metrics || "", reason: out.reason, confidence: out.confidence ?? 0.6, sources: [...new Set(out.sources || [])], as_of: out.as_of || nowIso(),
      ...(out.filing ? { filing: out.filing } : {}), ...(out.debt ? { debt: out.debt } : {}),
    };
  } catch (e) {
    const name = hint || sec.namePhrases(q)[0] || "the asset";
    return { answer: `No market data could be retrieved for ${name}, so no figure is given.`, asset: name, market_cap_usd: 0, volume_24h_usd: null,
      metrics: "", reason: `Live sources failed: ${String(e?.message || e).slice(0, 160)}.`, confidence: 0.05, sources: [], as_of: nowIso() };
  }
}
