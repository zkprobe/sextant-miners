// Rules that read the routing data a question carries (quotes, rates, gas, fees, reserves, splits, hops, slippage,
// MEV and failure risk) and compute each route in code, for any token pair, chain and trade size. No model is used:
// tokens, chains and venues come from keyword tables, numbers from regular expressions with their units and nearby
// words, and every result from plain arithmetic.

// Section: tokens. display, family, decimals, typical USD price (only used to tell a per-unit price from a total),
// uppercase only (short tickers that are also English words).
const TOKEN_ROWS = [
  ["wstETH", "WSTETH", 18, 3500], ["stETH", "STETH", 18, 3000], ["weETH", "WEETH", 18, 3100], ["rETH", "RETH", 18, 3300], ["cbETH", "CBETH", 18, 3200],
  ["WETH", "ETH", 18, 3000], ["ETH", "ETH", 18, 3000], ["ether", "ETH", 18, 3000],
  ["USDC.e", "USDC", 6, 1], ["USDbC", "USDC", 6, 1], ["USDC", "USDC", 6, 1], ["USDT0", "USDT", 6, 1], ["USDT", "USDT", 6, 1],
  ["sDAI", "SDAI", 18, 1.1, true], ["xDAI", "XDAI", 18, 1], ["DAI", "DAI", 18, 1], ["FRAX", "FRAX", 18, 1], ["LUSD", "LUSD", 18, 1],
  ["crvUSD", "CRVUSD", 18, 1], ["GHO", "GHO", 18, 1, true], ["PYUSD", "PYUSD", 6, 1], ["USDe", "USDE", 18, 1, true], ["TUSD", "TUSD", 18, 1, true],
  ["BUSD", "BUSD", 18, 1, true], ["EURC", "EURC", 6, 1.08],
  ["cbBTC", "BTC", 8, 60000], ["tBTC", "BTC", 18, 60000], ["WBTC", "BTC", 8, 60000], ["BTC", "BTC", 8, 60000],
  ["WSOL", "SOL", 9, 150], ["SOL", "SOL", 9, 150], ["WMATIC", "POL", 18, 0.5], ["MATIC", "POL", 18, 0.5], ["WPOL", "POL", 18, 0.5, true], ["POL", "POL", 18, 0.5, true],
  ["WBNB", "BNB", 18, 600], ["BNB", "BNB", 18, 600], ["WAVAX", "AVAX", 18, 30], ["AVAX", "AVAX", 18, 30],
  ["ARB", "ARB", 18, 0.8, true], ["OP", "OP", 18, 1.5, true], ["LINK", "LINK", 18, 15, true], ["UNI", "UNI", 18, 8, true], ["AAVE", "AAVE", 18, 150],
  ["CRV", "CRV", 18, 0.5, true], ["MKR", "MKR", 18, 2000, true], ["LDO", "LDO", 18, 1.5, true], ["GMX", "GMX", 18, 25, true],
  ["PEPE", "PEPE", 18, 0.00001], ["SHIB", "SHIB", 18, 0.00002], ["DOGE", "DOGE", 8, 0.15], ["BONK", "BONK", 5, 0.00002], ["JUP", "JUP", 6, 0.8, true], ["RAY", "RAY", 6, 2, true],
];
const TOKEN_BY_LOWER = new Map(TOKEN_ROWS.map((r) => [r[0].toLowerCase(), { disp: r[0] === "ether" ? "ETH" : r[0], fam: r[1], dec: r[2], usd: r[3], upper: Boolean(r[4]), raw: r[0] }]));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const TOKEN_SRC = [...TOKEN_ROWS].map((r) => r[0]).sort((a, b) => b.length - a.length).map(esc).join("|");
const TOKEN_G = new RegExp(`(?<![A-Za-z0-9])(${TOKEN_SRC})(?![A-Za-z0-9])`, "gi");
export const STABLE = new Set(["USDC", "USDT", "DAI", "FRAX", "LUSD", "CRVUSD", "GHO", "PYUSD", "USDE", "TUSD", "BUSD", "XDAI", "USD"]);
const FAM_DEC = { USDC: 6, USDT: 6, DAI: 18, BTC: 8, ETH: 18, SOL: 9 };

// The token a matched word names, or null when a short ticker is written in lower case (for example "op" or "uni").
export function tokenInfo(word) {
  const t = TOKEN_BY_LOWER.get(String(word || "").toLowerCase());
  if (!t) return null;
  if (t.upper && word !== t.raw) return null;
  return t;
}
const typicalUsd = (fam) => (STABLE.has(fam) ? 1 : (TOKEN_ROWS.find((r) => r[1] === fam) || [])[3] || null);

// Section: chains with their gas token.
const CHAINS = [
  [/\barbitrum(?:\s*one|\s*nova)?\b/i, "Arbitrum", "ETH"],
  [/\boptimism\b|\bOP\s*mainnet\b/i, "Optimism", "ETH"],
  [/\bBase\b(?!\s*(?:units?|fees?|token|asset|currency|amount|price|rate|case|quote|layer|gas|scenario|figure|output|value|of|pair))|\bbase\s*(?:chain|network|mainnet|l2)\b/, "Base", "ETH"],
  [/\bpolygon(?:\s*pos)?\b/i, "Polygon", "POL"],
  [/\b(?:bsc|bnb\s*(?:smart\s*)?chain|binance\s*smart\s*chain)\b/i, "BNB Chain", "BNB"],
  [/\bavalanche\b/i, "Avalanche", "AVAX"],
  [/\bsolana\b/i, "Solana", "SOL"],
  [/\bzksync(?:\s*era)?\b/i, "zkSync", "ETH"], [/\blinea\b/i, "Linea", "ETH"], [/\bscroll\b(?=\s*(?:chain|network|mainnet|l2|,|\.|$))/i, "Scroll", "ETH"],
  [/\bblast\b(?=\s*(?:chain|network|mainnet|l2|,|\.|$))/i, "Blast", "ETH"], [/\bunichain\b/i, "Unichain", "ETH"], [/\bgnosis\b/i, "Gnosis", "XDAI"],
];
export function detectChain(text) {
  let best = null;
  for (const [re, name, native] of CHAINS) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.index)) best = { name, native, index: m.index };
  }
  return best ? { name: best.name, native: best.native, explicit: true } : { name: "Ethereum", native: "ETH", explicit: false };
}

// Section: venues. Order matters: longer and more specific names first.
const VENUES = [
  { re: /\buniswap\s*x\b/gi, name: "UniswapX", key: "uniswapx" },
  { re: /\buniswap\s*v\.?\s*4\b|\buni\s*v4\b/gi, name: "Uniswap V4", key: "uniV4" },
  { re: /\buniswap\s*v\.?\s*3\b|\buni\s*v3\b|\buniv3\b/gi, name: "Uniswap V3", key: "uniV3" },
  { re: /\buniswap\s*v\.?\s*2\b|\buni\s*v2\b|\buniv2\b/gi, name: "Uniswap V2", key: "uniV2" },
  { re: /\buniswap\b/gi, name: "Uniswap", key: "uni" },
  { re: /\bsushi\s*swap\b|\bsushi\b/gi, name: "SushiSwap", key: "sushi" },
  { re: /\bcurve(?:\s*(?:finance|tricrypto(?:\s*usdc)?|tri-?crypto(?:\s*usdc)?|tricryptousdc|3pool|stableswap))?\b/gi, name: "Curve", key: "curve" },
  { re: /\bbalancer(?:\s*v[23])?\b/gi, name: "Balancer", key: "balancer" },
  { re: /\b1inch(?:\s*fusion)?\b/gi, name: "1inch", key: "1inch" },
  { re: /\bmatcha\b/gi, name: "Matcha", key: "0x" },
  { re: /\b0x\s*(?:api|protocol|swap)\b|\b0x(?=\s|[:,)])(?![0-9a-fA-F]{6})/gi, name: "0x", key: "0x" },
  { re: /\bcow\s*(?:swap|protocol)\b|\bcowswap\b|\bCoW\b|\bCOW\b(?!\s*(?:token|price))/gi, name: "CoW Protocol", key: "cow" },
  { re: /\bopen\s*ocean\b/gi, name: "OpenOcean", key: "openocean" },
  { re: /\bpara\s*swap\b|\bvelora\b/gi, name: "ParaSwap", key: "paraswap" },
  { re: /\bkyber\s*swap\b|\bkyber\b/gi, name: "KyberSwap", key: "kyber" },
  { re: /\bodos\b/gi, name: "Odos", key: "odos" },
  { re: /\bpancake\s*swap(?:\s*v[23])?\b/gi, name: "PancakeSwap", key: "pancake" },
  { re: /\bmaverick(?:\s*v2)?\b/gi, name: "Maverick", key: "maverick" },
  { re: /\bdodo\b/gi, name: "DODO", key: "dodo" },
  { re: /\bbancor\b/gi, name: "Bancor", key: "bancor" },
  { re: /\bfluid\b/gi, name: "Fluid", key: "fluid" },
  { re: /\bekubo\b/gi, name: "Ekubo", key: "ekubo" },
  { re: /\bbebop\b/gi, name: "Bebop", key: "bebop" },
  { re: /\bhashflow\b/gi, name: "Hashflow", key: "hashflow" },
  { re: /\bmetamask\s*swaps?\b/gi, name: "MetaMask Swaps", key: "metamask" },
  { re: /\bli\.?fi\b|\bjumper\b/gi, name: "LI.FI", key: "lifi" },
  { re: /\baerodrome(?:\s*slipstream)?\b/gi, name: "Aerodrome", key: "aerodrome" },
  { re: /\bvelodrome\b/gi, name: "Velodrome", key: "velodrome" },
  { re: /\bcamelot\b/gi, name: "Camelot", key: "camelot" },
  { re: /\btrader\s*joe\b|\blfj\b/gi, name: "Trader Joe", key: "traderjoe" },
  { re: /\bquick\s*swap\b/gi, name: "QuickSwap", key: "quickswap" },
  { re: /\bbase\s*swap\b/gi, name: "BaseSwap", key: "baseswap" },
  { re: /\braydium\b/gi, name: "Raydium", key: "raydium" },
  { re: /\borca\b(?:\s*whirlpools?)?/gi, name: "Orca", key: "orca" },
  { re: /\bjupiter\b/gi, name: "Jupiter", key: "jupiter" },
  { re: /\bmeteora\b/gi, name: "Meteora", key: "meteora" },
  { re: /\bphoenix\b/gi, name: "Phoenix", key: "phoenix" },
  { re: /\blifinity\b/gi, name: "Lifinity", key: "lifinity" },
  { re: /\bramses\b/gi, name: "Ramses", key: "ramses" },
  { re: /\bthena\b/gi, name: "Thena", key: "thena" },
  { re: /\bsyncswap\b/gi, name: "SyncSwap", key: "syncswap" },
  { re: /\bwoofi\b/gi, name: "WOOFi", key: "woofi" },
  { re: /\bambient\b/gi, name: "Ambient", key: "ambient" },
  { re: /\bgmx\b(?=\s*(?:pool|v[12]|swap|quotes?|returns?|offers?|gives?|:))/gi, name: "GMX", key: "gmx" },
  { re: /\bclipper\b/gi, name: "Clipper", key: "clipper" },
  { re: /\bbinance\b(?!\s*smart)/gi, name: "Binance", key: "binance" },
  { re: /\bcoinbase(?:\s*advanced)?\b/gi, name: "Coinbase", key: "coinbase" },
  { re: /\bkraken\b/gi, name: "Kraken", key: "kraken" },
  { re: /\bokx\b/gi, name: "OKX", key: "okx" },
  { re: /\bbybit\b/gi, name: "Bybit", key: "bybit" },
  { re: /\bbitstamp\b/gi, name: "Bitstamp", key: "bitstamp" },
  { re: /\bgemini\b/gi, name: "Gemini", key: "gemini" },
  { re: /\bku\s*coin\b/gi, name: "KuCoin", key: "kucoin" },
  { re: /\bbitfinex\b/gi, name: "Bitfinex", key: "bitfinex" },
  { re: /\bcrypto\.com\b/gi, name: "Crypto.com", key: "cryptocom" },
  { re: /\bgate\.io\b/gi, name: "Gate.io", key: "gate" },
  { re: /\bbitget\b/gi, name: "Bitget", key: "bitget" },
  { re: /\bupbit\b/gi, name: "Upbit", key: "upbit" },
  { re: /\bhtx\b|\bhuobi\b/gi, name: "HTX", key: "htx" },
  { re: /\bmexc\b/gi, name: "MEXC", key: "mexc" },
  { re: /\bwintermute\b/gi, name: "Wintermute", key: "wintermute" },
  // Bridges carry an asset between chains; a bridge named next to a venue is one leg of that venue's route.
  { re: /\bstargate(?:\s*finance)?\b/gi, name: "Stargate", key: "stargate", bridge: true },
  { re: /(?<=\b(?:with|via|through|using|on|over|by|and|or|use|uses)\s+(?:the\s+)?)Across\b(?!\s+(?:the|all|both|two|three|four|five|several|multiple|many|venues?|pools?|dexes|routes?|exchanges?|chains?|\d))|\bAcross\s+(?:Protocol|bridge)\b|\bAcross(?=\s+(?:charges|quotes|returns|takes|costs|fees?|offers|gives|delivers|pays|bridges|is|has|uses|\(|:|,))/g, name: "Across", key: "across", bridge: true },
  { re: /\bhop\s*(?:protocol|exchange|bridge)\b/gi, name: "Hop Protocol", key: "hopbridge", bridge: true },
  { re: /\bsynapse(?:\s*bridge)?\b/gi, name: "Synapse", key: "synapse", bridge: true },
  { re: /\bc\s?bridge\b|\bceler(?:\s*cbridge)?\b/gi, name: "Celer cBridge", key: "celer", bridge: true },
  { re: /\bwormhole\b|\bportal\s*bridge\b/gi, name: "Wormhole", key: "wormhole", bridge: true },
  { re: /\blayer\s*zero\b/gi, name: "LayerZero", key: "layerzero", bridge: true },
  { re: /\bde\s?bridge\b/gi, name: "deBridge", key: "debridge", bridge: true },
  { re: /\borbiter(?:\s*finance)?\b/gi, name: "Orbiter", key: "orbiter", bridge: true },
  { re: /\bRelay(?:\.link|\s+(?:bridge|protocol))\b/g, name: "Relay", key: "relaybridge", bridge: true },
  { re: /\bconnext\b|\beverclear\b/gi, name: "Connext", key: "connext", bridge: true },
  { re: /\bBungee\b|\bSocket\b/g, name: "Bungee", key: "bungee", bridge: true },
  { re: /\bsquid(?:\s*router)?\b/gi, name: "Squid", key: "squid", bridge: true },
  { re: /\baxelar\b/gi, name: "Axelar", key: "axelar", bridge: true },
  { re: /\b(?:circle\s*)?cctp\b/gi, name: "Circle CCTP", key: "cctp", bridge: true },
  { re: /\b(?:official|native|canonical)\s+(?:(?:arbitrum|optimism|base|polygon|zksync|linea|scroll)\s+)?bridge\b|\b(?:arbitrum|optimism|base|polygon|zksync|linea|scroll)\s+(?:native\s+|official\s+|canonical\s+)?bridge\b/gi, name: (raw) => raw.replace(/\s+/g, " ").replace(/^\w/, (c) => c.toUpperCase()).replace(/\b(arbitrum|optimism|base|polygon|zksync|linea|scroll)\b/gi, (c) => c[0].toUpperCase() + c.slice(1).toLowerCase()), key: "nativebridge", bridge: true },
];
// Generic labels such as "Pool A", "Route 2" or "Venue B". The letter must be a capital so "a route a user takes" is not a label.
const GENERIC = new RegExp(`\\b([Pp]ool|[Rr]oute|[Vv]enue|DEX|[Dd]ex|[Oo]ption|[Pp]ath|[Ee]xchange|[Aa]ggregator|[Qq]uote|[Ss]ource|AMM|[Mm]arket|[Pp]rotocol|[Ss]trategy|[Pp]lan|[Cc]andidate)\\s*#?\\s*([A-Z]|\\d{1,2})(?![\\w,.]\\d|\\w)(?!\\s*(?:${TOKEN_SRC}|%|bps|gwei|percent)(?![A-Za-z0-9]))`, "g");
const TIER_POOL = /\b(?:the\s+|a\s+)?(0\.01|0\.05|0\.30?|1|5|30|100)\s*(?:%|(bps))\s*(?:fee\s*)?(?:tier\s*)?pool\b(?!\s*fees?\b)/gi;
const PAIR_SRC = `(?:(?:${TOKEN_SRC})\\s*[/-]\\s*(?:${TOKEN_SRC})\\s+)?`;
const NOUN = new RegExp(`\\b(?:an?|the|one|another|its)\\s+((?:(?:direct|single|on-?chain|private|public|rfq|otc|dex)\\s+)?${PAIR_SRC}(?:aggregator|pool|dex|amm|rfq\\s*(?:quote|maker|desk)?|market\\s*maker|cex|centrali[sz]ed\\s*exchange|otc\\s*(?:desk|dealer|quote|counterparty)|desk|broker|router|solver|intent\\s*(?:protocol|auction)|bridge|twap(?:\\s*(?:order|strategy|execution|plan|schedule))?|vwap(?:\\s*(?:order|strategy|execution|plan))?)|(?:direct|multi-?hop|two-?hop|split|aggregator|aggregated|private|public|single-?pool|rfq|cross-?chain|bridged?)\\s+${PAIR_SRC}(?:route|path|order\\s*flow)|\\d{1,2}\\s*\\/\\s*\\d{1,2}(?:\\s*\\/\\s*\\d{1,2})?\\s+split(?:\\s+route)?)\\b(?!\\s*(?:fees?\\b|reserves?\\b|of\\b|with\\s*reserves))`, "gi");
// Ordinal labels written as words: "the first route", "the second option".
const ORDINAL = /\b[Tt]he\s+(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(route|option|path|venue|quote|strategy|plan|alternative)\b/g;
const ORD_NUM = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5 };
// Line labels such as "Direct pool: 84,900 USDC" or "- Aggregator: ...".
const LINE_LABEL = /(?:^|\n)[ \t]*(?:[-*•]\s*)?((?:direct|single|private|public|on-?chain|rfq|otc|dex|cex|the)?\s*(?:aggregator|pool|dex|amm|rfq|market\s*maker|router|solver|cex|route|path|split\s*route|multi-?hop\s*route|otc\s*desk)(?:\s*\w+){0,2}?)\s*:/gi;
const V3_TIERS = { "0.01": 100, "0.05": 500, "0.3": 3000, "0.30": 3000, "1": 10000, "1.0": 10000 };
const BPS_TIERS = { "1": 100, "5": 500, "30": 3000, "100": 10000 };
export const tierLabel = (fee) => ({ 100: "0.01%", 500: "0.05%", 3000: "0.3%", 10000: "1%" })[fee] || `${fee / 10000}%`;

// Find venue mentions with their positions. Uniswap V3 mentions pick up an adjacent fee tier.
export function findMentions(text) {
  const found = [];
  for (const v of VENUES) {
    v.re.lastIndex = 0;
    let m;
    while ((m = v.re.exec(text))) found.push({ start: m.index, end: m.index + m[0].length, name: typeof v.name === "function" ? v.name(m[0]) : v.name, key: v.key, raw: m[0], bridge: Boolean(v.bridge) });
  }
  ORDINAL.lastIndex = 0;
  let od;
  while ((od = ORDINAL.exec(text))) {
    const k = ORD_NUM[od[1].toLowerCase()];
    found.push({ start: od.index, end: od.index + od[0].length, name: `the ${od[1].toLowerCase()} ${od[2].toLowerCase()}`, key: `label:${od[2].toLowerCase()} ${k}`, raw: od[0], generic: true, label: true, ordinal: true });
  }
  TIER_POOL.lastIndex = 0;
  let tp;
  while ((tp = TIER_POOL.exec(text))) {
    const tier = tp[2] ? BPS_TIERS[tp[1]] : V3_TIERS[tp[1]];
    if (tier) found.push({ start: tp.index, end: tp.index + tp[0].length, name: `Uniswap V3 ${tierLabel(tier)}`, key: "uniV3", tier, raw: tp[0], tierPool: true });
  }
  NOUN.lastIndex = 0;
  let nn;
  while ((nn = NOUN.exec(text))) {
    const label = nn[1].replace(/\s+/g, " ").trim();
    const lower = label.toLowerCase();
    const plain = /^(?:pool|dex|amm|router)$/.test(lower);
    found.push({ start: nn.index, end: nn.index + nn[0].length, name: `the ${label}`, key: `noun:${lower}`, raw: nn[0], generic: true, noun: true, plain, bridge: /\bbridge$/.test(lower), twap: /^[tv]wap\b/.test(lower) });
  }
  LINE_LABEL.lastIndex = 0;
  let ll;
  while ((ll = LINE_LABEL.exec(text))) {
    const label = ll[1].replace(/\s+/g, " ").trim();
    const start = ll.index + ll[0].indexOf(ll[1]);
    if (VENUES.some((v) => { v.re.lastIndex = 0; return v.re.test(label); })) continue;
    GENERIC.lastIndex = 0;
    if (GENERIC.test(label)) continue;
    found.push({ start, end: start + ll[1].length, name: label[0].toUpperCase() + label.slice(1), key: `noun:${label.toLowerCase()}`, raw: label, generic: true, noun: true, lineLabel: true });
  }
  GENERIC.lastIndex = 0;
  let g;
  while ((g = GENERIC.exec(text))) {
    const word = g[1].length <= 3 ? g[1].toUpperCase() : g[1][0].toUpperCase() + g[1].slice(1).toLowerCase();
    found.push({ start: g.index, end: g.index + g[0].length, name: `${word} ${g[2]}`, key: `label:${word} ${g[2]}`.toLowerCase(), raw: g[0], generic: true, label: true });
  }
  // A plain "the pool" or "the DEX" refers to a named venue when the question names one.
  const named = found.some((m) => !m.generic && !m.tierPool);
  for (let i = found.length - 1; i >= 0; i--) if (found[i].noun && found[i].plain && named) found.splice(i, 1);
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const out = [];
  for (const m of found) {
    const last = out[out.length - 1];
    if (last && m.start < last.end) continue;
    out.push(m);
  }
  // Merge "Route A (Uniswap V3)" or "Uniswap V3 pool A" into one mention.
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && m.start - last.end <= 4 && /^[\s:(,-]*$/.test(text.slice(last.end, m.start)) && last.label && !m.generic) {
      merged[merged.length - 1] = { ...m, start: last.start, end: m.end, name: `${last.name} (${m.name})`, key: last.key, labelName: last.name, venueKey: m.key, label: true, generic: false };
      continue;
    }
    if (last && m.start - last.end <= 2 && /^\s*$/.test(text.slice(last.end, m.start)) && !last.generic && m.label) {
      merged[merged.length - 1] = { ...last, end: m.end, name: `${m.name} (${last.name})`, key: m.key, labelName: m.name, venueKey: last.key, label: true, generic: false };
      continue;
    }
    merged.push(m);
  }
  for (const m of merged) attachTier(text, m);
  return merged;
}

function attachTier(text, m) {
  const vk = m.venueKey || m.key;
  if (!/^uniV3|^uniV4|^pancake/.test(vk) && !/Uniswap V3|Uniswap V4|PancakeSwap/.test(m.name)) return;
  if (m.tier) return;
  const after = text.slice(m.end, m.end + 40);
  const before = text.slice(Math.max(0, m.start - 30), m.start);
  let tier = null, used = null, a;
  if ((a = /^\s*[(,:-]?\s*(?:pool\s*)?(?:with\s*)?(?:the\s*|a\s*)?(?:fee\s*tier\s*(?:of\s*)?|tier\s*)?(\d+(?:\.\d+)?)\s*(%|bps|bp\b)(?!\s*(?:price\s*impact|impact|slippage|of\b))/i.exec(after))) { tier = a[2] === "%" ? V3_TIERS[a[1]] : BPS_TIERS[a[1]]; used = [m.end, m.end + a[0].length]; }
  if (!tier && (a = /^\s*[(,:-]?\s*(?:fee\s*)?(?:tier\s*)?(100|500|3000|10000)\b(?![,.]\d)(?!\s*(?:USD|USDC|ETH|gas|units|DAI|USDT))/i.exec(after))) { tier = Number(a[1]); used = [m.end, m.end + a[0].length]; }
  if (!tier && (a = /(\d+(?:\.\d+)?)\s*(%|bps)\s*(?:fee\s*tier\s*|fee\s*)?(?:on\s*|of\s*)?(?:the\s*)?$/i.exec(before)) && !/(?:impact|slippage|tolerance|split|route|send|through|via)\s*[\d.]*\s*%?\s*(?:on|of)?\s*(?:the\s*)?$/i.test(before)) {
    tier = a[2] === "%" ? V3_TIERS[a[1]] : BPS_TIERS[a[1]];
    if (tier && /^\s*(?:through|via|to|on|into|in)\b/i.test(text.slice(m.start - (before.length - a.index) + a[0].length - 12, m.start))) tier = null;
    used = [m.start - (before.length - a.index), m.start];
  }
  if (tier) { m.tier = tier; m.name = `${m.name} ${tierLabel(tier)}`; m.tierSpan = used; }
}

// When a question names two or more chains, the same venue on two chains is two routes ("Uniswap V3 on Arbitrum").
const CHAIN_G = [...CHAINS.map(([re, name]) => [new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), name]), [/\b(?:ethereum(?:\s*mainnet)?|mainnet|L1)\b/gi, "Ethereum"]];
const CHAIN_BREAK = /;|\bor\b|\bwhile\b|\bwhereas\b|\bversus\b|\bvs\.?|\bcompared\b|\balternatively\b|\binstead\b|[.!?](?:\s|$)/i;
function qualifyChains(text, mentions) {
  const hits = [];
  for (const [re, name] of CHAIN_G) { re.lastIndex = 0; let m; while ((m = re.exec(text))) hits.push({ name, start: m.index, end: m.index + m[0].length }); }
  if (new Set(hits.map((h) => h.name)).size < 2) return;
  for (const m of mentions) {
    if (m.generic || m.bridge || m.label) continue;
    let best = null;
    for (const h of hits) {
      if (h.start < m.end && h.end > m.start) continue;
      const between = h.end <= m.start ? text.slice(h.end, m.start) : text.slice(m.end, h.start);
      if (CHAIN_BREAK.test(between) || between.length > 90) continue;
      const d = between.length + (h.end <= m.start ? 0 : 10);
      if (!best || d < best.d) best = { ...h, d };
    }
    if (best) { m.chain = best.name; m.key = `${m.key}@${best.name}`; m.name = `${m.name} on ${best.name}`; }
  }
}

// Section: the pair, the amount sold and the chain.
const AMT = "(\\d[\\d,]*(?:\\.\\d+)?\\s*(?:k|K|thousand|M|million)?)";
const TK = `(${TOKEN_SRC})`;
const SELL = "(?:sell|sells|selling|sold|swap|swaps|swapping|convert|converts|converting|trade|trades|trading|exchange|exchanging|route|routing|dump|dumping|liquidate|liquidating|execute|executes|executing|offload|offloading|unload|unloading)";
const PAIR_PATTERNS = [
  { re: new RegExp(`\\b${SELL}\\s+(?:exactly\\s+|all\\s+|the\\s+|an?\\s+|of\\s+|your\\s+|my\\s+|its\\s+|full\\s+|whole\\s+)*(?:${AMT}\\s*)?${TK}(?![A-Za-z0-9])(?:\\s*\\([^)]*\\))?\\s*(?:->|→|=>|to|into|for|in\\s+exchange\\s+for|against)\\s+(?:the\\s+|some\\s+)?${TK}(?![A-Za-z0-9])`, "gi"), amt: 1, a: 2, b: 3 },
  { re: new RegExp(`(?<![\\w.])${AMT}\\s*${TK}(?![A-Za-z0-9])(?:\\s+(?:sell\\s+|swap\\s+|market\\s+)?(?:order|trade|swap|position|sale))?\\s*(?:->|→|=>|\\bto\\b|\\binto\\b)\\s*(?:the\\s+)?${TK}(?![A-Za-z0-9])`, "gi"), amt: 1, a: 2, b: 3 },
  { re: new RegExp(`\\bbuy(?:ing|s)?\\s+(?:${AMT}\\s*)?${TK}(?![A-Za-z0-9])\\s+(?:with|using)\\s+(?:${AMT}\\s*)?${TK}(?![A-Za-z0-9])`, "gi"), amt: 3, a: 4, b: 2 },
  { re: new RegExp(`\\bhow\\s+much\\s+${TK}(?![A-Za-z0-9])[^.?\\n]{0,60}?\\b(?:for|from|with|selling|swapping|sell|swap|by\\s+selling)\\s+(?:exactly\\s+|all\\s+|the\\s+)?${AMT}\\s*${TK}(?![A-Za-z0-9])`, "gi"), amt: 2, a: 3, b: 1 },
  { re: new RegExp(`\\bhow\\s+much\\s+${TK}(?![A-Za-z0-9])\\s+(?:does\\s+|do\\s+|will\\s+|would\\s+)?${AMT}\\s*${TK}(?![A-Za-z0-9])\\s+(?:buy|buys|get|gets|return|returns|yield|yields|fetch)`, "gi"), amt: 2, a: 3, b: 1 },
  // "Curve returns 2,499.10 DAI for 2,500 USDC": the bought amount first, the sold amount after "for".
  { re: new RegExp(`\\b(?:returns?|returned|returning|gives?|gave|giving|quotes?|quoted|quoting|offers?|offered|yields?|yielded|pays?|paid|gets?|got|outputs?|delivers?|delivered|fetch(?:es|ed)?)\\s+(?:about\\s+|roughly\\s+|approximately\\s+|~\\s*)?${AMT}\\s*${TK}(?![A-Za-z0-9])\\s+(?:for|from)\\s+(?:selling\\s+|swapping\\s+|exactly\\s+)?${AMT}\\s*${TK}(?![A-Za-z0-9])`, "gi"), amt: 3, a: 4, b: 2 },
  { re: new RegExp(`(?<![A-Za-z0-9])${TK}\\s*(?:->|→|=>)\\s*${TK}(?![A-Za-z0-9])`, "gi"), a: 1, b: 2 },
  { re: new RegExp(`(?<![A-Za-z0-9])${TK}\\s+(?:to|into)\\s+${TK}(?![A-Za-z0-9])`, "gi"), a: 1, b: 2, weak: true },
];
const PATH_RE = new RegExp(`(?<![A-Za-z0-9])${TK}(?:\\s*(?:->|→|=>|➝|>|\\bto\\b|\\binto\\b)\\s*(?:${TOKEN_SRC})(?![A-Za-z0-9])){2,}`, "gi");

function parseAmt(s) { return s == null ? null : parseNumber(String(s).replace(/\s+/g, "")); }

export function detectPair(text) {
  const t = String(text || "");
  const pair = { tokenIn: null, tokenOut: null, amountIn: null, amountPos: null, path: null, explicit: false };
  PATH_RE.lastIndex = 0;
  let pm;
  while ((pm = PATH_RE.exec(t))) {
    const toks = [...pm[0].matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean);
    const fams = toks.map((x) => x.fam);
    if (toks.length >= 3 && new Set(fams).size === fams.length) { pair.path = toks; pair.pathPos = pm.index; break; }
  }
  // Every pair phrase in order of strength; a chain of phrases (ETH to WBTC, then WBTC to USDC) is a multi-hop path.
  const hits = [];
  PAIR_PATTERNS.forEach((p, pi) => {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(t))) {
      const a = tokenInfo(m[p.a]), b = tokenInfo(m[p.b]);
      if (!a || !b || a.fam === b.fam) continue;
      hits.push({ a, b, pi, pos: m.index, amt: p.amt && m[p.amt] ? parseAmt(m[p.amt]) : null, amtPos: p.amt && m[p.amt] ? m.index + m[0].indexOf(m[p.amt]) : null });
    }
  });
  hits.sort((x, y) => x.pi - y.pi || x.pos - y.pos);
  const first = hits[0];
  if (first) {
    pair.tokenIn = first.a; pair.tokenOut = first.b; pair.explicit = true;
    if (first.amt != null) { pair.amountIn = first.amt; pair.amountPos = first.amtPos; }
    if (!first.amt) { const withAmt = hits.find((h) => h.amt != null && h.a.fam === first.a.fam); if (withAmt) { pair.amountIn = withAmt.amt; pair.amountPos = withAmt.amtPos; } }
    const nextHop = hits.find((h) => h.a.fam === first.b.fam && h.b.fam !== first.a.fam && h.pos > first.pos);
    if (nextHop && !pair.path) { pair.path = [first.a, first.b, nextHop.b]; pair.pathPos = first.pos; }
  }
  if (pair.path && (!pair.tokenIn || (pair.tokenIn.fam === pair.path[0].fam && pair.tokenOut.fam !== pair.path[pair.path.length - 1].fam))) {
    pair.tokenIn = pair.path[0]; pair.tokenOut = pair.path[pair.path.length - 1]; pair.explicit = true;
  }
  // Amount sold when the pair phrase carried none: "sell 20 ETH", "a 250 ETH order", "for 1 WBTC".
  if (pair.amountIn == null) {
    const re = new RegExp(`(?:\\b(${SELL}|split|splits|splitting|sending|send|sends|bridge|bridges|bridging|move|moves|moving)\\s+(?:exactly\\s+|all\\s+|the\\s+|an?\\s+|of\\s+|full\\s+|whole\\s+)*|\\b(?:size\\s+of|order\\s+of|trade\\s+of|amount\\s+of|for|a|an|exactly)\\s+|\\(\\s*(?:about|approximately|approx\\.?|roughly|around|~|i\\.e\\.,?)\\s*)${AMT}\\s*${TK}(?![A-Za-z0-9])`, "gi");
    let m;
    while ((m = re.exec(t))) {
      const tok = tokenInfo(m[3]);
      if (!tok) continue;
      if (pair.tokenIn && tok.fam !== pair.tokenIn.fam) continue;
      if (!pair.tokenIn && !m[1] && STABLE.has(tok.fam)) continue;
      m = [m[0], m[2], m[3]];
      m.index = re.lastIndex - m[0].length;
      if (/\b(?:fee|gas|price|reserve|holds?)\b[^.]{0,12}$/i.test(t.slice(Math.max(0, m.index - 20), m.index)) && !/\bimpact\s*(?:for|on|of\s+selling)?\s*$/i.test(t.slice(Math.max(0, m.index - 20), m.index))) continue;
      // "sells 2 ETH per hour" or "2 ETH each" is a slice size, not the whole order.
      if (/^\s*(?:per|each|every|an?|a\s+single)\s+(?:hour|minute|min|day|block|slice|clip|tranche|chunk|interval|batch|leg|child\s*order|order|trade|fill)\b|^\s*each\b/i.test(t.slice(re.lastIndex, re.lastIndex + 24))) continue;
      const v = parseAmt(m[1]);
      if (!(v > 0)) continue;
      pair.amountIn = v; pair.amountPos = m.index + m[0].lastIndexOf(m[1], m[0].length - m[2].length);
      if (!pair.tokenIn) pair.tokenIn = tok;
      break;
    }
  }
  // "WBTC/USDC pool" with a known side sold.
  if (pair.tokenIn && !pair.tokenOut) {
    const pr = new RegExp(`(?<![A-Za-z0-9])${TK}\\s*[/-]\\s*${TK}(?![A-Za-z0-9])`, "gi");
    let m;
    while ((m = pr.exec(t))) {
      const a = tokenInfo(m[1]), b = tokenInfo(m[2]);
      if (!a || !b) continue;
      if (a.fam === pair.tokenIn.fam && b.fam !== a.fam) { pair.tokenOut = b; break; }
      if (b.fam === pair.tokenIn.fam && a.fam !== b.fam) { pair.tokenOut = a; break; }
    }
  }
  return pair;
}

// Section: numbers
const MONTH_SRC = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const YEAR_PRE = new RegExp(`(?:\\b${MONTH_SRC}\\.?[\\s/.-]*(?:\\d{1,2}(?:st|nd|rd|th)?[\\s,/.-]*)?|\\b(?:in|since|during|year|by|until|till|before|after|early|late|mid|end|start|end\\s+of|start\\s+of|beginning\\s+of|q[1-4]|h[12]|fy|cy|as\\s+of|as\\s+at|circa|calendar|fiscal|year-?end|ytd)\\s*-?\\s*|\\(\\s*(?:as\\s+of|in|year)\\s+)$`, "i");
const YEAR_POST = /^\s*(?:[-/]\s*\d|:\s|q[1-4]\b|h[12]\b|snapshot|data\b|prices?\b|quotes?\b|levels?\b|figures\b|numbers\b|market\b|rates?\b|fiscal\b|calendar\b|year\b|utc\b|gmt\b|,\s*(?:at\s+)?(?:\d{1,2}:\d\d|block|when|the|uniswap|curve|a\b|an\b|with|where|using|on|in))/i;
// A four digit year (1990 to 2099) next to a month or after "in", "as of", "since" and similar words.
function isYear(text, start, end, digits) {
  if (!/^(?:199\d|20\d\d)$/.test(digits)) return false;
  const u = unitAfter(text.slice(end, end + 40));
  if (u.unit && u.unit !== "skip") return false;
  const pre = text.slice(Math.max(0, start - 30), start);
  if (YEAR_PRE.test(pre)) return true;
  // A writer who puts commas in amounts ("2,499.10") does not write an amount as "2025".
  if (/\b\d{1,3},\d{3}\b/.test(text)) return true;
  if (YEAR_POST.test(text.slice(end, end + 30))) return true;
  return /^\s*[.,]?\s*$/.test(text.slice(end, end + 3)) && new RegExp(`\\b${MONTH_SRC}\\b`, "i").test(pre);
}
const DAY_MONTH_POST = new RegExp(`^(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_SRC}\\b`, "i");
const DAY_MONTH_PRE = new RegExp(`\\b${MONTH_SRC}\\.?\\s*$`, "i");
const DEADLINE_PRE = /\b(?:deadline|expir(?:y|es|ation|ing)|valid\s*(?:until|till|to|through)|timestamp|nonce|slot|unix(?:\s*time)?|epoch\s*time|block\s*time|signed\s*at|order\s*id|tx\s*id|chain\s*id)\s*(?:of|is|at|:|=|set\s*to|in|on|after|before)?\s*(?:unix\s*)?(?:time\s*)?$/i;
const NUM_RE = /(?<![\w.$])(\$\s?|US\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?(?:e[+-]?\d+)?)(\s?(?:k|K|thousand|M|MM|mm|mn|million|bn|billion)\b)?/g;
const SUFFIX = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

export function parseNumber(s) {
  const m = /^\s*\$?\s*([\d,]+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(k|thousand|m|mm|mn|million|bn|billion)?\s*$/i.exec(String(s));
  if (!m) return NaN;
  return Number(m[1].replace(/,/g, "")) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
}

function sentenceBounds(text) {
  const out = [];
  const re = /(?:\.(?=\s|$)|(?<![A-Z\d.])\.(?=[A-Z][a-z]{2}))(?<!\b(?:e\.g|i\.e|vs|approx|incl|excl|est|no|avg)\.)|[;\n!?]/g;
  let start = 0, m;
  while ((m = re.exec(text))) { out.push([start, m.index + 1]); start = m.index + 1; }
  out.push([start, text.length]);
  return out;
}

const PER_AFTER = new RegExp(`^\\s*(?:\\/|per\\s+(?:1\\s+|one\\s+|each\\s+|a\\s+|an\\s+)?|for\\s+(?:each|every|one|1)\\s+|each\\s+|a\\s+)(${TOKEN_SRC})(?![A-Za-z0-9])`, "i");
function unitAfter(after) {
  let m;
  if ((m = /^\s*(%|percent\b|per\s*cent\b)/i.exec(after))) return { unit: "pct", len: m[0].length };
  if ((m = /^\s*(bps|bp|basis\s*points?)\b/i.exec(after))) return { unit: "bps", len: m[0].length };
  if ((m = /^\s*gwei\b/i.exec(after))) return { unit: "gwei", len: m[0].length };
  if ((m = /^\s*lamports?\b/i.exec(after))) return { unit: "token", tok: tokenInfo("SOL"), scale: 1e-9, len: m[0].length };
  if ((m = /^\s*(?:USDC\s*)?(?:base|raw|atomic|smallest|integer)\s*units?\b|^\s*units?\s*of\s*USDC\b|^\s*micro-?USDC\b/i.exec(after))) return { unit: "raw", len: m[0].length };
  if ((m = /^\s*(?:USD(?![A-Za-z0-9])|US\s*dollars?\b|dollars?\b)/i.exec(after))) {
    const per = PER_AFTER.exec(after.slice(m[0].length));
    return { unit: "usd", len: m[0].length + (per ? per[0].length : 0), per: per ? tokenInfo(per[1]) : null };
  }
  const tk = new RegExp(`^\\s*(${TOKEN_SRC})(?![A-Za-z0-9])`, "i").exec(after);
  if (tk && tokenInfo(tk[1])) {
    const rest = after.slice(tk[0].length);
    const per = PER_AFTER.exec(rest);
    const perTok = per ? tokenInfo(per[1]) : null;
    return { unit: "token", tok: tokenInfo(tk[1]), per: perTok, len: tk[0].length + (perTok ? per[0].length : 0) };
  }
  if ((m = /^\s*(?:gas\s*units?|units?\s*of\s*gas|gas\b)/i.exec(after))) return { unit: "gasUnits", len: m[0].length };
  if ((m = /^\s*units?\b/i.exec(after))) return { unit: "units", len: m[0].length };
  if ((m = /^\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|blocks?|days?|ms|milliseconds?|confirmations?|x\b|times\b|hops?\b|legs?\b|venues?\b|routes?\b|pools?\b|transactions?\b|txs?\b|trades?\b|orders?\b|swaps?\b|decimals?\b|years?\b|months?\b|weeks?\b|intervals?\b|slices?\b|clips?\b|tranches?\b|chunks?\b|child\s*orders?\b|parts\b|batches\b|installments?\b|levels?\b|ticks?\b|steps?\b|fills\b|quotes\b|exchanges\b|dexes\b|aggregators\b|bridges\b|chains\b)/i.exec(after))) return { unit: "skip", len: m[0].length };
  if ((m = /^\s*wei\b/i.exec(after))) return { unit: "token", tok: tokenInfo("ETH"), scale: 1e-18, len: m[0].length };
  return { unit: "", len: 0 };
}

function extractNumbers(text, mentions) {
  const skip = mentions.flatMap((m) => (m.tierSpan ? [m.tierSpan] : []));
  const nums = [];
  NUM_RE.lastIndex = 0;
  let m;
  while ((m = NUM_RE.exec(text))) {
    const start = m.index, end = start + m[0].length;
    const digitStart = start + (m[1] ? m[1].length : 0);
    if (skip.some(([a, b]) => digitStart >= a && digitStart < b)) continue;
    if (mentions.some((x) => digitStart >= x.start && digitStart < x.end)) continue;
    const next = text.slice(end, end + 6);
    if (/^[A-Za-z]/.test(next) && !/^(?:%|k\b|m\b|gwei|bps|bp|wei|lamport)/i.test(next)) {
      const u0 = unitAfter(text.slice(end, end + 40));
      if (!u0.unit) continue;
    }
    if (/^[-/:]\d/.test(next) || /(?<![A-Za-z])\d[-/:]$/.test(text.slice(Math.max(0, start - 3), start))) continue;
    if (/^\s*[/:]\s*\d/.test(next) || /(?<![A-Za-z\d])\d+(?:\.\d+)?\s*[/:]\s*$/.test(text.slice(Math.max(0, start - 8), start))) continue;
    const pre = text.slice(Math.max(0, start - 60), start);
    if (/\bblock\s*(?:number|height)?\s*#?\s*$/i.test(pre) || /\bchain\s*id\s*$/i.test(pre) || (/^(?:19|20)\d\d$/.test(m[2]) && /\b(?:in|on|of|since|year|from|until|during)\s*$/i.test(pre))) continue;
    // Deadlines, expiry times, timestamps, nonces and slots are never amounts.
    if (DEADLINE_PRE.test(pre)) continue;
    // List markers "(1)", "2)" or "3." at the start of a line, and the day in "15 June" or "June 15".
    if (/^\d{1,2}$/.test(m[2]) && !m[1] && ((/\(\s*$/.test(text.slice(Math.max(0, start - 2), start)) && /^\s*\)/.test(next)) || (/(?:^|\n)[ \t]*(?:[-*]\s*)?$/.test(text.slice(Math.max(0, start - 6), start)) && /^[.)]\s/.test(next)))) continue;
    if (/^\d{1,2}$/.test(m[2]) && !m[1] && Number(m[2]) <= 31 && (DAY_MONTH_POST.test(text.slice(end, end + 16)) || DAY_MONTH_PRE.test(text.slice(Math.max(0, start - 12), start)))) continue;
    if (!m[1] && !m[3] && isYear(text, start, end, m[2])) continue;
    if (/(?:hop|leg|step|stage|tier)\s*$/i.test(pre) && /^\d$/.test(m[2])) continue;
    let value = parseNumber(m[0]);
    if (!Number.isFinite(value)) continue;
    const u = unitAfter(text.slice(end, end + 50));
    if (u.unit === "skip") continue;
    let unit = u.unit, tok = u.tok || null, per = u.per || null;
    const before6 = text.slice(Math.max(0, start - 7), start);
    const dollar = Boolean(m[1]) || /(?:^|[^A-Za-z])USD\s*$|US\$\s*$/.test(before6) || unit === "usd";
    if (dollar && unit !== "pct" && unit !== "raw" && unit !== "token") unit = "usd";
    if (!unit) {
      const tb = new RegExp(`(?<![A-Za-z0-9])(${TOKEN_SRC})\\s*$`, "i").exec(before6);
      if (tb && tokenInfo(tb[1]) && STABLE.has(tokenInfo(tb[1]).fam) && !/[=:]\s*$/.test(before6)) { unit = "token"; tok = tokenInfo(tb[1]); }
    }
    if (u.scale) value *= u.scale;
    if (unit === "bps") { value /= 100; unit = "pct"; }
    if (unit === "usd" && per == null) {
      const p2 = PER_AFTER.exec(text.slice(end, end + 30));
      if (p2) per = tokenInfo(p2[1]);
    }
    nums.push({ start, digitStart, end: end + u.len, value, unit, tok, per, dollar, raw: m[0].trim(), k: Boolean(m[3]), gasWord: u.unit === "gasUnits" && unit === "usd" });
  }
  return nums;
}

// Section: context words
const RX = {
  gas: /\bgas\b|network\s*(?:fee|cost)s?|execution\s*(?:cost|fee)s?|transaction\s*(?:fee|cost)s?|\btx\s*(?:fee|cost)s?|miner\s*fee|priority\s*fee|base\s*fee|compute\s*units?/i,
  fee: /\bfees?\b|commission|\bcharges?\b|\bspread\b|surcharge|take\s*rate|\bcut\b|\bfee-?\s*adjusted/i,
  reserve: /reserves?|liquidity|\bholds?\b|holding|contains?|\bdepth\b|\btvl\b|balances?|pool\s*(?:has|with|of)|\bdeep\b|\b[xy]\s*=\s*$/i,
  mev: /\bMEV\b|sandwich|front-?run|back-?run|extract(?:ion|ed)|adverse\s*selection/i,
  fail: /\bfail|revert|failure|unsuccessful|\bchance\b|probabilit|success\s*rate|\bwast(?:e|es|ed|ing)\b|lost\s*gas/i,
  min: /\b(?:min(?:imum)?\.?(?:\s*amount)?(?:\s*out(?:put)?)?(?:\s*received)?|guaranteed(?:\s*(?:min(?:imum)?|output|amount|out|floor|fill))?|at\s*least|amount_?out_?min(?:imum)?|worst[- ]case|floor|(?<!gas\s{0,3})limit)\s*(?:of|is|:|=|would\s*be|be|at)?\s*(?:about\s*)?\$?\s*$/i,
  outVerb: /(?:\b(?:quotes?|quoted|returns?|returning|returned|outputs?|out|receives?|receiving|received|gets?|getting|gives?|giving|yields?|yielding|offers?|offering|fills?|filling|filled|proceeds|delivers?|delivering|amount_?out|amountOut|buys?|for|nets?|netting|of|is|at)\s*(?:of|is|:|=|about|approximately|roughly|~|a\s*total\s*of|an?\s*(?:quote|output|amount)\s*of|back)?|[:=→]|->)\s*\$?\s*$/i,
  strongOut: /\b(?:quotes?|quoted|returns?|returning|returned|outputs?|out|receives?|receiving|received|gets?|getting|gives?|giving|yields?|yielding|offers?|offering|fills?|filling|filled|proceeds|delivers?|amount_?out|amountOut)\b/i,
  tolerance: /slippage\s*(?:tolerance|limit|setting|cap|protection|bound)|\btolerance\b|max(?:imum)?\s*slippage|slippage\s*(?:of|at|set|=)|allowed\s*slippage/i,
  impact: /price\s*impact|\bimpact\b|\bslippage\b(?!\s*(?:tolerance|limit|setting|cap|protection|bound))/i,
  each: /\b(?:both|each|all|every|either|any)\b(?!\s+\d)|\bper\s+(?:route|swap|venue|option|trade|path)\b|\bregardless\b|\bin\s+all\s+cases\b/i,
  noFee: /\b(?:no|zero|without)\s+(?:extra\s+|additional\s+|swap\s+|lp\s+|pool\s+|trading\s+)?fees?\b|\bfee-?free\b/i,
  feeIncl: /(?:including|includes|incl\.?|inclusive\s*of)\s*(?:an?\s*|the\s*)?[\d.]+\s*%\s*(?:[a-z]+\s*)?fees?|(?:after|net\s*of|including|includes|incl\.?|inclusive\s*of)\s*(?:all\s*|the\s*|its\s*)?(?:swap\s*|lp\s*|pool\s*|protocol\s*|trading\s*)?fees?\s*(?:already\s*)?(?:included|deducted|applied|taken)?|fees?\s*(?:are\s*|is\s*)?(?:already\s*)?(?:included|deducted|accounted|applied|taken|baked)|\bfee-?inclusive\b/i,
  feeExcl: /before\s*(?:the\s*|its\s*|any\s*)?(?:swap\s*|lp\s*|pool\s*)?fees?|(?:excluding|excl\.?)\s*(?:the\s*|an?\s*)?(?:[\d.]+\s*%\s*)?fees?|pre-?fee|gross\s*(?:of\s*fees)?|\bminus\s*(?:a|the)?\s*[\d.]+\s*%|\bless\s*(?:a|the)?\s*[\d.]+\s*%/i,
};
const FAIL_POST = /^\s*(?:USD\s*)?(?:of\s+gas\s+|in\s+gas\s+)?(?:is\s+|are\s+)?(?:lost|wasted|burned|burnt)?\s*(?:per|on|on\s+each|each|for\s+each|with\s+each|if\s+(?:it|the\s+\w+)|when\s+(?:it|the\s+\w+))\s+(?:failure|fails?|reverts?|failed)/i;
// Named fees: taker and maker fees on exchanges, withdrawal and deposit fees, bridge and relayer fees.
const FEE_TYPES = "(?:fixed|flat|aggregator|protocol|service|withdrawal|withdraw|deposit|bridge|bridging|relayer|relay|transfer|settlement|solver|integrator|platform|exchange|cex|taker|trading|off-?ramp|on-?ramp|conversion|lp|routing|partner|interface|frontend|processing|destination|source|messaging|swap|pool|venue|hop|network|gas\\s*and\\s*withdrawal)";
const FEE_POST = new RegExp(`^\\s*(?:USD\\s*)?(?:(?:in|of)\\s+)?(?:${FEE_TYPES}[\\s-]+){0,2}(?:fees?|commissions?|charges?)\\b(?!-?\\s*(?:free|inclusive|adjusted|included|deducted|already))`, "i");
const FEE_NOUN_POST = /^\s*(?:USD\s*|USDC\s*)?(?:(?:in|of|for|as)\s+(?:a\s+|the\s+)?)?(?:withdrawals?|deposit|bridging|bridge|transfer|relayer|settlement|off-?ramp)\b(?!\s*(?:time|takes|window|of\s+\d|\d))/i;
const FEE_PCT_POST = new RegExp(`^\\s*(?:${FEE_TYPES}[\\s-]*){0,2}(?:fees?|commission)\\b`, "i");
const FEE_PRE = /(?:fee|commission|charge)s?\s*(?:of|is|are|:|=|costs?|at|totals?|totaling|amounts?\s+to)?\s*(?:about\s*|only\s*|just\s*|roughly\s*|around\s*|~\s*)?(?:US)?\$?\s*$/i;
const FEE_NOT_PRE = /\b(?:after|net\s+of|including|incl\.?|inclusive\s+of|before|excluding|ex|minus|less|without|no|zero|pre)\s+(?:all\s+|the\s+|its\s+|any\s+)?(?:[a-z]+\s+)?(?:fees?|commissions?|charges?)\s*(?:of|is|:|=)?\s*(?:US)?\$?\s*$/i;
const BRIDGE_FOR_PRE = /\bbridg\w*\b(?:(?!\b(?:sell|sells|sold|selling|swap|swaps|swapping|trade|trades|returns?|gets?|gives?|receiv\w*|quotes?|yields?)\b)[^.;\d]){0,40}\bfor\s*(?:a\s+|about\s+|roughly\s+|~\s*)?(?:US)?\$?\s*$/i;
const BRIDGE_COST_PRE = /\b(?:bridg\w*|withdraw\w*|deposit\w*|transferr?\w*|relay\w*|moving)\b(?:(?!\bfree\b)[^.;\d]){0,40}\b(?:costs?|costing|charges?|charging|takes?|fees?)\s*(?:of|is|:|=|about|around|roughly|~)?\s*(?:US)?\$?\s*$/i;
const FEE_TYPE_RE = /\b(withdrawal|deposit|bridge|bridging|relayer|transfer|settlement|solver|taker|trading|conversion|exchange|protocol|aggregator|service|integrator|platform|routing|fixed|flat)\b/i;
// "Camelot at $1,640", "Kraken pays 6,552", "Coinbase: $3,401".
const AT_VENUE = /^\s*(?:'s\s+)?(?:(?:\w+\s+){0,3}?(?:at|@|for|pays?|paying|offers?|offering|quotes?|quoting|bids?|is|of|returns?|gives?)|[:=@-])\s*(?:about|around|approximately|roughly|~)?\s*(?:US)?\$?\s*$/i;
const LIMIT_PRE = /\b(?:limit(?:\s*(?:price|sell\s*price|level|order\s*price))?|minimum\s*acceptable(?:\s*(?:sell\s*)?(?:price|rate|output|amount|proceeds))?|lowest\s*acceptable(?:\s*(?:price|rate|output|amount))?|reserve\s*price|floor\s*price|price\s*floor|stop\s*price|trigger\s*price|at\s+or\s+above|no\s+(?:less|lower)\s+than|not\s+below)\s*(?:of|is|at|:|=|@|set\s*(?:at|to))?\s*(?:a\s+(?:limit\s+)?(?:price\s+)?(?:of\s+)?)?(?:about\s*)?(?:US)?\$?\s*$/i;
const LIMIT_POST = /^\s*(?:per\s+\w+\s+)?(?:limit|floor)\b(?!\s*orders?\s+(?:on|via|through|at))/i;
// "1,633.1 average", "1,640 USDC mid price", "3,401 each": a price per unit sold, not a total.
const UNIT_PRICE_POST = /^\s*(?:USDC|USDT|DAI|USD)?\s*(?:(?:on\s+)?average\b|avg\b|each\b|apiece\b|a\s+piece\b|per\s+unit\b|per\s+coin\b|(?:mid(?:-?\s*market)?|midpoint|spot|pool|reference|oracle|market|average|avg|execution|fill|clearing)\s*(?:price|rate)\b)/i;
const MID_POST = /^\s*(?:USDC|USDT|DAI|USD)?\s*(?:mid|midpoint|spot|pool|reference|oracle|market)/i;
const FEE_AFTER_OUT = /\b(?:returns?|returned|gives?|gave|quotes?|quoted|yields?|outputs?|receives?|gets?|nets?|delivers?|pays?|offers?)\s+(?:about\s+|~\s*)?(?:US)?\$?[\d,.]+\s*(?:k\s*)?(?:USDC|USDT|DAI|USD)?\s*(?:after|net\s+of|including|incl\.?)\s+(?:its|their|the|a|an)\s+(?:[\d.]+\s*%\s*)?(?:[a-z.]+\s+)?fee/i;
// "Selling ETH worth $5,000": the value of the whole position, not a price per unit.
const POSITION_PRE = new RegExp(`\\b(?:sell\\w*|swap\\w*|convert\\w*|trad\\w*|exchang\\w*|liquidat\\w*|dump\\w*)\\s+(?:my\\s+|your\\s+|all\\s+|the\\s+|our\\s+)?(?:${TOKEN_SRC})\\s+(?:position\\s+)?worth\\s*(?:about|around|roughly|~)?\\s*(?:US)?\\$?\\s*$`, "i");
// "If ETH is 1,633 USDC", "with ETH at 1,640 USDC": a price of the sold token, not a route output.
const PRICE_IS = new RegExp(`(?:^|[,.;:(]\\s*|\\b(?:if|when|with|assuming|assume|given|and|where)\\s+)(?:1\\s+|one\\s+)?(${TOKEN_SRC})\\s+(?:is|=|was|trades?\\s+at|is\\s+trading\\s+at|costs?|at|priced\\s+at|sits\\s+at|price\\s+is)\\s*(?:about|around|~)?\\s*$`, "i");
const BID_ASK_PRE = /\b(?:best\s+|top\s+)?(bid|ask)(?:s(?!\s*:))?(?:\s*(?:price|side|level|quote))?\s*(?:of|is|at|:|=|@)?\s*(?:about\s*|around\s*)?(?:US)?\$?\s*$/i;
const BID_ASK_POST = /^\s*(?:USDC|USDT|USD|DAI)?\s*(bid|ask)\b/i;
const PER_HEADER = new RegExp(`\\b(?:quotes?|prices?|rates?|outputs?)\\s+(?:are\\s+|is\\s+|given\\s+|quoted\\s+)?(?:per|for\\s+each|for\\s+one|for\\s+1)\\s+(?:1\\s+)?(${TOKEN_SRC})(?![A-Za-z0-9])|\\bper[- ](${TOKEN_SRC})\\s+(?:quotes?|prices?|rates?)`, "i");
const PRICE_STRONG = new RegExp(`(?:(?<![A-Za-z0-9])(${TOKEN_SRC})\\s*(?:\\/\\s*USD[CT]?|-USD)?\\s*(?:spot\\s*|market\\s*|oracle\\s*|reference\\s*|usd\\s*)?price\\s*(?:is|of|at|=|:|was|stands\\s*at|equals)?|price\\s*of\\s*(?:1\\s*|one\\s*)?(${TOKEN_SRC})\\s*(?:is|=|of|at|:)?|assum\\w*\\s*(?:an?\\s*)?(${TOKEN_SRC})\\s*(?:price\\s*)?(?:of|at|=|is)?|with\\s*(${TOKEN_SRC})\\s*(?:at|=|@|priced\\s*at|trading\\s*at))\\s*(?:about|around|approximately|roughly|~)?\\s*(?:US)?\\$?\\s*$`, "i");
const PRICE_WEAK = new RegExp(`(?<![A-Za-z0-9])(?:1\\s*|one\\s*)?(${TOKEN_SRC})\\s*(?:is\\s*|was\\s*)?(?:trading|trades|priced|valued|worth|costs?|sells?\\s*for|=|@|at|is|:|~|≈|,)?\\s*(?:at|of)?\\s*(?:about|around|approximately|roughly|~)?\\s*(?:US)?\\$?\\s*$`, "i");
function priceToken(pre, strongOnly) {
  const m = PRICE_STRONG.exec(pre) || (strongOnly ? null : PRICE_WEAK.exec(pre));
  if (!m) return null;
  const word = m.slice(1).find(Boolean);
  return tokenInfo(word);
}

function newRoute(key, name, extra = {}) {
  return { key, name, venueKey: null, tier: null, outs: [], rate: null, rateMid: false, gasUsd: null, gasNative: null, gasNativeFam: null, gasUnits: null, gasGwei: null, gasOut: null, feePct: null, fixedFeeUsd: null, fixedFeeOut: null, impactPct: null, mevPct: null, mevUsd: null, failPct: null, failCostUsd: null, reserves: {}, feeIncluded: null, legs: null, hops: null, firstPos: 1e9, ...extra };
}
const FIELDS = ["rate", "gasUsd", "gasNative", "gasUnits", "gasGwei", "gasOut", "feePct", "fixedFeeUsd", "fixedFeeOut", "impactPct", "mevPct", "mevUsd", "failPct", "failCostUsd"];
export const hasFigures = (r) => Boolean(r.outs.length || r.rate != null || Object.keys(r.reserves).length >= 2 || (r.legs && r.legs.length) || (r.hops && r.hops.length) || (r.ladder && r.ladder.length) || (r.slices && r.slices.values));

// Split legs written in one sentence: "60% to Uniswap V3 and 40% to Curve", "50/50 between Pool 1 and Pool 2",
// "7 ETH go through Uniswap V3 and 3 ETH go through SushiSwap", "50% Uniswap V3, 30% Curve and 20% Balancer".
const LEG_CONN = /^\s*(?:of\s+(?:the\s+)?(?:order|trade|input|amount|size|flow|volume|swap|sale|position|it|[A-Za-z]{2,6})\s+)?(?:\(\s*)?(?:is\s+|are\s+|goes\s+|go\s+|gets\s+|being\s+)?(?:routed\s+|sent\s+|executed\s+|filled\s+|sold\s+|swapped\s+|traded\s+|allocated\s+|placed\s+)?(?:to|through|via|on|into|in|at|using|across|from|with)?\s*(?:the\s+)?$/i;
const NOT_LEG = /^\s*(?:swap\s*|lp\s*|pool\s*|protocol\s*|trading\s*|aggregator\s*|venue\s*)?(?:fees?|price\s*impact|impact|slippage|tolerance|of\s*(?:price|the\s*(?:output|quote))|mev|chance|probability|loss|cost|spread|commission|discount|premium|better|worse|higher|lower|more|less|fail)/i;
function findSplits(text, sentences, mentions, nums, pair) {
  const A = pair.amountIn || 1;
  const splits = [];
  sentences.forEach(([sa, sb], si) => {
    const ms = mentions.filter((m) => m.start >= sa && m.start < sb);
    if (ms.length < 2) return;
    const sn = nums.filter((n) => n.start >= sa && n.start < sb);
    const sent = text.slice(sa, sb);
    const legs = [];
    for (const n of sn) {
      const isPct = n.unit === "pct";
      const isAmt = n.unit === "token" && pair.tokenIn && n.tok.fam === pair.tokenIn.fam && !n.per && n.start !== pair.amountPos && n.digitStart !== pair.amountPos;
      if (!isPct && !isAmt) continue;
      if (NOT_LEG.test(text.slice(n.end, n.end + 30))) continue;
      const next = ms.find((m) => m.start >= n.end);
      if (next && LEG_CONN.test(text.slice(n.end, next.start)) && next.start - n.end <= 45) { legs.push({ n, m: next, pct: isPct ? n.value : (n.value / A) * 100, amt: isAmt }); continue; }
      const prev = [...ms].reverse().find((m) => m.end <= n.start);
      if (isPct && prev && /^\s*(?:\(|:|-|gets|takes|receives|handles)\s*$/.test(text.slice(prev.end, n.start)) && /split|across|between|among|portion|share|allocat/i.test(sent)) legs.push({ n, m: prev, pct: n.value });
    }
    // Ratio form 60/40 or 50/30/20 followed by the venues.
    const rat = /\b(\d{1,2}(?:\.\d+)?)\s*[/:]\s*(\d{1,2}(?:\.\d+)?)(?:\s*[/:]\s*(\d{1,2}(?:\.\d+)?))?\b/.exec(sent);
    if (legs.length < 2 && rat && /split|between|across|among|divid/i.test(sent)) {
      const parts = [rat[1], rat[2], rat[3]].filter(Boolean).map(Number);
      const pos = sa + rat.index + rat[0].length;
      const after = ms.filter((m) => m.start >= pos);
      const seen = [];
      for (const m of after) if (!seen.some((x) => x.key === m.key)) seen.push(m);
      if (Math.abs(parts.reduce((a, b) => a + b, 0) - 100) < 1.5 && seen.length >= parts.length) {
        legs.length = 0;
        parts.forEach((p, i) => legs.push({ n: null, m: seen[i], pct: p, ratio: true }));
      }
    }
    // Venues listed first, then the shares in the same order: "across Uniswap V3 and Curve: 60% at 1,633.10 and 40% at 1,632.70".
    if (legs.length < 2) {
      const pcts = sn.filter((n) => n.unit === "pct" && !NOT_LEG.test(text.slice(n.end, n.end + 30)) && !/\b(?:fee|impact|slippage|tolerance|mev)\b[^,;]{0,12}$/i.test(text.slice(Math.max(sa, n.start - 25), n.start)));
      const vs = [];
      for (const m of ms) if (!m.bridge && !vs.some((x) => x.key === m.key)) vs.push(m);
      if (pcts.length >= 2 && vs.length === pcts.length && vs.every((m) => m.end <= pcts[0].start) && /split|across|between|among|divid|allocat/i.test(sent) && Math.abs(pcts.reduce((a, n) => a + n.value, 0) - 100) < 1.5) {
        legs.length = 0;
        pcts.forEach((n, i) => legs.push({ n, m: vs[i], pct: n.value, listed: true }));
      }
    }
    const rest = /\b(?:the\s+)?(?:rest|remainder|remaining(?:\s+\d+\s*%)?|balance)\s*(?:of\s+(?:the\s+)?\w+\s+)?(?:goes\s+|is\s+(?:routed|sent)\s+|via\s+|to\s+|through\s+|on\s+)?(?:to|through|via|on|into|in)?\s*(?:the\s+)?$/i;
    if (legs.length === 1) {
      for (const m of ms) if (m !== legs[0].m && rest.test(text.slice(Math.max(sa, m.start - 45), m.start))) { legs.push({ n: null, m, pct: 100 - legs[0].pct }); break; }
    }
    for (let i = legs.length - 1; i >= 0; i--) if (legs[i].pct >= 99.9 && legs.length > 2) legs.splice(i, 1);
    if (legs.length < 2) return;
    const sum = legs.reduce((a, l) => a + l.pct, 0);
    if (Math.abs(sum - 100) > 1.5) return;
    if (new Set(legs.map((l) => l.m.key + (l.m.tier || ""))).size !== legs.length) return;
    legs.sort((a, b) => (a.n ? a.n.start : a.m.start) - (b.n ? b.n.start : b.m.start));
    legs.forEach((l, i) => {
      if (l.listed) { l.start = l.n.start; l.end = i + 1 < legs.length ? legs[i + 1].n.start : sb; return; }
      l.start = Math.min(l.n ? l.n.start : l.m.start, l.m.start);
      l.end = i + 1 < legs.length ? Math.min(legs[i + 1].n ? legs[i + 1].n.start : legs[i + 1].m.start, legs[i + 1].m.start) : sb;
    });
    const legMentions = new Set(legs.map((l) => l.m));
    const legKeys = new Set(legs.map((l) => l.m.key));
    const label = ms.find((m) => m.label && !legMentions.has(m) && !legKeys.has(m.key) && /^(?:route|option|path|strategy|plan|candidate|quote)\b/i.test(m.labelName || m.name) && m.start < legs[0].start);
    splits.push({ si, legs, label, legMentions, start: legs[0].start, sa, sb });
  });
  return splits;
}

// Section: order book ladders. "bids: 1,640 x 2 ETH, 1,638 x 5 ETH", "2 ETH @ 3,400", "3,401 for 2 ETH",
// "1,641.20 (1.5 ETH)" or a Price | Size table. A ladder is walked level by level for the amount sold.
const LN = "(\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[kK](?![A-Za-z]))?)";
const LT = `(?:\\s*(${TOKEN_SRC})(?![A-Za-z0-9]))?`;
const LSTABLE = "(?:\\s*(?:USDC|USDT|USD|DAI)(?![A-Za-z0-9]))?";
const LADDER_X = new RegExp(`(?<![\\w.])(?:US)?\\$?\\s?${LN}${LT}\\s*(?:x|\\u00d7|\\*)\\s*(?:US)?\\$?\\s?${LN}${LT}`, "gi");
const LADDER_AT = new RegExp(`(?<![\\w.])${LN}\\s*(${TOKEN_SRC})(?![A-Za-z0-9])\\s*(?:bid\\s+|offered\\s+|resting\\s+|listed\\s+)?(?:@|at)\\s*(?:US)?\\$?\\s?${LN}${LSTABLE}`, "gi");
const LADDER_FOR = new RegExp(`(?<![\\w.])(?:US)?\\$?\\s?${LN}${LSTABLE}\\s*(?:for|\\(|:|-|\\u2013)\\s*${LN}\\s*(${TOKEN_SRC})(?![A-Za-z0-9])\\s*\\)?`, "gi");
const BOOK_WORD = /\b(?:bids?|asks?|order\s*book|book|depth|ladder|levels?|resting)\b/i;
const SIDE_WORD = /\b(bids?|bid\s*side|buy\s*orders?|buyers?|asks?|ask\s*side|sell\s*orders?|sellers?)\b/gi;
const LADDER_GAP = /^[\s,;|\u2022*-]*(?:(?:and|then|next|plus|followed\s+by)\b[\s,;|\u2022*-]*)?$/i;

function findLadders(text, sentences, pair) {
  const base = STABLE.has(pair.tokenIn.fam) ? pair.tokenOut : pair.tokenIn;
  const ref = (typicalUsd(base.fam) || 1);
  const isBase = (w) => { const t = w ? tokenInfo(w) : null; return Boolean(t && t.fam === base.fam); };
  const sentOf = (pos) => sentences.find(([a, b]) => pos >= a && pos < b) || [0, text.length];
  const levels = [];
  const add = (m, price, size, kind) => {
    const p = parseNumber(String(price).replace(/\s+/g, "")), s = parseNumber(String(size).replace(/\s+/g, ""));
    if (!(p > 0) || !(s > 0)) return;
    levels.push({ start: m.index, end: m.index + m[0].length, price: p, size: s, kind });
  };
  for (const m of text.matchAll(LADDER_X)) {
    const [, a, ta, b, tb] = m;
    if (ta && !tokenInfo(ta)) continue;
    if (tb && !tokenInfo(tb)) continue;
    if (isBase(tb) && !isBase(ta)) add(m, a, b, "x");
    else if (isBase(ta) && !isBase(tb)) add(m, b, a, "x");
    else if (!ta && !tb) {
      const va = parseNumber(a.replace(/\s+/g, "")), vb = parseNumber(b.replace(/\s+/g, ""));
      if (Math.abs(Math.log(va / ref)) <= Math.abs(Math.log(vb / ref))) add(m, a, b, "x"); else add(m, b, a, "x");
    }
  }
  for (const m of text.matchAll(LADDER_AT)) if (isBase(m[2])) add(m, m[3], m[1], "at");
  for (const m of text.matchAll(LADDER_FOR)) {
    if (!isBase(m[3])) continue;
    const [sa, sb] = sentOf(m.index);
    if (!BOOK_WORD.test(text.slice(sa, sb))) continue;
    add(m, m[1], m[2], "for");
  }
  levels.sort((a, b) => a.start - b.start || b.end - a.end);
  const clean = [];
  for (const l of levels) if (!clean.length || l.start >= clean[clean.length - 1].end) clean.push(l);
  const groups = [];
  for (const l of clean) {
    const g = groups[groups.length - 1];
    if (g && LADDER_GAP.test(text.slice(g[g.length - 1].end, l.start))) g.push(l);
    else groups.push([l]);
  }
  const out = [];
  for (const g of groups) {
    const start = g[0].start, end = g[g.length - 1].end;
    const [sa] = sentOf(start);
    const before = text.slice(Math.max(0, Math.min(sa, start - 80)), start);
    if (g.length < 2 && !BOOK_WORD.test(before + text.slice(start, end))) continue;
    let side = null;
    for (const s of before.matchAll(SIDE_WORD)) side = /^b/i.test(s[1]) ? "bid" : "ask";
    out.push({ start, end, levels: g.map((l) => ({ price: l.price, size: l.size })), side });
  }
  // A Price | Size table under a sentence about an order book.
  const lines = [];
  let pos = 0;
  for (const line of text.split("\n")) { lines.push({ line, start: pos, end: pos + line.length }); pos += line.length + 1; }
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i].line.replace(/^\s*\||\|\s*$/g, "").split(/\s*\|\s*|\t+/).map((c) => c.trim().toLowerCase());
    if (cells.length < 2) continue;
    const pi = cells.findIndex((c) => /price|rate|level/.test(c));
    const qi = cells.findIndex((c, k) => k !== pi && (/size|qty|quantity|amount|volume|depth/.test(c) || isBase(c.replace(/[()]/g, " ").trim().split(/\s+/).pop())));
    if (pi < 0 || qi < 0 || cells.some((c) => /venue|dex|exchange|route|pool|source|protocol/.test(c))) continue;
    const ls = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const row = lines[j].line.replace(/^\s*\||\|\s*$/g, "").split(/\s*\|\s*|\t+/).map((c) => c.trim());
      if (row.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) continue;
      if (row.length < 2) break;
      const p = parseNumber(row[pi].replace(/[$a-z ]/gi, "")), s = parseNumber(row[qi].replace(/[$a-z ]/gi, ""));
      if (!(p > 0) || !(s > 0)) break;
      ls.push({ price: p, size: s });
    }
    if (ls.length) {
      const before = text.slice(Math.max(0, lines[i].start - 120), lines[i].start);
      let side = null;
      for (const s of (before + lines[i].line).matchAll(SIDE_WORD)) side = /^b/i.test(s[1]) ? "bid" : "ask";
      out.push({ start: lines[i].start, end: lines[j - 1].end, levels: ls, side, table: true });
      i = j - 1;
    }
  }
  // Selling the base token walks the bids; buying it walks the asks. A ladder for the other side is dropped when
  // a ladder for the right side exists.
  const want = STABLE.has(pair.tokenIn.fam) && !STABLE.has(pair.tokenOut.fam) ? "ask" : "bid";
  const right = out.filter((l) => l.side === want || l.side == null);
  const keep = right.length ? right : out;
  for (const l of out) l.skip = !keep.includes(l);
  return out;
}

export function walkLadder(levels, amt, buying) {
  const lv = [...levels].sort((a, b) => (buying ? a.price - b.price : b.price - a.price));
  let left = amt, out = 0;
  const fills = [];
  for (const l of lv) {
    if (left <= 1e-12) break;
    if (!buying) { const q = Math.min(l.size, left); out += q * l.price; left -= q; fills.push({ q, price: l.price }); }
    else { const spend = Math.min(l.size * l.price, left); const q = spend / l.price; out += q; left -= spend; fills.push({ q, price: l.price }); }
  }
  return { out, fills, unfilled: left > 1e-9 ? left : 0 };
}

// Section: TWAP and other splits over time: "4 equal slices fill at 3,401, 3,399, 3,404 and 3,398 USDC per ETH".
const TWAP_RE = /\b(?:TWAP|VWAP|time-?weighted|slices?|clips?|tranches?|chunks?|child\s*orders?|equal\s*(?:parts|portions|orders|pieces|batches|installments)|batches|installments?|over\s+(?:the\s+next\s+)?\d+(?:\.\d+)?\s*(?:minutes?|mins?|hours?|hrs?|days?|blocks?)|every\s+\d+\s*(?:minutes?|mins?|hours?|hrs?|blocks?|seconds?)|per\s+hour|each\s+hour|hourly)\b/i;
const TWAP_STRONG = /\b(?:TWAP|VWAP|time-?weighted|slices?|clips?|tranches?|child\s*orders?|intervals?|installments?)\b/i;
const WORDNUM = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 };
const CONTRAST = /,?\s*\b(?:while|whereas|but|versus|vs\.?|compared\s+(?:with|to)|alternatively|instead|or)\b|;/gi;
export const PER_SLICE = /^\s*(?:USD\s*)?(?:of\s+gas\s+|in\s+gas\s+|gas\s+)?(?:per|for\s+each|on\s+each|each|a|every)\s+(?:of\s+(?:the\s+)?(?:\d+\s+|\w+\s+)?)?(?:slice|clip|tranche|chunk|child\s*order|order|trade|transaction|tx|swap|interval|fill|part|batch|execution|hour)(?:e?s)?\b/i;

function findTwap(text, sentences, nums, pair, consumed) {
  const tw = sentences.map(([a, b], i) => (TWAP_RE.test(text.slice(a, b)) ? i : -1)).filter((i) => i >= 0);
  if (!tw.length) return null;
  const A = pair.amountIn || 1;
  const OUT = pair.tokenOut ? pair.tokenOut.fam : "USDC", IN = pair.tokenIn ? pair.tokenIn.fam : "ETH";
  let best = null;
  for (const si of new Set(tw.flatMap((i) => [i, i + 1]))) {
    const [sa, sb] = sentences[si] || [];
    if (sa == null) continue;
    const sn = nums.filter((n) => n.start >= sa && n.start < sb && !consumed.has(n) && n.start !== pair.amountPos && n.digitStart !== pair.amountPos);
    let run = [];
    const flush = () => { if (run.length >= 2 && (!best || run.length > best.list.length)) best = { list: run, si }; run = []; };
    for (const n of sn) {
      const okUnit = (n.unit === "usd" || n.unit === "" || (n.unit === "token" && n.tok.fam === OUT)) && !RX.gas.test(text.slice(Math.max(sa, n.start - 25), n.start));
      if (!okUnit) { flush(); continue; }
      if (run.length && !/^\s*(?:USDC|USDT|DAI|USD)?\s*(?:,\s*(?:and\s+|then\s+)?|\s+and\s+|\s*;\s*|\s+then\s+|\s*\/\s*)\s*(?:US)?\$?\s*$/i.test(text.slice(run[run.length - 1].end, n.start))) flush();
      run.push(n);
    }
    flush();
  }
  const twText = tw.map((i) => text.slice(...sentences[i])).join(" ");
  // A TWAP described by one average price or a per-slice output still forms its own route.
  if (!best && !TWAP_STRONG.test(twText)) return null;
  let N = null, size = null, m;
  if ((m = new RegExp(`\\b(\\d+|${Object.keys(WORDNUM).join("|")})\\s+(?:equal\\s+|separate\\s+|smaller\\s+|hourly\\s+)?(?:slices?|clips?|tranches?|chunks?|child\\s*orders?|parts|portions|orders|pieces|batches|intervals?|installments?|trades|swaps|fills)\\b`, "i").exec(twText))) N = Number(m[1]) || WORDNUM[m[1].toLowerCase()];
  if ((m = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(?:${TOKEN_SRC})(?![A-Za-z0-9])\\s*(?:each|per\\s+(?:slice|clip|tranche|chunk|order|hour|interval|batch))|(?:slices?|clips?|tranches?|chunks?|orders?|batches)\\s+of\\s+(\\d+(?:\\.\\d+)?)\\s*(?:${TOKEN_SRC})(?![A-Za-z0-9])`, "i").exec(twText))) size = Number(m[1] || m[2]);
  if (N == null && (m = new RegExp(`\\b(\\d+|${Object.keys(WORDNUM).join("|")})\\s+(\\d+(?:\\.\\d+)?)\\s*(?:${TOKEN_SRC})(?![A-Za-z0-9])\\s*(?:slices?|clips?|tranches?|chunks?|child\\s*orders?|orders|pieces|batches|parts|trades|swaps)\\b`, "i").exec(twText))) { N = Number(m[1]) || WORDNUM[m[1].toLowerCase()]; size = Number(m[2]); }
  if (N == null && (m = /\bover\s+(\d+)\s*(?:hours?|hrs?)\b/i.exec(twText)) && /\b(?:per|each|every)\s+hour\b|\bhourly\b/i.test(twText)) N = Number(m[1]);
  if (N == null && size) N = Math.round(A / size);
  if (!best) return { list: [], si: tw[0], sentences: tw, kind: null, N: N || null, size, values: null };
  const list = best.list;
  const vals = list.map((n) => n.value);
  const last = list[list.length - 1];
  const perIn = (last.per && last.per.fam === IN) || (() => { const p = PER_AFTER.exec(text.slice(last.end, last.end + 20)); return Boolean(p && tokenInfo(p[1]) && tokenInfo(p[1]).fam === IN); })();
  const ref = (typicalUsd(IN) || 1) / (typicalUsd(OUT) || 1);
  const sum = vals.reduce((a, b) => a + b, 0), avg = sum / vals.length;
  const kind = perIn || Math.abs(Math.log(avg / ref)) < Math.abs(Math.log(sum / (A * ref))) ? "rates" : "totals";
  return { list, si: best.si, sentences: [...new Set([...tw, best.si])], kind, N: N || vals.length, size, values: vals };
}

// Read every number with its unit and its context words, then attach it to a route, a split leg, a hop or the question.
export function parseScenario(question) {
  const text = String(question || "");
  const pair = detectPair(text);
  const chain = detectChain(text);
  const mentions = findMentions(text);
  qualifyChains(text, mentions);
  const sentences = sentenceBounds(text);
  const nums = extractNumbers(text, mentions);
  const sentenceOf = (pos) => sentences.findIndex(([a, b]) => pos >= a && pos < b);
  // Infer the bought token from the units of the figures when the question names no pair.
  // Moving one token between chains ("Bridge 2,000 USDC from Arbitrum to Ethereum") compares bridges, not swaps.
  const famsNamed = new Set([...text.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean).map((t) => t.fam));
  let bridgeOnly = false;
  if (/\bbridg/i.test(text) && famsNamed.size === 1 && !/\b(?:sell|sells|selling|swap|swaps|swapping|convert\w*|trade|trades|trading)\b/i.test(text.replace(/bridge-and-swap/gi, ""))) {
    const tm = [...text.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean)[0];
    // The amount moved: the figure after "for", "bridge" or "send", otherwise the largest one.
    const cands = [...text.matchAll(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[kKM]\\b)?)\\s*${esc(tm.raw)}(?![A-Za-z0-9])`, "gi"))];
    const am = cands.find((c) => /\b(?:for|bridg\w*|mov\w*|send\w*|transfer\w*|of)\s*$/i.test(text.slice(Math.max(0, c.index - 14), c.index))) || cands.sort((x, y) => parseAmt(y[1]) - parseAmt(x[1]))[0];
    pair.tokenIn = tm; pair.tokenOut = tm; bridgeOnly = true;
    if (am) { pair.amountIn = parseAmt(am[1]); pair.amountPos = am.index; }
  }
  if (pair.amountIn == null) {
    const hm = new RegExp(`\\b(?:have|has|hold|holds|holding|own|owns|with\\s+a\\s+balance\\s+of)\\s+(?:about\\s+|exactly\\s+)?${AMT}\\s*${TK}(?![A-Za-z0-9])`, "i").exec(text);
    const ht = hm ? tokenInfo(hm[2]) : null;
    if (ht && (!pair.tokenIn || ht.fam === pair.tokenIn.fam) && !/\b(?:pool|reserves?|liquidity)\b[^.]{0,30}$/i.test(text.slice(Math.max(0, hm.index - 40), hm.index))) { pair.amountIn = parseAmt(hm[1]); pair.amountPos = hm.index + hm[0].indexOf(hm[1]); if (!pair.tokenIn) pair.tokenIn = ht; }
  }
  if (!pair.tokenIn) pair.tokenIn = tokenInfo("ETH");
  if (!pair.tokenOut) {
    const hm = new RegExp(`\\bhow\\s+much\\s+(${TOKEN_SRC})(?![A-Za-z0-9])|\\b(?:in|of)\\s+(${TOKEN_SRC})\\s+(?:received|out|output|base\\s+units)|\\b(${TOKEN_SRC})\\s+(?:received|is\\s+received|output|out)\\b`, "i").exec(text);
    const t = hm ? tokenInfo(hm[1] || hm[2] || hm[3]) : null;
    if (t && t.fam !== pair.tokenIn.fam) pair.tokenOut = t;
  }
  if (!pair.tokenOut) {
    const counts = new Map();
    for (const n of nums) if (n.unit === "token" && n.tok.fam !== pair.tokenIn.fam && !n.per) counts.set(n.tok.disp, (counts.get(n.tok.disp) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    // "Camelot 64812 and Sushi 64790 (USDT)" or "quotes in USDT": the unit named once for all figures.
    const named = top ? null : [...text.matchAll(new RegExp(`\\(\\s*(${TOKEN_SRC})\\s*\\)|\\bin\\s+(${TOKEN_SRC})(?![A-Za-z0-9])|\\b(${TOKEN_SRC})\\s+(?:amounts?|quotes?|outputs?|terms)\\b`, "gi"))].map((x) => tokenInfo(x[1] || x[2] || x[3])).find((t) => t && t.fam !== pair.tokenIn.fam);
    pair.tokenOut = top ? tokenInfo(top[0]) : named || tokenInfo("USDC");
  }
  const IN = pair.tokenIn.fam, OUT = pair.tokenOut.fam;
  const A = pair.amountIn || 1;
  const scn = { bridgeOnly, pair, chain, tokenIn: pair.tokenIn, tokenOut: pair.tokenOut, amountIn: A, prices: {}, gasGwei: null, tolerancePct: null, impactPct: null, defaults: {}, routes: new Map(), notes: [], mentions, noFee: false };

  // Equations "1 ETH = 3,400 USDC" or "1 WBTC = 64,800 USDC": the right side becomes a per-unit rate, the left side is consumed.
  const consumed = new Set();
  const ladders = findLadders(text, sentences, pair);
  for (const l of ladders) for (const n of nums) if (n.digitStart >= l.start && n.digitStart < l.end) consumed.add(n);
  for (let i = 0; i + 1 < nums.length; i++) {
    const a = nums[i], b = nums[i + 1];
    if (a.unit !== "token" || a.per) continue;
    const between = text.slice(a.end, b.start);
    if (!/^\s*(?:=|≈|~|:|is|equals|buys|gets|->|→)\s*$/i.test(between)) continue;
    if (b.unit === "usd" && !b.per) { if (a.value > 0) { b.per = a.tok; b.value /= a.value; b.eqPrice = true; } consumed.add(a); continue; }
    if (b.unit === "token" && !b.per && b.tok.fam !== a.tok.fam && a.value > 0) { b.per = a.tok; b.value /= a.value; b.eq = true; consumed.add(a); }
  }

  // Reserve pairs: "has 300 ETH and 750,000 USDC" or "1,000 ETH / 3,400,000 USDC" in a sentence about a pool.
  for (let i = 0; i + 1 < nums.length; i++) {
    const a = nums[i], b = nums[i + 1];
    if (a.unit !== "token" || b.unit !== "token" || a.per || b.per || a.tok.fam === b.tok.fam) continue;
    if (!/^\s*(?:and|&|\/|,|plus)\s*$/i.test(text.slice(a.end, b.start))) continue;
    const si = sentenceOf(a.start);
    const [sa, sb] = sentences[si] || [0, text.length];
    const sent = text.slice(sa, sb);
    if (!/\bpools?\b|reserves?|liquidity|\bholds?\b|\bAMM\b|constant[- ]product|x\s*\*\s*y/i.test(sent)) continue;
    if (/\b(?:sell|selling|swap|swapping|trade|trading)\s*$/i.test(text.slice(Math.max(sa, a.start - 20), a.start))) continue;
    a.reservePair = true; b.reservePair = true;
  }

  // Multi-hop: a path with intermediate tokens, or rates that involve a token outside the pair.
  const inter = new Set();
  if (pair.path) pair.path.slice(1, -1).forEach((t) => inter.add(t.fam));
  for (const n of nums) {
    if (n.unit !== "token" || !n.per) continue;
    for (const f of [n.tok.fam, n.per.fam]) if (f !== IN && f !== OUT && !(STABLE.has(f) && (STABLE.has(OUT) || STABLE.has(IN)) && !(pair.path && pair.path.some((t) => t.fam === f))) && (n.tok.fam === IN || n.tok.fam === OUT || n.per.fam === IN || n.per.fam === OUT || inter.size)) inter.add(f);
  }
  const via = new RegExp(`\\b(?:via|through|routing\\s+through|routed\\s+through|hop\\s+through|by\\s+way\\s+of)\\s+(?:a\\s+|the\\s+)?(${TOKEN_SRC})(?![A-Za-z0-9])(?!\\s*\\/)`, "gi");
  for (const m of text.matchAll(via)) { const t = tokenInfo(m[1]); if (t && t.fam !== IN && t.fam !== OUT) inter.add(t.fam); }
  const hopSent = new Set();
  if (inter.size) {
    sentences.forEach(([sa, sb], si) => {
      const s = text.slice(sa, sb);
      const toks = [...s.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean);
      if (toks.some((t) => inter.has(t.fam)) && !/\bdirect(?:ly)?\b/i.test(s.replace(/\bnot\s+directly\b/i, ""))) hopSent.add(si);
    });
  }
  // Token names as the question writes them (WBTC, not BTC), for paths and hop descriptions.
  const famDisp = new Map([[IN, pair.tokenIn.disp], [OUT, pair.tokenOut.disp]]);
  for (const x of text.matchAll(TOKEN_G)) { const t = tokenInfo(x[1]); if (t && !famDisp.has(t.fam)) famDisp.set(t.fam, t.disp); }
  scn.famDisp = famDisp;
  const hopRoute = inter.size ? newRoute(`hop:${[...inter].join(">")}`, null, { hops: [], path: pair.path ? pair.path.map((t) => t.fam) : [IN, ...inter, OUT], pathDisp: pair.path ? pair.path.map((t) => t.disp) : [IN, ...inter, OUT].map((f) => famDisp.get(f) || f), hopItems: [] }) : null;

  const splits = findSplits(text, sentences, mentions, nums, pair);
  const legOf = new Map();
  for (const sp of splits) {
    const key = sp.label ? sp.label.key : `split:${sp.si}`;
    sp.key = key;
    for (const l of sp.legs) { l.route = newRoute(`${key}:leg:${l.m.key}${l.m.tier ? ":" + l.m.tier : ""}`, l.m.name); legOf.set(l.m, { sp, l }); }
    if (sp.legs.some((l) => l.n)) sp.legs.forEach((l) => l.n && consumed.add(l.n));
  }
  const twap = findTwap(text, sentences, nums, pair, consumed);
  if (twap) twap.list.forEach((n) => consumed.add(n));
  // Clauses of the TWAP sentences that describe the TWAP (a clause after "while" or "or" describes another route).
  const twapSpans = [];
  if (twap) {
    for (const si of twap.sentences) {
      const [sa, sb] = sentences[si];
      const s = text.slice(sa, sb);
      const cuts = [0, ...[...s.matchAll(CONTRAST)].map((x) => x.index), s.length];
      for (let k = 0; k + 1 < cuts.length; k++) {
        const c = s.slice(cuts[k], cuts[k + 1]);
        const hasList = twap.list.some((n) => n.start >= sa + cuts[k] && n.start < sa + cuts[k + 1]);
        if (TWAP_RE.test(c) || hasList) twapSpans.push([sa + cuts[k], sa + cuts[k + 1]]);
      }
    }
  }
  const inTwap = (pos) => twapSpans.some(([a, b]) => pos >= a && pos < b);
  let twapKey = null;
  if (twap) {
    const lab = mentions.find((m) => m.label && inTwap(m.start));
    const noun = mentions.find((m) => m.twap && inTwap(m.start));
    twapKey = lab ? lab.key : noun ? noun.key : "twap";
  }

  // Owner of each mention: a single label in a sentence owns the venues named with it; hop sentences belong to the hop route.
  // With several labels in one sentence, a venue belongs to the label written before it ("route A via Uniswap").
  const ownKey = (m) => m.key + (m.tier ? `:${m.tier}` : "");
  const owner = new Map();
  sentences.forEach(([sa, sb], si) => {
    const ms = mentions.filter((m) => m.start >= sa && m.start < sb);
    const sp = splits.find((x) => x.si === si);
    const labels = ms.filter((m) => m.label && !(sp && sp.legMentions.has(m)));
    for (const m of ms) {
      if (hopRoute && hopSent.has(si) && !labels.length) { owner.set(m, hopRoute.key); continue; }
      if (sp && sp.legMentions.has(m)) { owner.set(m, sp.key); continue; }
      if (twapKey && inTwap(m.start)) { owner.set(m, twapKey); continue; }
      if (labels.length === 1 && m !== labels[0]) owner.set(m, labels[0].key);
      else if (labels.length > 1 && !m.label) { const lab = [...labels].reverse().find((l) => l.end <= m.start); owner.set(m, lab ? lab.key : ownKey(m)); }
      else owner.set(m, ownKey(m));
    }
  });
  // A bridge named in the same clause as a trading venue is part of that venue's route.
  const bridgeOf = new Map();
  const BREAK = /;|\bor\b|\bwhile\b|\bwhereas\b|\bversus\b|\bvs\.?|\bcompared\b|\balternatively\b|\binstead\b/i;
  for (const b of mentions) {
    if (!b.bridge || owner.get(b) !== ownKey(b)) continue;
    const si = sentenceOf(b.start);
    const same = mentions.filter((m) => m !== b && !m.bridge && !m.label && sentenceOf(m.start) === si);
    const after = same.find((m) => m.start >= b.end && !BREAK.test(text.slice(b.end, m.start)));
    const before = [...same].reverse().find((m) => m.end <= b.start && !BREAK.test(text.slice(m.end, b.start)));
    const v = after || before;
    if (!v) continue;
    owner.set(b, owner.get(v) || ownKey(v));
    const k = owner.get(v) || ownKey(v);
    const list = bridgeOf.get(k) || [];
    if (!list.includes(b.name)) list.push(b.name);
    bridgeOf.set(k, list);
  }
  const labelVenues = new Map();
  const routeFor = (mention) => {
    if (!mention) {
      if (!scn.routes.has("__implicit__")) scn.routes.set("__implicit__", newRoute("__implicit__", null));
      return scn.routes.get("__implicit__");
    }
    const key = owner.get(mention) || mention.key;
    if (hopRoute && key === hopRoute.key) { if (!scn.routes.has(key)) scn.routes.set(key, hopRoute); hopRoute.firstPos = Math.min(hopRoute.firstPos, mention.start); return hopRoute; }
    const sp = splits.find((x) => x.key === key);
    if (sp && !scn.routes.has(key)) scn.routes.set(key, newRoute(key, sp.label ? sp.label.name : null, { legs: sp.legs, firstPos: sp.start, split: sp }));
    if (!scn.routes.has(key)) {
      const src = mentions.find((m) => (m.key + (m.tier ? `:${m.tier}` : "")) === key || m.key === key) || mention;
      scn.routes.set(key, newRoute(key, src.name, { venueKey: src.venueKey || src.key, tier: src.tier || null, firstPos: src.start, label: Boolean(src.label) }));
    }
    const r = scn.routes.get(key);
    if (r.label && mention.key !== key && !mention.generic) { const vs = labelVenues.get(key) || []; if (!vs.includes(mention.name)) vs.push(mention.name); labelVenues.set(key, vs); }
    return r;
  };
  if (hopRoute) {
    const hs = sentences.map((b, i) => (hopSent.has(i) ? i : -1)).filter((i) => i >= 0);
    for (const si of hs) {
      const lab = mentions.find((m) => m.label && m.start >= sentences[si][0] && m.start < sentences[si][1]);
      const noun = mentions.find((m) => m.noun && m.start >= sentences[si][0] && m.start < sentences[si][1]);
      if (lab && !hopRoute.name) hopRoute.name = lab.name;
      if (lab && hopRoute.name === lab.name) for (const m of mentions) if (m.start >= sentences[si][0] && m.start < sentences[si][1]) owner.set(m, hopRoute.key);
      else if (noun && !hopRoute.name) hopRoute.name = noun.name;
      hopRoute.firstPos = Math.min(hopRoute.firstPos, sentences[si][0]);
    }
  }

  // The TWAP route with its fills, and one route per order book ladder (owned by the venue named with it).
  if (twap) {
    const lab = mentions.find((m) => m.key === twapKey && m.label);
    const venues = mentions.filter((m) => inTwap(m.start) && !m.label && !m.twap && !m.generic).map((m) => m.name);
    const name = lab ? lab.name : `the TWAP${venues.length ? ` on ${[...new Set(venues)].join(" and ")}` : ""}`;
    if (!scn.routes.has(twapKey)) scn.routes.set(twapKey, newRoute(twapKey, name, { firstPos: Math.min(sentences[twap.sentences[0]][0], ...mentions.filter((m) => m.key === twapKey).map((m) => m.start)), label: Boolean(lab) }));
    const r = scn.routes.get(twapKey);
    r.slices = { kind: twap.kind, n: twap.N || 1, values: twap.values, size: twap.size };
    if (lab && venues.length) labelVenues.set(twapKey, [...new Set(venues)]);
  }
  ladders.filter((l) => !l.skip).forEach((l, li) => {
    const si = sentenceOf(l.start);
    const cands = mentions.filter((m) => m.end <= l.start && sentenceOf(m.start) >= si - 1 && !m.bridge);
    const v = cands[cands.length - 1] || mentions.find((m) => m.start >= l.end && sentenceOf(m.start) === si && !m.bridge);
    const r = v ? routeFor(v) : (scn.routes.get(`book:${li}`) || (scn.routes.set(`book:${li}`, newRoute(`book:${li}`, "the order book", { firstPos: l.start })), scn.routes.get(`book:${li}`)));
    r.ladder = l.levels;
    r.ladderSide = l.side || (STABLE.has(IN) && !STABLE.has(OUT) ? "ask" : "bid");
    r.firstPos = Math.min(r.firstPos, l.start);
  });

  const respect = new Map();
  sentences.forEach(([sa, sb]) => {
    if (!/\brespectively\b/i.test(text.slice(sa, sb))) return;
    let ms = mentions.filter((m) => m.start >= sa && m.start < sb);
    // "With 0.6% and 0.26% taker fees respectively" after the venues were named in earlier sentences.
    const earlier = ms.length < 2;
    if (earlier) ms = mentions.filter((m) => m.end <= sa && !m.bridge);
    const order = [];
    for (const m of ms) if (!order.some((x) => (owner.get(x) || x.key) === (owner.get(m) || m.key))) order.push(m);
    if (order.length < 2) return;
    const after = nums.filter((n) => (earlier ? n.start >= sa : n.start > ms[ms.length - 1].end) && n.start < sb && n.start !== pair.amountPos && n.digitStart !== pair.amountPos);
    const groups = new Map();
    for (const n of after) { const g = n.unit + (n.tok ? n.tok.fam : ""); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(n); }
    for (const g of groups.values()) if (g.length === order.length) g.forEach((n, i) => respect.set(n, order[i]));
  });
  const LIST_SEP = /^\s*(?:USDC|USDT|DAI|USD)?\s*(?:,\s*(?:and\s+)?|\s+and\s+|\s*;\s*|\s*\/\s*)\s*(?:US)?\$?\s*$/i;
  const LIST_TO = /^\s*(?:USDC|USDT|DAI|USD)?\s*(?:respectively\s+)?(?:from|by|for|on|at|via|across|in)\s+(?:the\s+)?(?:(solvers?|venues?|routes?|options?|dex(?:es)?|exchanges?|aggregators?|quotes?|makers?|market\s*makers|pools?|desks?|bridges?|paths?|strategies|resolvers?|fillers?|bidders?)\s+)?/i;
  sentences.forEach(([sa, sb]) => {
    const sn = nums.filter((n) => n.start >= sa && n.start < sb && !consumed.has(n) && n.start !== pair.amountPos && n.digitStart !== pair.amountPos && (n.unit === "usd" || n.unit === "" || (n.unit === "token" && n.tok.fam === OUT)));
    let run = [];
    const flush = () => {
      if (run.length < 2) { run = []; return; }
      const last = run[run.length - 1];
      const m = LIST_TO.exec(text.slice(last.end, sb));
      if (m) {
        const ls = last.end + m[0].length;
        const venues = mentions.filter((x) => x.start >= ls && x.start < sb && !x.bridge);
        let targets = null;
        if (venues.length >= run.length && LIST_SEP.test(text.slice(venues[0].end, venues[1].start).replace(/^\s*(?:and|&)\s*$/i, ","))) targets = venues.slice(0, run.length);
        const lm = /^([A-Z0-9]{1,2}(?:\s*(?:,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)[A-Z0-9]{1,2})+)\b/.exec(text.slice(ls, sb));
        if (!targets && lm) {
          const names = lm[1].split(/\s*(?:,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)\s*/);
          if (names.length === run.length) {
            const w = m[1] ? m[1].replace(/(?:es|s)$/i, "").replace(/^dex$/i, "DEX") : "Route";
            const word = w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase();
            targets = names.map((nm, k) => ({ key: `label:${word} ${nm}`.toLowerCase(), name: `${word} ${nm}`, start: ls + k, end: ls + k + 1, label: true, generic: true }));
          }
        }
        if (targets) run.forEach((n, k) => respect.set(n, targets[k]));
      }
      run = [];
    };
    for (const n of sn) {
      if (run.length && !LIST_SEP.test(text.slice(run[run.length - 1].end, n.start))) flush();
      run.push(n);
    }
    flush();
  });
  sentences.forEach(([sa, sb]) => {
    const ms = mentions.filter((m) => m.start >= sa && m.start < sb && !m.bridge && !m.tierPool);
    if (ms.length < 2) return;
    const sn = nums.filter((n) => n.start >= sa && n.start < sb && !consumed.has(n) && n.start !== pair.amountPos && n.digitStart !== pair.amountPos);
    if (sn.some((n) => n.start > ms[0].start && n.start < ms[ms.length - 1].end)) return;
    const after = sn.filter((n) => n.start >= ms[ms.length - 1].end && (n.unit === "usd" || n.unit === "" || (n.unit === "token" && n.tok.fam === OUT)));
    if (after.length !== ms.length || after.some((n) => respect.has(n))) return;
    for (let k = 1; k < after.length; k++) if (!LIST_SEP.test(text.slice(after[k - 1].end, after[k].start))) return;
    if (!/^[\s:,(-]*(?:\b(?:first|then|respectively)\b[\s:,]*)*(?:(?:quote|quotes|return|returns|give|gives|offer|offers|pay|pays|yield|yields|are|were|of|at|is)\b[\s:,]*)*(?:US)?\$?\s*$/i.test(text.slice(ms[ms.length - 1].end, after[0].start))) return;
    after.forEach((n, k) => respect.set(n, ms[k]));
  });
  let carry = { sentence: -1, kind: null, unit: null };
  let lastMention = null;
  for (let i = 0; i < nums.length; i++) {
    const n = nums[i];
    if (consumed.has(n)) continue;
    if (n.start === pair.amountPos || n.digitStart === pair.amountPos) continue;
    const si = sentenceOf(n.start);
    const [sa, sb] = sentences[si] || [0, text.length];
    const prevM = mentions.filter((x) => x.end <= n.start).slice(-1)[0];
    const prevEnd = Math.max(sa, i > 0 ? nums[i - 1].end : 0, prevM ? prevM.end : 0);
    const pre = text.slice(Math.max(prevEnd, n.start - 50), n.start);
    const preWide = text.slice(Math.max(sa, n.start - 70), n.start);
    const nextM = mentions.find((x) => x.start >= n.end);
    const nextStart = Math.min(sb, i + 1 < nums.length ? nums[i + 1].start : text.length, nextM ? nextM.start : text.length);
    const post = text.slice(n.end, Math.min(nextStart, n.end + 40));
    const tail = pre.split(/\band\b|,|;|\bwhile\b|\bbut\b|\bwhereas\b|\bversus\b|\bvs\.?|\bthen\b/i).pop();
    const near = `${tail} ${post}`;
    const sentText = text.slice(sa, sb);
    const inHop = hopRoute && hopSent.has(si);
    const tok = n.tok, fam = tok ? tok.fam : null;
    const gasTail = n.gasWord || RX.gas.test(tail.slice(-32)) || /^\s*(?:USDC|USD|ETH|SOL|POL|MATIC)?\s*(?:(?:more|extra|additional|higher)\s+)?(?:in|of|for|worth\s*of)?\s*(?:(?:total|estimated|expected|combined|the|its|their)\s+)?(?:gas|network\s*fees?|priority\s*fees?)\b/i.test(post);
    const plusFee = i > 0 && /^(?:feePct|fixedFeeUsd|fixedFeeOut|feeToken|makerFeePct)$/.test(nums[i - 1].kind || "") && /^\s*(?:fee\s+)?(?:plus|\+|and\s+(?:a\s+)?(?:flat|fixed))\s*(?:a\s+)?(?:flat\s+|fixed\s+)?(?:US)?\$?\s*$/i.test(text.slice(nums[i - 1].end, n.start));
    const feeWord = plusFee || (n.unit !== "pct" && (/\b(?:withdrawals?|deposit|bridging|bridge|relayer|off-?ramp)\s*(?:fees?|costs?|charges?)\s*(?:of|is|are|:|=|at)?\s*(?:about\s*|a\s*)?(?:US)?\$?\s*$/i.test(tail) || /\bwithdrawals?\s*(?:of|is|:|=)?\s*(?:about\s*)?(?:US)?\$?\s*$/i.test(tail)) && !/\bfree\b/i.test(tail)) || ((FEE_PRE.test(pre) && !FEE_NOT_PRE.test(pre)) || FEE_POST.test(post) || (n.unit !== "pct" && FEE_NOUN_POST.test(post)) || BRIDGE_COST_PRE.test(pre) || (n.unit !== "pct" && BRIDGE_FOR_PRE.test(pre))) && !(i > 0 && nums[i - 1].unit === "pct" && /^\s*(?:\w+\s+)?(?:fees?|commission)\s*[:)=]?\s*(?:US)?\$?\s*$/i.test(text.slice(nums[i - 1].end, n.start)));
    const ftPost = /^\s*(?:USD\s*|USDC\s*|USDT\s*)?(?:in\s+|as\s+(?:an?\s+)?)?(withdrawal|deposit|bridge|bridging|relayer|transfer|settlement|solver|taker|trading|conversion|exchange|protocol|aggregator|service|integrator|platform|routing|fixed|flat)\b/i.exec(post);
    const ftTail = /\b(withdrawal|deposit|bridge|bridging|relayer|transfer|settlement|solver|taker|trading|conversion|exchange|protocol|aggregator|service|integrator|platform|routing|fixed|flat)\s*(?:fees?|commission|charge)?\s*(?:of|is|:|=|at)?\s*(?:about\s*|a\s*)?(?:US)?\$?\s*$/i.exec(tail);
    const feeType = ((ftPost || ftTail || [])[1] || "").toLowerCase() || null;
    const prevSame = prevM && sentenceOf(prevM.start) === si ? prevM : null;
    const atVenue = Boolean(prevSame) && AT_VENUE.test(text.slice(prevSame.end, n.start));
    const limitWord = LIMIT_PRE.test(pre) || LIMIT_POST.test(post);
    const minWord = RX.min.test(pre);
    const ba = BID_ASK_PRE.exec(tail) || BID_ASK_POST.exec(post);
    const priceLike = n.unit === "usd" || n.unit === "" || (n.unit === "token" && STABLE.has(fam) && (!n.per || n.per.fam === IN || n.per.fam === OUT));
    const sentHasM = mentions.some((x) => x.start >= sa && x.start < sb);

    let kind = null;
    if (n.reservePair) kind = "reserve";
    else if (n.unit === "gwei") kind = "gasPrice";
    else if (limitWord && n.unit !== "pct" && (priceLike || (n.unit === "token" && fam === OUT))) kind = "limit";
    else if (ba && priceLike && !gasTail && !feeWord) {
      // Selling the base token fills at the bid; buying it with a stablecoin fills at the ask.
      const buying = STABLE.has(IN) && !STABLE.has(OUT);
      const side = ba[1].toLowerCase();
      if (side === (buying ? "ask" : "bid")) { kind = "rate"; if (buying) n.value = 1 / n.value; }
      else kind = "skip";
    } else if (n.unit === "pct") {
      if (!sentHasM && /^\s*(?:[a-z]+\s+){0,2}fees?\s+(?:is\s+|are\s+|was\s+)?(?:already\s+)?(?:included|deducted|baked|accounted|reflected|priced|applied)\b/i.test(post)) kind = "pctOther";
      else if (/^\s*(?:bid[-\s/]*ask\s*)?spread\b/i.test(post) || /\bspread\s*(?:of|is|:|=|at)?\s*(?:about\s*)?$/i.test(tail)) kind = "spreadPct";
      else if (/^\s*maker(?:\s*fees?)?\b/i.test(post) || /\bmaker\s*(?:fees?\s*)?(?:of|is|:|=|at)?\s*$/i.test(tail)) kind = "makerFeePct";
      else if (FEE_PCT_POST.test(post)) kind = "feePct";
      else if (/^\s*(?:of\s*)?(?:price\s*)?impact\b/i.test(post)) kind = "impact";
      else if (/^\s*(?:max(?:imum)?\s*)?slippage\b(?!\s*impact)/i.test(post) && /\b(?:min(?:imum)?|guaranteed|at\s*least|worst[- ]case)\b(?:[^.;]|\.(?=\d))*\bat\s*(?:an?\s*)?$/i.test(preWide)) kind = "tolerance";
      else if (RX.tolerance.test(tail) || /^\s*(?:slippage\s*)?(?:tolerance|limit|cap)|^\s*max(?:imum)?\s*slippage/i.test(post)) kind = "tolerance";
      else if (RX.mev.test(near)) kind = "mevPct";
      else if (/success\s*rate/i.test(near)) { kind = "failPct"; n.value = 100 - n.value; }
      else if (RX.fail.test(near)) kind = "failPct";
      else if (RX.fee.test(tail) && !RX.gas.test(tail.slice(-15))) kind = /\bspread\b[^,;]*$/i.test(tail) && !/\bfee/i.test(tail) ? "spreadPct" : "feePct";
      else if (RX.impact.test(tail)) kind = "impact";
      else if (RX.impact.test(post)) kind = "impact";
      else if (RX.fee.test(post)) kind = "feePct";
      else if (/\bslippage\b/i.test(sentText) && !/\bfee/i.test(sentText)) kind = "tolerance";
      else if (/\bfee/i.test(sentText)) kind = "feePct";
      else kind = "pctOther";
    } else if (n.unit === "gasUnits" || (n.unit === "units" && (RX.gas.test(near) || RX.gas.test(sentText)))) kind = "gasUnits";
    else if (n.unit === "units") kind = null;
    else if (n.unit === "raw") kind = minWord ? "minOutRaw" : gasTail ? "gasOutRaw" : "outRaw";
    else if (n.unit === "usd" && POSITION_PRE.test(tail)) { if (pair.amountIn && pair.amountIn !== 1) scn.prices[IN] = n.value / pair.amountIn; kind = null; }
    else if (n.unit === "usd") {
      const pt = n.eqPrice ? n.per : priceToken(pre, false) || (n.per && !STABLE.has(n.per.fam) && /price|trad|worth|valued|=|\bat\b|\bis\b/i.test(tail) ? n.per : null);
      if (minWord) kind = "minOut";
      else if (UNIT_PRICE_POST.test(post) && !gasTail && !feeWord) { kind = "rate"; n.mid = MID_POST.test(post); }
      else if ((RX.fail.test(tail) && !RX.gas.test(tail.slice(-12).replace(/wastes?\s*$/i, ""))) || FAIL_POST.test(post)) kind = "failCostUsd";
      else if (gasTail) kind = "gasUsd";
      else if (RX.mev.test(tail) || /^\s*(?:(?:in|of|as|for)\s+)?(?:expected\s+|estimated\s+)?(?:mev|sandwich|front-?run)/i.test(post)) kind = "mevUsd";
      else if (RX.fail.test(tail)) kind = "failCostUsd";
      else if (feeWord) kind = "fixedFeeUsd";
      else if (pt && !(atVenue && n.per && n.per.fam === IN && STABLE.has(OUT))) { n.priceTok = pt; kind = "price"; }
      else if (RX.reserve.test(pre)) kind = null;
      else if (carry.sentence === si && carry.kind === "gasUsd" && !RX.strongOut.test(tail)) kind = "gasUsd";
      else if (STABLE.has(OUT) && (n.per ? n.per.fam === IN : true) && (RX.strongOut.test(tail) || /^\s*(?:USD\s*)?(?:on|via|through|at|from)\s/i.test(post) || n.per || atVenue)) kind = n.per ? "rate" : "out";
      else kind = null;
    } else if (n.unit === "token") {
      const per = n.per ? n.per.fam : null;
      const native = chain.native;
      if (per && per !== fam) {
        if (fam === OUT && per === IN) kind = "rate";
        else if (fam === IN && per === OUT) { kind = "rate"; n.value = 1 / n.value; }
        else if (hopRoute && (inter.has(fam) || inter.has(per))) kind = "hopRate";
        else if (STABLE.has(fam) && priceToken(pre, true)) { n.priceTok = n.per; kind = "price"; }
        else if (STABLE.has(fam) && STABLE.has(OUT) && per === IN) kind = ba && ba[1].toLowerCase() === "ask" ? "skip" : "rate";
        else kind = null;
      } else if (minWord) kind = fam === OUT || (STABLE.has(fam) && STABLE.has(OUT) && fam !== IN) ? "minOut" : null;
      else if (fam === OUT || (STABLE.has(fam) && STABLE.has(OUT) && fam !== IN)) {
        const pis = PRICE_IS.exec(pre);
        const pt = priceToken(pre, true) || (pis && tokenInfo(pis[1]) && tokenInfo(pis[1]).fam !== fam && !prevSame ? tokenInfo(pis[1]) : null);
        const postHead = /^\s*(?:(?:in|of|as|for)\s+)?(?:expected\s+|estimated\s+)?(?:mev|sandwich|front-?run)/i.test(post);
        if (gasTail && !(fam === IN)) kind = "gasOut";
        else if (UNIT_PRICE_POST.test(post) && !feeWord) { kind = "rate"; n.mid = MID_POST.test(post); }
        else if (RX.mev.test(tail) || postHead) kind = "mevOut";
        else if (RX.fail.test(tail)) kind = "failCostOut";
        else if (feeWord || /\b(?:fixed|flat)\s*$/i.test(pre)) kind = "fixedFeeOut";
        else if (/\b(?:price\s*impact|impact|slippage|loss|losses|costs?|spread|fees?|commission|charges?|penalty)\b[^,;\d]{0,15}$/i.test(tail) && !FEE_NOT_PRE.test(tail) || /^\s*(?:in|of)\s+(?:fees?|slippage|price\s*impact|impact|losses?|spread|costs?)\b/i.test(post)) kind = "fixedFeeOut";
        else if (pt && pt.fam !== OUT) { n.priceTok = pt; kind = "price"; }
        else if (RX.reserve.test(pre) || (carry.sentence === si && carry.kind === "reserve")) kind = "reserve";
        else if (/\b(?:price|rate)\s*(?:of|is|:|=)?\s*(?:about\s*)?$/i.test(pre) || /^\s*(?:each|apiece)\b/i.test(post)) { kind = "rate"; n.mid = /\b(?:mid|spot|pool|marginal|oracle|reference|market)\s*(?:price|rate)/i.test(preWide); }
        else {
          const ph = PER_HEADER.exec(sentText);
          const pt2 = ph ? tokenInfo(ph[1] || ph[2]) : null;
          kind = pt2 && pt2.fam === IN && A !== 1 ? "rate" : "out";
        }
      } else if (fam === IN) {
        if (gasTail && fam === native) kind = "gasNative";
        else if (feeWord) kind = "feeToken";
        else if (RX.reserve.test(pre) || (carry.sentence === si && carry.kind === "reserve")) kind = "reserve";
        else kind = null;
      } else if (fam === native && (gasTail || RX.gas.test(near))) kind = feeWord && !gasTail && !RX.gas.test(post.slice(0, 20)) ? "feeToken" : "gasNative";
      else if (fam === native && feeWord) kind = "feeToken";
      else if (hopRoute && inter.has(fam)) {
        if (RX.reserve.test(pre) || (carry.sentence === si && carry.kind === "reserve")) kind = "reserve";
        else kind = "hopOut";
      } else if (RX.reserve.test(pre) || (carry.sentence === si && carry.kind === "reserve")) kind = "reserve";
      else kind = null;
    } else if (!n.unit) {
      const pt = priceToken(pre, false);
      const perIn = (() => { const p = PER_AFTER.exec(post); const t = p ? tokenInfo(p[1]) : null; return Boolean(t && t.fam === IN); })();
      if (minWord) kind = "minOut";
      else if (gasTail || RX.gas.test(tail)) kind = n.value >= 1000 ? "gasUnits" : "gasUsd";
      else if (UNIT_PRICE_POST.test(post) && !feeWord) { kind = "rate"; n.mid = MID_POST.test(post); }
      else if (carry.sentence === si && carry.kind === "gasUnits" && n.value >= 1000) kind = "gasUnits";
      else if (pt && pt.fam !== OUT && n.value > 0 && !(atVenue && perIn)) { n.priceTok = pt; kind = STABLE.has(OUT) ? "price" : null; }
      else if (feeWord || /(?:fee|commission)s?\s*(?:of|is|:|=)\s*$/i.test(pre)) kind = "fixedFeeOut";
      else if (RX.reserve.test(pre)) kind = null;
      else if (perIn) kind = "rate";
      else if (Number.isInteger(n.value) && OUT === "USDC" && n.value / A > 2e5 && !/[.]/.test(n.raw)) kind = "outRaw";
      else if (RX.outVerb.test(tail) || /^\s*(?:on|via|through|at|from)\s/i.test(post) || /[:|]\s*$/.test(pre)) kind = "outBare";
      else kind = "outBare";
    }
    if (bridgeOnly && /^(?:out|outBare)$/.test(kind) && n.value < A * 0.5) kind = n.unit === "usd" ? "fixedFeeUsd" : "fixedFeeOut";
    if (!kind || kind === "skip") continue;
    n.kind = kind;
    n.feeType = feeType;
    carry = { sentence: si, kind: kind === "reserve" ? "reserve" : kind, unit: n.unit };

    if (kind === "gasPrice" && !mentions.some((x) => x.start >= sa && x.start < sb)) { scn.gasGwei = n.value; continue; }
    if (kind === "price") { if (n.priceTok) scn.prices[n.priceTok.fam] = n.value; continue; }
    if (kind === "tolerance") { scn.tolerancePct = n.value; continue; }
    if (kind === "pctOther") continue;
    // A limit price or a stated floor without a venue in its sentence is a constraint on every route.
    if (kind === "limit" || ((kind === "minOut" || kind === "minOutRaw") && !sentHasM)) {
      const per = Boolean(n.per) || Boolean(PER_AFTER.exec(post));
      scn.limit = { value: kind === "minOutRaw" ? n.value / 1e6 : n.value, per, raw: n.raw };
      continue;
    }

    // Route attachment: the mention right after the number when only a connector word separates them, otherwise the
    // last mention before it in the same sentence, then the next one in the sentence, then the last one seen.
    const between = nextM ? text.slice(n.end, nextM.start) : "";
    let target = respect.get(n) || null;
    if (!target && nextM && sentenceOf(nextM.start) === si && /^\s*(?:USDC|USD|dollars)?\s*(?:base\s*units\s*)?(?:for\s+(?:selling\s+)?[\d.,]+\s*[A-Za-z]{2,6}\s+)?(?:of\s*output\s*|output\s*|in\s*gas\s*|of\s*gas\s*|gas\s*)?(?:on|via|from|at|through|using|in|with|for|by)\s+(?:the\s+)?$/i.test(between)) target = nextM;
    if (!target) target = [...mentions].reverse().find((x) => x.end <= n.start && sentenceOf(x.start) === si) || null;
    if (!target && nextM && sentenceOf(nextM.start) === si) target = nextM;
    if (!target && inHop) target = { key: hopRoute.key, start: n.start, hop: true };
    if (!target && twapKey && inTwap(n.start)) target = { key: twapKey, start: n.start, name: null };
    const sentHasMention = mentions.some((x) => x.start >= sa && x.start < sb);
    if (!target && !sentHasMention && RX.each.test(sentText) && kind !== "out" && kind !== "outBare" && kind !== "rate") { setField(scn.defaults, kind, n); continue; }
    if (!target && kind === "gasPrice") { scn.gasGwei = n.value; continue; }
    if (!target && kind === "impact" && mentions.length !== 1) { scn.impactPct = n.value; continue; }
    if (!target) target = [...mentions].reverse().find((x) => x.end <= n.start) || lastMention || null;
    if (target && !target.hop) lastMention = target;
    const r = target && target.hop ? (scn.routes.has(hopRoute.key) || scn.routes.set(hopRoute.key, hopRoute), hopRoute) : routeFor(target);
    // A split leg takes the figures written inside its own span, unless they follow "each", "both" or "in total".
    let dest = r;
    if (r.legs && target && legOf.has(target)) {
      const { l } = legOf.get(target);
      const own = r.legs.find((x) => n.start >= x.start && n.start < x.end) || l;
      const marker = /\b(?:each|all|both|every|in\s+total|overall|combined|total)\b/i.test(text.slice(own.start, n.start).replace(/^[^,;]*$/, ""));
      dest = marker && !/^(?:out|outBare|outRaw)$/.test(kind) ? r : own.route;
    } else if (r.legs) {
      const own = r.legs.find((x) => n.start >= x.start && n.start < x.end);
      if (own && !/\b(?:each|all|both|every|in\s+total|overall|combined|total)\b/i.test(text.slice(own.start, n.start))) dest = own.route;
    }
    if (r === hopRoute && ["hopRate", "hopOut", "feePct", "impact"].includes(kind)) { hopRoute.hopItems.push({ kind, n, si }); continue; }
    if (r === hopRoute && (kind === "rate")) { hopRoute.hopItems.push({ kind: "hopRate", n, si }); continue; }
    if (kind === "hopRate" || kind === "hopOut") continue;
    // Costs written per slice of a TWAP ("$3 per clip") are paid once for every slice.
    let nv = n;
    if (dest.slices && /^(?:gasUsd|gasOut|gasNative|gasUnits|fixedFeeUsd|fixedFeeOut|feeToken)$/.test(kind) && (PER_SLICE.test(text.slice(n.end, n.end + 50)) || /\beach\s+(?:slice|clip|tranche|chunk|child\s*order|order|trade|fill)\b/i.test(tail))) nv = { ...n, value: n.value * dest.slices.n, perSlice: true };
    else if (dest.slices && !dest.slices.values && dest.slices.n > 1 && /^(?:out|outBare|outRaw)$/.test(kind) && (/\beach\b[^,;]*$|\bper\s+(?:slice|clip|tranche|chunk|child\s*order|order)\b[^,;]*$/i.test(tail) || PER_SLICE.test(post))) nv = { ...n, value: n.value * dest.slices.n, perSlice: true };
    // A second gas figure separated from the first by a quote or a venue is another transaction (a bridge, then a swap).
    if (/^(?:gasUsd|gasOut|gasOutRaw|gasNative|gasUnits)$/.test(kind) && dest.outs && dest._gasEnd != null && !nv.perSlice) {
      const sep = mentions.some((x) => x.start > dest._gasEnd && x.start < n.start) || nums.some((x) => x.start > dest._gasEnd && x.start < n.start && /^(?:out|outBare|outRaw|rate)$/.test(x.kind || ""));
      if (sep) { (dest.gasExtra = dest.gasExtra || []).push({ kind, v: kind === "gasOutRaw" ? nv.value / 1e6 : nv.value, fam: n.tok ? n.tok.fam : null }); dest._gasEnd = n.end; continue; }
    }
    if (/^(?:gasUsd|gasOut|gasOutRaw|gasNative|gasUnits)$/.test(kind) && dest.outs) dest._gasEnd = n.end;
    if (/^(?:rate|out|outBare)$/.test(kind) && /\bmid(?:-?\s*(?:price|market|point|rate))?\b|\bmidpoint\b/i.test(preWide)) dest.midQuoted = true;
    setField(dest, kind, nv);
  }

  for (const r of scn.routes.values()) {
    if (!r.legs) continue;
    const last = r.legs[r.legs.length - 1].route;
    const others = r.legs.slice(0, -1);
    if (last.outs.length === r.legs.length && others.every((l) => !l.route.outs.length && l.route.rate == null)) {
      const vs = [...last.outs];
      r.legs.forEach((l, i) => { l.route.outs = [{ ...vs[i], strong: true }]; });
    } else if (r.outs.length === r.legs.length && r.legs.every((l) => !hasFigures(l.route))) {
      r.legs.forEach((l, i) => { l.route.outs = [{ ...r.outs[i], strong: true }]; });
      r.outs = [];
    }
  }

  // Fee wording per route clause: the text from each mention of the route to the next mention.
  for (const r of scn.routes.values()) {
    const ms = mentions.filter((x) => (owner.get(x) || x.key) === r.key);
    for (const x of ms) {
      const nxt = mentions.find((y) => y.start > x.start && (owner.get(y) || y.key) !== r.key);
      const [, sb] = sentences[sentenceOf(x.start)] || [0, text.length];
      const clause = text.slice(x.start, Math.min(sb, nxt ? nxt.start : text.length));
      if (RX.feeIncl.test(clause) && !RX.feeExcl.test(clause)) r.feeIncluded = true;
      if (RX.feeExcl.test(clause)) r.feeIncluded = false;
      if (RX.noFee.test(clause) && r.feePct == null) r.noFee = true;
      if (FEE_AFTER_OUT.test(clause)) r.feeIncluded = true;
      const [sa0] = sentences[sentenceOf(x.start)] || [0];
      if (/\blimit\s*(?:order|sell)\b/i.test(text.slice(sa0, sb)) && mentions.filter((y) => !y.generic && sentenceOf(y.start) === sentenceOf(x.start)).length === 1) r.limitOrder = true;
    }
    if (r.legs) for (const l of r.legs) { const c = text.slice(l.start, l.end); if (RX.feeIncl.test(c)) l.route.feeIncluded = true; }
  }
  sentences.forEach(([sa, sb]) => { const s = text.slice(sa, sb); if (RX.noFee.test(s) && !mentions.some((x) => x.start >= sa && x.start < sb && RX.noFee.test(text.slice(x.start, sb)))) scn.noFee = true; });
  if (/\b(?:with\s+)?no\s+fees?\b/i.test(text) && !/\bno\s+(?:extra|additional)\s+fee/i.test(text) && /constant[- ]product|reserves?|holds/i.test(text)) scn.noFee = true;

  for (const sp of splits) if (!scn.routes.has(sp.key)) scn.routes.set(sp.key, newRoute(sp.key, sp.label ? sp.label.name : null, { legs: sp.legs, firstPos: sp.start, split: sp }));

  // A single gas price stated inside one route sentence while other routes have gas units is a global price.
  const gw = [...scn.routes.values()].filter((r) => r.gasGwei != null);
  if (scn.gasGwei == null && gw.length === 1 && [...scn.routes.values()].filter((r) => r.gasUnits != null).length > 1) { scn.gasGwei = gw[0].gasGwei; gw[0].gasGwei = null; }
  if (scn.defaults.gasGwei != null && scn.gasGwei == null) scn.gasGwei = scn.defaults.gasGwei;

  if (hopRoute && scn.routes.has(hopRoute.key)) buildHops(text, hopRoute, sentences, scn);
  for (const [key, vs] of labelVenues) { const r = scn.routes.get(key); if (r && !/\(/.test(r.name)) r.name = `${r.name} (${vs.join(", ")})`; }
  for (const [key, bs] of bridgeOf) { const r = scn.routes.get(key); if (r && !r.label && !bs.some((b) => r.name.includes(b))) r.name = `${r.name} (via ${bs.join(" and ")})`; }

  // A trade that starts on Ethereum mainnet and bridges to another chain is reported for Ethereum, without a chain name.
  if (chain.explicit && chain.name !== "Ethereum" && /\bbridg|cross-?chain/i.test(text) && /\b(?:ethereum|mainnet|L1)\b/i.test(text)) scn.chain = { name: "Ethereum", native: "ETH", explicit: false, cross: chain.name };

  // The sentences that ask the question: those ending in "?" or starting with an instruction.
  const asks = sentences.map(([a, b]) => text.slice(a, b)).filter((s) => /\?\s*$/.test(s) || /^\s*(?:what|which|how|find|determine|compute|calculate|give|report|state|tell|show|identify|choose|pick|select|rank|where|is|should)\b/i.test(s));
  const askText = (asks.length ? asks.join(" ") : text).toLowerCase();
  scn.askText = askText;
  const MIN_ASK = /guaranteed\s*(?:minimum|min|amount|output|floor)|minimum\s*(?:amount|output|received|out|receive|guaranteed|\w{3,5}\s*received)|min(?:imum)?\s*received|min(?:imum)?\s*out\b|amountoutminimum|amount\s*out\s*min|at\s*least\s*how\s*much|worst[- ]case|lowest\s*(?:guaranteed|amount|possible)/i;
  scn.asksMin = MIN_ASK.test(askText);
  // Rank by the guaranteed amount when the question picks a route by it, not when it asks the minimum of the best route.
  const MIN_WORD = /guaranteed|worst[- ]case|minimum\s*(?:received|output|amount|out)|min(?:imum)?\s*out\b/i;
  scn.rankByMin = /(?:highest|best|largest|greatest|biggest|maximum|max|most|better|higher)\s+(?:guaranteed\s+)?(?:minimum|min\b|worst[- ]case|floor)|(?:highest|best|largest|greatest|most|higher|bigger|larger)\s+guaranteed/i.test(askText)
    || (MIN_WORD.test(askText) && /\b(?:which|pick|choose|select|prefer|rank)\b/i.test(askText) && /\b(?:care\s+about|based\s+on|by|prioriti[sz]\w*|maximi[sz]\w*|optimi[sz]\w*\s+for|judged\s+by|in\s+terms\s+of|focus\w*\s+on|only\s+(?:the\s+)?)\s+(?:the\s+)?(?:guaranteed|worst[- ]case|minimum)/i.test(askText));

  const q = text.toLowerCase();
  scn.wantsNet = /\bnets?\b|\bnetting\b|after\s*(?:all\s*)?(?:gas|fees?|costs?|execution|mev|risk)|including\s*(?:gas|fees?|costs?)|minus\s*gas|less\s*gas|net\s*of|effective\s*(?:output|amount|proceeds|price)|gas-?\s*adjusted|fee-?\s*adjusted|accounting\s*for\s*(?:gas|fees?|costs?)|take-?\s*home|end\s*up\s*with|actually\s*(?:receive|get|end)|expected\s*net|\b(?:deduct|deducting|subtract|subtracting|after\s+paying|after\s+subtracting|after\s+deducting)\s+(?:a\s+|the\s+|all\s+)?(?:gas|fees?|costs?|network)/i.test(q);
  scn.wantsMin = /minimum\s*(?:amount|output|received|out|receive|usdc|usdt|dai|\w{3,5}\s*received)|min(?:imum)?\s*received|amountoutminimum|amount\s*out\s*min|at\s*least\s*how\s*much|worst[- ]case|guaranteed\s*(?:output|minimum)|lowest\s*acceptable/i.test(asks.length ? askText : q) && scn.tolerancePct != null;
  // "How much is received" asks for the token amount delivered; gas paid on top is then stated next to it.
  scn.asksReceived = /\b(?:receiv\w*|get|gets|getting|deliver\w*)\b/i.test(q);
  scn.wantsBase = /base\s*units|raw\s*(?:units|amount)|atomic\s*units|smallest\s*units?|6\s*decimals|in\s*wei\b/i.test(q);
  scn.mentionsGas = /\bgas\b|after\s*(?:all\s*)?(?:fees?|costs?)|\bnet\b|execution\s*cost/i.test(q);
  scn.reverse = STABLE.has(IN) && OUT === "ETH";
  scn.otherAsset = IN !== "ETH" ? pair.tokenIn.disp : OUT !== "USDC" ? pair.tokenOut.disp : null;
  scn.otherChain = scn.chain.explicit && scn.chain.name !== "Ethereum" ? scn.chain.name : null;
  // Numbers tied to a route: figures in a sentence that names a venue or a route, other than the amount sold.
  const ROUTE_WORDS = /\b(?:routes?|venues?|pools?|dex(?:es)?|exchanges?|quotes?|quoted|returns?|gives?|offers?|bids?|outputs?|fills?|pays?|receives?)\b/i;
  scn.routeNumbers = nums.filter((n) => n.start !== pair.amountPos && n.digitStart !== pair.amountPos && /^(?:usd|token|raw|)$/.test(n.unit) && n.kind !== "price" && (mentions.some((x) => sentenceOf(x.start) === sentenceOf(n.start)) || ROUTE_WORDS.test(text.slice(...(sentences[sentenceOf(n.start)] || [0, 0]))))).length + ladders.length + (twap ? 1 : 0);
  if (bridgeOnly) {
    scn.chain = { ...scn.chain, explicit: false };
    for (const m of mentions) if (m.bridge && !scn.routes.has(owner.get(m) || ownKey(m))) routeFor(m);
    for (const r of scn.routes.values()) if (!hasFigures(r)) r.rate = 1;
  }
  scn._nums = nums; scn._sentences = sentences; scn._text = text; scn._consumed = consumed;
  scn.routes = [...scn.routes.values()].sort((a, b) => a.firstPos - b.firstPos);
  for (const r of scn.routes) {
    if (!r.name) r.name = Object.keys(r.reserves).length ? "the pool" : r.hops ? `the ${r.pathDisp.join(" → ")} route` : r.legs ? "the split route" : "the quoted route";
    if (r.hops && !r.name.includes("→")) r.name = `${r.name} (${r.pathDisp.join(" → ")})`;
    if (r.legs && !/%/.test(r.name)) r.name = `${r.name} (${r.legs.map((l) => `${fmtNum(l.pct)}% ${l.m.name}`).join(", ")})`;
  }
  return scn;
}

function setField(r, kind, n) {
  const v = n.value;
  if (kind === "out" || kind === "outBare") {
    if (n.unit === "usd" || n.unit === "token" || !n.unit) r.outs.push({ v, strong: kind === "out" && n.unit === "token", bare: kind === "outBare", pos: n.start });
  } else if (kind === "outRaw") r.outs.push({ v: v / 1e6, strong: true, raw: true, pos: n.start });
  else if (kind === "rate") { r.rate = v; if (n.mid) { r.rateMid = true; r.midQuoted = true; } }
  else if (kind === "gasUsd") r.gasUsd = v;
  else if (kind === "gasOut" || kind === "gasOutRaw") r.gasOut = kind === "gasOutRaw" ? v / 1e6 : v;
  else if (kind === "gasNative") { r.gasNative = v; r.gasNativeFam = n.tok ? n.tok.fam : null; }
  else if (kind === "gasUnits") r.gasUnits = v;
  else if (kind === "gasPrice") r.gasGwei = v;
  else if (kind === "feePct") {
    // A second percentage fee on the same route (a bridge fee next to a taker fee) is charged on top of the first.
    if (r.feePct == null || !r.outs) { r.feePct = v; r.feeType = n.feeType || null; }
    else (r.extraFees = r.extraFees || []).push({ pct: v, type: n.feeType || null });
  }
  else if (kind === "makerFeePct") r.makerFeePct = v;
  else if (kind === "spreadPct") r.spreadPct = v;
  else if (kind === "fixedFeeUsd") { r.fixedFeeUsd = (r.outs && r.fixedFeeUsd != null ? r.fixedFeeUsd : 0) + v; if (r.outs) (r.feeItems = r.feeItems || []).push({ v, unit: "usd", type: n.feeType || null }); }
  else if (kind === "fixedFeeOut") { r.fixedFeeOut = (r.outs && r.fixedFeeOut != null ? r.fixedFeeOut : 0) + v; if (r.outs) (r.feeItems = r.feeItems || []).push({ v, unit: "out", type: n.feeType || null }); }
  else if (kind === "feeToken") { if (r.outs) (r.feeTokens = r.feeTokens || []).push({ v, fam: n.tok ? n.tok.fam : null, type: n.feeType || null }); else { r.feeTokenV = v; r.feeTokenFam = n.tok ? n.tok.fam : null; } }
  else if (kind === "minOut") r.minOut = v;
  else if (kind === "minOutRaw") r.minOut = v / 1e6;
  else if (kind === "impact") r.impactPct = v;
  else if (kind === "mevPct") r.mevPct = v;
  else if (kind === "mevUsd") r.mevUsd = v;
  else if (kind === "mevOut") r.mevUsd = v;
  else if (kind === "failPct") r.failPct = v;
  else if (kind === "failCostUsd" || kind === "failCostOut") r.failCostUsd = v;
  else if (kind === "reserve") { if (r.reserves && n.tok) r.reserves[n.tok.fam] = v; }
}

// Hops of a multi-hop route in path order, with per-hop rates, outputs and fees.
function buildHops(text, r, sentences, scn) {
  const path = r.path;
  r.hops = path.slice(0, -1).map((from, i) => ({ from, to: path[i + 1], rate: null, out: null, feePct: null, impactPct: null }));
  const hopOf = (from, to) => r.hops.find((h) => h.from === from && h.to === to);
  const anchors = [];
  for (const it of r.hopItems) {
    const n = it.n;
    if (it.kind === "hopRate") {
      const to = n.tok.fam, from = n.per.fam;
      let h = hopOf(from, to), v = n.value;
      if (!h && (h = hopOf(to, from))) v = 1 / v;
      if (h) { h.rate = v; anchors.push({ pos: n.start, h, si: it.si }); }
    } else if (it.kind === "hopOut") {
      const h = r.hops.find((x) => x.to === n.tok.fam);
      if (h) { h.out = n.value; anchors.push({ pos: n.start, h, si: it.si }); }
    }
  }
  // Hop phrases "ETH to WBTC" or "WBTC -> USDC" also anchor the fees written next to them.
  const ph = new RegExp(`(?<![A-Za-z0-9])(${TOKEN_SRC})\\s*(?:->|→|=>|to|into)\\s*(?:that\\s+|the\\s+)?(${TOKEN_SRC})(?![A-Za-z0-9])`, "gi");
  for (const m of text.matchAll(ph)) {
    const a = tokenInfo(m[1]), b = tokenInfo(m[2]);
    const h = a && b ? hopOf(a.fam, b.fam) : null;
    if (h) anchors.push({ pos: m.index, h, si: sentences.findIndex(([x, y]) => m.index >= x && m.index < y) });
  }
  const hopFees = r.hopItems.filter((x) => x.kind === "feePct" || x.kind === "impact");
  const sameClause = (p, q) => !/,|;|\bthen\b|\band\b/i.test(text.slice(Math.min(p, q), Math.max(p, q)));
  for (const it of hopFees) {
    const n = it.n, field = it.kind === "feePct" ? "feePct" : "impactPct";
    const ctx = text.slice(Math.max(0, n.start - 40), n.end + 30);
    if (/\b(?:each|every|both|per)\s+hops?\b|\bon\s+(?:each|both)\b/i.test(ctx)) { r.hops.forEach((h) => (h[field] = n.value)); continue; }
    const same = anchors.filter((a) => a.si === it.si && sameClause(a.pos, n.start));
    const prev = anchors.filter((a) => a.si === it.si && a.pos < n.start).sort((a, b) => b.pos - a.pos)[0];
    const nxt = anchors.filter((a) => a.si === it.si && a.pos > n.start).sort((a, b) => a.pos - b.pos)[0];
    const pick = (same.sort((a, b) => Math.abs(a.pos - n.start) - Math.abs(b.pos - n.start))[0]) || prev || nxt;
    if (pick) pick.h[field] = n.value;
    else r[field] = n.value;
  }
}

// Last resort for figures in a shape the rules above did not read: the first plausible amount of the bought token
// written after each venue, up to the next venue or the end of the sentence.
export function looseRoutes(scn) {
  const text = scn._text || "", nums = scn._nums || [], sentences = scn._sentences || [];
  const A = scn.amountIn || 1, IN = scn.tokenIn.fam, OUT = scn.tokenOut.fam;
  const ref = (scn.prices[IN] && STABLE.has(OUT) ? scn.prices[IN] : (typicalUsd(IN) || 1) / (typicalUsd(OUT) || 1));
  const ms = scn.mentions.filter((m) => !m.bridge);
  const routes = new Map();
  ms.forEach((m, i) => {
    const [, sb] = sentences.find(([a, b]) => m.start >= a && m.start < b) || [0, text.length];
    const end = Math.min(sb, i + 1 < ms.length ? ms[i + 1].start : text.length);
    const n = nums.find((x) => x.start >= m.end && x.start < end && !(scn._consumed && scn._consumed.has(x)) && x.start !== scn.pair.amountPos && x.digitStart !== scn.pair.amountPos
      && (x.unit === "usd" || x.unit === "" || (x.unit === "token" && x.tok.fam === OUT && (!x.per || x.per.fam === IN)))
      && !/\b(?:gas|fees?|commission|costs?|spread|impact|slippage|min(?:imum)?|limit|deadline)\b[^,;\d]{0,12}$/i.test(text.slice(Math.max(m.end, x.start - 25), x.start)));
    if (!n) return;
    const u = n.value / ref, t = n.value / (A * ref);
    if (!((u > 0.2 && u < 5) || (t > 0.2 && t < 5))) return;
    const key = m.key + (m.tier ? `:${m.tier}` : "");
    if (routes.has(key)) return;
    const r = newRoute(`loose:${key}`, m.name, { venueKey: m.key, firstPos: m.start });
    if (n.per || (A !== 1 && Math.abs(Math.log(u)) < Math.abs(Math.log(t)))) r.rate = n.value; else r.outs.push({ v: n.value, strong: true, pos: n.start });
    routes.set(key, r);
  });
  return [...routes.values()];
}

// Section: tables and JSON
// Markdown, pipe or tab tables: "Venue | Output (USDC) | Gas (USD)".
export function parseTable(question, scn) {
  const lines = String(question || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => /\|/.test(l) || /\t/.test(l));
  if (lines.length < 2) return null;
  const rows = lines.map((l) => l.replace(/^\||\|$/g, "").split(/\s*\|\s*|\t+/).map((c) => c.trim())).filter((r) => r.length >= 2 && !r.every((c) => /^:?-{2,}:?$/.test(c) || c === ""));
  const headerIdx = rows.findIndex((r) => r.filter((c) => /[a-z]/i.test(c) && !/^\$?[\d,.]+\s*\w{0,5}$/.test(c)).length === r.length);
  if (headerIdx < 0) return null;
  const header = rows[headerIdx].map((h) => h.toLowerCase());
  const role = header.map((h) => {
    if (/^(?:venue|dex|route|pool|source|exchange|name|protocol|path|aggregator|market|option|provider|strategy)s?(?:\s*(?:name|label))?$/.test(h)) return "name";
    if (/gas/.test(h) && /gwei/.test(h)) return "gasGwei";
    if (/gas|priority|network/.test(h) && /\b(eth|sol|pol|matic|bnb|avax)\b/.test(h) && !/usd|\$/.test(h)) return "gasNative";
    if (/gas/.test(h) && /(unit|limit|used|estimate)/.test(h) && !/usd|\$/.test(h)) return "gasUnits";
    if (/gas|network\s*fee/.test(h)) return "gasUsd";
    if (/mev|sandwich/.test(h)) return /%|pct|percent|bps/.test(h) ? "mevPct" : "mevUsd";
    if (/fail|revert/.test(h)) return "failPct";
    if (/impact|slippage/.test(h)) return "impactPct";
    if (/withdraw|deposit|bridg|fixed|flat/.test(h)) return /%|bps|pct|percent/.test(h) ? "extraFeePct" : "fixedFee";
    if (/fee/.test(h) && /%|bps|pct|percent|tier/.test(h)) return "feePct";
    if (/fee/.test(h)) return /usd|\$|usdc|usdt|dai/.test(h) ? "fixedFeeUsd" : "feePct";
    if (/reserve|liquidity/.test(h)) { const t = [...h.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean)[0]; return t ? `reserve:${t.fam}` : null; }
    if (/price|rate|per\s*\w+|\/\s*(eth|btc|wbtc|sol)\b/.test(h)) return "rate";
    if (/min(imum)?\s*(out|received)/.test(h)) return null;
    if (/out|quote|receive|amount|usdc|usdt|dai|return|buy|proceeds|result/.test(h)) return /base|raw|units|6\s*dec/.test(h) ? "outRaw" : "out";
    if (/venue|dex|route|pool|source|exchange|name|protocol|path|aggregator|market|option/.test(h)) return "name";
    return null;
  });
  if (!role.includes("name")) role[0] = role[0] || "name";
  if (!role.some((r) => r && r.startsWith("out")) && !role.includes("rate") && !role.some((r) => r && r.startsWith("reserve"))) return null;
  const nameCols = role.map((r, i) => (r === "name" ? i : -1)).filter((i) => i >= 0);
  const routes = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const route = newRoute(`table:${routes.length}`, null);
    const names = [];
    r.forEach((cell, i) => {
      const k = role[i];
      if (!k) return;
      if (k === "name") { names.push(cell.replace(/\*\*/g, "").trim()); return; }
      const v = parseNumber(cell.replace(/[%$]|usdc|usdt|dai|usd|gwei|eth|bps|sol|pol|units?|gas/gi, "").trim());
      if (!Number.isFinite(v)) return;
      if (k === "fixedFee") { const usd = /\$|usd(?!c|t)/i.test(cell) || /usd(?!c|t)|\$/.test(header[i]); const tokCell = [...cell.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean)[0]; const type = (FEE_TYPE_RE.exec(header[i]) || [])[1] || null;
        if (tokCell && !STABLE.has(tokCell.fam)) (route.feeTokens = route.feeTokens || []).push({ v, fam: tokCell.fam, type });
        else if (v) { if (usd) route.fixedFeeUsd = (route.fixedFeeUsd || 0) + v; else route.fixedFeeOut = (route.fixedFeeOut || 0) + v; (route.feeItems = route.feeItems || []).push({ v, unit: usd ? "usd" : "out", type }); }
        return; }
      if (k === "extraFeePct") { (route.extraFees = route.extraFees || []).push({ pct: v, type: (FEE_TYPE_RE.exec(header[i]) || [])[1] || null }); return; }
      if (k === "out") route.outs.push({ v, strong: true });
      else if (k === "outRaw") route.outs.push({ v: v / 1e6, strong: true, raw: true });
      else if (k === "feePct") route.feePct = /bps/i.test(cell) || /bps/.test(header[i]) ? v / 100 : v;
      else if (k === "gasNative") { route.gasNative = v; const t = [...header[i].matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean)[0]; route.gasNativeFam = t ? t.fam : null; }
      else if (k.startsWith("reserve:")) route.reserves[k.slice(8)] = v;
      else route[k] = v;
    });
    route.name = names.filter(Boolean).join(" ") || null;
    if (nameCols.length > 1 && names.length > 1) route.name = `${names[0]} (${names.slice(1).join(", ")})`;
    if (route.name) {
      const mm = findMentions(route.name)[0];
      if (mm) { route.venueKey = mm.venueKey || mm.key; route.tier = mm.tier || null; }
      routes.push(route);
    }
  }
  if (!routes.length) return null;
  const feeHeader = header.find((h) => /fee/.test(h)) || "";
  if (/after|incl|net/.test(feeHeader) || header.some((h) => /net\s*of\s*fee|after\s*fee/.test(h))) routes.forEach((r) => (r.feeIncluded = true));
  return routes;
}

// Embedded JSON: {"quotes":[{"venue":"Uniswap V3","amount_out":"3412550000","gas_usd":4.2}]}
export function parseJsonQuotes(question, scn) {
  const text = String(question || "");
  const outDec = scn && FAM_DEC[scn.tokenOut.fam] != null ? FAM_DEC[scn.tokenOut.fam] : 6;
  const A = scn ? scn.amountIn : 1;
  const ref = scn ? (typicalUsd(scn.tokenIn.fam) || 1) / (typicalUsd(scn.tokenOut.fam) || 1) : 3000;
  const routes = [];
  const starts = [...text.matchAll(/[[{]/g)].map((m) => m.index).slice(0, 20);
  const norm = (k) => k.toLowerCase().replace(/[_\s-]/g, "");
  for (const s of starts) {
    const open = text[s], close = open === "{" ? "}" : "]";
    let depth = 0, end = -1;
    for (let i = s; i < text.length; i++) {
      if (text[i] === open) depth++;
      else if (text[i] === close && --depth === 0) { end = i; break; }
    }
    if (end < 0) continue;
    let data;
    try { data = JSON.parse(text.slice(s, end + 1)); } catch { continue; }
    const walk = (node, keyName) => {
      if (Array.isArray(node)) return node.forEach((x) => walk(x, keyName));
      if (!node || typeof node !== "object") return;
      const keys = Object.keys(node);
      const nameKey = keys.find((k) => /^(venue|name|dex|route|pool|source|exchange|protocol|aggregator|market|path|provider|label|id|option)$/i.test(k) && typeof node[k] === "string");
      const outKey = keys.find((k) => /^(amountout|out|output|outamount|outputamount|quote|buyamount|toamount|received|usdcout|usdtout|daiout|return|proceeds|amount|expectedout|expectedoutput|estimatedoutput|amountoutusdc|quotedout|quoteout|netout|receive)$/.test(norm(k)));
      const rateKey = keys.find((k) => /^(price|rate|bid|bidprice|executionprice|avgprice|averageprice)$/.test(norm(k)) && Number.isFinite(Number(String(node[k]).replace(/[,$]/g, ""))));
      if ((nameKey || keyName) && (outKey || rateKey)) {
        const raw = node[outKey];
        let v = Number(String(raw).replace(/[,$]/g, ""));
        const isRaw = /raw|base|wei|units|atomic/i.test(outKey) || (Number.isInteger(v) && v / (A * ref) > 1e3);
        if (isRaw) v /= 10 ** (/wei/i.test(outKey) ? 18 : outDec);
        const num = (re) => { const k = keys.find((x) => re.test(norm(x))); return k == null ? null : Number(String(node[k]).replace(/[,$%]/g, "")); };
        const route = newRoute(`json:${routes.length}`, nameKey ? node[nameKey] : keyName);
        if (outKey && Number.isFinite(v)) route.outs.push({ v, strong: true, raw: isRaw });
        route.gasUsd = num(/^gas(usd|costusd|cost|fee|feeusd|usdcost)?$/);
        route.gasNative = num(/^gas(eth|costeth|sol|pol)$/);
        route.gasUnits = num(/^(gas(units|limit|used|estimate)|estimatedgas)$/);
        route.gasGwei = num(/^gasprice(gwei)?$/);
        route.feePct = num(/^(?:taker|trading|swap|protocol|lp|exchange)?fee(pct|percent|tier|rate)?$/);
        route.fixedFeeUsd = num(/^(?:withdrawal|withdraw|deposit|bridge|bridging|fixed|flat)?fee(usd|usdc|usdt)$|^(?:withdrawal|withdraw|deposit|bridge|bridging)(?:fee)?(?:usd|usdc|usdt)?$/);
        if (route.fixedFeeUsd != null) route.feeItems = [{ v: route.fixedFeeUsd, unit: "usd", type: (/withdraw/i.test(keys.join(" ")) ? "withdrawal" : /deposit/i.test(keys.join(" ")) ? "deposit" : /bridg/i.test(keys.join(" ")) ? "bridge" : null) }];
        route.impactPct = num(/^(price)?impact(pct|percent)?$/);
        route.mevPct = num(/^mev(pct|percent|risk)?$/);
        route.mevUsd = num(/^mev(usd|cost|costusd)$/);
        route.failPct = num(/^(fail|failure)(pct|rate|prob|probability|chance)?$/);
        route.rate = num(/^(price|rate|bid|bidprice|executionprice|avgprice|averageprice)$/);
        const bps = num(/^feebps$/);
        if (bps != null) route.feePct = bps / 100;
        if (route.gasUsd != null && route.gasUnits == null && route.gasUsd >= 10000) { route.gasUnits = route.gasUsd; route.gasUsd = null; }
        const mm = findMentions(String(route.name))[0];
        if (mm) { route.venueKey = mm.venueKey || mm.key; route.tier = mm.tier || null; }
        routes.push(route);
        return;
      }
      // An object mapping venue names to numbers: {"Uniswap V3": 3412.5, "Curve": 3410}.
      if (keys.length >= 2 && keys.every((k) => typeof node[k] === "number") && keys.filter((k) => findMentions(k).length).length >= 2) {
        for (const k of keys) { const route = newRoute(`json:${routes.length}`, k); route.outs.push({ v: node[k], strong: true }); routes.push(route); }
        return;
      }
      for (const k of keys) if (node[k] && typeof node[k] === "object") walk(node[k], Array.isArray(node) ? keyName : k);
    };
    walk(data, null);
    if (routes.length) return routes;
  }
  return null;
}

// Section: arithmetic
// Constant product output with the fee taken from the input (Uniswap V2 style).
export function constantProductOut(amountIn, reserveIn, reserveOut, feePct) {
  const a = amountIn * (1 - feePct / 100);
  return (a * reserveOut) / (reserveIn + a);
}

function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// Compute gross, costs and net for every route the question describes, in units of the bought token.
export function evaluateScenario(scn, { liveGasGwei = null } = {}) {
  const A = scn.amountIn || 1;
  const IN = scn.tokenIn.fam, OUT = scn.tokenOut.fam;
  const D = scn.defaults || {};
  const notes = [];
  const outDisp = scn.tokenOut.disp, inDisp = scn.tokenIn.disp;
  const givenPrice = (fam) => (STABLE.has(fam) ? 1 : scn.prices[fam] ?? null);
  const rates = scn.routes.filter((r) => r.rate != null).map((r) => r.rate);
  let ref = median(rates), refStrong = ref != null;
  if (ref == null && givenPrice(IN) != null && givenPrice(OUT) != null) { ref = givenPrice(IN) / givenPrice(OUT); refStrong = true; }
  if (ref == null) ref = (typicalUsd(IN) || 1) / (typicalUsd(OUT) || 1);

  // The quoted figure of a route for the full amount: the last strong output, read as a per-unit price when its
  // size only makes sense that way (for example 3,380 USDC quoted for a 250 ETH order).
  // Totals quoted by the routes, used to tell a per-unit figure from a total when another route quotes the whole order.
  const totalsOf = (self) => scn.routes.filter((x) => x !== self && !x.legs && !x.hops && !x.ladder && !(x.slices && x.slices.values) && !Object.keys(x.reserves).length).flatMap((x) => (x.rate != null ? [x.rate * A] : x.outs.length ? [(x.outs.filter((o) => o.strong).slice(-1)[0] || x.outs[x.outs.length - 1]).v] : []));
  const pickOut = (r, amt) => {
    const far = (o) => { const u = o.v / amt; return !o.raw && r.outs.length > 1 && (u / ref > (refStrong ? 5 : 20) || u / ref < (refStrong ? 0.2 : 0.05)) && !(o.v / ref < 5 && o.v / ref > 0.2); };
    const cands = r.outs.filter((o) => !far(o));
    const pool = cands.length ? cands : r.outs;
    const strong = pool.filter((o) => o.strong);
    const o = strong.length ? strong[strong.length - 1] : pool[pool.length - 1];
    let v = o.v;
    const others = amt === A ? totalsOf(r) : [];
    const M = others.length ? Math.max(...others) : null;
    if (!o.raw && amt !== 1 && v > 0 && M && Math.abs(Math.log((v * amt) / M)) + Math.log(1.5) < Math.abs(Math.log(v / M))) v *= amt;
    else if (!o.raw && amt !== 1 && v > 0) {
      const ratio = Math.max(amt, 1 / amt);
      const dTotal = Math.abs(Math.log(v / amt / ref)), dUnit = Math.abs(Math.log(v / ref));
      if (((refStrong && ratio >= 1.5) || ratio >= 5) && dUnit + Math.log(2) < dTotal) v *= amt;
    }
    return v;
  };
  const venueRoute = (m, self) => scn.routes.find((x) => x !== self && !x.legs && !x.hops && (x.key === m.key + (m.tier ? `:${m.tier}` : "") || (x.venueKey === m.key && (x.tier || null) === (m.tier || null))) && hasFigures(x));
  const cpFee = (r) => {
    if (r.feePct != null) return r.feePct;
    if (r.tier) return r.tier / 10000;
    if (r.noFee || scn.noFee) return 0;
    if (D.feePct != null) return D.feePct;
    notes.push(`${r.name}: no pool fee was given, so the standard 0.3% constant product fee is assumed`);
    return 0.3;
  };
  // Output of one route for an amount, after its own fee and price impact. scaleFrom marks a quote for another size.
  const outOf = (r, amt, { scaleFrom = null, overlay = null } = {}) => {
    let gross = null, method = null, feeApplied = null, cp = false;
    const res = r.reserves || {};
    if (res[IN] != null && res[OUT] != null) {
      const fee = cpFee(overlay && overlay.feePct != null ? { ...r, feePct: overlay.feePct } : r);
      gross = constantProductOut(amt, res[IN], res[OUT], fee);
      method = `constant product x*y=k on ${fmtNum(res[IN])} ${inDisp} and ${fmtNum(res[OUT])} ${outDisp} reserves with a ${fmtNum(fee)}% fee`;
      feeApplied = fee; cp = true;
    } else if (r.ladder && r.ladder.length) {
      const buying = r.ladderSide === "ask" && STABLE.has(IN);
      const w = walkLadder(r.ladder, amt, buying);
      gross = w.out;
      const fills = w.fills.map((f) => `${fmtNum(f.q, 6)} ${buying ? outDisp : inDisp} at ${fmtNum(f.price)}`);
      const avg = buying ? (amt - w.unfilled) / gross : gross / (amt - w.unfilled);
      method = `walking the ${r.ladderSide === "ask" ? "asks" : "bids"} (${andList(fills)}, an average of ${fmtNum(avg)} ${buying ? inDisp : outDisp} per ${buying ? outDisp : inDisp})`;
      if (w.unfilled) notes.push(`the ${r.name} book fills only ${fmtNum(amt - w.unfilled, 6)} of the ${fmtNum(amt, 6)} ${inDisp}, so ${fmtNum(w.unfilled, 6)} ${inDisp} is left unfilled`);
    } else if (r.slices && r.slices.values) {
      const sl = r.slices;
      const vs = sl.values;
      if (sl.kind === "rates") {
        const avg = vs.reduce((a, b) => a + b, 0) / vs.length;
        gross = avg * amt;
        method = `${sl.n} slices filled at ${andList(vs.map((v) => fmtNum(v)))} ${outDisp} per ${inDisp} (an average of ${fmtNum(avg)})`;
      } else {
        gross = vs.reduce((a, b) => a + b, 0) * (scaleFrom ? amt / scaleFrom : 1);
        method = `${vs.length} slices returning ${andList(vs.map((v) => fmtTok(v, OUT)))} ${outDisp}`;
      }
    } else if (r.hops && r.hops.length) {
      let x = amt, ok = true;
      for (const h of r.hops) {
        if (h.out != null) x = h.out * (scaleFrom ? amt / scaleFrom : 1);
        else if (h.rate != null) x *= h.rate;
        else { ok = false; break; }
        if (h.feePct != null) x *= 1 - h.feePct / 100;
        if (h.impactPct != null) x *= 1 - h.impactPct / 100;
      }
      if (r.outs.length) { gross = pickOut(r, amt); method = "quoted output of the last hop"; }
      else if (ok) { gross = x; method = `hop by hop through ${r.pathDisp.join(" → ")}`; cp = r.hops.some((h) => h.feePct != null); }
    } else if (r.legs && r.legs.length) {
      let sum = 0, ok = true;
      const parts = [];
      for (const l of r.legs) {
        const la = amt * l.pct / 100;
        let v = null;
        if (hasFigures(l.route)) v = outOf(l.route, la);
        else {
          const vr = venueRoute(l.m, r);
          if (vr) v = outOf(vr, la, { scaleFrom: vr.outs.length && !vr.rate && !Object.keys(vr.reserves).length ? amt : null, overlay: l.route });
          if (v && l.route.feePct != null && !(vr && Object.keys(vr.reserves).length)) v = { ...v, afterFees: v.gross * (1 - l.route.feePct / 100) };
        }
        if (!v) { ok = false; break; }
        sum += v.afterFees;
        parts.push(`${fmtNum(l.pct)}% (${fmtNum(la)} ${inDisp}) on ${l.m.name} for ${fmtTok(v.afterFees, OUT)} ${outDisp}`);
      }
      if (!ok) return null;
      gross = sum; method = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(""); cp = true;
    } else if (r.outs.length) {
      gross = scaleFrom ? (pickOut(r, scaleFrom) * amt) / scaleFrom : pickOut(r, amt);
      method = "quoted output";
    } else if (r.rate != null) {
      gross = r.rate * amt;
      method = `quoted price ${fmtNum(r.rate)} ${outDisp} per ${inDisp} times ${fmtNum(amt)} ${inDisp}`;
    }
    if (gross == null || !Number.isFinite(gross)) return null;
    let out = gross;
    const fee = overlay && overlay.feePct != null ? overlay.feePct : r.feePct ?? r.makerFeePct ?? (r.legs || r.hops ? null : D.feePct ?? null);
    if (!cp && fee != null && r.feeIncluded !== true && !(r.noFee && fee === 0)) { out *= 1 - fee / 100; feeApplied = fee; }
    else if (cp && (r.legs || r.hops) && r.feePct != null && r.feeIncluded !== true) { out *= 1 - r.feePct / 100; feeApplied = r.feePct; }
    else if (!cp && fee == null && r.rateMid && r.tier && method && method.startsWith("quoted price")) { out *= 1 - r.tier / 1e6; feeApplied = r.tier / 10000; }
    const extra = [];
    for (const f of r.extraFees || []) { out *= 1 - f.pct / 100; extra.push(`a ${fmtNum(f.pct)}% ${f.type ? `${f.type} ` : ""}fee`); }
    // A spread around a mid price costs half the spread when selling at the bid; a spread on a quoted price costs all of it.
    const spread = r.spreadPct ?? D.spreadPct ?? null;
    let spreadCost = null;
    if (spread != null) { spreadCost = r.midQuoted ? spread / 2 : spread; out *= 1 - spreadCost / 100; extra.push(r.midQuoted ? `half of the ${fmtNum(spread)}% spread around the mid price` : `a ${fmtNum(spread)}% spread`); }
    const impact = (overlay && overlay.impactPct) ?? r.impactPct ?? D.impactPct ?? (scn.routes.length === 1 ? scn.impactPct : null);
    if (impact != null) out *= 1 - impact / 100;
    const mev = r.mevPct ?? D.mevPct ?? null;
    if (mev != null) out *= 1 - mev / 100;
    return { gross, afterFees: out, method, feeApplied, impact, mev, extra, feeType: feeApplied != null ? r.feeType || null : null };
  };

  const rows = [];
  for (const r of scn.routes) {
    const v = outOf(r, A);
    if (v) rows.push({ r, ...v });
  }
  // A route known only from bare numbers (no unit, no verb) must sit near the reference price, so a stray fee, gas or
  // count figure is not taken as a quote.
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i].r;
    if (!r.outs.length || r.rate != null || r.legs || r.hops || Object.keys(r.reserves).length || !r.outs.every((o) => o.bare)) continue;
    const u = rows[i].gross / A / ref;
    if (u < 0.2 || u > 5) rows.splice(i, 1);
  }
  // Drop figures far from every other route: a misread fee or gas number is never a quote.
  if (rows.length >= 3) {
    const med = median(rows.map((x) => x.gross));
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].gross < med * 0.2 || rows[i].gross > med * 5) rows.splice(i, 1);
  }
  const implied = median(rows.map((x) => x.gross / A));
  const priceUsd = (fam) => {
    if (givenPrice(fam) != null) return givenPrice(fam);
    if (fam === IN && STABLE.has(OUT) && implied) return implied;
    if (fam === OUT && STABLE.has(IN) && implied) return 1 / implied;
    if (fam === IN && givenPrice(OUT) != null && implied) return implied * givenPrice(OUT);
    if (fam === OUT && givenPrice(IN) != null && implied) return givenPrice(IN) / implied;
    return null;
  };
  const outUsd = priceUsd(OUT);
  const usdToOut = (x) => (outUsd ? x / outUsd : null);
  const nativeToOut = (amt, fam) => {
    if (fam === OUT) return amt;
    const p = priceUsd(fam);
    if (p == null) { notes.push(`no ${fam} price was given, so its gas cost could not be converted`); return null; }
    if (!scn.prices[fam] && !STABLE.has(fam)) notes.push(`no ${fam} price was given, so gas is converted at ${fmtNum(p)} USD per ${fam} implied by the quotes`);
    return usdToOut(amt * p);
  };
  const native = scn.chain ? scn.chain.native : "ETH";
  const gasOf = (r) => {
    let cost = 0, text = null;
    const gasUsd = r.gasUsd ?? (r.gasOut == null && r.gasNative == null && r.gasUnits == null ? D.gasUsd : null);
    if (gasUsd != null) { const c = usdToOut(gasUsd); if (c != null) { cost = c; text = `${fmtUsdc(gasUsd)} USD of gas`; } }
    else if (r.gasOut != null) { cost = r.gasOut; text = `${fmtTok(r.gasOut, OUT)} ${outDisp} of gas`; }
    else if ((r.gasNative ?? D.gasNative) != null) {
      const amt = r.gasNative ?? D.gasNative, fam = r.gasNativeFam || D.gasNativeFam || native;
      const c = nativeToOut(amt, fam);
      if (c != null) { cost = c; text = `${fmtNum(amt)} ${fam} of gas (${fmtTok(c, OUT)} ${outDisp})`; }
    } else if ((r.gasUnits ?? D.gasUnits) != null) {
      const units = r.gasUnits ?? D.gasUnits;
      const gwei = r.gasGwei ?? scn.gasGwei ?? (native === "ETH" && (!scn.chain || scn.chain.name === "Ethereum") ? liveGasGwei : null);
      if (gwei != null) {
        const c = nativeToOut(units * gwei * 1e-9, native);
        if (c != null) {
          cost = c; text = `${fmtNum(units, 0)} gas at ${fmtNum(gwei)} gwei (${fmtTok(c, OUT)} ${outDisp})`;
          if (r.gasGwei == null && scn.gasGwei == null) notes.push(`no gas price was given, so the live gas price of ${gwei} gwei is used`);
        }
      }
    }
    if (r.legs) for (const l of r.legs) { const g = gasOf(l.route); if (g.cost) { cost += g.cost; text = text ? `${text} plus ${g.text}` : g.text; } }
    for (const e of r.gasExtra || []) {
      let c = null, t = null;
      if (e.kind === "gasUsd") { c = usdToOut(e.v); t = `${fmtUsdc(e.v)} USD of gas`; }
      else if (e.kind === "gasOut" || e.kind === "gasOutRaw") { c = e.v; t = `${fmtTok(e.v, OUT)} ${outDisp} of gas`; }
      else if (e.kind === "gasNative") { const f = e.fam || native; c = nativeToOut(e.v, f); t = c != null ? `${fmtNum(e.v)} ${f} of gas (${fmtTok(c, OUT)} ${outDisp})` : null; }
      else if (e.kind === "gasUnits") { const gwei = r.gasGwei ?? scn.gasGwei ?? liveGasGwei; c = gwei != null ? nativeToOut(e.v * gwei * 1e-9, native) : null; t = c != null ? `${fmtNum(e.v, 0)} gas at ${fmtNum(gwei)} gwei (${fmtTok(c, OUT)} ${outDisp})` : null; }
      if (c != null && t) { cost += c; text = text ? `${text} plus ${t}` : t; }
    }
    return { cost, text };
  };
  for (const x of rows) {
    const r = x.r;
    const g = gasOf(r);
    const fixedUsd = r.fixedFeeUsd ?? D.fixedFeeUsd ?? null;
    let fixed = (r.fixedFeeOut ?? D.fixedFeeOut ?? 0) + (fixedUsd != null ? usdToOut(fixedUsd) || 0 : 0);
    // Named fees for the answer text: "a 5.00 USDC withdrawal fee", "a 0.0008 ETH bridge fee (2.72 USDC)".
    const feeTexts = [];
    for (const f of r.feeItems || []) feeTexts.push(`a ${f.unit === "usd" ? `${fmtUsdc(f.v)} USD` : `${fmtTok(f.v, OUT)} ${outDisp}`} ${f.type ? `${f.type} ` : ""}fee`);
    if (!(r.feeItems || []).length && fixed) feeTexts.push(`${fmtTok(fixed, OUT)} ${outDisp} of stated fees`);
    const feeTok = [...(r.feeTokens || []), ...(D.feeTokenV != null && !(r.feeTokens || []).length ? [{ v: D.feeTokenV, fam: D.feeTokenFam, type: null }] : [])];
    for (const f of feeTok) {
      const fam = f.fam || IN;
      const c = nativeToOut(f.v, fam);
      if (c == null) continue;
      fixed += c;
      feeTexts.push(`a ${fmtNum(f.v)} ${scn.famDisp && scn.famDisp.get(fam) || fam} ${f.type ? `${f.type} ` : ""}fee (${fmtTok(c, OUT)} ${outDisp})`);
    }
    const mevUsd = r.mevUsd ?? D.mevUsd ?? null;
    const mevCost = mevUsd != null ? usdToOut(mevUsd) || 0 : 0;
    const failPct = r.failPct ?? D.failPct ?? null;
    let failCost = 0;
    if (failPct != null) {
      const per = r.failCostUsd ?? D.failCostUsd;
      failCost = (failPct / 100) * (per != null ? usdToOut(per) || 0 : g.cost);
    }
    x.gasUsd = g.cost; // gas in units of the bought token
    x.gasText = g.text;
    x.fixedFee = fixed;
    x.mevCost = mevCost;
    x.failCost = failCost;
    x.failPct = failPct;
    x.feeTexts = feeTexts;
    x.received = x.afterFees - fixed;
    x.net = x.afterFees - g.cost - fixed - mevCost - failCost;
    x.minOut = r.minOut ?? null;
  }
  // A resting limit order is not an immediate fill: when the question asks for execution now, its price is the limit.
  const asksNow = /\b(?:immediate(?:ly)?|right\s+now|instant(?:ly)?|now|market\s+(?:order|sell|execution|price))\b/i.test(scn.askText || "");
  if (asksNow && rows.some((x) => x.r.limitOrder) && rows.some((x) => !x.r.limitOrder)) {
    const lo = rows.filter((x) => x.r.limitOrder);
    for (const x of lo) rows.splice(rows.indexOf(x), 1);
    if (!scn.limit) scn.limit = { value: lo[0].r.rate != null ? lo[0].r.rate : lo[0].gross / A, per: true, order: lo[0].r.name };
  }
  const byNet = rows.some((x) => x.gasUsd > 0 || x.fixedFee > 0 || x.mevCost > 0 || x.failCost > 0) || scn.wantsNet;
  // A guaranteed minimum is the one stated for the route, or the output less the slippage tolerance.
  const minOf = (x) => (x.minOut != null ? x.minOut : scn.tolerancePct != null ? (scn.wantsNet ? x.net : x.received) * (1 - scn.tolerancePct / 100) : null);
  const rankMin = scn.rankByMin && rows.length > 1 && rows.every((x) => minOf(x) != null);
  let ranked = [...rows].sort((a, b) => (rankMin ? minOf(b) - minOf(a) : byNet ? b.net - a.net : b.afterFees - a.afterFees));
  // A limit price or floor: routes below it do not fill, so the best route is the best one that meets it.
  let limit = null;
  if (scn.limit && rows.length) {
    const buying = STABLE.has(IN) && !STABLE.has(OUT);
    const perUnit = scn.limit.per || (A !== 1 && Math.abs(Math.log(scn.limit.value / ref)) < Math.abs(Math.log(scn.limit.value / (A * ref))));
    const threshold = buying ? (perUnit ? A / scn.limit.value : null) : perUnit ? scn.limit.value * A : scn.limit.value;
    if (threshold != null && Number.isFinite(threshold)) {
      for (const x of rows) x.meetsLimit = x.afterFees >= threshold - 1e-9;
      const ok = ranked.filter((x) => x.meetsLimit);
      limit = { value: scn.limit.value, perUnit, threshold, below: ranked.filter((x) => !x.meetsLimit), none: !ok.length, order: scn.limit.order || null };
      if (ok.length) ranked = [...ok, ...ranked.filter((x) => !x.meetsLimit)];
    }
  }
  const best = ranked[0] || null;
  let report = "gross", value = best ? best.received : null;
  const costs = rows.some((x) => x.gasUsd > 0 || x.fixedFee > 0 || x.mevCost > 0 || x.failCost > 0);
  const paidOnTop = rows.some((x) => x.gasUsd > 0 || x.mevCost > 0 || x.failCost > 0);
  if (best && (scn.wantsNet || (costs && !(scn.asksReceived && paidOnTop)))) { report = "net"; value = best.net; }
  if (best && (rankMin || (scn.asksMin && minOf(best) != null && (best.minOut != null || scn.wantsMin)))) { report = "min"; value = minOf(best); }
  return { rows: ranked, best, byNet: byNet && !rankMin, rankMin, report, value, minOf, limit, notes: [...new Set(notes)] };
}

const andList = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function fmtNum(x, digits = 2) {
  const n = Number(x);
  if (x == null || !Number.isFinite(n)) return String(x);
  if (digits > 0 && n !== 0 && Math.abs(n) < 1) return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

// USDC amounts always with two decimals: 1,637.81
export const fmtUsdc = (x) => Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Token amounts: stablecoins and large figures with two decimals, small amounts with up to eight significant digits.
export function fmtTok(x, fam) {
  const n = Number(x);
  if (!Number.isFinite(n)) return String(x);
  if (STABLE.has(fam) || Math.abs(n) >= 1000) return fmtUsdc(n);
  if (Math.abs(n) >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return Number(n.toPrecision(6)).toLocaleString("en-US", { maximumFractionDigits: 10 });
}

// Section: routing questions without figures. A question that asks how or where to route a swap and gives no quotes,
// rates or pool data gets the standard best-execution route for its chain and pair. The table is written from the
// public documentation of each venue (links in CONCEPT_DOCS); nothing here fetches a quote.
const CONCEPT_DOCS = {
  jupiter: "https://dev.jup.ag/docs/", oneinch: "https://docs.1inch.io/", cow: "https://docs.cow.fi/cow-protocol/concepts/introduction/batch-auctions",
  zerox: "https://0x.org/docs/introduction/introduction-to-0x", paraswap: "https://docs.velora.xyz/", uniswap: "https://docs.uniswap.org/concepts/protocol/fees",
  curve: "https://docs.curve.finance/", camelot: "https://docs.camelot.exchange/", aerodrome: "https://aerodrome.finance/docs",
  velodrome: "https://velodrome.finance/docs", pancake: "https://docs.pancakeswap.finance/", quickswap: "https://docs.quickswap.exchange/",
  lfj: "https://docs.lfj.gg/", cctp: "https://developers.circle.com/cctp", lifi: "https://docs.li.fi/",
};
// route: the route field. is: the words after "The best route for <pair> on <chain> is". aggIs: the same words for a
// question that weighs an aggregator against a single DEX, on chains where the route is an aggregator. agg: the
// aggregators named for that question on other chains.
const CHAIN_ROUTES = {
  Solana: { short: "the Jupiter aggregator", route: "Jupiter aggregator (Orca, Raydium, Meteora, Phoenix)", is: "the Jupiter aggregator, which splits the order across Orca, Raydium, Meteora and Phoenix", venues: ["Jupiter", "Orca", "Raydium", "Meteora", "Phoenix"], docs: ["jupiter"], agg: "Jupiter", aggIs: "the Jupiter aggregator rather than a single DEX, because it splits the order across Orca, Raydium, Meteora and Phoenix" },
  Ethereum: { short: "a DEX aggregator such as 1inch or CoW Protocol", route: "DEX aggregator (1inch, CoW Protocol, 0x/Matcha, ParaSwap, OpenOcean)", is: "a DEX aggregator such as 1inch, CoW Protocol, 0x/Matcha, ParaSwap or OpenOcean, which compares the Uniswap, Curve and Balancer pools and splits the order between them", venues: ["1inch", "CoW Protocol", "0x/Matcha", "ParaSwap", "OpenOcean"], docs: ["oneinch", "cow", "zerox", "paraswap"], agg: "1inch or CoW Protocol", aggIs: "a DEX aggregator such as 1inch, CoW Protocol, 0x/Matcha, ParaSwap or OpenOcean rather than a single DEX, because it compares the Uniswap, Curve and Balancer pools and splits the order between them" },
  Arbitrum: { short: "the Uniswap V3 and Camelot pools via 1inch or ParaSwap", route: "Uniswap V3 and Camelot through 1inch or ParaSwap", is: "the Uniswap V3 and Camelot pools through 1inch or ParaSwap, which split the order between them", venues: ["Uniswap V3", "Camelot", "1inch", "ParaSwap"], docs: ["uniswap", "camelot", "oneinch", "paraswap"], agg: "1inch or ParaSwap", aggIs: "the Uniswap V3 and Camelot pools through 1inch or ParaSwap rather than a single DEX, because those aggregators split the order between the pools" },
  Base: { short: "the Aerodrome and Uniswap pools", route: "Aerodrome and Uniswap", is: "the Aerodrome and Uniswap pools, where Aerodrome is the central liquidity hub on Base", venues: ["Aerodrome", "Uniswap"], docs: ["aerodrome", "uniswap"], agg: "1inch or ParaSwap" },
  Optimism: { short: "Velodrome", route: "Velodrome", is: "Velodrome, the central liquidity hub on Optimism", venues: ["Velodrome"], docs: ["velodrome"], agg: "1inch or ParaSwap" },
  "BNB Chain": { short: "PancakeSwap", route: "PancakeSwap", is: "PancakeSwap, the main DEX on BNB Chain", venues: ["PancakeSwap"], docs: ["pancake"], agg: "1inch or ParaSwap" },
  Polygon: { short: "the QuickSwap and Uniswap pools", route: "QuickSwap and Uniswap", is: "the QuickSwap and Uniswap pools, the main DEX liquidity on Polygon", venues: ["QuickSwap", "Uniswap"], docs: ["quickswap", "uniswap"], agg: "1inch or ParaSwap" },
  Avalanche: { short: "Trader Joe (LFJ)", route: "Trader Joe (LFJ)", is: "Trader Joe (LFJ), the main DEX on Avalanche", venues: ["Trader Joe (LFJ)"], docs: ["lfj"], agg: "1inch or ParaSwap" },
};
const otherChainRow = (name) => ({ short: "a DEX aggregator", route: "DEX aggregator", is: `a DEX aggregator that supports ${name}, which compares the pools on the chain and splits the order between them`, aggIs: `a DEX aggregator that supports ${name} rather than a single DEX, because it compares the pools on the chain and splits the order between them`, venues: [], docs: [], agg: "a DEX aggregator" });
const THREE_POOL = new Set(["USDC", "USDT", "DAI"]);
// Ethereum rows for a named pair: stablecoin to stablecoin and ETH/USDC have a standard pool.
function ethereumPairRow(a, b) {
  if (STABLE.has(a) && STABLE.has(b) && a !== b) {
    const three = THREE_POOL.has(a) && THREE_POOL.has(b);
    const pools = three ? "Curve 3pool" : "Curve stablecoin pools";
    return { short: `${three ? "Curve 3pool" : "the Curve stablecoin pools"} or the Uniswap V3 0.01% pools`, route: `${pools} or Uniswap V3 0.01% pools`, aggRoute: `${pools} and Uniswap V3 0.01% pools through 1inch or CoW Protocol`, is: `${three ? "Curve 3pool" : "a Curve stablecoin pool"} or the Uniswap V3 0.01% stablecoin pools, reached directly or through an aggregator such as 1inch or CoW Protocol`, aggIs: `an aggregator such as 1inch or CoW Protocol rather than a single DEX, because it splits the order between ${three ? "Curve 3pool" : "the Curve stablecoin pools"} and the Uniswap V3 0.01% stablecoin pools`, venues: [three ? "Curve 3pool" : "Curve", "Uniswap V3 0.01%"], docs: ["curve", "uniswap", "oneinch", "cow"], agg: "1inch or CoW Protocol" };
  }
  if ((a === "ETH" && b === "USDC") || (a === "USDC" && b === "ETH")) return { short: "the Uniswap V3 0.05% WETH/USDC pool", route: "Uniswap V3 0.05% WETH/USDC pool", aggRoute: "Uniswap V3 0.05% WETH/USDC pool through 1inch or CoW Protocol", is: "the Uniswap V3 0.05% WETH/USDC pool, reached directly or through an aggregator such as 1inch or CoW Protocol", aggIs: "an aggregator such as 1inch or CoW Protocol rather than a single DEX, because it reaches the Uniswap V3 0.05% WETH/USDC pool and splits the order with other pools when that returns more", venues: ["Uniswap V3 0.05%", "1inch", "CoW Protocol"], docs: ["uniswap", "oneinch", "cow"], agg: "1inch or CoW Protocol" };
  return null;
}
// Chains where the CoW Protocol API settles orders (api.cow.fi answers for these networks).
const COW_CHAINS = new Set(["Ethereum", "Arbitrum", "Base", "Polygon", "Avalanche", "BNB Chain", "Gnosis"]);
const CCTP_CHAINS = new Set(["Ethereum", "Arbitrum", "Base", "Optimism", "Polygon", "Avalanche", "Solana", "Unichain"]);
const TOKEN_CHAIN = { SOL: "Solana", BONK: "Solana", JUP: "Solana", RAY: "Solana", BNB: "BNB Chain", AVAX: "Avalanche", POL: "Polygon", ARB: "Arbitrum", OP: "Optimism" };

// Words that make a question about swapping or routing on their own, and general trading words that need a crypto word,
// a token, a chain or a venue next to them.
const SWAP_STRICT = /\b(?:swap\w*|dex(?:es)?|amms?|aggregat\w*|liquidity|slippage|price\s+impact|bridg\w*|mev|sandwich\w*|front-?run\w*|twap|vwap|otc|rfq|pools?|venues?|market\s+makers?|cross-?chain)\b/i;
const SWAP_LOOSE = /\b(?:sell\w*|sold|buy\w*|bought|purchas\w*|trad(?:e|es|ed|ing)|convert\w*|exchang\w*|rout(?:e|es|ed|ing)|router|orders?|execut\w*|fills?|cash\s+out|off-?ramp|on-?ramp|liquidat\w*|dump\w*|offload\w*|unload\w*|quotes?)\b/i;
const CRYPTO = /\b(?:crypto\w*|tokens?|coins?|stablecoins?|defi|on-?chain|wallet|gas|gwei|blockchain|web3|l2|layer\s*2|rollup)\b/i;
// The question asks for a figure now: the live ETH to USDC path answers it.
const LIVE_STRONG = /\bhow\s+(?:much|many)\b|\bamount\s+(?:received|out\b|of\s+usdc)|\bwhat\s+(?:amount|price|rate|quote|output)\b|\b(?:current|live|latest|exact|today'?s)\s+(?:price|quote|rate|output|amount|best)\b|\bright\s+now\b|\bcurrently\b|\btoday\b|\bat\s+the\s+moment\b|\bthis\s+(?:moment|block|minute)\b|\bnet\s+usdc\b|\bminimum\s+(?:amount|received|output)\b|\bmin(?:imum)?\s+received\b|\bbase\s+units\b|\bgive\s+the\s+(?:net|amount|output)\b/i;
const LIVE_WEAK = /\b(?:get|gets|receive|gives?|returns?|yields?|pays?)\s+(?:me\s+)?(?:the\s+)?most\b|\bmost\s+(?:usdc|output)\b|\bhighest\s+(?:output|amount|quote|price|return)\b|\bbest\s+(?:price|quote|rate|output)\b|\bfee\s+tiers?\b/i;
// The question asks how to execute: a strategy, a size concern, MEV, a bridge or an aggregator choice.
const CONCEPT_STRONG = /\b(?:most\s+efficient|efficient(?:ly)?|best\s+(?:way|method|approach|strategy|practice)|cheapest\s+(?:way|route|option)|optimal\s+(?:way|strategy|approach)|how\s+(?:do|should|can|would|could)\s+(?:i|we|you|one|a\s+trader)\b|how\s+to\b|should\s+(?:i|we|one|you)\b|is\s+it\s+(?:better|cheaper|best|wiser|safer|smarter)\b|which\s+(?:is\s+)?(?:better|cheaper|safer)\b|recommend\w*|advice|advise|strateg\w*|approach|avoid\w*|minimi[sz]\w*|reduc\w*|minimal|without\s+moving|slippage|price\s+impact|market\s+impact|mev|sandwich\w*|front-?run\w*|large|larger|big|bigger|huge|whale|block\s+trades?|otc|rfq|twap|vwap|split(?:ting)?|bridg\w*|cross-?chain|aggregators?\s+(?:or|vs\.?|versus)|or\s+an?\s+aggregator)\b/i;
const CONCEPT_WEAK = /\b(?:which|what)\s+(?:venue|dex|exchange|aggregator|protocol|platform|amm|router|liquidity\s+source|route)s?\b|\bwhere\s+(?:should|can|do|would)\b|\bbest\s+(?:execution|venue|dex|platform|protocol|aggregator|place)\b|\boptimal\s+(?:venue|dex|platform|protocol|place)\b/i;
const LARGE = /\b(?:large|larger|big|bigger|huge|massive|sizable|sizeable|whale|block\s+trades?|institutional|six[- ]figure|seven[- ]figure|eight[- ]figure|millions?|(?:large|big|significant)\s+size|in\s+size|without\s+moving\s+the\s+(?:market|price)|moving\s+the\s+(?:market|price)|move\s+the\s+(?:market|price))\b/i;
const SIZE_TOOLS = /\b(?:split\w*|twap|vwap|otc|rfq|in\s+(?:slices|tranches|chunks))\b/i;
const IMPACT = /\b(?:slippage|price\s+impact|market\s+impact)\b/i;
const MEV_RE = /\b(?:mev|sandwich\w*|front-?run\w*|back-?run\w*|private\s+(?:rpc|mempool|order\s*flow))\b/i;
// "I have USDC on Arbitrum and want ETH on mainnet": the token held is sold, the token wanted is bought.
const HAVE_WANT = new RegExp(`\\b(?:have|hold|holding|own|got|sitting\\s+on|move|moving|send|sending|bridge|bridging)\\s+(?:some\\s+|my\\s+|a\\s+lot\\s+of\\s+)?(?:${AMT}\\s*)?(${TOKEN_SRC})(?![A-Za-z0-9])[^.?!;]{0,80}?\\b(?:want|wants|need|needs|get|receive|end\\s+up\\s+with|turn\\s+(?:it|them)\\s+into|(?:convert|swap|exchange|trade)\\s+(?:it|them)\\s+(?:to|into|for))\\s+(?:some\\s+|to\\s+(?:get|have|buy|hold)\\s+)?(?:${AMT}\\s*)?(${TOKEN_SRC})(?![A-Za-z0-9])`, "i");
const FROM_CHAIN = /\bfrom\s+(?:the\s+)?(?:arbitrum|optimism|base|polygon|bnb|bsc|avalanche|solana|ethereum|mainnet|zksync|linea|scroll|blast|unichain|gnosis|l1|l2)\b/i;
const CHAIN_NAME_MAINNET = /\b(?:arbitrum(?:\s*one)?|optimism|op|base|polygon|bnb\s*chain|bsc|avalanche|solana|zksync(?:\s*era)?|linea|scroll|blast|unichain|gnosis)\s+mainnet\b/gi;

// Chains named in the question, in order of first mention, with Ethereum ("mainnet", "L1") counted too.
function chainsNamed(text) {
  const t = text.replace(CHAIN_NAME_MAINNET, (m) => m.replace(/mainnet$/i, "       "));
  const hits = [];
  for (const [re, name] of CHAIN_G) { re.lastIndex = 0; let m; while ((m = re.exec(t))) hits.push({ name, start: m.index, end: m.index + m[0].length }); }
  const kept = hits.filter((h) => !(h.name === "Ethereum" && hits.some((o) => o !== h && o.name !== "Ethereum" && o.start < h.end && o.end > h.start)));
  kept.sort((a, b) => a.start - b.start);
  const out = [];
  for (const h of kept) if (!out.includes(h.name)) out.push(h.name);
  return out;
}

// Notional size in USD: the amount sold times a typical price, or a dollar figure in the question.
function notionalUsd(text, scn, inNamed) {
  const vals = [];
  if (inNamed && scn.pair.amountIn != null && scn.tokenIn.usd) vals.push(scn.pair.amountIn * scn.tokenIn.usd);
  const re = /(?:\$|US\$|USD\s)\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m|mm|mn|million|bn|billion)?\b|(\d[\d,]*(?:\.\d+)?)\s*(k|m|mm|million|bn|billion)?\s+(?:usd|dollars)\b/gi;
  for (const m of text.matchAll(re)) {
    const n = parseNumber(m[1] || m[3]);
    const s = SUFFIX[String(m[2] || m[4] || "").toLowerCase()] || 1;
    if (n > 0) vals.push(n * s);
  }
  return vals.length ? Math.max(...vals) : null;
}

// Decide how a question without route figures is answered:
// "offtopic" (not about swapping or routing: scope note with the live ETH to USDC quote), "live" (selling ETH for USDC
// on Ethereum and asking a figure now) or "concept" (the standard route from the table, built here as text).
export function planConcept(question, scn) {
  const text = String(question || "");
  const named = [...text.matchAll(TOKEN_G)].map((x) => tokenInfo(x[1])).filter(Boolean);
  const fams = new Set(named.map((t) => t.fam));
  const venueNamed = (scn.mentions || []).some((m) => !m.generic && !m.tierPool);
  const chains = chainsNamed(text);
  const plain = text.replace(/\bexchange\s+rates?\b/gi, " ");
  const context = fams.size > 0 || venueNamed || chains.length > 0 || CRYPTO.test(plain);
  const hw = HAVE_WANT.exec(text);
  const hwIn = hw && tokenInfo(hw[2]), hwOut = hw && tokenInfo(hw[4]);
  const topic = SWAP_STRICT.test(plain) || venueNamed || (SWAP_LOOSE.test(plain) && context) || (scn.pair.explicit && fams.size >= 2) || Boolean(hwIn && hwOut && hwIn.fam !== hwOut.fam);
  if (!topic) return { kind: [...fams].every((f) => f === "ETH" || f === "USDC") && fams.size ? "live" : "offtopic" };

  let IN = scn.tokenIn, OUT = scn.tokenOut;
  if (hwIn && hwOut && hwIn.fam !== hwOut.fam && !scn.pair.explicit) { IN = hwIn; OUT = hwOut; }
  const inNamed = fams.has(IN.fam);
  const outNamed = fams.has(OUT.fam) && OUT.fam !== IN.fam;
  const implied = (inNamed && TOKEN_CHAIN[IN.fam]) || (outNamed && TOKEN_CHAIN[OUT.fam]) || null;
  const chain = chains[0] || implied || "Ethereum";
  const bridgeWord = /\bbridg\w*|\bcross-?chain\b/i.test(text);
  const swapWord = /\b(?:swap\w*|sell\w*|buy\w*|trad(?:e|es|ed|ing)|convert\w*|exchang\w*)\b/i.test(text.replace(/bridge-and-swap/gi, ""));
  const cross = !scn.bridgeOnly && ((bridgeWord && (swapWord || (inNamed && outNamed))) || (chains.length >= 2 && inNamed && outNamed && Boolean(hw || FROM_CHAIN.test(text))));
  // Two chains named as alternatives ("on Arbitrum or on mainnet"): which chain to trade on.
  const chainChoice = !cross && !scn.bridgeOnly && !bridgeWord && chains.length >= 2;
  // Selling ETH for USDC on Ethereum (either token may be left unnamed): the live path still answers figure questions.
  const ethUsdcish = chain === "Ethereum" && !cross && !scn.bridgeOnly && !bridgeWord && IN.fam === "ETH" && OUT.fam === "USDC";
  if (ethUsdcish) {
    const q = text;
    // Venues with a live quote source here (Uniswap, SushiSwap, Curve, CoW Protocol, OpenOcean) named for comparison.
    const liveVenue = (scn.mentions || []).some((m) => /^(?:uniV3|uni|uniV2|sushi|curve|cow|openocean)$/.test(m.venueKey || m.key));
    const kind = LIVE_STRONG.test(q) ? "live" : CONCEPT_STRONG.test(q) ? "concept" : LIVE_WEAK.test(q) || liveVenue ? "live" : CONCEPT_WEAK.test(q) ? "concept" : "live";
    if (kind === "live") return { kind };
  }
  const amtIn = hw && IN === hwIn && hw[1] ? parseNumber(hw[1].replace(/\s+/g, "")) : scn.pair.amountIn;
  const amt = inNamed && amtIn != null ? `${fmtNum(amtIn, 8)} ` : "";
  const docs = new Set();
  const plan = { kind: "concept", chain, liveAmount: ethUsdcish && inNamed && outNamed, pair: inNamed && outNamed ? `${IN.disp}/${OUT.disp}` : null };

  if (scn.bridgeOnly || (bridgeWord && !swapWord && !(inNamed && outNamed))) {
    const tok = inNamed ? IN : null;
    const [src, dst] = chains;
    const fromTo = src && dst ? ` from ${src} to ${dst}` : src ? ` from ${src}` : "";
    const what = `moving ${tok ? `${amt}${tok.disp}` : "funds"}${fromTo}`;
    const cctp = tok && tok.fam === "USDC" && (!src || CCTP_CHAINS.has(src)) && (!dst || CCTP_CHAINS.has(dst));
    if (cctp) {
      plan.route = "Circle CCTP"; plan.venues = ["Circle CCTP"]; docs.add("cctp");
      plan.answer = `The best route for ${what} is Circle CCTP, which burns the USDC on the source chain and mints native USDC on the destination chain.`;
    } else {
      plan.route = "bridge aggregator (LI.FI, Bungee)"; plan.venues = ["LI.FI", "Bungee"]; docs.add("lifi");
      plan.answer = `The best route for ${what} is a bridge aggregator such as LI.FI or Bungee, which compares Across, Stargate and other bridges for the lowest cost.`;
    }
    plan.chain = src || chain;
  } else if (cross) {
    const [src, dst] = chains;
    const tokens = inNamed && outNamed;
    let s1, bridged = null;
    if (tokens && src && dst && src === "Ethereum") {
      bridged = OUT;
      s1 = `Swap then bridge is cheaper here: swap ${IN.disp} to ${OUT.disp} on Ethereum mainnet, where the pools are deepest, then bridge the ${OUT.disp} to ${dst}.`;
      plan.route = `swap on Ethereum mainnet, then bridge ${OUT.disp} to ${dst}`;
    } else if (tokens && src && dst && dst === "Ethereum") {
      bridged = IN;
      s1 = `Bridge then swap is cheaper here: bridge the ${IN.disp} to Ethereum mainnet, then swap it for ${OUT.disp} there, where the pools are deepest.`;
      plan.route = `bridge ${IN.disp} to Ethereum mainnet, then swap`;
    } else {
      s1 = "Swap then bridge is usually cheaper: swap on the chain with the deeper liquidity, usually Ethereum mainnet, then bridge the stablecoins.";
      plan.route = "swap on Ethereum mainnet, then bridge stablecoins";
    }
    plan.answer = `${s1} ${!bridged || STABLE.has(bridged.fam) ? "A deeper pool gives less price impact, while stablecoins bridge at low cost and carry no price risk during the transfer." : "A deeper pool gives less price impact on the swap."}`;
    plan.venues = [...CHAIN_ROUTES.Ethereum.venues, "Circle CCTP"];
    ["oneinch", "cow", "cctp"].forEach((d) => docs.add(d));
    plan.chain = "Ethereum";
  } else if (chainChoice) {
    // Ethereum mainnet has the deepest pools, an L2 costs less gas: lead with mainnet unless the order is known to be small.
    const rowFor = (c) => (c === "Ethereum" && inNamed && outNamed && ethereumPairRow(IN.fam, OUT.fam)) || CHAIN_ROUTES[c] || otherChainRow(c);
    const pairText = inNamed && outNamed ? `${amt}${IN.disp} to ${OUT.disp}` : inNamed ? `selling ${amt}${IN.disp}` : outNamed ? `buying ${OUT.disp}` : "a swap";
    const usd = notionalUsd(text, scn, inNamed);
    const small = usd != null && usd < 10000;
    let lead = chains.includes("Ethereum") ? "Ethereum" : chains[0];
    let other = chains.find((c) => c !== lead);
    if (lead === "Ethereum" && small) [lead, other] = [other, lead];
    const lr = rowFor(lead), or = rowFor(other);
    if (lead === "Ethereum") plan.answer = `The best route for ${pairText} is on Ethereum mainnet, where the pools are deepest: ${lr.is}. ${other} costs less gas for a small order, through ${or.short}.`;
    else if (other === "Ethereum") plan.answer = `The best route for ${pairText} is on ${lead}, where gas costs less for a small order: ${lr.is}. Ethereum mainnet has the deepest pools for a large order, through ${or.short}.`;
    else plan.answer = `The best route for ${pairText} on ${lead} is ${lr.is}. On ${other} the route is ${or.short}.`;
    plan.route = lr.route;
    plan.venues = lr.venues;
    plan.chain = lead;
    plan.liveAmount = lead === "Ethereum" && inNamed && outNamed && IN.fam === "ETH" && OUT.fam === "USDC";
    [...lr.docs, ...or.docs].forEach((d) => docs.add(d));
  } else {
    const row = (chain === "Ethereum" && inNamed && outNamed && ethereumPairRow(IN.fam, OUT.fam)) || CHAIN_ROUTES[chain] || otherChainRow(chain);
    const pairText = inNamed && outNamed ? `${amt}${IN.disp} to ${OUT.disp}` : inNamed ? `selling ${amt}${IN.disp}` : outNamed ? `buying ${OUT.disp}` : "a swap";
    const usd = notionalUsd(text, scn, inNamed);
    const large = LARGE.test(text) || SIZE_TOOLS.test(text) || (usd != null && usd >= 100000) || (IMPACT.test(text) && !(usd != null && usd < 10000));
    const mev = MEV_RE.test(text);
    const aggVsDex = /\baggregators?\b/i.test(text) && /\b(?:or|vs\.?|versus|instead\s+of|rather\s+than|compared\s+(?:to|with)|better\s+than)\b/i.test(text) && (/\b(?:dex|dexes|pool|amm|venue|exchange)\b/i.test(text) || (scn.mentions || []).some((m) => !m.generic && !m.bridge));
    const cow = COW_CHAINS.has(chain);
    const s1 = `The best route for ${pairText} on ${chain} is ${aggVsDex && row.aggIs ? row.aggIs : row.is}.`;
    let s2 = "";
    if (large) {
      s2 = `For a large order, an aggregator that splits it across pools, a TWAP or an RFQ/OTC desk cuts price impact${cow ? ", while CoW Protocol batch auctions protect it from MEV" : ""}.`;
      if (cow) docs.add("cow");
    } else if (aggVsDex && !row.aggIs) {
      s2 = `An aggregator such as ${row.agg} is the better default over a single DEX, because it compares the pools and splits the order when that returns more.`;
    } else if (mev && cow) {
      s2 = "CoW Protocol batch auctions protect the order from MEV such as sandwich attacks.";
      docs.add("cow");
    }
    plan.answer = s2 ? `${s1} ${s2}` : s1;
    plan.route = aggVsDex && row.aggRoute ? row.aggRoute : row.route;
    plan.venues = row.venues;
    row.docs.forEach((d) => docs.add(d));
  }
  plan.sources = [...docs].map((d) => CONCEPT_DOCS[d]);
  return plan;
}
