// Rules that read the swap data a question carries (quotes, gas costs, fees, pool reserves, slippage) and
// compute each route in code. No model is used: venues come from a keyword table, numbers from regular
// expressions with their units and nearby words, and every result from plain arithmetic.

// Venue keyword table. Order matters: longer and more specific names first.
const VENUES = [
  { re: /\buniswap\s*x\b/gi, name: "UniswapX", key: "uniswapx" },
  { re: /\buniswap\s*v\.?\s*4\b|\buni\s*v4\b/gi, name: "Uniswap V4", key: "uniV4" },
  { re: /\buniswap\s*v\.?\s*3\b|\buni\s*v3\b|\buniv3\b/gi, name: "Uniswap V3", key: "uniV3" },
  { re: /\buniswap\s*v\.?\s*2\b|\buni\s*v2\b|\buniv2\b/gi, name: "Uniswap V2", key: "uniV2" },
  { re: /\buniswap\b/gi, name: "Uniswap", key: "uni" },
  { re: /\bsushi\s*swap\b|\bsushi\b/gi, name: "SushiSwap", key: "sushi" },
  { re: /\bcurve(?:\s*(?:finance|tricrypto(?:\s*usdc)?|tri-?crypto(?:\s*usdc)?|tricryptousdc|3pool))?\b/gi, name: "Curve", key: "curve" },
  { re: /\bbalancer(?:\s*v[23])?\b/gi, name: "Balancer", key: "balancer" },
  { re: /\b1inch\b/gi, name: "1inch", key: "1inch" },
  { re: /\bmatcha\b|\b0x\s*(?:api|protocol|swap)\b|\b0x(?=\s|[:,)])(?![0-9a-fA-F]{6})/gi, name: "0x", key: "0x" },
  { re: /\bcow\s*(?:swap|protocol)\b|\bcowswap\b/gi, name: "CoW Protocol", key: "cow" },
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
  { re: /\bli\.?fi\b/gi, name: "LI.FI", key: "lifi" },
];
// Generic labels such as "Pool A", "Route 2" or "Venue B". The letter must be a capital so "a route a user takes" is not a label.
const GENERIC = /\b([Pp]ool|[Rr]oute|[Vv]enue|DEX|[Dd]ex|[Oo]ption|[Pp]ath|[Ee]xchange|[Aa]ggregator|[Qq]uote|[Ss]ource|AMM|[Mm]arket|[Pp]rotocol)\s*#?\s*([A-Z]|\d{1,2})(?![\w,.]\d|\w)/g;

const TIER_POOL = /\b(?:the\s+|a\s+)?(0\.01|0\.05|0\.30?|1)\s*(?:%|(bps))\s*(?:fee\s*)?(?:tier\s*)?pool\b/gi;
const NOUN = /\b(?:an?|the|one|another)\s+((?:direct|single|on-?chain|private|rfq|otc)?\s*(?:aggregator|pool|dex|amm|rfq\s*(?:quote|maker|desk)?|market\s*maker|cex|centrali[sz]ed\s*exchange|router|solver|intent\s*(?:protocol|auction)|bridge))\b(?!\s*(?:fee|reserves?|of|with\s*reserves))/gi;
const V3_TIERS = { "0.01": 100, "0.05": 500, "0.3": 3000, "0.30": 3000, "1": 10000, "1.0": 10000 };
const BPS_TIERS = { "1": 100, "5": 500, "30": 3000, "100": 10000 };
export const tierLabel = (fee) => ({ 100: "0.01%", 500: "0.05%", 3000: "0.3%", 10000: "1%" })[fee] || `${fee / 10000}%`;

// Find venue mentions with their positions. Uniswap V3 mentions pick up an adjacent fee tier.
export function findMentions(text) {
  const found = [];
  for (const v of VENUES) {
    v.re.lastIndex = 0;
    let m;
    while ((m = v.re.exec(text))) found.push({ start: m.index, end: m.index + m[0].length, name: v.name, key: v.key, raw: m[0] });
  }
  // A fee tier written alone ("the 0.05% pool") is a Uniswap V3 pool when the question names no other tiered venue.
  TIER_POOL.lastIndex = 0;
  let tp;
  while ((tp = TIER_POOL.exec(text))) {
    const tier = tp[2] ? BPS_TIERS[tp[1]] : V3_TIERS[tp[1]];
    if (tier) found.push({ start: tp.index, end: tp.index + tp[0].length, name: `Uniswap V3 ${tierLabel(tier)}`, key: "uniV3", tier, raw: tp[0], tierPool: true });
  }
  // Unnamed venues written as nouns: "an aggregator", "a direct pool", "the RFQ market maker".
  NOUN.lastIndex = 0;
  let nn;
  while ((nn = NOUN.exec(text))) {
    const label = nn[1].replace(/\s+/g, " ").toLowerCase();
    found.push({ start: nn.index, end: nn.index + nn[0].length, name: `the ${label}`, key: `noun:${label}`, raw: nn[0], generic: true, noun: true });
  }
  GENERIC.lastIndex = 0;
  let g;
  while ((g = GENERIC.exec(text))) {
    const word = g[1].length <= 3 ? g[1].toUpperCase() : g[1][0].toUpperCase() + g[1].slice(1).toLowerCase();
    found.push({ start: g.index, end: g.index + g[0].length, name: `${word} ${g[2]}`, key: `label:${word} ${g[2]}`.toLowerCase(), raw: g[0], generic: true });
  }
  const nouns = new Set(found.filter((m) => m.noun).map((m) => m.key));
  if (nouns.size < 2 || found.some((m) => !m.generic && !m.tierPool)) for (let i = found.length - 1; i >= 0; i--) if (found[i].noun) found.splice(i, 1);
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const out = [];
  for (const m of found) {
    const last = out[out.length - 1];
    if (last && m.start < last.end) continue; // overlapping match: keep the earlier, longer one
    out.push(m);
  }
  // Merge "Route A (Uniswap V3)" or "Uniswap V3 pool A" into one mention.
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && m.start - last.end <= 4 && /^[\s:(,-]*$/.test(text.slice(last.end, m.start)) && (last.generic !== m.generic)) {
      const label = last.generic ? last : m;
      const named = last.generic ? m : last;
      merged[merged.length - 1] = { ...named, start: last.start, end: m.end, name: `${label.name} (${named.name})`, key: label.key, label: label.name, generic: false };
      continue;
    }
    merged.push(m);
  }
  for (const m of merged) attachTier(text, m);
  return merged;
}

function attachTier(text, m) {
  if (!/^uniV3|^uniV4|^pancake/.test(m.key) && !/Uniswap V3|Uniswap V4|PancakeSwap/.test(m.name)) return;
  const after = text.slice(m.end, m.end + 40);
  const before = text.slice(Math.max(0, m.start - 30), m.start);
  let tier = null, used = null;
  let a = /^\s*[(,:-]?\s*(?:pool\s*)?(?:with\s*)?(?:the\s*|a\s*)?(?:fee\s*tier\s*(?:of\s*)?|tier\s*)?(\d+(?:\.\d+)?)\s*(%|bps|bp\b)/i.exec(after);
  if (a) { tier = a[2] === "%" ? V3_TIERS[a[1]] : BPS_TIERS[a[1]]; used = [m.end, m.end + a[0].length]; }
  if (!tier && (a = /^\s*[(,:-]?\s*(?:fee\s*)?(?:tier\s*)?(100|500|3000|10000)\b(?![,.]\d)/i.exec(after))) { tier = Number(a[1]); used = [m.end, m.end + a[0].length]; }
  if (!tier && (a = /(\d+(?:\.\d+)?)\s*(%|bps)\s*(?:fee\s*tier\s*|fee\s*)?(?:on\s*|of\s*)?(?:the\s*)?$/i.exec(before))) { tier = a[2] === "%" ? V3_TIERS[a[1]] : BPS_TIERS[a[1]]; used = [m.start - (before.length - a.index), m.start]; }
  if (tier) { m.tier = tier; m.name = `${m.name} ${tierLabel(tier)}`; m.tierSpan = used; }
}

// Section: numbers
const NUM_RE = /(?<![\w.$])(\$\s?|US\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?(?:e[+-]?\d+)?)(\s?(?:k|K|thousand|M|MM|mm|mn|million|bn|billion)\b)?/g;
const SUFFIX = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

export function parseNumber(s) {
  const m = /^\s*\$?\s*([\d,]+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(k|thousand|m|mm|mn|million|bn|billion)?\s*$/i.exec(String(s));
  if (!m) return NaN;
  return Number(m[1].replace(/,/g, "")) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
}

function sentenceBounds(text) {
  const out = [];
  const re = /(?<!\d)\.(?!\d)|[;\n!?]/g;
  let start = 0, m;
  while ((m = re.exec(text))) { out.push([start, m.index + 1]); start = m.index + 1; }
  out.push([start, text.length]);
  return out;
}

function unitAfter(after) {
  let m;
  if ((m = /^\s*(%|percent\b|per\s*cent\b)/i.exec(after))) return { unit: "pct", len: m[0].length };
  if ((m = /^\s*(bps|bp|basis\s*points?)\b/i.exec(after))) return { unit: "bps", len: m[0].length };
  if ((m = /^\s*gwei\b/i.exec(after))) return { unit: "gwei", len: m[0].length };
  if ((m = /^\s*(?:USDC\s*)?(?:base|raw|atomic|smallest|integer)\s*units?\b|^\s*units?\s*of\s*USDC\b|^\s*micro-?USDC\b/i.exec(after))) return { unit: "raw", len: m[0].length };
  if ((m = /^\s*(?:USDC|USDT|USD|US\s*dollars?|dollars?)\b/i.exec(after))) {
    const per = /^\s*(?:\/|per\s+)(?:1\s+)?W?ETH\b/i.exec(after.slice(m[0].length));
    return { unit: "usd", len: m[0].length + (per ? per[0].length : 0), perEth: Boolean(per) };
  }
  if ((m = /^\s*(?:gas\s*units?|units?\s*of\s*gas|gas\b)/i.exec(after))) return { unit: "gasUnits", len: m[0].length };
  if ((m = /^\s*units?\b/i.exec(after))) return { unit: "units", len: m[0].length };
  if ((m = /^\s*(?:W?ETH|ether)\b/i.exec(after))) return { unit: "eth", len: m[0].length };
  if ((m = /^\s*(?:W?BTC|USDT|DAI|stETH|wstETH|rETH|LINK|UNI|SOL|ARB|OP|MATIC|POL|PEPE|SHIB|AAVE|tokens?|shares?|contracts?)\b/i.exec(after))) return { unit: "other", len: m[0].length };
  if ((m = /^\s*wei\b/i.exec(after))) return { unit: "wei", len: m[0].length };
  return { unit: "", len: 0 };
}

const CTX = {
  gas: /\bgas\b|network\s*(?:fee|cost)|execution\s*cost|transaction\s*(?:fee|cost)|\btx\s*(?:fee|cost)|miner\s*fee/i,
  fee: /\bfees?\b|commission|charges?\b|spread|surcharge|take\s*rate/i,
  reserve: /reserves?|liquidity|\bholds?\b|holding|contains?|\bdepth\b|\btvl\b|balances?|pool\s*(?:has|with|of)|\bdeep\b/i,
  impact: /price\s*impact|\bimpact\b|\bslippage\b(?!\s*tolerance)/i,
  tolerance: /slippage\s*(?:tolerance|limit|setting)|\btolerance\b|max(?:imum)?\s*slippage|slippage\s*(?:of|at|set)/i,
  ethPrice: /(?:\bETH|\bether)\s*(?:\/\s*USDC?|-USD)?\s*(?:spot\s*|market\s*|mid\s*|oracle\s*|reference\s*)?price\s*(?:is|of|at|=|:|was)?\s*(?:about|around|approximately|roughly|~)?\s*$|price\s*of\s*(?:1\s*)?(?:ETH|ether)\s*(?:is|=|of|at|:)?\s*(?:about|around|~)?\s*$|(?:\bETH|\bether)\s*(?:is\s*)?(?:trading|trades|priced|valued|worth)\s*(?:at|of)?\s*(?:about|around|~)?\s*$|(?:\bETH|\bether)\s*(?:\/\s*USD|USD)\s*(?:is|=|:|at)?\s*$|assum\w*\s*(?:an?\s*)?(?:ETH|ether)\s*(?:price\s*)?(?:of|at|=)?\s*$|with\s*(?:ETH|ether)\s*at\s*$/i,
  input: /\b(?:sell|selling|sold|swap|swapping|trade|trading|exchange|exchanging|convert|converting|input|amount\s*in|size|of|for|exactly|routing|route)\s*(?:exactly\s*|of\s*)?$/i,
};

// Read every number with its unit and its context words, then attach it to a route or to the question as a whole.
export function parseScenario(question) {
  const text = String(question || "");
  const mentions = findMentions(text);
  const sentences = sentenceBounds(text);
  const skip = mentions.flatMap((m) => (m.tierSpan ? [m.tierSpan] : []));
  const nums = [];
  NUM_RE.lastIndex = 0;
  let m;
  while ((m = NUM_RE.exec(text))) {
    const start = m.index, end = start + m[0].length;
    if (skip.some(([a, b]) => start >= a && start < b)) continue;
    if (mentions.some((x) => start >= x.start && start < x.end)) continue;
    const next = text.slice(end, end + 2);
    if (/^[A-Za-z]/.test(next) && !/^(?:%|k\b|m\b|gwei|bps|bp|e[th]|E[TH]|wei)/i.test(text.slice(end, end + 5))) {
      const u0 = unitAfter(text.slice(end, end + 40));
      if (!u0.unit) continue; // 0x addresses, 2nd, 3x and similar
    }
    if (/^[-/:]\d/.test(next) || /\d[-/:]$/.test(text.slice(Math.max(0, start - 2), start))) continue; // dates, times, ratios
    const pre = text.slice(Math.max(0, start - 60), start);
    if (/\bblock\s*(?:number|height)?\s*#?\s*$/i.test(pre) || /\b(?:19|20)\d\d$/.test(m[2]) && /\b(?:in|on|of|since|year)\s*$/i.test(pre)) continue;
    let value = parseNumber(m[0]);
    if (!Number.isFinite(value)) continue;
    const u = unitAfter(text.slice(end, end + 40));
    let unit = u.unit;
    const dollar = Boolean(m[1]) || /(?:^|[^C])\bUSD\s*$|US\$\s*$/i.test(text.slice(Math.max(0, start - 6), start)) || /^\s*(?:USD|US\s*dollars?|dollars?)\b(?!C)/i.test(text.slice(end, end + 12));
    if (m[1] || /(?:USDC|USD|US\$)\s*$/i.test(text.slice(Math.max(0, start - 6), start))) unit = unit === "pct" ? "pct" : unit === "raw" ? "raw" : "usd";
    if (/(?:ETH|WETH)\s*$/.test(text.slice(Math.max(0, start - 5), start)) && !unit) unit = "eth";
    if (unit === "bps") { value /= 100; unit = "pct"; }
    nums.push({ start, end: end + u.len, value, unit, perEth: Boolean(u.perEth), dollar, raw: m[0].trim() });
  }

  const sentenceOf = (pos) => sentences.findIndex(([a, b]) => pos >= a && pos < b);
  const scn = { amountIn: null, ethPrice: null, gasGwei: null, tolerancePct: null, impactPct: null, routes: new Map(), notes: [], mentions };
  const routeFor = (mention) => {
    const key = mention ? mention.key + (mention.tier ? `:${mention.tier}` : "") : "__implicit__";
    if (!scn.routes.has(key)) scn.routes.set(key, { key, venueKey: mention?.key || null, tier: mention?.tier || null, name: mention ? mention.name : null, outs: [], gasUsd: null, gasEth: null, gasUnits: null, gasGwei: null, feePct: null, fixedFeeUsd: null, impactPct: null, reserveEth: null, reserveUsdc: null, feeIncluded: null, perEth: null, firstPos: mention ? mention.start : 1e9 });
    return scn.routes.get(key);
  };

  let carry = { sentence: -1, kind: null, unit: null };
  let lastMention = null;
  for (let i = 0; i < nums.length; i++) {
    const n = nums[i];
    const si = sentenceOf(n.start);
    const [sa, sb] = sentences[si] || [0, text.length];
    const prevEnd = Math.max(sa, i > 0 ? nums[i - 1].end : 0, ...mentions.filter((x) => x.end <= n.start).map((x) => x.end).slice(-1));
    const pre = text.slice(Math.max(prevEnd, n.start - 45), n.start);
    const nextStart = Math.min(sb, i + 1 < nums.length ? nums[i + 1].start : text.length, ...mentions.filter((x) => x.start >= n.end).map((x) => x.start).slice(0, 1));
    const post = text.slice(n.end, Math.min(nextStart, n.end + 30));
    const tail = pre.split(/\band\b|,|;|\bwhile\b|\bbut\b|\bwhereas\b|\bversus\b|\bvs\.?/i).pop();
    const near = `${tail} ${post}`;
    const sentText = text.slice(sa, sb);

    // Classify.
    let kind = null;
    if (n.unit === "other") kind = null;
    else if (n.unit === "gwei") kind = "gasPrice";
    else if (n.unit === "pct") {
      if (/^\s*(?:swap\s*|lp\s*|pool\s*|protocol\s*|trading\s*|venue\s*|aggregator\s*)?fees?\b/i.test(post)) kind = "feePct";
      else if (/^\s*(?:of\s*)?(?:price\s*)?impact\b/i.test(post)) kind = "impact";
      else if (CTX.tolerance.test(tail) || /^\s*(?:slippage\s*)?tolerance|^\s*max(?:imum)?\s*slippage/i.test(post)) kind = "tolerance";
      else if (CTX.impact.test(near)) kind = "impact";
      else if (CTX.fee.test(near) && !CTX.gas.test(tail.slice(-15))) kind = "feePct";
      else if (/\bslippage\b/i.test(sentText) && !/\bfee/i.test(sentText)) kind = "tolerance";
      else if (/\bfee/i.test(sentText)) kind = "feePct";
      else kind = "pctOther";
    } else if (n.unit === "gasUnits" || (n.unit === "units" && (CTX.gas.test(near) || CTX.gas.test(sentText))) || ((!n.unit || n.unit === "units") && carry.sentence === si && carry.kind === "gasUnits" && n.value >= 1000)) kind = "gasUnits";
    else if (n.unit === "usd" && CTX.ethPrice.test(pre)) kind = "ethPrice";
    else if (n.unit === "usd" && n.dollar && /(?:\b1\s*)?(?:\bETH|\bether)\s*(?:=|@|at|:)\s*(?:about|around|~)?\s*$/i.test(pre) && !/^\s*(?:USD\s*)?(?:on|via|through|at|from)\s/i.test(post)) kind = "ethPrice";
    else if (!n.unit && CTX.ethPrice.test(pre) && n.value > 50) kind = "ethPrice";
    else if (n.unit === "eth" || n.unit === "wei") {
      const v = n.unit === "wei" ? n.value / 1e18 : n.value;
      n.value = v;
      if (CTX.gas.test(pre.slice(-30)) || /^\s*(?:in|of|for)?\s*gas\b/i.test(post)) kind = "gasEth";
      else if (CTX.reserve.test(pre)) kind = "reserveEth";
      else if (carry.sentence === si && carry.kind === "reserve") kind = "reserveEth";
      else kind = "ethAmount";
    } else if (n.unit === "usd" || n.unit === "raw" || n.unit === "units" || !n.unit) {
      const gasNear = CTX.gas.test(pre.slice(-30)) || /^\s*(?:USDC|USD)?\s*(?:in|of|for|worth\s*of)?\s*gas\b|^\s*(?:gas|network)\s*(?:fee|cost)/i.test(post);
      const feeNear = !gasNear && (/(?:fee|commission|charge)s?\s*(?:of|is|:|=)?\s*$/i.test(pre) || /^\s*(?:USDC|USD)?\s*(?:fixed\s*)?(?:fee|commission)/i.test(post));
      if (gasNear) kind = n.unit === "usd" || n.unit === "raw" || n.value < 1000 ? "gasUsd" : "gasUnits";
      else if (feeNear && n.unit !== "raw") kind = "fixedFeeUsd";
      else if (CTX.reserve.test(pre) || (carry.sentence === si && carry.kind === "reserve")) kind = "reserveUsdc";
      else if (carry.sentence === si && carry.kind === "gasUsd" && carry.unit === n.unit && !/\b(?:quote|return|output|receive|get|gives?|offers?|yield)/i.test(pre)) kind = "gasUsd";
      else if (!n.unit && n.value < 50 * (scn.amountIn || 1) && !/\b(?:quote|quotes|returns?|outputs?|gives?|offers?|yields?|receive)\s*$/i.test(tail)) kind = null;
      else kind = "out";
    }
    if (!kind) continue;
    n.kind = kind;
    carry = { sentence: si, kind: kind.startsWith("reserve") ? "reserve" : kind, unit: n.unit };

    // Global values.
    if (kind === "ethPrice") { scn.ethPrice = n.value; continue; }
    if (kind === "tolerance") { scn.tolerancePct = n.value; continue; }
    if (kind === "ethAmount") {
      if (scn.amountIn == null && n.value > 0 && n.value < 1e6 && (CTX.input.test(pre) || /^\s*(?:W?ETH|ether)\s*(?:\(|,)?\s*(?:for|to|into|->|→|=)/i.test(text.slice(n.end - 6, n.end + 12)) || i === 0)) scn.amountIn = n.value;
      continue;
    }
    if (kind === "pctOther") continue;

    // Route attachment: the mention right after the number when only a connector word separates them,
    // otherwise the last mention before it in the same sentence, then the next one in the sentence, then the last one seen.
    const nextM = mentions.find((x) => x.start >= n.end);
    const between = nextM ? text.slice(n.end, nextM.start) : "";
    let target = null;
    if (nextM && sentenceOf(nextM.start) === si && /^\s*(?:USDC|USD|dollars)?\s*(?:base\s*units\s*)?(?:for\s+(?:selling\s+)?[\d.,]+\s*W?ETH\s+)?(?:of\s*output\s*|output\s*|in\s*gas\s*|of\s*gas\s*|gas\s*)?(?:on|via|from|at|through|using|in|with|for|by)\s+(?:the\s+|an?\s+)?$/i.test(between)) target = nextM;
    if (!target) target = [...mentions].reverse().find((x) => x.end <= n.start && sentenceOf(x.start) === si) || null;
    if (!target && nextM && sentenceOf(nextM.start) === si) target = nextM;
    if (!target && (kind === "gasPrice")) { scn.gasGwei = n.value; continue; }
    if (!target && kind === "impact" && mentions.length !== 1) { scn.impactPct = n.value; continue; }
    if (!target) target = [...mentions].reverse().find((x) => x.end <= n.start) || null;
    lastMention = target || lastMention;
    const r = routeFor(target);
    if (kind === "out") {
      let v = n.value, unit = n.unit;
      const amt = scn.amountIn || 1;
      if (unit === "raw" || ((unit === "" || unit === "units") && Number.isInteger(v) && v / amt > 200000)) { v = v / 1e6; unit = "usd"; }
      if (n.perEth || /^\s*(?:USDC|USD)?\s*(?:\/|per)\s*(?:1\s*)?W?ETH\b/i.test(post) || /\b(?:price|rate)\s*(?:of|is|:|=)?\s*$/i.test(pre)) r.perEth = v;
      else r.outs.push(v);
    } else if (kind === "gasUsd") r.gasUsd = n.unit === "raw" ? n.value / 1e6 : n.value;
    else if (kind === "gasEth") r.gasEth = n.value;
    else if (kind === "gasUnits") r.gasUnits = n.value;
    else if (kind === "gasPrice") r.gasGwei = n.value;
    else if (kind === "feePct") r.feePct = n.value;
    else if (kind === "fixedFeeUsd") r.fixedFeeUsd = n.value;
    else if (kind === "impact") r.impactPct = n.value;
    else if (kind === "reserveEth") r.reserveEth = n.value;
    else if (kind === "reserveUsdc") r.reserveUsdc = n.value;
  }

  // Fee wording per route sentence.
  for (const r of scn.routes.values()) {
    const ms = mentions.filter((x) => x.key + (x.tier ? `:${x.tier}` : "") === r.key);
    const sents = new Set(ms.map((x) => sentenceOf(x.start)));
    const txt = [...sents].map((s) => text.slice(...sentences[s])).join(" ");
    if (/(?:after|net\s*of|including|includes|inclusive\s*of)\s*(?:all\s*|the\s*|its\s*)?(?:swap\s*|lp\s*|pool\s*|protocol\s*)?fees?|fees?\s*(?:are\s*|is\s*)?(?:already\s*)?(?:included|deducted|accounted)/i.test(txt)) r.feeIncluded = true;
    if (/before\s*(?:the\s*)?(?:swap\s*)?fees?|excluding\s*(?:the\s*)?fees?|pre-?fee|gross\s*(?:of\s*fees)?|plus\s*(?:a\s*)?\d/i.test(txt)) r.feeIncluded = false;
  }
  // A single gas price stated inside one route sentence while other routes have gas units is a global price.
  const gw = [...scn.routes.values()].filter((r) => r.gasGwei != null);
  if (scn.gasGwei == null && gw.length === 1 && [...scn.routes.values()].filter((r) => r.gasUnits != null).length > 1) { scn.gasGwei = gw[0].gasGwei; gw[0].gasGwei = null; }
  if (scn.impactPct == null && /price\s*impact/i.test(text) && scn.routes.size === 1) { /* attached to the route already */ }

  const q = text.toLowerCase();
  scn.amountIn = scn.amountIn || 1;
  scn.wantsNet = /\bnets?\b|\bnetting\b|after\s*(?:all\s*)?(?:gas|fees?|costs?|execution)|including\s*(?:gas|fees?|costs?)|minus\s*gas|less\s*gas|net\s*of|effective\s*(?:output|amount|proceeds|price)|gas-?\s*adjusted|fee-?\s*adjusted|accounting\s*for\s*(?:gas|fees?|costs?)|take-?\s*home|end\s*up\s*with|actually\s*(?:receive|get|end)/i.test(q);
  scn.wantsMin = /minimum\s*(?:amount|output|received|out|receive|usdc)|min(?:imum)?\s*received|amountoutminimum|amount\s*out\s*min|at\s*least\s*how\s*much|worst[- ]case|guaranteed\s*(?:output|minimum)|lowest\s*acceptable/i.test(q) && scn.tolerancePct != null;
  scn.mentionsGas = /\bgas\b|after\s*(?:all\s*)?(?:fees?|costs?)|\bnet\b|execution\s*cost/i.test(q);
  scn.reverse = /\b(?:sell|selling|swap|swapping|convert|converting|trade|trading|exchange)\s*(?:exactly\s*)?[\d,.]*\s*(?:k\s*)?(?:USDC|USD\s*coin)\s*(?:for|to|into|->|→)\s*W?ETH\b|\bbuy(?:ing)?\s*(?:[\d,.]+\s*)?W?ETH\s*(?:with|using)\s*(?:[\d,.]+\s*)?USDC\b|USDC\s*(?:->|→|to)\s*W?ETH\b|how\s*much\s*(?:W?ETH|ether)\s*(?:for|can|will|would|do)/i.test(text);
  const otherPair = /\b(WBTC|BTC|DAI|USDT|LINK|UNI|stETH|wstETH|PEPE|SHIB|ARB|OP|MATIC|SOL)\b/.exec(text);
  scn.otherAsset = otherPair && !/\bWBTC\/USDC\/WETH\b|tricrypto/i.test(text) ? otherPair[1] : null;
  scn.otherChain = (/\b(arbitrum|optimism|base\b|polygon|bsc|bnb\s*chain|avalanche|solana|zksync|linea|scroll|blast|unichain)\b/i.exec(text) || [])[1] || null;
  scn.routes = [...scn.routes.values()].sort((a, b) => a.firstPos - b.firstPos);
  for (const r of scn.routes) if (!r.name) r.name = r.reserveEth != null ? "the pool" : "the quoted route";
  return scn;
}

// Markdown, pipe or tab tables: "Venue | Output (USDC) | Gas (USD)".
export function parseTable(question) {
  const lines = String(question || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => /\|/.test(l) || /\t/.test(l));
  if (lines.length < 2) return null;
  const rows = lines.map((l) => l.replace(/^\||\|$/g, "").split(/\s*\|\s*|\t+/).map((c) => c.trim())).filter((r) => r.length >= 2 && !r.every((c) => /^:?-{2,}:?$/.test(c) || c === ""));
  const headerIdx = rows.findIndex((r) => r.filter((c) => /[a-z]/i.test(c) && !/^\$?[\d,.]+\s*\w{0,5}$/.test(c)).length === r.length);
  if (headerIdx < 0) return null;
  const header = rows[headerIdx].map((h) => h.toLowerCase());
  const role = header.map((h) => {
    if (/gas/.test(h) && /gwei/.test(h)) return "gasGwei";
    if (/gas/.test(h) && /eth/.test(h) && !/usd/.test(h)) return "gasEth";
    if (/gas/.test(h) && /(unit|limit|used|estimate)/.test(h) && !/usd|\$/.test(h)) return "gasUnits";
    if (/gas/.test(h)) return "gasUsd";
    if (/impact|slippage/.test(h)) return "impactPct";
    if (/fee/.test(h) && /%|bps|pct|percent|tier/.test(h)) return "feePct";
    if (/fee/.test(h)) return /usd|\$|usdc/.test(h) ? "fixedFeeUsd" : "feePct";
    if (/reserve|liquidity/.test(h) && /eth/.test(h)) return "reserveEth";
    if (/reserve|liquidity/.test(h) && /usd/.test(h)) return "reserveUsdc";
    if (/price|rate|per\s*eth/.test(h)) return "perEth";
    if (/out|quote|receive|amount|usdc|return|buy|proceeds|result/.test(h)) return /base|raw|units|6\s*dec/.test(h) ? "outRaw" : "out";
    if (/venue|dex|route|pool|source|exchange|name|protocol|path|aggregator|market/.test(h)) return "name";
    return null;
  });
  if (!role.includes("name")) role[0] = role[0] || "name";
  if (!role.some((r) => r && r.startsWith("out")) && !role.includes("perEth") && !role.includes("reserveEth")) return null;
  const routes = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const route = { key: `table:${routes.length}`, name: null, outs: [], gasUsd: null, gasEth: null, gasUnits: null, gasGwei: null, feePct: null, fixedFeeUsd: null, impactPct: null, reserveEth: null, reserveUsdc: null, feeIncluded: null, perEth: null };
    r.forEach((cell, i) => {
      const k = role[i];
      if (!k) return;
      if (k === "name") { route.name = cell.replace(/\*\*/g, "").trim(); return; }
      const v = parseNumber(cell.replace(/[%$]|usdc|usd|gwei|eth|bps/gi, "").trim());
      if (!Number.isFinite(v)) return;
      if (k === "out") route.outs.push(v);
      else if (k === "outRaw") route.outs.push(v / 1e6);
      else if (k === "feePct") route.feePct = /bps/i.test(cell) || /bps/.test(header[i]) ? v / 100 : v;
      else route[k] = v;
    });
    if (route.name) {
      const mm = findMentions(route.name)[0];
      if (mm) { route.venueKey = mm.key; route.tier = mm.tier || null; }
      routes.push(route);
    }
  }
  if (!routes.length) return null;
  const feeHeader = header.find((h) => /fee/.test(h)) || "";
  if (/after|incl|net/.test(feeHeader) || header.some((h) => /net\s*of\s*fee|after\s*fee/.test(h))) routes.forEach((r) => (r.feeIncluded = true));
  return routes;
}

// Embedded JSON: {"quotes":[{"venue":"Uniswap V3","amount_out":"3412550000","gas_usd":4.2}]}
export function parseJsonQuotes(question) {
  const text = String(question || "");
  const routes = [];
  const starts = [...text.matchAll(/[[{]/g)].map((m) => m.index).slice(0, 20);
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
      const nameKey = keys.find((k) => /^(venue|name|dex|route|pool|source|exchange|protocol|aggregator|market|path)$/i.test(k) && typeof node[k] === "string");
      const outKey = keys.find((k) => /^(amount_?out|amountout|out|output|quote|buy_?amount|to_?amount|received|usdc_?out|return|proceeds|amount)$/i.test(k));
      if ((nameKey || keyName) && outKey) {
        const raw = node[outKey];
        let v = Number(String(raw).replace(/,/g, ""));
        const isRaw = /raw|base|wei|units/i.test(outKey) || (typeof raw === "string" && /^\d{9,}$/.test(raw)) || (Number.isInteger(v) && v > 2e8);
        if (isRaw) v /= 1e6;
        const num = (re) => { const k = keys.find((x) => re.test(x)); return k == null ? null : Number(String(node[k]).replace(/[,$%]/g, "")); };
        const route = { key: `json:${routes.length}`, name: nameKey ? node[nameKey] : keyName, outs: Number.isFinite(v) ? [v] : [], gasUsd: num(/^gas_?(usd|cost_?usd|cost|fee)?$/i), gasEth: num(/^gas_?(eth|cost_?eth)$/i), gasUnits: num(/^gas_?(units|limit|used|estimate)$/i), gasGwei: num(/^gas_?price(_?gwei)?$/i), feePct: num(/^fee(_?(pct|percent|tier))?$/i), fixedFeeUsd: num(/^fee_?usd$/i), impactPct: num(/^(price_?)?impact(_?pct)?$/i), reserveEth: num(/^reserve_?(eth|weth)$/i), reserveUsdc: num(/^reserve_?usdc$/i), feeIncluded: null, perEth: num(/^(price|rate)$/i) };
        const bps = num(/^fee_?bps$/i);
        if (bps != null) route.feePct = bps / 100;
        if (route.gasUsd != null && route.gasUnits == null && route.gasUsd >= 10000) { route.gasUnits = route.gasUsd; route.gasUsd = null; }
        const mm = findMentions(String(route.name))[0];
        if (mm) { route.venueKey = mm.key; route.tier = mm.tier || null; }
        routes.push(route);
        return;
      }
      for (const k of keys) if (node[k] && typeof node[k] === "object") walk(node[k], Array.isArray(node) ? keyName : k);
    };
    walk(data, null);
    if (routes.length) return routes;
  }
  return null;
}

// Constant product output with the fee taken from the input (Uniswap V2 style).
export function constantProductOut(amountIn, reserveIn, reserveOut, feePct) {
  const a = amountIn * (1 - feePct / 100);
  return (a * reserveOut) / (reserveIn + a);
}

function median(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// Compute gross, costs and net for every route the question describes.
export function evaluateScenario(scn, { liveEthPrice = null, liveGasGwei = null } = {}) {
  const A = scn.amountIn || 1;
  const notes = [];
  const rows = [];
  for (const r of scn.routes) {
    let gross = null, method = null;
    let feeApplied = null;
    if (r.reserveEth != null && r.reserveUsdc != null) {
      const fee = r.feePct != null ? r.feePct : (r.tier ? r.tier / 10000 : 0.3);
      if (r.feePct == null && !r.tier) notes.push(`${r.name}: no pool fee was given, so the standard 0.3% constant product fee is assumed`);
      gross = constantProductOut(A, r.reserveEth, r.reserveUsdc, fee);
      method = `constant product x*y=k on ${fmtNum(r.reserveEth)} ETH and ${fmtNum(r.reserveUsdc)} USDC reserves with a ${fee}% fee`;
      feeApplied = fee;
    } else if (r.outs.length) {
      gross = r.outs[r.outs.length - 1];
      method = "quoted output";
    } else if (r.perEth != null) {
      gross = r.perEth * A;
      method = `quoted price ${fmtNum(r.perEth)} USDC per ETH times ${A} ETH`;
    }
    if (gross == null) continue;
    let out = gross;
    if (r.feePct != null && feeApplied == null && r.feeIncluded !== true) { out = out * (1 - r.feePct / 100); feeApplied = r.feePct; }
    const impact = r.impactPct != null ? r.impactPct : (scn.routes.length === 1 ? scn.impactPct : null);
    if (impact != null) out = out * (1 - impact / 100);
    rows.push({ r, gross, afterFees: out, method, feeApplied, impact });
  }
  // ETH price for gas: the question's figure first, then the median price the quotes imply, then the live price.
  let ethPrice = scn.ethPrice;
  if (ethPrice == null && rows.some((x) => x.r.gasEth != null || x.r.gasUnits != null)) {
    ethPrice = median(rows.map((x) => x.gross / A));
    if (ethPrice) notes.push(`no ETH price was given, so gas is converted at ${fmtNum(ethPrice)} USDC per ETH implied by the quotes`);
    else if (liveEthPrice) { ethPrice = liveEthPrice; notes.push(`gas is converted at the live ETH price of ${fmtNum(liveEthPrice)} USDC`); }
  }
  for (const x of rows) {
    const r = x.r;
    let gas = 0, gasText = null;
    if (r.gasUsd != null) { gas = r.gasUsd; gasText = `${fmtUsdc(r.gasUsd)} USD of gas`; }
    else if (r.gasEth != null && ethPrice) { gas = r.gasEth * ethPrice; gasText = `${fmtNum(r.gasEth)} ETH of gas (${fmtUsdc(gas)} USD)`; }
    else if (r.gasUnits != null) {
      const gwei = r.gasGwei ?? scn.gasGwei ?? liveGasGwei;
      if (gwei != null && ethPrice) {
        gas = r.gasUnits * gwei * 1e-9 * ethPrice;
        gasText = `${fmtNum(r.gasUnits, 0)} gas at ${fmtNum(gwei)} gwei (${fmtUsdc(gas)} USD)`;
        if (r.gasGwei == null && scn.gasGwei == null) notes.push(`no gas price was given, so the live gas price of ${gwei} gwei is used`);
      }
    }
    const fixed = r.fixedFeeUsd || 0;
    x.gasUsd = gas;
    x.gasText = gasText;
    x.fixedFee = fixed;
    x.net = x.afterFees - gas - fixed;
  }
  const hasCosts = rows.some((x) => x.gasUsd > 0 || x.fixedFee > 0 || (x.feeApplied != null && x.method === "quoted output"));
  const byNet = rows.some((x) => x.gasUsd > 0 || x.fixedFee > 0) || scn.wantsNet;
  const ranked = [...rows].sort((a, b) => (byNet ? b.net - a.net : b.afterFees - a.afterFees));
  const best = ranked[0] || null;
  let report = "gross", value = best ? best.afterFees : null;
  if (best && scn.wantsNet) { report = "net"; value = best.net; }
  if (best && scn.wantsMin) { report = "min"; value = (scn.wantsNet ? best.net : best.afterFees) * (1 - scn.tolerancePct / 100); }
  return { rows: ranked, best, byNet, hasCosts, report, value, ethPrice, notes: [...new Set(notes)] };
}

export function fmtNum(x, digits = 2) {
  const n = Number(x);
  if (x == null || !Number.isFinite(n)) return String(x);
  if (digits > 0 && n !== 0 && Math.abs(n) < 1) return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

// USDC amounts always with two decimals: 1,637.81
export const fmtUsdc = (x) => Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
