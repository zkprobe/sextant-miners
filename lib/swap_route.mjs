// Swap route miner (OPTIMAL_EXECUTION_ROUTE_GENERAL, route swap-route): the USDC received for selling ETH on
// Ethereum mainnet. Routing questions without figures ("the most efficient way to swap SOL for USDC on Solana") get the
// standard best-execution route for their chain and pair from the rule table in swap_parse.mjs (planConcept). Live quotes come from eth_call on public RPC nodes (Uniswap V3 QuoterV2, the Uniswap V2 and
// SushiSwap routers, the Curve tricrypto USDC pool) and from the CoW Protocol and OpenOcean quote APIs.
// Questions that carry their own quotes, gas costs, fees or pool reserves are answered from those figures with
// the rules in swap_parse.mjs. No model is used: every number and sentence is built in code.
import { http, nowIso, questionOf } from "./core.mjs";
import { parseScenario, evaluateScenario, parseTable, parseJsonQuotes, looseRoutes, hasFigures, planConcept, tierLabel, fmtNum, fmtUsdc, fmtTok, STABLE } from "./swap_parse.mjs";

const RPCS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://rpc.mevblocker.io", "https://cloudflare-eth.com", "https://1rpc.io/eth", "https://eth.llamarpc.com"];
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const QUOTER_V2 = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
const UNI_V2_ROUTER = "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D";
const SUSHI_ROUTER = "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F";
const CURVE_TRICRYPTO_USDC = "0x7F86Bf177Dd4F3494b841a37e810A34dD56c829B"; // coins(0) USDC, coins(1) WBTC, coins(2) WETH
// Function selectors: the first 4 bytes of keccak256 of each signature, computed locally and checked by live eth_call.
const SEL = {
  quoteExactInputSingle: "c6a5026a", // quoteExactInputSingle((address,address,uint256,uint24,uint160))
  getAmountsOut: "d06ca61f", // getAmountsOut(uint256,address[])
  get_dy: "556d6e9f", // get_dy(uint256,uint256,uint256)
};
const COW_URL = "https://api.cow.fi/mainnet/api/v1/quote";
const OO_URL = "https://open-api.openocean.finance/v3/1/quote";
// Typical gas units for one swap transaction, used only when a question asks about gas on live quotes.
const GAS_EST = { uniV3Overhead: 60000, uniV2: 120000, sushi: 120000, curve: 190000 };

const LIVE = [
  { key: "uniV3:100", name: "Uniswap V3 0.01%", kind: "pool", fee: 100 },
  { key: "uniV3:500", name: "Uniswap V3 0.05%", kind: "pool", fee: 500 },
  { key: "uniV3:3000", name: "Uniswap V3 0.3%", kind: "pool", fee: 3000 },
  { key: "uniV3:10000", name: "Uniswap V3 1%", kind: "pool", fee: 10000, optional: true },
  { key: "uniV2", name: "Uniswap V2", kind: "pool" },
  { key: "sushi", name: "SushiSwap", kind: "pool" },
  { key: "curve", name: "Curve tricrypto USDC pool", kind: "pool" },
  { key: "cow", name: "CoW Protocol", kind: "aggregator" },
  { key: "openocean", name: "OpenOcean", kind: "aggregator" },
];

const word = (v) => (typeof v === "bigint" ? v.toString(16) : String(v).replace(/^0x/, "").toLowerCase()).padStart(64, "0");
const wordAt = (hex, i) => BigInt("0x" + (hex.replace(/^0x/, "").slice(i * 64, i * 64 + 64) || "0"));

function encodeCall(v, amountIn) {
  if (v.key.startsWith("uniV3:")) return { to: QUOTER_V2, data: "0x" + SEL.quoteExactInputSingle + word(WETH) + word(USDC) + word(amountIn) + word(BigInt(v.fee)) + word(0n) };
  if (v.key === "uniV2" || v.key === "sushi") return { to: v.key === "uniV2" ? UNI_V2_ROUTER : SUSHI_ROUTER, data: "0x" + SEL.getAmountsOut + word(amountIn) + word(0x40n) + word(2n) + word(WETH) + word(USDC) };
  if (v.key === "curve") return { to: CURVE_TRICRYPTO_USDC, data: "0x" + SEL.get_dy + word(2n) + word(0n) + word(amountIn) };
  return null;
}

function decodeCall(v, hex) {
  if (!hex || hex === "0x") return null;
  if (v.key.startsWith("uniV3:")) return { out: wordAt(hex, 0), gas: Number(wordAt(hex, 3)) + GAS_EST.uniV3Overhead };
  if (v.key === "uniV2" || v.key === "sushi") { const n = (hex.length - 2) / 64; return { out: wordAt(hex, n - 1), gas: GAS_EST[v.key] }; }
  if (v.key === "curve") return { out: wordAt(hex, 0), gas: GAS_EST.curve };
  return null;
}

// One JSON-RPC batch; entries that fail on one node are retried on the next node.
async function rpcBatch(calls, { nodes = 3, timeout = 6000 } = {}) {
  const results = new Array(calls.length).fill(null);
  let used = null;
  for (const url of RPCS.slice(0, nodes + 2)) {
    const pending = results.map((r, i) => (r == null ? i : -1)).filter((i) => i >= 0);
    if (!pending.length) break;
    try {
      const body = JSON.stringify(pending.map((i) => ({ jsonrpc: "2.0", id: i + 1, ...calls[i] })));
      const res = await http(url, { method: "POST", body, timeout, headers: { "content-type": "application/json" } });
      if (!res.ok) continue;
      const arr = await res.json();
      if (!Array.isArray(arr)) continue;
      let got = 0;
      for (const r of arr) if (r && r.result != null && results[r.id - 1] == null) { results[r.id - 1] = r.result; got++; }
      if (got) used = used || url;
    } catch { /* next node */ }
  }
  return { results, url: used };
}

async function cowQuote(amountIn) {
  const res = await http(COW_URL, {
    method: "POST", timeout: 8000, headers: { "content-type": "application/json" },
    body: JSON.stringify({ sellToken: WETH, buyToken: USDC, from: "0x0000000000000000000000000000000000000001", receiver: "0x0000000000000000000000000000000000000001", kind: "sell", sellAmountBeforeFee: amountIn.toString(), signingScheme: "eip712", onchainOrder: false, priceQuality: "optimal", appData: "0x0000000000000000000000000000000000000000000000000000000000000000" }),
  });
  if (!res.ok) throw new Error(`CoW HTTP ${res.status}`);
  const d = await res.json();
  const out = d?.quote?.buyAmount;
  if (!out) throw new Error("CoW no quote");
  return { out: BigInt(out), gas: 0, note: "network fee already deducted" };
}

async function openOceanQuote(amountEth, gasGwei) {
  const gp = gasGwei && gasGwei > 0 ? Math.max(0.01, Math.ceil(gasGwei * 100) / 100) : 1;
  const url = `${OO_URL}?inTokenAddress=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE&outTokenAddress=${USDC}&amount=${amountEth}&gasPrice=${gp}&slippage=1`;
  const res = await http(url, { timeout: 8000 });
  if (!res.ok) throw new Error(`OpenOcean HTTP ${res.status}`);
  const d = await res.json();
  const out = d?.data?.outAmount;
  if (d?.code !== 200 || !out) throw new Error("OpenOcean no quote");
  return { out: BigInt(out), gas: Number(d.data.estimatedGas) || null };
}

const cache = new Map();
async function liveQuotes(amountEth, extraTiers = []) {
  const amountIn = BigInt(Math.round(amountEth * 1e6)) * 10n ** 12n;
  const venues = LIVE.filter((v) => !v.optional || extraTiers.includes(v.fee));
  const ck = `${amountIn}:${venues.length}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.t < 12000) return hit.data;
  const onchain = venues.filter((v) => v.kind === "pool");
  const calls = [{ method: "eth_blockNumber", params: [] }, { method: "eth_gasPrice", params: [] }, ...onchain.map((v) => ({ method: "eth_call", params: [encodeCall(v, amountIn), "latest"] }))];
  const [batch, cow, oo] = await Promise.all([
    rpcBatch(calls).catch(() => ({ results: [], url: null })),
    venues.some((v) => v.key === "cow") ? cowQuote(amountIn).catch((e) => ({ error: e.message })) : null,
    venues.some((v) => v.key === "openocean") ? openOceanQuote(amountEth, 1).catch((e) => ({ error: e.message })) : null,
  ]);
  const block = batch.results[0] ? parseInt(batch.results[0], 16) : null;
  const gasGwei = batch.results[1] ? Number(BigInt(batch.results[1])) / 1e9 : null;
  const quotes = [];
  onchain.forEach((v, i) => {
    const d = decodeCall(v, batch.results[i + 2]);
    if (d && d.out > 0n) quotes.push({ key: v.key, name: v.name, kind: v.kind, out: Number(d.out), gas: d.gas });
  });
  if (cow && !cow.error) quotes.push({ key: "cow", name: "CoW Protocol", kind: "aggregator", out: Number(cow.out), gas: 0, note: cow.note });
  if (oo && !oo.error) quotes.push({ key: "openocean", name: "OpenOcean", kind: "aggregator", out: Number(oo.out), gas: oo.gas });
  // An aggregator quote far above or below the on-chain pools is not executable (seen: a CoW quote at 2.4 times the
  // pool price), so it is dropped when at least two pools answered.
  const poolOuts = quotes.filter((q) => q.kind === "pool").map((q) => q.out).sort((a, b) => a - b);
  const dropped = [];
  if (poolOuts.length >= 2) {
    const top = poolOuts[poolOuts.length - 1];
    for (let i = quotes.length - 1; i >= 0; i--) if (quotes[i].kind === "aggregator" && (quotes[i].out > top * 1.02 || quotes[i].out < top * 0.9)) dropped.push(quotes.splice(i, 1)[0].name);
  }
  const data = { block, gasGwei, quotes, rpc: batch.url, amountIn: amountIn.toString(), dropped, errors: [cow?.error, oo?.error].filter(Boolean) };
  if (quotes.length) cache.set(ck, { t: Date.now(), data });
  return data;
}

// Which live venues the question asks about. An empty set means all of them.
function selectVenues(question, mentions) {
  const keys = new Set();
  const unsupported = [];
  const tiersAsked = [...question.matchAll(/(?<![\d.])(0\.01|0\.05|0\.30?|1(?:\.0)?)\s*%/g)].map((m) => ({ "0.01": 100, "0.05": 500, "0.3": 3000, "0.30": 3000, "1": 10000, "1.0": 10000 })[m[1]]);
  const v3All = (/fee\s*tiers?/i.test(question) && tiersAsked.length) ? tiersAsked : [100, 500, 3000];
  for (const m of mentions) {
    if (m.key === "uniV3") (m.tier ? [m.tier] : v3All).forEach((t) => keys.add(`uniV3:${t}`));
    else if (m.key === "uni") { v3All.forEach((t) => keys.add(`uniV3:${t}`)); keys.add("uniV2"); }
    else if (["uniV2", "sushi", "curve", "cow", "openocean"].includes(m.key)) keys.add(m.key);
    else if (!m.generic) unsupported.push(m.name);
  }
  if (!mentions.some((m) => m.key === "uniV3" || m.key === "uni") && /fee\s*tiers?/i.test(question)) v3All.forEach((t) => keys.add(`uniV3:${t}`));
  const onlyPools = /\b(?:on-?chain\s*(?:pools?|venues?|dex(?:es)?|only)|direct(?:ly)?\s*(?:pools?|on|via|through|swap)|single[- ]pool|dex(?:es)?\s*only|without\s*(?:an?\s*)?aggregators?|excluding\s*aggregators?|no\s*aggregators?|pools?\s*only|amm\s*pools?)\b/i.test(question);
  const onlyAggs = /\baggregators?\s*(?:only|quotes?)\b|\bwhich\s*aggregator\b|\bamong\s*(?:the\s*)?aggregators\b/i.test(question);
  if (onlyAggs) { keys.add("cow"); keys.add("openocean"); }
  return { keys, unsupported, onlyPools, extraTiers: [...keys].filter((k) => k === "uniV3:10000").map(() => 10000) };
}

const toBase = (usdc) => Math.round(usdc * 1e6);
const fmtSmall = (x) => (Math.abs(x) < 1 ? Number(x.toPrecision(3)).toString() : fmtNum(x));

function scopeNote(scn) {
  if (scn.reverse) return "This miner quotes only selling ETH for USDC on Ethereum mainnet, so it reports that direction. ";
  const other = [scn.otherAsset, scn.otherChain].filter(Boolean);
  if (other.length) return `This miner quotes only ETH to USDC on Ethereum mainnet, not ${other.join(" on ")}, so it reports that pair. `;
  return "";
}

function capFirst(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

async function answerLive(question, scn, { note: withNote = true, noteText = null } = {}) {
  // Live quotes exist only for selling ETH; another sold token (USDC, WBTC) is answered for 1 ETH with the scope note.
  const A = scn.tokenIn && scn.tokenIn.fam === "ETH" ? scn.amountIn || 1 : 1;
  const sel = selectVenues(question, scn.mentions);
  const live = await liveQuotes(A, sel.extraTiers);
  const all = live.quotes;
  if (!all.length) return null;
  const ethPrice = Math.max(...all.map((q) => q.out)) / 1e6 / A;
  const gasGwei = scn.gasGwei ?? live.gasGwei;
  const byNet = scn.mentionsGas || scn.wantsNet;
  for (const q of all) {
    q.gasUsd = q.gas && gasGwei != null ? (q.gas * gasGwei * 1e-9 * ethPrice) : 0;
    q.net = q.out / 1e6 - q.gasUsd;
  }
  let pool = all;
  if (sel.keys.size) pool = all.filter((q) => sel.keys.has(q.key));
  if (sel.onlyPools) pool = pool.filter((q) => q.kind === "pool");
  if (!pool.length) pool = all;
  const rank = (xs) => [...xs].sort((a, b) => (byNet ? b.net - a.net : b.out - a.out));
  const ranked = rank(pool);
  const overall = rank(all);
  const best = ranked[0];
  let value = byNet && scn.wantsNet ? best.net : best.out / 1e6;
  let label = byNet && scn.wantsNet ? "net of gas" : "";
  if (scn.wantsMin) { value = value * (1 - scn.tolerancePct / 100); label = `minimum received at ${scn.tolerancePct}% slippage tolerance`; }
  const base = toBase(value);
  const blockText = live.block ? ` at block ${live.block}` : "";
  const single = pool.length === 1 && sel.keys.size >= 1;
  let s1, s2 = "";
  const amountText = `${fmtNum(A)} ETH`;
  if (scn.wantsMin) {
    s1 = `The minimum received for selling ${amountText} through ${best.name} is ${fmtUsdc(value)} USDC (${base} USDC base units), from its live quote of ${fmtUsdc(best.out / 1e6)} USDC less ${scn.tolerancePct}% slippage tolerance${blockText}.`;
  } else if (single) {
    s1 = `${best.name} returns ${fmtUsdc(value)} USDC${label ? ` ${label}` : ""} (${base} USDC base units) for selling ${amountText} on Ethereum mainnet${blockText}.`;
  } else if (byNet) {
    const gasText = best.gasUsd ? `about ${fmtSmall(best.gasUsd)} USD of gas at ${fmtSmall(gasGwei)} gwei` : null;
    if (scn.wantsNet) s1 = `${best.name} is the best route for selling ${amountText} for USDC on Ethereum mainnet after gas: ${fmtUsdc(best.net)} USDC net (${base} USDC base units), ${gasText ? `from a ${fmtUsdc(best.out / 1e6)} USDC quote less ${gasText}` : "with the network fee already deducted in its quote"}${blockText ? `,${blockText}` : ""}.`;
    else s1 = `${best.name} is the best route for selling ${amountText} for USDC on Ethereum mainnet after gas: ${fmtUsdc(best.out / 1e6)} USDC (${base} USDC base units)${gasText ? ` and ${fmtUsdc(best.net)} USDC net of ${gasText}` : " with the network fee already deducted in its quote"}${blockText}.`;
  } else {
    s1 = `${best.name} is the best route for selling ${amountText} for USDC on Ethereum mainnet: ${fmtUsdc(value)} USDC (${base} USDC base units)${blockText}.`;
  }
  const others = ranked.filter((q) => q !== best);
  const bestOverall = overall[0];
  if (single && bestOverall !== best) s2 = `The best quote overall is ${bestOverall.name} at ${fmtUsdc(bestOverall.out / 1e6)} USDC.`;
  else if (others.length) {
    const fmtQ = (q) => `${q.name} at ${fmtUsdc((byNet ? q.net : q.out / 1e6))} USDC`;
    const bestPool = ranked.find((q) => q.kind === "pool");
    const parts = others.slice(0, 2).map(fmtQ);
    s2 = `Next ${parts.length > 1 ? "are" : "is"} ${parts.join(" and ")}`;
    if (best.kind === "aggregator" && bestPool && !others.slice(0, 2).includes(bestPool)) s2 += ` while the best single pool is ${fmtQ(bestPool)}`;
    s2 += ` (${pool.length} quotes${byNet ? " ranked after estimated gas" : ""}).`;
  }
  // The out-of-scope note is only for questions that carry no figure tied to a route.
  const note = noteText ?? (withNote ? scopeNote(scn) : "");
  const mismatch = Boolean(scopeNote(scn));
  const answer = note + s1 + (s2 && !note ? " " + s2 : "");
  const sources = [live.rpc, all.some((q) => q.key === "cow") ? COW_URL : null, all.some((q) => q.key === "openocean") ? OO_URL : null].filter(Boolean);
  const unsupported = sel.unsupported.length ? ` ${[...new Set(sel.unsupported)].join(", ")} ${sel.unsupported.length > 1 ? "have" : "has"} no live quote source here.` : "";
  return {
    answer,
    amount_out: base,
    route: best.name,
    venues: ranked.map((q) => ({ venue: q.name, amount_out: q.out, ...(byNet ? { gas_usd: Number(q.gasUsd.toFixed(4)), net_usdc: Number(q.net.toFixed(6)) } : {}) })),
    block: live.block,
    pair: "ETH/USDC",
    amount_in_eth: A,
    gas_price_gwei: gasGwei != null ? Number(gasGwei.toFixed(4)) : null,
    reason: `Live quotes for ${amountText} (${live.amountIn} wei) from eth_call on Uniswap V3 QuoterV2, the Uniswap V2 and SushiSwap routers and the Curve tricrypto USDC pool${live.block ? ` at block ${live.block}` : ""}, plus the CoW Protocol and OpenOcean quote APIs.${unsupported}`,
    confidence: note || mismatch || !withNote ? 0.3 : pool.length >= 3 || single ? 0.85 : 0.7,
    sources,
    as_of: nowIso(),
  };
}

async function answerFromQuestion(question, scn) {
  const onMainnet = !scn.chain.explicit || scn.chain.name === "Ethereum";
  const needGas = onMainnet && scn.gasGwei == null && scn.routes.some((r) => (r.gasUnits ?? scn.defaults.gasUnits) != null && r.gasGwei == null);
  const head = needGas
    ? await rpcBatch([{ method: "eth_blockNumber", params: [] }, { method: "eth_gasPrice", params: [] }], { nodes: 2, timeout: 5000 }).catch(() => ({ results: [] }))
    : { results: [] };
  const liveGasGwei = head.results[1] ? Number(BigInt(head.results[1])) / 1e9 : null;
  const ev = evaluateScenario(scn, { liveGasGwei: liveGasGwei != null ? Number(liveGasGwei.toFixed(4)) : null });
  if (!ev.best) return null;
  const A = scn.amountIn || 1;
  const IN = scn.tokenIn.disp, OUT = scn.tokenOut.disp, OUTF = scn.tokenOut.fam;
  const best = ev.best;
  const usdcBase = OUTF === "USDC" && scn.chain.name !== "BNB Chain";
  const base = usdcBase ? toBase(ev.value) : null;
  const amt = (v) => `${fmtTok(v, OUTF)} ${OUT}`;
  const valueText = (v, tag = "") => {
    if (!usdcBase) return amt(v) + tag;
    return scn.wantsBase ? `${toBase(v)} USDC base units (${amt(v)}${tag})` : `${amt(v)}${tag} (${toBase(v)} USDC base units)`;
  };
  const amountText = `${fmtNum(A, 8)} ${IN}`;
  const chainText = scn.chain.explicit && scn.chain.name !== "Ethereum" ? ` on ${scn.chain.name}` : "";
  const sellText = IN === OUT ? `bridging ${amountText}${chainText}` : `selling ${amountText}${OUT !== "USDC" || IN !== "ETH" ? ` for ${OUT}` : ""}${chainText}`;
  const isCP = String(best.method).startsWith("constant product");
  const isStructured = Boolean(best.r.legs || best.r.hops);
  const join = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  // Deductions from the quoted output (fees, spread, price impact, MEV), fees taken from the proceeds (withdrawal,
  // bridge, fixed fees) and costs paid on top (gas, expected MEV and failure costs).
  const feeText = (x) => `a ${fmtNum(x.feeApplied)}% ${x.feeType ? `${x.feeType} ` : ""}fee`;
  const deductions = [best.feeApplied != null && !isCP && !isStructured ? feeText(best) : null, ...(best.extra || []), best.impact != null ? `${fmtNum(best.impact)}% price impact` : null, best.mev != null ? `a ${fmtNum(best.mev)}% expected MEV loss` : null].filter(Boolean);
  const feeCosts = best.feeTexts || [];
  const paidCosts = [best.gasText, best.mevCost ? `${amt(best.mevCost)} of expected MEV cost` : null, best.failCost ? `${amt(best.failCost)} of expected failure cost (${fmtNum(best.failPct)}% chance)` : null].filter(Boolean);
  const costs = [...feeCosts, ...paidCosts];
  const start = String(best.method).startsWith("quoted price") ? `the ${fmtTok(best.r.rate, OUTF)} ${OUT} per ${IN} price` : `${amt(best.gross)} quoted`;
  const td = (f) => (scn.famDisp && scn.famDisp.get(f)) || f;
  let how = "";
  if (isCP && !isStructured) how = `by the ${best.method}`;
  else if (best.r.legs) how = `from ${best.method}${best.feeApplied != null ? ` less a ${fmtNum(best.feeApplied)}% fee` : ""}`;
  else if (best.r.hops) how = best.r.outs.length ? "" : `from ${best.r.hops.map((h) => `${td(h.from)} to ${td(h.to)} ${h.out != null ? `returning ${fmtNum(h.out, 8)} ${td(h.to)}` : `at ${fmtNum(h.rate, 8)} ${td(h.to)} per ${td(h.from)}`}${h.feePct != null ? ` less a ${fmtNum(h.feePct)}% fee` : ""}`).join(", then ")}`;
  else if (best.r.ladder || (best.r.slices && best.r.slices.values)) how = `from ${best.method}${deductions.length ? ` after ${join(deductions)}` : ""}`;
  else if (deductions.length) how = `from ${start} after ${join(deductions)}`;
  const subject = ev.rows.length === 1 ? null : best.r.name;
  const anyDeduction = ev.rows.some((x) => (x.feeApplied != null && !String(x.method).startsWith("constant product")) || x.impact != null || x.mev != null || (x.extra && x.extra.length) || (x.feeTexts && x.feeTexts.length));
  const costWord = ev.rows.some((x) => x.mevCost || x.failCost || x.mev != null) ? "costs and risk" : "gas";
  const anyPaid = ev.rows.some((x) => x.gasUsd || x.mevCost || x.failCost);
  const after = ev.byNet && costs.length ? (anyDeduction && anyPaid ? ` after fees and ${costWord}` : anyPaid ? ` after ${costWord}` : " after fees") : deductions.length && anyDeduction ? " after fees" : "";
  const lead = subject ? `${subject} is the optimal route for ${sellText}${after}, with` : `${capFirst(sellText)} through ${best.r.name} returns`;
  const minOf = ev.minOf;
  let s1;
  if (ev.rankMin) {
    s1 = `${subject || best.r.name} has the highest guaranteed minimum for ${sellText}: ${valueText(ev.value)}, against an expected output of ${amt(best.received)}.`;
  } else if (ev.report === "min" && best.minOut != null) {
    s1 = `${lead} a guaranteed minimum of ${valueText(ev.value)}, against an expected output of ${amt(best.received)}.`;
  } else if (ev.report === "min") {
    const from = scn.wantsNet ? best.net : best.received;
    s1 = `${lead} a minimum received of ${valueText(ev.value)}, which is ${amt(from)}${scn.wantsNet ? " net" : ""} less ${fmtNum(scn.tolerancePct)}% slippage tolerance.`;
  } else if (ev.report === "net" && !costs.length) {
    s1 = `${lead} ${valueText(best.net, ev.byNet ? " net" : "")}${how ? `, ${how}` : ""}.`;
  } else if (ev.report === "net") {
    s1 = `${lead} ${valueText(best.net, " net")}${costs.length || how ? `, which is ${amt(best.afterFees)}${how ? ` ${how}` : ""}${costs.length ? ` less ${join(costs)}` : ""}` : ""}.`;
  } else {
    const inner = feeCosts.length ? `, which is ${amt(best.afterFees)}${how ? ` ${how}` : ""} less ${join(feeCosts)}` : how ? `, ${how}` : "";
    s1 = `${lead} ${valueText(best.received)}${inner}${paidCosts.length ? ` (${amt(best.net)} net of ${join(paidCosts)})` : ""}.`;
  }
  s1 = capFirst(s1);
  let s2 = "";
  const minRows = ev.report === "min" && ev.rows.every((x) => minOf(x) != null);
  const shown = (x) => (minRows ? minOf(x) : ev.byNet ? x.net : x.received);
  if (ev.rows.length > 1) {
    const second = ev.rows[1];
    const v1 = shown(best), v2 = shown(second);
    const tag = minRows ? (ev.rows.every((x) => x.minOut != null) ? " guaranteed" : " minimum") : ev.byNet ? " net" : "";
    s2 = `${capFirst(second.r.name)} gives ${amt(v2)}${tag} (${amt(v1 - v2)} less)`;
    const rest = ev.rows.slice(2).map((x) => `${x.r.name} gives ${amt(shown(x))}`);
    if (rest.length === 1) s2 += ` and ${rest[0]}`;
    else if (rest.length > 1) s2 += `, ${join(rest)}`;
    s2 += ".";
  }
  let s3 = "";
  if (ev.limit) {
    const lim = ev.limit.perUnit ? `${fmtTok(ev.limit.value, OUTF)} ${OUT} per ${IN} limit` : `${fmtTok(ev.limit.value, OUTF)} ${OUT} limit`;
    if (ev.limit.none) s3 = `No route meets the ${lim}${ev.limit.order ? ` set by the ${ev.limit.order} order` : ""}: ${best.r.name} is ${amt(ev.limit.threshold - best.afterFees)} below it.`;
    else if (ev.limit.below.length) s3 = `${capFirst(join(ev.limit.below.map((x) => x.r.name)))} ${ev.limit.below.length > 1 ? "fall" : "falls"} below the ${lim}.`;
    else s3 = `${capFirst(best.r.name)} meets the ${lim}.`;
  }
  const answer = [s1, s2, s3].filter(Boolean).join(" ");
  const outVal = (v) => (usdcBase ? toBase(v) : Number(v.toPrecision(12)));
  const venues = ev.rows.map((x) => ({ venue: x.r.name, amount_out: outVal(ev.report === "min" ? minOf(x) ?? x.received : ev.report === "net" ? x.net : x.received), gross: Number(x.gross.toPrecision(12)), ...(x.gasUsd || x.fixedFee || x.mevCost || x.failCost ? { costs: Number((x.gasUsd + x.fixedFee + x.mevCost + x.failCost).toPrecision(8)), net: Number(x.net.toPrecision(12)) } : {}), ...(x.minOut != null ? { guaranteed_min: x.minOut } : {}) }));
  const blockQ = /\bblock\s*(?:number|height)?\s*#?\s*([\d,]{6,})/i.exec(question);
  const kinds = [...new Set(ev.rows.map((x) => (x.r.legs ? "split legs" : x.r.hops ? "hop rates" : x.r.ladder ? "order book levels" : x.r.slices ? "TWAP fills" : String(x.method).startsWith("constant") ? "pool reserves" : "quotes")))];
  return {
    answer,
    amount_out: outVal(ev.value),
    amount_out_unit: usdcBase ? "USDC base units" : OUT,
    amount_out_tokens: Number(ev.value.toPrecision(12)),
    token_out: OUT,
    route: best.r.name,
    venues,
    block: blockQ ? Number(blockQ[1].replace(/,/g, "")) : head.results[0] ? parseInt(head.results[0], 16) : null,
    pair: `${IN}/${OUT}`,
    chain: scn.chain.name,
    amount_in: A,
    reason: `Computed in code from the ${join(kinds)} the question gives for ${amountText}${chainText}${ev.rows.some((x) => x.gasUsd) ? ", with gas converted to " + OUT : ""}${ev.notes.length ? `; ${ev.notes.join("; ")}` : ""}.`,
    confidence: ev.notes.length ? 0.7 : 0.85,
    sources: ["figures stated in the question"],
    as_of: nowIso(),
  };
}

export async function handle(params = {}) {
  const question = questionOf(params) || "What is the best route to sell 1 ETH for USDC on Ethereum mainnet?";
  try {
    const scn = parseScenario(question);
    const structured = parseTable(question, scn) || parseJsonQuotes(question, scn);
    if (structured) scn.routes = structured;
    // A shared price stated once ("the mid price is 3,400 USDC per ETH") applies to every named route without its own figure.
    const implicit = scn.routes.find((r) => r.key === "__implicit__");
    const bare = scn.routes.filter((r) => r !== implicit && !hasFigures(r));
    if (implicit && bare.length >= 1 && (implicit.rate != null || implicit.outs.length === 1) && bare.length === scn.routes.length - 1) {
      for (const r of bare) { if (implicit.rate != null) { r.rate = implicit.rate; r.rateMid = implicit.rateMid; } else r.outs = [...implicit.outs]; }
      scn.routes = bare;
    }
    // A mid or reference price stated once ("from a 1,640 USDC mid price") also prices a route that states only its
    // impact, fees or gas.
    const mids = scn.routes.filter((r) => r.midQuoted && (r.rate != null || r.outs.length === 1) && !r.legs && !r.hops);
    if (mids.length === 1) {
      for (const r of scn.routes) if (!hasFigures(r) && (r.impactPct != null || r.feePct != null || r.gasUsd != null || r.slices)) { if (mids[0].rate != null) r.rate = mids[0].rate; else r.outs = [...mids[0].outs]; r.rateMid = true; r.midQuoted = true; }
    }
    // "If ETH is 1,633 USDC and the 0.3% pool has 0.08% price impact": the stated price is the mid price of every pool.
    const pIn = scn.prices[scn.tokenIn.fam];
    if (!scn.routes.some(hasFigures) && pIn != null && STABLE.has(scn.tokenOut.fam)) {
      for (const r of scn.routes) if (r.impactPct != null || r.tier || r.feePct != null) { r.rate = pIn; r.rateMid = true; r.midQuoted = true; }
    }
    const withFigures = scn.routes.filter(hasFigures);
    if (withFigures.length) {
      const all = scn.routes;
      scn.routes = withFigures;
      scn.allRoutes = all;
      const out = await answerFromQuestion(question, scn);
      if (out) return out;
      scn.routes = all;
    }
    // Figures tied to a route in a shape the rules did not read: take the first plausible amount after each venue.
    if (scn.routeNumbers > 0) {
      const loose = looseRoutes(scn);
      if (loose.length) {
        scn.routes = loose;
        const out = await answerFromQuestion(question, scn);
        if (out) return { ...out, confidence: Math.min(out.confidence, 0.5) };
      }
    }
    // No figure tied to a route: a routing question gets the standard route for its chain and pair, a question that asks
    // a figure for selling ETH for USDC on Ethereum gets live quotes, and only a question about something else gets the
    // scope note.
    const plan = planConcept(question, scn);
    if (plan.kind === "concept") return await answerConcept(plan);
    const out = await answerLive(question, scn, plan.kind === "offtopic" ? { noteText: OFFTOPIC_NOTE } : { note: !(scn.routeNumbers > 0) });
    if (out) return out;
  } catch (e) {
    return failure(String(e?.message || e));
  }
  return failure("no quote source answered");
}

// Note for questions that are not about swapping or routing at all.
const OFFTOPIC_NOTE = "This miner quotes only selling ETH for USDC on Ethereum mainnet, so it reports that quote. ";

// A routing question without figures: the route from the rule table, amount_out 0, except for selling ETH for USDC on
// Ethereum, where amount_out is the best live quote for 1 ETH (the scored field).
async function answerConcept(plan) {
  let amount = 0, block = null, liveText = "";
  let venues = plan.venues.map((v) => ({ venue: v, amount_out: null }));
  const sources = [...plan.sources];
  if (plan.liveAmount) {
    const live = await liveQuotes(1).catch(() => null);
    const ranked = live ? [...live.quotes].sort((a, b) => b.out - a.out) : [];
    if (ranked.length) {
      amount = ranked[0].out;
      block = live.block;
      venues = ranked.map((q) => ({ venue: q.name, amount_out: q.out }));
      liveText = `; amount_out is the best live quote for 1 ETH, ${amount} USDC base units from ${ranked[0].name}${block ? ` at block ${block}` : ""}`;
      sources.push(...[live.rpc, ranked.some((q) => q.key === "cow") ? COW_URL : null, ranked.some((q) => q.key === "openocean") ? OO_URL : null].filter(Boolean));
    }
  }
  return {
    answer: plan.answer,
    amount_out: amount,
    route: plan.route,
    venues,
    block,
    pair: plan.pair,
    chain: plan.chain,
    reason: `The question gives no quotes, rates or pool data, so the route comes from a rule table of standard best-execution routes on ${plan.chain} written from the venues' public documentation${liveText}.`,
    confidence: 0.5,
    sources,
    as_of: nowIso(),
  };
}

function failure(why) {
  return {
    answer: "No live ETH to USDC quote could be fetched from the RPC nodes, CoW Protocol or OpenOcean, so no amount is given.",
    amount_out: 0, route: "none", venues: [], block: null,
    reason: `All quote sources failed: ${why}.`, confidence: 0, sources: [], as_of: nowIso(),
  };
}

export const _internal = { liveQuotes, selectVenues, encodeCall, SEL, RPCS, tierLabel };
