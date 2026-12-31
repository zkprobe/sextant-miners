// Retailer return policy URL table and shared helpers for the two return policy miners
// (return_live.mjs reads these pages live, return_archive.mjs reads their Internet Archive snapshots).
// Each entry: key, display name, region, aliases used to match the retailer named in a question,
// urls (official policy pages, best first) and archive (extra official URLs with a long snapshot history).
// "seen" records the standard window the policy page showed when it was last checked by hand; it is a last resort only.

import https from "node:https";
import zlib from "node:zlib";
import { htmlToText, parseJsonLoose } from "./core.mjs";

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
    urls: ["https://www.ulta.com/returns", "https://www.ulta.com/guestservices/returns-and-exchanges/return-policy"] },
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
  // Added after validation: real retailers that pool questions name and the first table lacked.
  // Each URL was checked as readable live or in the Wayback Machine on 2026-12-31.
  { key: "screwfix", name: "Screwfix", region: "UK", aliases: ["screwfix", "screwfix.com"],
    urls: ["https://www.screwfix.com/help/faq/returns-faq", "https://www.screwfix.com/help/returns/"] },
  { key: "untuckit", name: "UNTUCKit", region: "US", aliases: ["untuckit", "untuckit.com", "untuck it"],
    urls: ["https://www.untuckit.com/policies/refund-policy", "https://support.untuckit.com/en_us/what-is-your-return-policy-H1YDo9lIX",
      "https://support.untuckit.com/en_us/do-you-have-a-holiday-returns-policy-By5gHyoRX"],
    archive: ["https://www.untuckit.com/pages/returns-exchanges"] },
  { key: "wayfair", name: "Wayfair", region: "US", aliases: ["wayfair", "wayfair.com"],
    urls: ["https://www.wayfair.com/help/article/returns-c2151054779", "https://www.wayfair.ca/help/article/return_policy/1221998D-A3D3-423F-A06D-05C62BB8281D"],
    archive: ["https://www.wayfair.com/help/article/return_policy"] },
  { key: "etsy", name: "Etsy", region: "US", aliases: ["etsy", "etsy.com", "etsy seller", "etsy sellers", "etsy shop"],
    urls: ["https://help.etsy.com/hc/en-us/articles/115015440807-How-to-Return-or-Exchange-an-Item-on-Etsy"] },
  { key: "decathlon", name: "Decathlon", region: "UK", aliases: ["decathlon", "decathlon uk", "decathlon.co.uk"],
    urls: ["https://www.decathlon.co.uk/c/lp/decathlon-returns-policy-decathlon_009c1886-5c6b-4c6d-84a0-29e92cccba17",
      "https://custhelp-sprinklr.decathlon.co.uk/articles/return-warranty/how-long-do-i-have-to-make-a-return/698c68ae6873450e473f8260"] },
  { key: "uniqlo", name: "Uniqlo", region: "US", aliases: ["uniqlo", "uniqlo us", "uniqlo.com"],
    urls: ["https://faq-us.uniqlo.com/articles/en_US/FAQ/What-is-your-store-return-policy", "https://faq-us.uniqlo.com/articles/en_US/FAQ/What-is-your-return-policy-for-online-orders/"] },
  { key: "boots", name: "Boots", region: "UK", aliases: ["boots", "boots uk", "boots.com", "boots pharmacy"],
    urls: ["https://www.boots.com/returns-exchanges"] },
  { key: "walgreens", name: "Walgreens", region: "US", aliases: ["walgreens", "walgreens.com"],
    urls: ["https://www.walgreens.com/topic/help/shophelp/returns_help_main.jsp"] },
  { key: "cvs", name: "CVS", region: "US", aliases: ["cvs", "cvs pharmacy", "cvs.com"],
    urls: ["https://www.cvs.com/retail/help/return_policy"] },
  { key: "newegg", name: "Newegg", region: "US", aliases: ["newegg", "newegg.com"],
    urls: ["https://kb.newegg.com/knowledge-base/return-policy-2", "https://kb.newegg.com/knowledge-base/30-day-hassle-free-returns/"] },
  { key: "gamestop", name: "GameStop", region: "US", aliases: ["gamestop", "game stop", "gamestop.com"],
    urls: ["https://www.gamestop.com/fullreturnpolicy/", "https://gamestop-cs.freshdesk.com/support/solutions/articles/156000382586-what-is-the-return-window-for-new-vs-used-items-"] },
  { key: "michaels", name: "Michaels", region: "US", aliases: ["michaels", "michaels stores", "michaels.com"],
    urls: ["https://www.michaels.com/return-policy"] },
  { key: "llbean", name: "L.L.Bean", region: "US", aliases: ["l.l.bean", "l.l. bean", "ll bean", "llbean", "l l bean", "ll.bean"],
    urls: ["https://www.llbean.com/llb/shop/513705", "https://www.llbean.com/llb/shop/510624"] },
  { key: "patagonia", name: "Patagonia", region: "US", aliases: ["patagonia", "patagonia.com"],
    urls: ["https://eu.patagonia.com/gb/en/eu-returns.html", "https://www.patagonia.com/returns.html"] },
  { key: "adidas", name: "adidas", region: "US", aliases: ["adidas", "adidas.com", "adidas us"],
    urls: ["https://www.adidas.com/us/help/returns-refunds", "https://www.adidas.com/us/help/us-returns-refunds/what-is-the-return-policy"] },
  { key: "crate", name: "Crate & Barrel", region: "US", aliases: ["crate & barrel", "crate and barrel", "crate&barrel", "crateandbarrel"],
    urls: ["https://www.crateandbarrel.com/customer-service/faq-returns-exchanges"] },
  { key: "bbw", name: "Bath & Body Works", region: "US", aliases: ["bath & body works", "bath and body works", "bath & bodyworks", "bbw"],
    urls: ["https://customercare.bathandbodyworks.com/hc/en-us/articles/4410658681875-Store-Purchase-Return-Policy",
      "https://customercare.bathandbodyworks.com/hc/en-us/articles/4410663128339-Website-Purchase-Return-Policy"] },
  { key: "urban", name: "Urban Outfitters", region: "US", aliases: ["urban outfitters", "urbanoutfitters", "urban outfitters.com"],
    urls: ["https://www.urbanoutfitters.com/help/return-policy"] },
  { key: "ae", name: "American Eagle", region: "US", aliases: ["american eagle", "american eagle outfitters", "ae.com", "aeo"],
    urls: ["https://www.ae.com/us/en/content/help/return-policy"] },
  { key: "ebay", name: "eBay", region: "US", aliases: ["ebay", "ebay.com"],
    urls: ["https://www.ebay.com/help/policies/ebay-money-back-guarantee-policy/ebay-money-back-guarantee-policy?id=4210",
      "https://www.ebay.com/help/buying/returns-refunds/return-item-refund?id=4041"] },
  { key: "bandq", name: "B&Q", region: "UK", aliases: ["b&q", "b & q", "b and q", "diy.com"],
    urls: ["https://www.diy.com/customer-support/returns-and-refunds"] },
  { key: "superdrug", name: "Superdrug", region: "UK", aliases: ["superdrug", "superdrug.com"],
    urls: ["https://www.superdrug.com/returnPolicy"] },
  { key: "halfords", name: "Halfords", region: "UK", aliases: ["halfords", "halfords.com"],
    urls: ["https://www.halfords.com/help-and-advice/orders-and-bookings/returns-and-refunds/returns-information"] },
  { key: "dunelm", name: "Dunelm", region: "UK", aliases: ["dunelm", "dunelm.com"],
    urls: ["https://www.dunelm.com/info/help/returns-policy"] },
  { key: "canadiantire", name: "Canadian Tire", region: "CA", aliases: ["canadian tire", "canadiantire", "canadiantire.ca"],
    urls: ["https://www.canadiantire.ca/en/customer-service/returns.html"] },
  { key: "officeworks", name: "Officeworks", region: "AU", aliases: ["officeworks", "officeworks.com.au"],
    urls: ["https://www.officeworks.com.au/information/policies/return-policy?id=86", "https://www.officeworks.com.au/help-centre/returns"] },
  { key: "davidjones", name: "David Jones", region: "AU", aliases: ["david jones", "davidjones", "davidjones.com"],
    urls: ["https://www.davidjones.com/return-options"] },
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
  screwfix: [30, "purchase"], untuckit: [30, "delivery"], wayfair: [30, "delivery"], decathlon: [30, "purchase"], uniqlo: [30, "purchase"],
  boots: [35, null], walgreens: [30, "purchase"], cvs: [60, "purchase"], newegg: [30, "delivery"], gamestop: [15, "purchase"],
  michaels: [60, "purchase"], llbean: [365, "purchase"], patagonia: ["none", null], adidas: [30, "delivery"], crate: [30, "delivery"],
  bbw: [90, "purchase"], urban: [30, "delivery"], ae: [30, "purchase"], ebay: [30, "delivery"], bandq: [90, "purchase"],
  superdrug: [28, null], halfords: [30, "purchase"], dunelm: [28, "purchase"], canadiantire: [90, "purchase"], officeworks: [30, "purchase"],
  davidjones: [30, "purchase"], ulta: [30, "purchase"], dicks: [90, "purchase"],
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
  if (fromQ && ["next", "target", "gap", "apple", "boots", "michaels", "patagonia"].includes(fromQ.key)) {
    const cap = { next: /\bNext\b|NEXT/, target: /\bTarget\b/, gap: /\bGap\b|GAP/, apple: /\bApple\b/, boots: /\bBoots\b/, michaels: /\bMichaels\b/, patagonia: /\bPatagonia\b/ }[fromQ.key];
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
// Question text only: the wider set of words a shopper or a quoted policy uses for a return. Store pages keep
// RETURN_RE, so their extraction does not change.
export const Q_RETURN_RE = new RegExp(`${RETURN_RE.source}|\\b(?:cooling[- ]off|right to cancel|right of withdrawal|right to withdraw|withdraw(?:al)? (?:from|period|right)|withdraw within|cancel(?:lation)? (?:period|window|right)|change (?:your|their|his|her|my|our) minds?|(?:send|ship|post|mail|take|bring) (?:\\w+ ){0,3}back|money[- ]back|satisfaction guarantee|trial period|risk[- ]free trial|refundable)\\b`, "i");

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
    for (const p of l.split(/(?<=[.!?]["')\u2019\u201d]?)\s+(?=["'(]?[A-Z0-9])/)) {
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
const DUR_RE = new RegExp(`\\b(\\d{1,3}|${NUMWORD})(?:\\s*\\(\\d{1,3}\\))?[\\s-]*(calendar[\\s-]+|business[\\s-]+|working[\\s-]+)?(days?|weeks?|months?|years?|hours?|hrs?|nights?)\\b`, "gi");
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
    if (unit.startsWith("day") || unit.startsWith("night")) days = n;
    else if (unit.startsWith("week")) days = n * 7;
    else if (unit.startsWith("month")) { months = n; days = n === 12 ? 365 : n * 30; }
    else if (unit.startsWith("year")) { months = 12 * n; days = 365 * n; }
    else { hours = n; days = n / 24; }
    out.push({ n, unit, days, months, hours, business: /business|working/i.test(m[2] || ""), index: m.index, raw: m[0] });
  }
  return out;
}

// Business days: weekdays only, counted from the day after the start.
export function addBusinessDaysIso(iso, n) {
  let d = iso;
  let left = Math.round(n);
  while (left > 0) {
    d = addDaysIso(d, 1);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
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
  membership: /\b(membership|non-?members?|[\w'&-]+\+ members?|for (?:[\w+'&-]+ ){1,3}members?|(?:club|vip|insider|elite|premium|platinum|gold|silver|bronze|diamond|rewards?|loyalty|plus|pro|select|preferred|tier \d) (?:members?|tier|status|cardholders?|customers)|members?:|members? \d|(?:\w+ )?tier members?|(?:plus|total|premier|prime|executive|gold|elite|co-?op|rewards|loyalty|program|insider|vib|rouge|onepass|encore|walmart\+|circle 360) members?|members? (?:get|have|has|receive|enjoy|can|may|who)|for members|member purchases|card ?holders?|card ?members?|circle card|redcard|store card|credit card purchases|onepass|premier|all-access|my best buy (?:plus|total)|plus (?:and|or) total|walmart\+|kohl's card|with (?:a|your) [a-z']+ card)\b/i,
  marketplace: /\b(marketplace|third[- ]party|sold by (?:a |an |our )?(?:seller|partner|vendor)|partner sellers?|trusted sellers?|independent sellers?|plus partners?|target plus|sold (?:and shipped )?by (?:a )?store|doordash|instacart|uber eats|shipt|sephora at kohl'?s|brand partners?)\b/i,
  sale: /\b(final sale|clearance|sale items?|on sale|sale price|discounted|marked down|reduced to clear|outlet|last act|as[- ]is)\b/i,
  opened: /\b(opened|open[- ]box|used|worn|unsealed|activated|assembled)\b/i,
  unopened: /\b(unopened|sealed|unused|unworn|unwashed|never opened|new and unused|unridden)\b/i,
  credit: /\b(store credit|merchandise credit|e-?merchandise credit|credit note|return credit|exchanges? only|for (?:an )?exchange|exchanges? (?:are |is )?(?:allowed|accepted|available|possible))\b/i,
  noreceipt: /\b(without (?:a |the |your |an )?(?:original |valid )?receipts?|no receipts?|non-?receipted|receipt-?less|lost (?:the |your |a )?receipts?)\b/i,
  withreceipt: /\b(with (?:a |the |your |an )?(?:original |valid )?receipts?|receipted)\b/i,
  custom: /\b(custom(?:i[sz]ed)?|personali[sz]ed|engraved|monogrammed|made[- ]to[- ]order|bespoke)\b/i,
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
  [/\b(shirts?|dress(?:es)?|jeans|jackets?|coats?|sweaters?|shoes|sneakers|boots|clothes|clothing|apparel|swimwear|swimsuits?|bikinis?|underwear|sunglasses)\b/i, ["apparel"]],
  [/\b(rings?|necklaces?|bracelets?|earrings?|jewel(?:le)?ry|watches)\b/i, ["jewelry"]],
  [/\b(plants?|trees?|shrubs?|perennials?)\b/i, ["plants"]],
  [/\b(lawn ?mowers?|chainsaws?|pressure washers?|leaf blowers?)\b/i, ["outdoor_power"]],
];
const PROCESS_RE = /\b(processed?|processing|inspect\w*|to (?:appear|post|reflect|show)|takes? up to|allow (?:up to |approximately |about )?(?:\d|one|two|three)|may take|can take|it takes|post to|credited|arriv\w*|deliver(?:ed|y)? (?:with)?in|ship(?:s|ped|ping)? (?:with)?in|transit|dispatch\w*|business hours|hold (?:period|time)|kept for|pickup window|available \d+|24\/7|price (?:adjustment|match\w*|protection|guarantee|drop|change|reduc\w*)|(?:reduce|lower)s? the price|lowest (?:selling )?price|in the last|expires?|valid for|warranty|guarantees?|report\w*|notify|refunds? (?:will|should|may|can|usually|typically) |refunds? (?:are|is) (?:usually|typically|normally) |to receive (?:your|a) refund|issued within|customer service team|cancel\w*|delivery (?:times?|windows?)|in transit)\b/i;
const CARRIED_NOT_PROCESS = /\b(?:money[- ]back|satisfaction|happiness|refund|returns?|no[- ]quibble|risk[- ]free|\d+[- ]day)\s+guarantee[sd]?\b|\bguarantee[sd]?\s+(?:you\s+)?(?:a\s+|your\s+)?(?:full\s+)?(?:refund|money back|returns?)\b|\bcancel\w*\b(?=[^.;]*\b(?:return|send|refund|withdraw|goods|contract|reason)\b)|\b(?:right to cancel|cancel(?:lation)? (?:period|right|window))\b/gi;
const COND_RE = /\b(receipts?|proof of purchase|original (?:packaging|condition|box|tags)|unopened|unused|unworn|tags? (?:attached|on)|restocking fee|final sale|non-?returnable|cannot be returned|can't be returned|not (?:be )?(?:eligible|accepted|returnable)|excluded|exclusions?|must be (?:in|returned with|unused|new)|resal(?:e|able)|hygiene|seal(?:ed)?|condition)\b/i;

function tagsOf(s) {
  return Object.keys(TAGS).filter((k) => TAGS[k].test(s));
}
function basisOf(post, carried = false) {
  let p = post.toLowerCase();
  if (carried) p = p.replace(/^[\s-]*post[- ]?(?=deliver|purchas|receipt|dispatch|ship)/, " after ");
  if (!/^[\s-]*(?:of|from|after|following|since)\b/.test(p)) return null;
  const head = p.slice(0, 70);
  // A policy a question carries may say "after receipt" or "from the date of dispatch"; store pages keep the old reading.
  const del = head.search(carried ? /deliver|receiv|receipt of|^[\s-]*(?:of|from|after|following|since)\s+(?:the\s+)?(?:date of\s+)?receipt\b(?! of purchase)|arriv|collect|you get it|dispense/ : /deliver|receiv|receipt of|arriv|collect|you get it|dispense/);
  const pur = head.search(/purchas|bought|order date|date of (?:sale|order)|transaction|store purchase|in[- ]store/);
  const ship = head.search(carried ? /ship|dispatch|despatch|posted|sent out/ : /ship/);
  if (del >= 0 && pur >= 0) return "delivery_or_purchase";
  if (del >= 0) return "delivery";
  if (ship >= 0 && (pur < 0 || ship < pur)) return "shipment";
  if (pur >= 0) return "purchase";
  return null;
}

// "counted from the day of delivery", "the clock starts when you receive it": the basis named elsewhere in a sentence.
function countedFrom(s) {
  const m = /\b(?:counted|measured|calculated|starting|running|start(?:s|ing)?|begin(?:s|ning)?|run(?:s|ning)?|clock starts)\s+(?:from|on|at|with|when)\s+(?:the\s+)?(?:(?:day|date|time)\s+(?:of\s+)?)?(?:you\s+|it\s+(?:is|was)\s+|they\s+(?:are|were)\s+|the\s+(?:order|item|goods)\s+(?:is|are)\s+)?(deliver\w*|receiv\w*|receipt|arriv\w*|purchas\w*|order\w*|bought|dispatch\w*|ship\w*)/i.exec(s);
  if (!m) return null;
  const w = m[1].toLowerCase();
  return /^(?:deliver|receiv|receipt|arriv)/.test(w) ? "delivery" : /^(?:dispatch|ship)/.test(w) ? "shipment" : "purchase";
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
  // "from day 31 to day 60" reads as "from 31 to 60 days" so the upper bound is a duration.
  text = String(text || "").replace(/\bdays?\s+(\d{1,3})\s*(?:-|to|through|thru|and)\s*(?:day\s+)?(\d{1,3})\b/gi, "$1 to $2 days");
  const units = policyUnits(text);
  const refYear = Number((refDate || new Date().toISOString()).slice(0, 4));
  const cands = [];
  units.forEach((u, idx) => {
    const s = u.text;
    const ctx = units.slice(Math.max(0, idx - (u.label ? 12 : 6)), idx).map((x) => x.text).join(" ");
    if (!assumeReturn && !RETURN_RE.test(s) && !(u.label && RETURN_RE.test(ctx)) && !(s.length < 140 && RETURN_RE.test(ctx))) return;
    const dl = durations(s);
    for (let k = 0; k < dl.length; k++) {
      const d = dl[k];
      const low = s.toLowerCase();
      const pre = low.slice(Math.max(0, d.index - 80), d.index);
      const post = low.slice(d.index + d.raw.length, d.index + d.raw.length + 90);
      const clauseStart = Math.max(pre.lastIndexOf(";"), pre.lastIndexOf(". "), pre.lastIndexOf("\u2022"));
      const clause = pre.slice(clauseStart + 1);
      // In a policy a question carries, "money-back guarantee", "guarantees a full refund" and "cancel ... and
      // return" name the return window itself, so there they do not mark a processing or warranty time.
      const procClause = assumeReturn ? clause.replace(CARRIED_NOT_PROCESS, " ") : clause;
      // Business days on store pages are processing times; in a policy carried by the question they can be the window.
      if (d.business && !(assumeReturn && (Q_RETURN_RE.test(s) || Q_RETURN_RE.test(ctx)) && /(?:within|up to|have|get|of|for|gives?|offers?|allows?|accepts?|lets?|grants?)\s*(?:customers\s+|you\s+|buyers\s+|shoppers\s+)?$/.test(pre) && !PROCESS_RE.test(procClause))) continue;
      if (PROCESS_RE.test(procClause) || /^\s*(?:to (?:process|receive|post|appear|show)|for (?:your |the )?refund|after (?:we|it|your return)|for (?:points|credit) to|business)/.test(post)) continue;
      if (/\b(?:last|past|previous)\s*$/.test(pre) || /^\s*(?:ago|old|or older)\b/.test(post)) continue;
      // Tags and the "most" bonus come from the clause that holds the duration, so "within 60 days, or 30 days
      // for Marketplace sellers" keeps the two windows apart. A list such as "Bronze members 30 days, Silver
      // members 45 days" is cut at the neighbouring durations too.
      const bounds = [...s.matchAll(/;|,\s*(?:or|but|while|whereas|except|unless)\b|,\s*(?=\d)|\.\s|\s\|\s/gi)].map((m) => m.index);
      const prevEnd = k > 0 ? dl[k - 1].index + dl[k - 1].raw.length : 0;
      const next = dl[k + 1];
      // A comma right before the number ("with a gift receipt, 60 days") keeps its subject.
      let segStart = Math.max(0, prevEnd, ...bounds.filter((b) => b < d.index && !/^,\s*$/.test(s.slice(b, d.index))));
      const dEnd = d.index + d.raw.length;
      let segEnd = Math.min(s.length, ...bounds.filter((b) => b >= dEnd));
      if (next) {
        const comma = s.slice(dEnd, next.index).search(/,|;|\b(?:and|but|while|whereas|or)\b/);
        segEnd = Math.min(segEnd, comma >= 0 ? dEnd + comma : next.index);
      }
      if (prevEnd && segStart === prevEnd) {
        // Skip the basis words that belong to the previous duration ("30 days from purchase, Silver ...").
        const c = s.slice(prevEnd, d.index).search(/,|;|\b(?:and|but|while|whereas|or)\b/);
        if (c >= 0) segStart = prevEnd + c;
      }
      const seg = s.slice(segStart, segEnd);
      const subj = s.slice(segStart, d.index);
      const tags = tagsOf(`${u.label || ""} ${seg}`);
      const segLow = seg.toLowerCase();
      // "exchanges within 14 days but refunds only within 7 days": the exchange window is not the refund window.
      if (assumeReturn && /\bexchange/.test(segLow) && !/\b(return|refund)/.test(segLow) && !tags.includes("credit")) tags.push("credit");
      let sc = 0;
      if (/\bmost\b/.test(segLow)) sc += 4;
      if (/\b(standard|general(?:ly)?|our return policy|return policy is|return window is|return period is|change of mind)\b/.test(low)) sc += 2;
      if (/\b(all other|everything else|any other|all remaining)\b/.test(assumeReturn ? segLow : low)) sc += 2;
      if (/^[A-Z][\w&'. -]{1,40}\s?:\s/.test(s) && !u.label) sc -= 2;
      if (/(?:within|up to|have|get|gives?|offers?|for)\s*(?:the\s+)?$/.test(pre)) sc += 1;
      const basis = basisOf(post, assumeReturn) || (assumeReturn ? countedFrom(s) : null);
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
      if (/\bextra|additional\s*$/.test(pre.slice(-12)) || /\+\s*$/.test(pre)) sc -= 4;
      if (/\bexchange/.test(low) && !/\b(return|refund)/.test(low)) sc -= 2;
      if (/\bcontact\b/.test(clause)) sc -= 2;
      const credWords = /\b(cash|by check|store credit|merchandise (?:credit|return card)|gift card|refund(?:ed)? (?:to|as|in the form))\b/;
      if (credWords.test(segLow) || tags.includes("credit")) sc -= 3;
      else if (credWords.test(low)) sc -= assumeReturn ? 0 : 3;
      if (tags.includes("noreceipt")) sc -= 3;
      if (d.hours) sc -= 3;
      let isMember = member;
      if (u.col >= 2) {
        const header = units.slice(Math.max(0, idx - 14), idx).map((x) => x.text).find((x) => TAGS.membership.test(x) && x.length < 160);
        if (header) isMember = true;
      }
      cands.push({ ...d, text: s, seg, subj, label: u.label, col: u.col, tags, cats, member: isMember, basis, score: sc, idx, extra: /\b(extra|additional)\s*$/.test(pre.slice(-14)) || /\+\s*$/.test(pre), header: u.col >= 2 ? units.slice(Math.max(0, idx - 14), idx).map((x) => x.text).find((x) => TAGS.membership.test(x)) : null });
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
    days: pick.days, months: pick.best.months, hours: pick.best.hours, text: pick.best.text, seg: pick.best.seg, score: pick.total,
    basis: pick.best.basis || cands.find((c) => c.days === pick.days && c.basis && c.score >= 3)?.basis || textBasis, guard,
  } : null;
  const generalStd = standard && /\b(most|standard|all other|everything|any item)\b/i.test(standard.text);
  if (unlimitedSentence && (!standard || standard.score < 3 || seenDays === "none" || (!generalStd && seenDays !== standard.days))) {
    standard = { days: 0, months: 0, hours: 0, unlimited: true, text: unlimitedSentence.text, score: 5, basis: null, guard: false };
  }
  // Marketplaces where each seller sets its own window (Etsy): say so instead of inventing a number.
  const sellerSet = units.find((u) => /\b(?:each|every|individual)\s+sellers?\b[^.]{0,40}\bresponsible for (?:setting|creating)\s+(?:their|its|his or her)\s+own\b|\bsellers?\s+(?:set|choose|decide)s?\s+(?:their|its)\s+own\s+(?:return|refund)/i.test(u.text));
  if (sellerSet && (!standard || standard.score < 3)) standard = { days: 0, months: 0, hours: 0, varies: true, text: sellerSet.text, score: 4, basis: null, guard: false };
  // A policy carried by the question may give only a fixed last day ("returns accepted until January 15, 2027").
  const carried = assumeReturn ? carriedRules(units, cands) : { rules: [], fees: [], receiptRequired: null, fixed: null, onlyNew: null };
  if ((!standard || standard.score < -3) && carried.fixed) {
    standard = { days: 0, months: 0, hours: 0, fixed: carried.fixed, text: carried.fixed.text, score: 3, basis: null, guard: false };
  }
  if (standard && pick && !standard.unlimited && !standard.fixed) standard.business = Boolean(pick.best.business);
  // A carried policy that offers only exchanges ("exchanges only within 14 days", "we exchange items within 30
  // days; no refunds") gives no refund at all.
  if (assumeReturn && standard && pick && !standard.unlimited && !standard.fixed && !standard.varies) {
    const seg = String(pick.best.seg || "").toLowerCase();
    const sent = String(standard.text || "").toLowerCase();
    const whole = String(text).toLowerCase();
    const exOnly = /\bexchanges? only\b|\bonly (?:offers? |accepts? |allows? |gives? |does |provides? )?(?:an? )?exchanges?\b|\bonly for (?:an )?exchanges?\b|\bfor (?:an )?exchange only\b/;
    // "no refunds after 21 days" limits refunds in time; it does not remove them.
    const noRefund = /\b(?:no|not|never|without) (?:cash )?refunds?\b(?!\s+(?:after|past|beyond|once|later|outside))|\brefunds? (?:are|is) not\b|\bdo(?:es)? not (?:give|offer|issue) refunds?\b|\bnon-?refundable\b/;
    if (exOnly.test(seg) || (exOnly.test(sent) && noRefund.test(whole)) || (/\bexchang/.test(seg) && !/\b(?:return|refund)/.test(seg) && noRefund.test(whole))) standard.exchangeOnly = true;
  }
  // Store credit or exchange beyond the refund window ("store credit for returns made 15 to 45 days after purchase").
  let credit = null;
  if (standard && !standard.unlimited && !standard.fixed) {
    for (const c of cands) {
      if (c.days <= standard.days || c.member) continue;
      // On store pages only a range that starts the day after the refund window counts ("from 31-60 days").
      if (!assumeReturn && !new RegExp(`\\b${Math.round(standard.days) + 1}\\b`).test(c.seg)) continue;
      const credSeg = TAGS.credit.test(c.seg) || /\b(store credit|merchandise credit|gift card|exchange)/i.test(c.seg);
      if (!credSeg) continue;
      if (!credit || c.score > credit.score) credit = { days: c.days, months: c.months, business: c.business, text: c.text, seg: c.seg, score: c.score, kind: /exchange/i.test(c.seg) && !/credit|gift card/i.test(c.seg) ? "exchange" : "store credit" };
    }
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
    carried: assumeReturn,
    rules: carried.rules,
    fees: carried.fees,
    receiptRequired: carried.receiptRequired,
    onlyNew: carried.onlyNew,
    credit,
    readable: Boolean(standard && (standard.score >= 0 || standard.unlimited || standard.varies)) || cands.some((c) => c.cats.length && c.score >= 1 && /\breturns?\b/i.test(c.text)),
  };
}

// ---------- rules carried by a question's policy text ----------
// No-return rules ("all sale items are final sale", "custom orders cannot be returned", "we do not accept returns"),
// receipt requirements, restocking fees and a fixed last day. Store pages are not read this way: their many
// exception lists would block ordinary returns, so these rules apply only to policy text a question carries.
const RULE_RE = /\b(?:all sales (?:are )?final|(?:are|is) (?:a )?final(?: sale)?\b|final sale|non-?returnable|not returnable|(?:cannot|can ?not|can't|may not|will not|won't) be (?:returned|refunded|exchanged)|(?:are|is) not (?:eligible for (?:a )?(?:return|refund)s?|accepted for returns?|returnable|accepted)|not eligible for (?:return|refund|exchange)s?|no returns?\b|(?:does not|doesn't|do not|don't|will not|won't|never) (?:accept|take|offer|allow|do) (?:any )?returns?|returns? (?:are|is) not (?:accepted|allowed|possible|available)|\bexcluded\b)/i;
const RECEIPT_REQ = /\b(?:requires?|required|must (?:have|include|bring|show|present|be accompanied by|come with)|need(?:s)?|only with)\b[^.;]{0,30}\breceipts?\b|\bno receipt,? no (?:returns?|refunds?)\b|\breceipts? (?:is|are) (?:required|needed|mandatory)\b|\bwithout (?:a |the )?receipts?,? (?:no|returns? (?:are|is) not|we (?:cannot|can't|do not|don't))/i;
const GENERIC = new Set("all any every everything items item products product goods merchandise purchases purchase orders order things stuff our the a an at of in on for from with and or are is be can may that this these those which store shop".split(" "));
const stem = (w) => w.toLowerCase().replace(/ies$/, "y").replace(/(ss|us)$/, "$1").replace(/(?:es|s)$/, (m, o, str) => (/(ch|sh|x|z|ss)es$/.test(str) ? "" : m === "es" ? "e" : "")).replace(/e$/, "");
export const stemWords = (s) => (String(s).toLowerCase().match(/[a-z][a-z0-9'-]+/g) || []).map((w) => stem(w.replace(/'s?$/, "")));

function carriedRules(units, cands) {
  const rules = [];
  const fees = [];
  let receiptRequired = null;
  let fixed = null;
  let onlyNew = null;
  const untilRe = new RegExp(`\\b(?:until|through|thru|by|no later than|before|up to)\\s+(?:the end of\\s+)?(?:${MON}\\.?\\s+\\d{1,2}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON}|\\d{4}-\\d{2}-\\d{2})`, "i");
  for (const u of units) {
    const full = u.label ? `${u.label}: ${u.text.replace(/^[^:]*:\s*/, "")}` : u.text;
    const clauses = full.split(/;|\.\s+|\s\|\s|,\s*(?:but|while|whereas)\s+|\s+but\s+/i).map((x) => x.trim()).filter(Boolean);
    for (const cl of clauses) {
      if (!onlyNew && ONLY_NEW_RE.test(cl)) onlyNew = cl;
      if (RECEIPT_REQ.test(cl) && !TAGS.noreceipt.test(cl.replace(RECEIPT_REQ, ""))) receiptRequired = receiptRequired || cl;
      else if (/\bwithout (?:a |the )?receipts?\b/i.test(cl) && RULE_RE.test(cl)) receiptRequired = receiptRequired || cl;
      const fm = /(\d{1,2}(?:\.\d+)?)\s?%\s*(?:restocking|return(?:s)?|processing|handling)?\s*fee|(?:restocking|return|processing) fee of (\d{1,2}(?:\.\d+)?)\s?%|(?:restocking|return|processing) fee of ([$\u00a3\u20ac])\s?(\d+(?:\.\d{1,2})?)|([$\u00a3\u20ac])\s?(\d+(?:\.\d{1,2})?)\s*(?:restocking|return(?:s)?|processing) fee/i.exec(cl);
      if (fm) fees.push({ pct: fm[1] || fm[2] ? Number(fm[1] || fm[2]) : null, amount: fm[4] || fm[6] ? Number(fm[4] || fm[6]) : null, cur: fm[3] || fm[5] || null, text: cl, tags: tagsOf(cl) });
      // "The 30-day window applies to all items except clearance": an exclusion with no window of its own.
      const ex = /\b(?:except(?: for)?|excluding|other than|but not)\s+([a-z][^.;,()]{2,60})/i.exec(cl);
      if (ex && (durations(cl.slice(0, ex.index)).length || RETURN_RE.test(cl.slice(0, ex.index))) && !durations(cl.slice(ex.index)).length && !/\b(damaged|defective|faulty)\b/i.test(ex[1])) {
        const words = stemWords(ex[1]).filter((w) => !GENERIC.has(w) && w.length > 1);
        if (words.length) rules.push({ text: cl, scope: ex[1].trim(), words, global: false, tags: tagsOf(ex[1]) });
      }
      const m = RULE_RE.exec(cl);
      if (m && !durations(cl).length && !/\b(damaged|defective|faulty|wrong item)\b/i.test(cl) && !/\bexcept\b/i.test(cl.slice(0, m.index))) {
        let scope = cl.slice(0, m.index);
        const after = cl.slice(m.index + m[0].length);
        let global = false;
        if (/^final sale$/i.test(m[0].trim()) && /^\s*(?:items?|products?|merchandise|purchases?|goods)\b/i.test(after)) scope = `final sale ${after}`;
        if (/accept|take|offer|allow|do\b|^no returns?/i.test(m[0])) {
          const on = /^\s*(?:on|of|for)\s+(.+)$/i.exec(after);
          if (on) scope = on[1];
          else if (/accept|take|offer|allow|do\b/i.test(m[0])) global = true;
        }
        scope = scope.replace(/^\s*(?:at|from)\s+[^,]{1,60},\s*/i, "").replace(/[:,]\s*$/, "").trim();
        if (/^(?:everything|all sales|all items|all products|all purchases|all merchandise|all orders|any items?|we\b|our store|this store)/i.test(scope)) global = true;
        const words = stemWords(scope).filter((w) => !GENERIC.has(w) && w.length > 1);
        if (!words.length && !/^final sale/i.test(scope)) global = true;
        if (TAGS.noreceipt.test(scope)) { receiptRequired = receiptRequired || cl; continue; }
        rules.push({ text: cl, scope, words, global, tags: tagsOf(scope) });
      }
      if (!fixed && RETURN_RE.test(cl) && untilRe.test(cl) && !durations(cl).length) {
        const um = untilRe.exec(cl);
        const ds = findDates(cl.slice(um.index));
        const fromRange = findDates(cl.slice(0, um.index)).length > 0;
        if (ds.length && !fromRange) fixed = { y: ds[0].y, m: ds[0].m, d: ds[0].d, text: cl };
      }
    }
  }
  return { rules, fees, receiptRequired, fixed, onlyNew };
}

// ---------- question parsing ----------
const ROLE_RES = [
  ["purchase", /\b(bought|buy|buying|purchas\w*|ordered|order (?:was )?placed|placed (?:an |the |my |a )?order|order date|paid for|checked out|picked (?:it |them )?up)\b/gi],
  ["delivery", /\b(deliver\w*|arriv\w*|receiv\w*|came(?! back)|shipped(?!\s+(?:(?:it|them|\w+)\s+)?back)|ship date|shipment|dispatched|despatched)\b/gi],
  ["check", /\b(returned|return(?:ing)? (?:it|them|this|the [a-z]+)?\s*(?:on|by)|returns? (?:be |is |are )?(?:accepted|allowed|possible|ok|okay|valid|made|submitted|requested|started|initiated) (?:on|by)|want(?:s|ed)? to return|plan(?:s|ning)? to return|try(?:ing)? to return|bring(?:ing)? (?:it|them) back|take (?:it|them) back|send (?:it|them) back|today(?:'s date)? is|today|it is now|it's now|now|currently|go(?:ing)? (?:back|to the store)|request(?:ed)? a return|start(?:ed)? a return|initiate\w*|if (?:i|we|she|he|they) return|returned (?:it |them )?on|still return|return date)\b/gi],
  ["asof", /\b(as of|in effect on|effective on|on the date|at the time of|(?<!(?:\bit|\bthem|\bmoney|\bitems?|\bgoods|\border|\bparcel|\bpackage)\s)back on|was in place on|policy on)\b/gi],
];
// Words just before a date that make it the return date even when a purchase or delivery verb sits nearer
// ("requested a refund on", "sent them back on", "the return request was received on").
const CHECK_TAIL = /\b(?:(?:return|refund|exchange)(?: request)? (?:was |is |were |got )?(?:received|logged|submitted|filed|made|started|opened|initiated|requested|processed|lodged)|(?:send|sent|ship|shipped|mail|mailed|post|posted|bring|brought|take|took|taken|drop|dropped)(?: (?:it|them|the \w+|\w+))? (?:back|off)|(?:request(?:s|ed|ing)?|submit(?:s|ted|ting)?|files?|filed|opens?|opened|starts?|started|initiat(?:es|ed|ing)|lodges?|lodged|makes?|made|asks? for|asked for) (?:a |an |the |her |his |their |my )?(?:return|refund|exchange)(?: request)?|(?:tries|tried|trying|attempts?|attempted|goes|went) (?:back )?to (?:return|exchange)|(?:get|got|gets|want|wants|wanted|claim|claims|claimed) (?:my |a |the |his |her |their |a full )?(?:money back|refund)|(?:cancel(?:s|led|ed)?|withdr[ae]w(?:s|n)?) (?:the |her |his |their |my )?(?:order|purchase|contract)?)\b[^.?!;]{0,25}$/i;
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
const EVENT_NARRATIVE = new RegExp(`\\b(?:bought|purchased|ordered|received|got|was delivered|were delivered|delivered|arrived|returned|picked up|shipped|placed)\\b[^.?!]{0,40}?(?:\\d{1,2}[/.-]\\d|\\d{4}-\\d|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON}|${MON}\\.?\\s+\\d|today|yesterday|ago)`, "i");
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
      // A lead that dates the policy ("policy (2025):", "policy from January 1, 2026:") stays with its body.
      if (body) policy.push(/\((?:19|20)\d{2}\)|\b(?:from|effective|since|before|until|as of)\b[^:]{0,30}\b(?:19|20)\d{2}\b/i.test(lead[0]) ? s : body);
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
  return { policyText: policy.join("\n").trim(), factsText: facts.join(" ").trim(), factSents: facts, quoted: spans.length > 0, marker };
}

// ---------- question preprocessing ----------
// A policy given as JSON becomes plain sentences the rule engine reads ("Opened electronics: returns within 15 days.").
function jsonPolicyLines(obj) {
  const entries = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, path));
    if (v && typeof v === "object") return Object.entries(v).forEach(([k, x]) => walk(x, [...path, k]));
    entries.push({ path, v });
  };
  walk(obj, []);
  const kw = (k) => String(k).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase().trim();
  let basis = null, name = null;
  for (const e of entries) {
    const w = kw(e.path[e.path.length - 1] || "");
    if (typeof e.v === "string" && /\b(basis|counted from|count from|from|starts?|start date|measured from|clock)\b/.test(w)) basis = e.v.replace(/^(?:the\s+)?(?:date of\s+)?/i, "");
    if (typeof e.v === "string" && /^(retailer|store|merchant|shop|seller|brand|company|name|retailer name|store name)$/.test(w)) name = e.v;
  }
  const lines = [];
  if (name) lines.push(`Retailer: ${name}.`);
  for (const { path, v } of entries) {
    const key = kw(path[path.length - 1] || "");
    const parent = path.slice(0, -1).map(kw).join(" ");
    if (/^(retailer|store|merchant|shop|seller|brand|company|name|retailer name|store name)$/.test(key)) continue;
    if (typeof v === "string" && /\b(basis|counted from|count from|from|starts?|start date|measured from|clock)\b/.test(key)) continue;
    let unit = /\bhours?\b/.test(key) ? "hours" : /\bweeks?\b/.test(key) ? "weeks" : /\bmonths?\b/.test(key) ? "months" : /\bbusiness days?\b/.test(key) ? "business days" : "days";
    let label = key.replace(/\b(?:in\s+)?(?:business\s+)?(?:days?|hours?|weeks?|months?)\b/g, "").replace(/\b(?:return\s+)?(?:window|period|limit)\b/g, "").replace(/\s+/g, " ").trim();
    if (/fee/.test(key)) {
      const pct = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.]/g, ""));
      if (pct) lines.push(`${label ? `${label[0].toUpperCase()}${label.slice(1)}: a` : "A"} ${pct}% restocking fee applies.`.replace(/restocking fee (?:percent|pct)?\s*: a/i, "A"));
      continue;
    }
    const std = !label || /^(standard|default|general|return|returns|all items|most items|standard return|return policy|policy|refund|base|normal)$/.test(label);
    const Lab = std ? "Most items" : `${label[0].toUpperCase()}${label.slice(1)}`;
    const forParent = parent && !/^(policy|return policy|returns?|rules?)$/.test(parent) && !std && !/exception|categor|window|rule/.test(parent) ? `${parent} ` : "";
    if (typeof v === "number" && (/\b(days?|hours?|weeks?|months?|window|period|limit)\b/.test(key) || /exception|categor|window|tier|member|rule|return/.test(parent))) {
      lines.push(`${forParent ? forParent[0].toUpperCase() + forParent.slice(1) : ""}${forParent ? Lab.toLowerCase() : Lab}: returns within ${v} ${unit}${std && basis ? ` of ${basis}` : ""}.`);
    } else if (typeof v === "string") {
      const d = durations(v);
      if (d.length) lines.push(`${Lab}: returns within ${v}${std && basis && !/\b(of|from|after)\b/.test(v) ? ` of ${basis}` : ""}.`);
      else if (/final|no returns?|not returnable|non-?returnable|excluded/i.test(v)) lines.push(`${Lab}: ${v.replace(/\.$/, "")}.`);
      else if (findDates(v).length && /hol|until|by|deadline|last/.test(key)) lines.push(`${Lab} returns accepted until ${v}.`);
    } else if (typeof v === "boolean") {
      if (/final sale/.test(key) && v) lines.push(`${label.replace(/\bfinal sale\b/, "").trim() || "These"} items are final sale.`);
      else if (/returns? (?:accepted|allowed)|accepts? returns|returnable/.test(key) && !v) lines.push(`${std ? "Returns are not accepted" : `${Lab} cannot be returned`}.`);
      else if (/receipt/.test(key) && v && /requir/.test(key)) lines.push("Returns require the original receipt.");
    }
  }
  return lines;
}

// Number words the duration reader does not know ("twenty-five", "seventeen", "a fortnight") become digits.
const TENS_W = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ONES_W = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
function numberWords(t) {
  return t
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](one|two|three|four|five|six|seven|eight|nine)\b/gi, (m, a, b) => String(TENS_W[a.toLowerCase()] + ONES_W[b.toLowerCase()]))
    .replace(/\bseventeen\b/gi, "17").replace(/\bnineteen\b/gi, "19")
    .replace(/\b(?:a|one)\s+fortnight\b/gi, "14 days").replace(/\btwo\s+fortnights\b/gi, "28 days").replace(/\bfortnight\b/gi, "14 days");
}

export function preprocessQuestion(text) {
  // HTML tags pasted with a policy ("<p>Returns ...</p>") are dropped.
  let t = numberWords(String(text || "").replace(/<\/?[a-z][^<>]{0,80}>/gi, " ").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/\r/g, ""));
  let jsonName = null;
  t = t.replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, (m) => {
    const j = parseJsonLoose(m);
    if (!j || typeof j !== "object") return m;
    const lines = jsonPolicyLines(j);
    if (!lines.length) return m;
    const nm = /^Retailer: (.+)\.$/.exec(lines[0]);
    if (nm) jsonName = nm[1];
    return `\n${lines.join("\n")}\n`;
  });
  // "30 days to return, 60 for members": the bare number takes the unit before it.
  t = t.replace(/(\b\d{1,3}\s+(days?|weeks?|months?)\b[^.;\n]{0,60}?[,;]\s*(?:and\s+|or\s+|but\s+)?)(\d{1,3})(?=\s+(?:for|if|with|on|at)\b)/gi, (m, a, unit, n) => `${a}${n} ${unit}`);
  t = t.replace(/[ \t]*[\u2022\u25e6\u25aa\u2023\u00b7\u25cf][ \t]*/g, "\n").replace(/(^|\n)[ \t]*[-*][ \t]+/g, "$1");
  t = t.split("\n").map((l) => (!/^\s*\|/.test(l) && /\s\|\s/.test(l) ? l.split(/\s\|\s/).map((x, i, a) => (i < a.length - 1 ? x.trim().replace(/([^.!?:])$/, "$1.") : x.trim())).join("\n") : l)).join("\n");
  return { text: t, jsonName };
}

// Sentences of a question that state a return window or rule, split by how they state it:
// "stated" (a declarative policy sentence, authoritative), "asked" (a window named only in the ask) and
// "claimed" (a window someone says applies). Elapsed times ("50 days ago", "after 10 days") are masked first.
const NUM_RE = `\\d{1,3}|${NUMWORD}`;
const ELAPSED_RES = [
  new RegExp(`\\b(?:${NUM_RE})\\s+(?:days?|weeks?|months?|years?)\\s+ago\\b`, "gi"),
  new RegExp(`\\b(?:it'?s been|it has been|has been|have been|been|waited|(?:kept|used|had|owned|wore|worn|tried) (?:it |them |the \\w+ )?for|over|more than|after|past|beyond|later than|almost|nearly)\\s+(?:about |around |nearly |almost |over |exactly |just )?(?:${NUM_RE})\\s+(?:days?|weeks?|months?|years?)\\b`, "gi"),
  new RegExp(`(?<!\\b(?:within|for|to|of|have|has|get|gets|allow|allows|offer|offers|last|lasts|accept|accepts|than)\\s+)\\b(?:${NUM_RE})\\s+(?:days?|weeks?|months?)\\s+(?:later|have passed|has passed|passed|since|after (?:i|we|she|he|they|it|the|my|purchase|delivery|buying|ordering|receiving))`, "gi"),
];
const CLAIM_SENT = /\b(?:i heard|heard that|someone said|told me|supposedly|(?:customer|friend|shopper|buyer|clerk|cashier|associate|employee|agent|rep|representative|sister|brother|coworker|colleague|they|she|he|you)\s+(?:says?|said|thinks?|thought|believes?|claims?|claimed|insists?|insisted|told)|claims? (?:that )?(?:they|she|he|you|i|we) (?:have|has|get|had))\b/i;
const RULE_HINT = /\b(final sale|all sales (?:are )?final|non-?returnable|not returnable|cannot be returned|can't be returned|no returns?|(?:does not|doesn't|do not|don't|will not|won't|never) (?:accept|take|offer|allow) (?:any )?returns?|returns? (?:are|is) not (?:accepted|allowed)|at any time|any ?time,? for any reason|lifetime (?:returns?|guarantee)|no time limit|restocking fee|receipt (?:is )?required|requires? (?:the |a |an )?(?:original )?receipt)\b/i;
// "accepts returns of unopened items only", "returns are accepted only for unused goods in original packaging".
export const ONLY_NEW_RE = /\b(?:only (?:accepts?|takes?|allows?|permits?) returns? (?:of|on|for) (?:\w+ ){0,2}?(?:unopened|unused|sealed|unworn|unwashed|new)|(?:accepts?|takes?|allows?|permits?) returns? (?:of|on|for) (?:\w+ ){0,2}?(?:unopened|unused|sealed|unworn|unwashed)\b[^.;]{0,40}\bonly|returns? (?:are |is )?(?:only )?(?:accepted|allowed|possible|permitted) only (?:for|on|of|if|when) (?:\w+ ){0,3}?(?:unopened|unused|sealed|unworn|unwashed|new|in (?:their |the |its )?original (?:sealed )?(?:packaging|condition|box))|only (?:unopened|unused|sealed|unworn|unwashed) (?:\w+ )?(?:items?|products?|goods|merchandise)? ?(?:can|may|will) be (?:returned|refunded|exchanged))\b/i;
export function maskElapsed(s) {
  let out = s;
  for (const re of ELAPSED_RES) out = out.replace(re, (m) => m.replace(/\d+|[a-z]+(?=[\s-]+(?:days?|weeks?|months?|years?))/gi, "#"));
  return out;
}
export function findCarried(text, split) {
  const sents = split.factSents || splitSentences(split.factsText || "");
  const stated = [], asked = [], claimed = [], facts = [];
  let lastReturn = split.policyText ? -1 : -9;
  sents.forEach((s, i) => {
    const isQ = /\?\s*$/.test(s);
    const personal = /\b(?:I|I'm|I've|I'd|my|me|we|our|mine)\b/.test(s) || EVENT_NARRATIVE.test(s);
    const masked = isQ || personal ? maskElapsed(s) : s;
    const ds = durations(masked).filter((d) => !/^#/.test(d.raw));
    const ret = Q_RETURN_RE.test(s) || /\b(window|trial|guarantee|policy)\b/i.test(s);
    if (ret) lastReturn = i;
    const ctxRet = i - lastReturn <= 3 && i !== lastReturn;
    const rule = RULE_HINT.test(s) || ONLY_NEW_RE.test(s) || (RETURN_RE.test(s) && /\b(?:until|through|by|no later than)\s+(?:[A-Z][a-z]+\.?\s+\d|\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+|\d{4}-\d{2})/.test(s));
    const win = ds.length && (ret || ctxRet || /^[A-Z][\w&' -]{1,40}:\s/.test(s));
    const claim = CLAIM_SENT.test(s) && !/\b(?:policy|website|site|page|terms|sign|receipt|faq|rules?)\s+(?:says?|states?|reads?)\b/i.test(s);
    if (!win && !rule) { facts.push(s); return; }
    if (claim) { claimed.push(masked); facts.push(s); return; }
    if (isQ) {
      // "..., given that clearance items are final sale?" or "... if Tern Supply accepts returns for 3 weeks?":
      // the clause states the policy even though the sentence asks.
      const cl = /\b(?:given that|given|since|knowing that|considering that|considering|as|because|if|when|where|which (?:states|says|reads|allows)(?: that)?|stating that|that (?:states|says)(?: that)?)\s+([^?]{8,240})\?\s*$/i.exec(s);
      // "..., which states that items may be returned within 14 days, can I return ...?": the ask is not the policy.
      const body = cl && cl[1].split(/,\s*(?:so\s+)?(?:can|could|may|might|will|would|is|am|are|do|does|should)\s+(?:I|we|you|she|he|they|it|the|my)\b/)[0];
      const bodyIsPolicy = body && !/\b(?:I|I'm|I've|my|me|we|our)\b/.test(body) && (RULE_HINT.test(body) || ONLY_NEW_RE.test(body) ||
        (durations(maskElapsed(body)).length && (/\b(?:accepts?|allows?|offers?|gives?|permits?|takes?|has|have|policy|window|returns? (?:are|is))\b/i.test(body) || POLICY_MODAL.test(body))));
      if (bodyIsPolicy) stated.push(body.replace(/^(?:the )?/i, (m) => m) + ".");
      else asked.push(masked);
      facts.push(s);
      return;
    }
    stated.push(s);
    // A policy sentence that also tells the shopper's own dates stays in the facts.
    if (personal && (findDates(s).length || /\bago\b/i.test(s))) facts.push(s);
  });
  return { stated: stated.join("\n"), asked: asked.join("\n"), claimed: claimed.join("\n"), factsText: facts.join(" ") };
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
const NAME = "[A-Z][\\w'.-]*(?:[ \\t]+(?:&|and|of|the|de|du)[ \\t]+[A-Z][\\w'.-]*|[ \\t]+[A-Z][\\w'.-]*){0,4}";
const NAME_STOP = /^(I|A|An|The|This|That|It|Is|Their|They|Them|His|Her|Its|Our|Your|My|We|You|She|He|Each|Every|Any|Some|Both|After|Before|Within|Between|Unless|Except|Also|Only|Please|Note|Hi|Hello|Can|Could|Would|Will|What|When|Which|How|Why|Do|Does|Did|Policy|Return|Returns|Refund|Refunds|Today|On|In|If|My|Our|Under|Given|According|Suppose|Assume|Imagine|Note|Rules?|Terms|Excerpt|From|Archived|Standard|Holiday|Most|Opened|Unopened|Items?|Electronics|Clearance|Customers?|Members?|Gold|Silver|Bronze|Platinum|Plants|Tools|Seeds|Category|Window|Exceptions?|Accessories|Footwear|Bikes|Mattresses|Rugs|Custom|Everything|All|Full|Sale|Final|Store|Online|Regular|Yes|No|Black Friday|Christmas|Cyber Monday|Thanksgiving|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Retailer|Question|Answer|Q|Facts?|Scenario|Case|Context|Background|At|Not|Send|Buyers|Shoppers|Clients|Timeframe|Time frame|Conditions?|Eligibility|Overview|Exchanges?|Shipping|Delivery|Warranty|Guarantee|Damaged|Faulty|Gifts?|Contact|Claim|Evidence|Per|Here|There|Then|So|Thanks|Unused|Unworn|Sealed|Free|Full|Money)$/;
function nameFromQuestion(q) {
  const pats = [
    new RegExp(`(?:^|[.!?]\\s+|\\n)(${NAME})\\s*(?:'s|')?\\s+(?:return policy|returns? policy|returns? windows?|returns? periods?|returns|refund policy|exchange policy|policy|terms)\\s*(?::|is\\b|says\\b|states\\b|reads\\b)`),
    new RegExp(`(?:^|\\n)[Rr]eturns?(?: (?:&|and) [Rr]efunds?)?[ \\t]+[Pp]olicy[ \\t]*[-:|][ \\t]*(${NAME})[ \\t]*(?:\\n|$)`),
    // A title line such as "Wren Audio Return Policy".
    new RegExp(`(?:^|\\n)(${NAME})[ \\t]+(?:[Rr]eturns?(?: (?:&|and) [Rr]efunds?)?|[Rr]efund|[Ee]xchange)[ \\t]+[Pp]olicy[ \\t]*:?[ \\t]*(?:\\n|$)`),
    new RegExp(`\\((${NAME})[ \\t]+(?:[Rr]eturns?[ \\t]+|[Rr]efund[ \\t]+)?[Pp]olic(?:y|ies)\\)`),
    new RegExp(`(?:^|[.!?]\\s+)\\((${NAME})\\)`),
    new RegExp(`\\b(?:my|our|the|his|her|their)\\s+(${NAME})\\s+(?:order|purchase|parcel|package|delivery|receipt|account)\\b`),
    new RegExp(`(?:^|[.!?]\\s+|\\n)(${NAME})\\s*:`),
    new RegExp(`\\b(${NAME})(?:'s|')\\s+(?:[\\w-]+\\s+){0,3}?(?:returns?|refunds?|exchanges?|holiday|policy|store|website|terms|conditions|rules|guarantee|faq|help|site|page)\\b`),
    new RegExp(`(?:^|[.!?]\\s+|\\n|\\d{4},\\s+|\\b(?:if|when|since|because|and|but|that|while|where|whether)\\s+)(${NAME})(?:[ \\t]*\\([^)]{1,40}\\))?\\s+(?:offers|shortened|lengthened|extended|changed|updated|reduced|increased|cut|lets|allows|accepts|gives|has|have|provides|sells|will|does|doesn't|do|requires|only|takes|refunds|honou?rs|states|says|operates|runs|uses|charges|extends|permits|guarantees|backs|promises|welcomes|grants|ships|exchanges|publishes|posts|lists|writes|explains|notes|is|are|(?:customers|shoppers|buyers|members|clients) (?:have|get|can|may|must|are|receive)|[a-z]+ (?:can|may|must|are|is))\\b`),
    new RegExp(`\\bpolicy(?:\\s+\\w+)?\\s+(?:for|of|at)\\s+(?:the\\s+)?(${NAME})`),
    new RegExp(`\\b(?:the\\s+)?(${NAME})\\s+(?:website|web site|site|online store|store|shop|app|help page|help center|faq)\\b`),
    new RegExp(`\\b(?:at|from|with|to|by)\\s+(?:the\\s+)?(${NAME})`),
    new RegExp(`(?:^|[.!?]\\s+|\\n)(?:At|From|With|By)\\s+(?:the\\s+)?(${NAME})`),
  ];
  for (const re of pats) {
    for (const m of String(q).matchAll(new RegExp(re.source, "g"))) {
      let name = m[1].trim().replace(/[,;]$/, "").replace(/'s?$/, "");
      const first = name.split(/\s+/)[0];
      if (NAME_STOP.test(first) || NAME_STOP.test(name)) {
        const rest = name.split(/\s+/).slice(1).join(" ");
        if (!rest || NAME_STOP.test(rest.split(/\s+/)[0]) || !/^[A-Z]/.test(rest)) continue;
        name = rest;
      }
      name = name.replace(/\.\s.*$/s, "");
      if (name.length < 2 || /^\d/.test(name)) continue;
      return name.replace(/\.$/, (x) => (/\b(?:Co|Inc|Ltd)\.$/.test(name) ? x : ""));
    }
  }
  return null;
}

// A web domain named in the question or parameter ("untuckit.com") that is not in the table: its likely policy pages.
export const LIKELY_PATHS = ["/returns", "/return-policy", "/policies/refund-policy", "/pages/returns", "/help/returns", "/customer-service/returns",
  "/pages/returns-exchanges", "/pages/return-policy", "/returns-policy", "/help/return-policy"];
function domainRetailer(...texts) {
  for (const t of texts) {
    const m = /\b((?:[a-z0-9-]+\.)+(?:com|co\.uk|ca|com\.au|in|de|fr|es|it|nl|eu|ie|co|shop|store|net))\b/i.exec(String(t || ""));
    if (!m) continue;
    const host = m[1].toLowerCase().replace(/^www\./, "");
    return { key: `domain:${host}`, name: m[1], region: /\.co\.uk|\.uk$/.test(host) ? "UK" : /\.com\.au$/.test(host) ? "AU" : /\.in$/.test(host) ? "IN" : "US", aliases: [host], urls: LIKELY_PATHS.slice(0, 4).map((p) => `https://www.${host}${p}`), adhoc: true };
  }
  return null;
}

const VERB_STEMS = new Set(stemWords("bought buy buying want wants wanted ordered purchased received receive arrived delivered got get placed returned returning still today tomorrow yesterday last week weeks day days what when how much many can could will would should does did have has had was were is are am been the this that there here then than they them their she her his him you your our mine me my we us its which who also just only even like know tell left remaining deadline date allowed accepted eligible true correct customer friend says said think wonder would like question answer suppose assume january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday morning afternoon evening noon midnight online store box arrive arriving".split(" ").join(" ")));
function itemPhraseOf(facts) {
  const tail = "\\s+(?:a|an|the|my|this|that|these|those|some|two|three|\\d+|her|his|our)\\s+((?:[$\\w.,%-]+\\s+){0,3}?[a-z][a-z-]+)(?=\\s+(?:on|at|from|that|which|for|in|last|yesterday|today|delivered|bought|i|we|it|and|but|online|there|back|before|after|within|was|were|is|arrived)\\b|\\s*[.,?!;()]|$)";
  const re = new RegExp(`\\b(?:bought|ordered|purchased|got|received|opened|returning|return|exchange|exchanging|have|has|placed|picked up|for)${tail}`, "i");
  // Purchase verbs first, so "known for a generous policy" does not name the item when "bought a mixer" follows.
  const reBuy = new RegExp(`\\b(?:bought|ordered|purchased|received|returning|exchanging|picked up)${tail}`, "i");
  const POLICY_NOUN = /\b(?:policy|policies|window|period|guarantee|terms|rules|reputation|selection|range|service|shop|store|website|refund|return|returns|exchange)$/i;
  const okPhrase = (mm) => mm && !POLICY_NOUN.test(mm[1].trim()) && !/^(?:days?|weeks?|months?|years?|hours?|nights?)\b|\bago$/i.test(mm[1].trim()) ? mm : null;
  const m = okPhrase(reBuy.exec(facts)) || okPhrase(re.exec(facts)) || /\b(?:[Mm]y|[Tt]he|[Oo]ur|[Hh]er|[Hh]is)\s+((?:(?!(?:from|at|in|on|of|for|to|with)\b)[a-z][\w-]*\s+){0,2}?[a-z][a-z-]+)\s+(?:was|were|arrived|came|got delivered)\b/.exec(facts) ||
    /\b(?:bought|ordered|purchased|returning)\s+(?!(?:from|at|on|in|for|to|with|by|it|them|this|that|online|there|some|back)\b)((?:[a-z]+\s+)?[a-z]+s)\s+(?:on|at|from|in|last)\b/.exec(facts);
  if (!m) return null;
  const phrase = m[1].replace(/^(?:(?:new|brand new|sealed|unopened|opened|used|full-price|full price|clearance|sale|\$?\d[\d,.]*|[\d.]+%)\s+)+/i, "").trim().toLowerCase()
    .replace(/(?:\s+(?:from|at|in|on|of|for|to|with|by|and|or))+$/, "");
  if (!phrase || /^(order|item|items|product|purchase|refund|receipt|gift receipt|exchange|return|policy|one|it|them|thing)$/.test(phrase)) return null;
  if (/\b(?:return|returns|refund|request|exchange|policy)\b/.test(phrase)) return null;
  if (/\b(?:from|at|in|on|of|for|to|with|by|and|or)$/.test(phrase) || /^(?:order|item|product|purchase)\b/.test(phrase)) return null;
  return phrase.split(/\s+/).length > 3 ? null : phrase;
}

export function parseQuestion(question, { retailerParam = "", today } = {}) {
  const raw = String(question || "").trim();
  const pre = preprocessQuestion(raw);
  const q = pre.text.trim();
  let retailer = findRetailer(retailerParam, q);
  const named = pre.jsonName || nameFromQuestion(q);
  // The question is the ground truth: a store it names wins over a table retailer that only the parameter gives.
  if (retailer && named && !findRetailer("", q) && !findRetailer(named) && norm(named) !== norm(retailer.name)) retailer = null;
  if (!retailer) retailer = domainRetailer(retailerParam, q);
  const region = guessRegion(q, retailer);
  const split0 = splitQuestion(q);
  const carried = findCarried(q, split0);
  // "Target has a 90-day return policy. Is that still true?" asks to verify a real store's terms: the sentence is
  // a claim to check against its page, not policy text the question supplies.
  const asks = (carried.factsText.match(/[^.?!]*\?/g) || []).join(" ");
  if (retailer && !retailer.adhoc && carried.stated && !split0.policyText && CLAIM_CUE.test(asks) && !/\b(?:suppose|assume|imagine|hypothetical|if)\b/i.test(q)) {
    carried.claimed = [carried.claimed, carried.stated].filter(Boolean).join("\n");
    carried.factsText = [carried.stated, carried.factsText].join(" ");
    carried.stated = "";
  }
  const policyText = [split0.policyText, carried.stated].filter(Boolean).join("\n").trim();
  const split = { ...split0, policyText, factsText: carried.factsText };
  const facts = split.factsText || q;
  const askText = (facts.match(/[^.?!]*\?/g) || [facts]).join(" ");
  const param = retailerParam && String(retailerParam).trim();
  const paramInQ = param && norm(q).includes(norm(param).replace(/\.(?:com|co\.uk|ca|com\.au|in)$/, ""));
  const retailerName = retailer?.name || (paramInQ ? param : null) || named || param || "the retailer";
  const inScope = Q_RETURN_RE.test(q) || /\b(returnable|return window|return policy|restocking|final sale)\b/i.test(q);
  // Dates in the facts, with the role each one plays.
  const ds = findDates(facts, { dmy: region !== "US", today });
  const yearsSeen = ds.filter((d) => d.y != null && !d.relative).map((d) => d.y);
  for (const d of ds) {
    const before = facts.slice(Math.max(0, d.index - 90), d.index);
    const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf("? "), before.lastIndexOf("; "));
    const pre = before.slice(cut + 1);
    const post = facts.slice(d.end, d.end + 35).split(/[.?!;]/)[0];
    // The verb before a date names its role ("received ... on Aug 1"); the words after it count only when none comes before.
    let best = null;
    for (const [role, re] of ROLE_RES) {
      for (const m of pre.matchAll(re)) { const dist = pre.length - m.index; if (!best || dist < best.dist) best = { role, dist }; }
    }
    if (!best || best.dist > 70) {
      for (const [role, re] of ROLE_RES) {
        for (const m of post.matchAll(re)) { const dist = m.index + 30; if (!best || dist < best.dist) best = { role, dist }; }
      }
    }
    d.role = d.relative && /^(today|tonight|right now)$/i.test(d.raw) ? "check" : best?.role || null;
    if (!d.relative && d.role !== "check" && CHECK_TAIL.test(pre.slice(-60))) d.role = "check";
    if (/\bago\b/i.test(d.raw) && d.role === "check") d.role = "purchase";
    if (d.y == null) d.y = yearsSeen.length ? yearsSeen[0] : Number(today.slice(0, 4));
  }
  const pick = (role) => ds.find((d) => d.role === role && !d.relative) || ds.find((d) => d.role === role);
  let purchase = pick("purchase"), delivery = pick("delivery"), check = pick("check"), asof = pick("asof");
  const unlabeled = ds.filter((d) => !d.role);
  if (!purchase && !delivery && unlabeled.length) purchase = unlabeled.shift();
  if (!check && unlabeled.length && (purchase || delivery)) check = unlabeled.shift();
  // "bought on June 1 on July 5": a later date with the same role is the return date.
  if (!check && (purchase || delivery)) {
    const first = purchase || delivery;
    const later = ds.find((d) => d !== purchase && d !== delivery && d.index > first.index && !d.relative && (d.role === first.role || !d.role) && /\b(?:return|bring|send|take)\w*\b/i.test(facts.slice(Math.max(0, d.index - 120), d.index)));
    if (later) check = later;
  }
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
      elapsed = { days: d.days + over, months: 0, from: "purchase", fromAsk: true, shown: d.days };
      break;
    }
    claimedDays = d.days;
    break;
  }
  if (claimedDays == null && carried.claimed) {
    const d = durations(carried.claimed).find((x) => !x.business && !/^#/.test(x.raw));
    if (d) claimedDays = d.days;
  }
  if (claimedDays == null && CLAIM_CUE.test(facts)) {
    for (const s of splitSentences(facts)) {
      if (/\?\s*$/.test(s)) continue;
      const d = durations(s).find((x) => !x.business && RETURN_RE.test(s));
      if (d) { claimedDays = d.days; break; }
    }
  }
  const itemTags = new Set();
  // The store's own name ("Ulta Beauty", "Bluebird Bikes") is not the item.
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nameList = [retailerName, ...(retailer?.aliases || [])].filter((x) => x && x.length > 2).sort((a, b) => b.length - a.length);
  const itemFacts = nameList.reduce((t, n) => t.replace(new RegExp(`\\b${esc(n)}(?:'s|')?`, "gi"), " "), facts);
  for (const [re, tags] of ITEM_TAGS) if (re.test(itemFacts)) tags.forEach((t) => itemTags.add(t));
  const shopWords = /\b[a-z-]+\s+(?:shop|store|retailer|seller|brand|company|specialist|chain|boutique|outlet|website|business|maker)\b/gi;
  const itemOnly = itemFacts.replace(shopWords, (m) => " ".repeat(m.length));
  let itemWord = (ITEM_TAGS.map(([re]) => re.exec(itemOnly)).find(Boolean) || [null])[0];
  const member = (TAGS.membership.test(facts) || /\b(?:i am|i'm|as|being|she is|she's|he is|he's|they are|we are|is|am)\s+(?:a|an)\s+(?:[\w+'&-]+\s+){0,3}(?:members?|cardholders?|subscribers?)\b|\bmy (?:[\w+'-]+\s+){0,2}(?:membership|status|tier)\b/i.test(facts)) &&
    !/\bnon-?members?\b|\bnot a member\b|\bwithout (?:a |the )?(?:membership|card)\b/i.test(facts);
  // The shopper's situation: opened item, sale item, custom order, receipt, price paid.
  const opened = /\b(?:opened|open[- ]box|unsealed|activated|used (?:it|them)|worn|wore (?:it|them)|tried (?:it|them) on|assembled)\b|\b(?:wore|used|washed) (?:the|my|her|his|their) [a-z]+/i.test(facts) &&
    !/\b(?:unopened|sealed|never (?:been )?opened|not (?:been )?opened|haven't opened|hasn't been opened|unused|unworn|still in (?:the|its) (?:box|packaging)|new in box)\b/i.test(facts);
  const sale = /\b(?:on sale|sale price|clearance|final[- ]sale|discounted|marked down|reduced|outlet|\d+% off|sale items?|(?:a|the|my) sale (?!receipt))\b/i.test(itemFacts);
  const custom = TAGS.custom.test(facts);
  const noReceipt = /\b(?:no|without|lost|lose|don't have|do not have|didn't keep|did not keep|misplaced|threw away|can't find|cannot find|never got)\s+(?:a |the |my |any |an |original )*receipts?\b|\breceipt-?less\b/i.test(facts);
  const giftReceipt = !noReceipt && /\bgift receipts?\b/i.test(facts);
  const pm = /([$\u00a3\u20ac])\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?!\s*(?:restocking|fee))|(\d+(?:\.\d{1,2})?)\s?(USD|dollars|GBP|pounds|EUR|euros)\b/i.exec(facts);
  const price = pm ? { value: Number(String(pm[2] || pm[3]).replace(/,/g, "")), cur: pm[1] || ({ usd: "$", dollars: "$", gbp: "\u00a3", pounds: "\u00a3", eur: "\u20ac", euros: "\u20ac" })[String(pm[4]).toLowerCase()] || "$" } : null;
  const itemPhrase = itemPhraseOf(itemFacts);
  // The item the shopper bought names the item better than a word elsewhere ("a headphone shop ... I ordered studio monitors").
  if (itemPhrase && itemWord && !itemPhrase.includes(itemWord.toLowerCase())) {
    const inPhrase = ITEM_TAGS.map(([re]) => re.exec(itemPhrase)).find(Boolean);
    if (inPhrase) itemWord = inPhrase[0];
  }
  const nameStems = new Set(stemWords(retailerName));
  const itemStems = [...new Set([...stemWords(itemPhrase || ""), ...stemWords(itemFacts)])].filter((w) => w.length > 2 && !NOT_ITEM.has(w) && !GENERIC.has(w) && !VERB_STEMS.has(w) && !nameStems.has(w) && !/^\d/.test(w));
  const askDeadline = /\b(last day|deadline|latest (?:date|day)|until when|by when|what date|which date|when (?:is|will|does|do|must|should|can)|how (?:long|many days) (?:do|does|will|would)|days? (?:left|remaining)|how many days (?:are|do I have) left|return by)\b/i.test(askText);
  const askYesNo = /^\s*(?:and\s+|so\s+|but\s+)?(?:can|could|is|are|am|will|would|do|does|did|may|was|should|has|have)\b/i.test(askText.trim()) ||
    /(?:^|[,;:]\s*|\b(?:then|so|question)\s*:?\s*)(?:can|could|may|will|would|is|are|am|do|does|did|should)\s+(?:i|we|you|she|he|they|it|this|that|my|the|a)\b/i.test(askText) ||
    /\b(still (?:return|eligible|returnable|able)|eligible|returnable|allowed|accept(?:ed)?|in time|too late|within the (?:return )?(?:window|period|guarantee)|on time|entitled|qualif(?:y|ies|ied)|permitted|honou?r(?:ed)?|approved?|whether)\b/i.test(askText);
  // A shopper who wants money back, not an exchange ("I want a refund", "Can I get my money back?").
  const wantsRefund = /\b(?:refund|money back|cash back|reimburse\w*)\b/i.test(facts) && !/\bexchang\w*\b/i.test(facts);
  const askHoliday = /\b(holiday|christmas|festive|xmas|gift(?:s)? (?:return|season)|extended return|black friday|cyber monday)\b/i.test(facts);
  const askDaysLeft = /\bhow many days\b[^?]{0,30}\b(left|remaining|remain)\b|\bdays (?:left|remaining)\b/i.test(askText);
  const askCondition = /\b(receipt|opened|open box|used|worn|without (?:a |the )?(?:tags|box|packaging)|final sale|clearance|restocking|damaged|defective|non-?returnable|condition|exchange only|store credit)\b/i.test(askText);
  return {
    question: q, retailer, retailerName, region, inScope, ...split,
    dates: ds, purchase: P, delivery: D, check: C, asof: A, elapsed, claimedDays,
    itemTags: [...itemTags], itemWord, itemPhrase, itemStems, member, opened, sale, custom, noReceipt, giftReceipt, price,
    askDeadline, askYesNo, askHoliday, askCondition, askDaysLeft, wantsRefund, today, askedPolicy: carried.asked, claimedPolicy: carried.claimed, namedInQuestion: named,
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
    ["headphone", "earbud", "airpod", "audio"], ["mattress"], ["swim", "bikini"], ["sofa", "couch", "furniture"], ["tablet", "ipad"], ["camera", "drone"]];
  const g = groups.find((x) => x.some((y) => w.startsWith(y) || y.startsWith(w)));
  const list = g || [w];
  return new RegExp(`\\b(?:${list.map((x) => x.replace(/[^a-z0-9]/g, "")).join("|")})`, "i");
}

// Words that name a window's scope but not an item ("Tools: 90 days" names tools; "Most items" names nothing).
const NOT_ITEM = new Set(stemWords("return returns returned returning returnable refund refunds refunded within day days week weeks month months year years window period policy policies can may must be will accepted accept accepts allow allows allowed full purchase purchased delivery delivered standard most other else except unopened opened new condition original packaging receipt receipts customer customers you your we us have has get gives give offer offers let lets free money back counted from after since of the for to on in at by up and or is are any every all everything item items product products order orders merchandise goods tag tags price trial night nights hour hours business calendar exchange exchanges credit store only made between per no not final sale clearance member members tier status category categories default window_days").map((w) => w));

function windowOf(c, std, kind, extra = {}) {
  return { days: c.days, months: c.months, hours: c.hours, business: Boolean(c.business), basis: c.basis || std.basis, kind, text: c.text, seg: c.seg, label: c.label, ...extra };
}

function chooseWindow(policy, q) {
  const std = policy.standard || { days: 0, months: 0, hours: 0, unlimited: false, missing: true, basis: null, text: "" };
  const qWords = new Set(words(q.factsText || q.question));
  const usable = (c) => !c.extra && !(c.tags.includes("opened") && !q.opened) && !(c.tags.includes("unopened") && q.opened && !c.tags.includes("opened"));
  // Receipt situations the shopper names: no receipt, or a gift receipt.
  if (q.noReceipt) {
    const c = policy.candidates.filter((x) => x.tags.includes("noreceipt") && !x.extra).sort((a, b) => b.score - a.score)[0];
    if (c) return windowOf(c, std, "no receipt", { credit: /store credit|merchandise credit|gift card|exchange/i.test(c.seg) });
  }
  if (q.giftReceipt) {
    const c = policy.candidates.filter((x) => x.tags.includes("gift") && !x.extra && !x.member).sort((a, b) => b.score - a.score)[0];
    if (c) return windowOf(c, std, "gift receipt");
  }
  // Membership tier the shopper names.
  if (q.member && policy.tiers.length) {
    let best = null;
    for (const c of policy.tiers) {
      const own = `${c.label || ""} ${c.header || ""} ${c.seg || c.text}`;
      const ov = words(own).filter((w) => qWords.has(w)).length + (c.seg ? words(c.seg).filter((w) => qWords.has(w)).length : 0);
      if (ov && (!best || ov > best.ov)) best = { c, ov };
    }
    // A carried policy with one member window and a shopper who says only "I am a member".
    if (!best && policy.carried) {
      const only = [...new Set(policy.tiers.map((c) => c.days))];
      if (only.length === 1) best = { c: policy.tiers.slice().sort((a, b) => b.score - a.score)[0], ov: 0 };
    }
    if (best) {
      const c = best.c;
      const days = c.extra ? std.days + c.days : c.days;
      return { days, months: c.extra ? 0 : c.months, hours: c.hours, business: Boolean(c.business), basis: c.basis || std.basis, kind: "tier", text: c.text, seg: c.seg, label: c.label };
    }
  }
  // Item category exceptions.
  if (q.itemTags.length && policy.categories.length) {
    let best = null;
    const syn = itemSynonyms(q.itemWord);
    for (const c of policy.categories) {
      if (c.member || c.extra || !usable(c)) continue;
      const shared = c.cats.filter((t) => q.itemTags.includes(t));
      if (!shared.length) continue;
      let sc = shared.reduce((a, t) => a + (t === "electronics" ? 2 : 4), 0) + (c.score >= 0 ? 1 : 0);
      const head = `${c.label || ""} ${c.text}`.slice(0, 60);
      if (shared.some((t) => TAGS[t].test(head))) sc += 3;
      if (syn && syn.test(c.seg || c.text)) sc += 4;
      if (c.tags.includes("marketplace") || c.tags.includes("sale") || c.tags.includes("damaged")) sc -= 3;
      if (c.tags.includes("opened") && q.opened) sc += 2;
      if (!best || sc > best.sc) best = { c, sc };
    }
    if (best && best.sc >= 4) {
      const c = best.c;
      return { ...windowOf(c, std, "category"), tag: c.cats[0] };
    }
  }
  // A window named by a word the question uses for the item ("Tools: 90 days", "Accessories ... 60 days").
  if (policy.carried && q.itemStems?.length) {
    const qs = new Set(q.itemStems);
    let best = null;
    for (const c of policy.candidates) {
      if (c.member || c.extra || !usable(c) || c.tags.includes("noreceipt") || c.tags.includes("gift") || c.score < -9) continue;
      if (std.text === c.text && std.days === c.days) continue;
      const own = stemWords(`${c.label || ""} ${c.subj || ""}`).filter((w) => !NOT_ITEM.has(w) && w.length > 2);
      const hit = own.find((w) => qs.has(w));
      if (hit && (!best || c.score > best.c.score)) best = { c, hit };
    }
    if (best) {
      const word = (`${best.c.label || ""} ${best.c.subj || ""}`.match(/[A-Za-z][A-Za-z'-]+/g) || []).find((w) => stem(w) === best.hit) || best.hit;
      return { ...windowOf(best.c, std, "category"), tag: word.toLowerCase() };
    }
  }
  // Opened or sale items with their own window ("Opened items: 15 days", "sale items within 14 days").
  for (const [flag, tag, label] of [[q.opened, "opened", "opened items"], [q.sale, "sale", "sale items"]]) {
    if (!policy.carried || !flag) continue;
    const c = policy.candidates.filter((x) => x.tags.includes(tag) && !x.member && !x.extra && !x.cats.length && TAGS[tag].test(x.seg || "")).sort((a, b) => b.score - a.score)[0];
    if (c && !(std.text === c.text && std.days === c.days && std.seg === c.seg)) return { ...windowOf(c, std, "category"), tag: label };
  }
  if (std.missing) return null;
  if (std.fixed) return { days: 0, months: 0, hours: 0, basis: null, kind: "fixed", text: std.text, fixed: std.fixed };
  if (std.varies) return { days: 0, months: 0, hours: 0, basis: null, kind: "seller", text: std.text, varies: true };
  return { days: std.days, months: std.months, hours: std.hours, business: Boolean(std.business), basis: std.basis, kind: "standard", text: std.text, unlimited: Boolean(std.unlimited), ...(std.exchangeOnly ? { exchangeOnly: true } : {}) };
}

// A no-return rule that covers the item, a global no-returns rule, or a receipt the shopper does not have.
const STATE_STEMS = new Set(stemWords("sale sales clearance final custom customized customised personalized personalised engraved monogrammed opened open used worn unsealed activated discounted outlet reduced marked priced full price warehouse"));
function blockingRule(policy, q) {
  if (!policy.rules) return null;
  if (policy.receiptRequired && q.noReceipt && !policy.candidates.some((c) => c.tags.includes("noreceipt"))) return { kind: "receipt", text: policy.receiptRequired };
  const qs = new Set(q.itemStems || []);
  const nameStems = new Set(stemWords(q.retailerName || ""));
  // "Unopened items can be returned within 30 days" and the shopper opened it, with no window for opened items.
  const std = policy.standard;
  if (policy.carried && q.opened && std && !std.unlimited && !std.fixed && std.text) {
    const stdCand = policy.candidates.find((c) => c.text === std.text && c.days === std.days);
    const onlyNew = stdCand && TAGS.unopened.test(stdCand.seg || "") && !TAGS.opened.test((stdCand.seg || "").replace(/\bunopened\b/gi, ""));
    if (onlyNew && !policy.candidates.some((c) => c.tags.includes("opened") && TAGS.opened.test((c.seg || "").replace(/\bunopened\b/gi, "")))) return { kind: "condition", text: std.text };
  }
  if (policy.carried && q.opened && policy.onlyNew && !policy.candidates.some((c) => c.tags.includes("opened") && TAGS.opened.test((c.seg || "").replace(/\bunopened\b/gi, "")))) return { kind: "condition", text: policy.onlyNew };
  for (const r of policy.rules) {
    const own = r.words.filter((w) => !nameStems.has(w));
    if (r.global) {
      const scoped = own.filter((w) => !STATE_STEMS.has(w));
      if (!policy.standard || policy.standard.missing || !scoped.length || scoped.some((w) => qs.has(w))) return { kind: "none", text: r.text, scope: r.scope };
      continue;
    }
    const nouns = own.filter((w) => !STATE_STEMS.has(w));
    const stateTags = r.tags.filter((t) => ["sale", "custom", "opened"].includes(t));
    const stateHit = stateTags.some((t) => (t === "sale" && q.sale) || (t === "custom" && q.custom) || (t === "opened" && q.opened));
    const nounHit = nouns.some((w) => qs.has(w));
    if (stateTags.length ? stateHit && (!nouns.length || nounHit || !q.itemWord) : nounHit) return { kind: "excluded", text: r.text, scope: r.scope };
  }
  return null;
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

function endOf(base, w, inclusive = false) {
  if (w.hours) return addDaysIso(base, Math.ceil(w.hours / 24));
  if (w.business) return addBusinessDaysIso(base, w.days);
  if (w.months) return addMonthsIso(base, w.months);
  return addDaysIso(base, w.days - (inclusive ? 1 : 0));
}

// Restocking fee that applies to this item, with the amount when the question gives a price.
function feeFor(policy, q) {
  for (const f of policy.fees || []) {
    const cats = f.tags.filter((t) => CATEGORY_TAGS.includes(t));
    if (f.tags.includes("opened") && !q.opened) continue;
    if (cats.length && !cats.some((t) => q.itemTags.includes(t))) continue;
    const out = { ...f };
    if (q.price) {
      out.price = q.price.value;
      out.cur = f.cur || q.price.cur;
      out.fee = f.pct != null ? Math.round(q.price.value * f.pct) / 100 : f.amount;
      out.refund = Math.round((q.price.value - out.fee) * 100) / 100;
    }
    return out;
  }
  return null;
}

export function decide(policy, q, opts) {
  const out = decideCore(policy, q, opts);
  if (out.window?.exchangeOnly && q.wantsRefund && !out.blocked) { out.refundBlocked = true; out.verdict = false; }
  return out;
}
function decideCore(policy, q, { today }) {
  const out = { window: null, base: null, baseRole: null, deadline: null, holiday: null, verdict: null, check: null, daysLeft: null, claim: null };
  const block = blockingRule(policy, q);
  if (block) {
    const days = block.kind === "receipt" && policy.standard && !policy.standard.unlimited ? policy.standard.days : 0;
    Object.assign(out, { window: { days, months: 0, hours: 0, kind: "blocked", text: block.text, basis: null }, blocked: block, verdict: false, check: q.check || null });
    return out;
  }
  const win = chooseWindow(policy, q);
  out.window = win;
  if (!win) return out;
  out.fee = feeFor(policy, q);
  if (win.varies) return out;
  const basis = win.basis || "purchase";
  let base = null, baseRole = null;
  if ((basis === "delivery" || basis === "delivery_or_purchase") && q.delivery) { base = q.delivery; baseRole = "delivery"; }
  else if (basis === "shipment" && q.delivery) { base = q.delivery; baseRole = "delivery"; }
  else if (q.purchase) { base = q.purchase; baseRole = "purchase"; }
  else if (q.delivery) { base = q.delivery; baseRole = "delivery"; }
  let check = q.check || null;
  // A fixed last day does not depend on the purchase date.
  if (win.fixed) {
    const ref = q.check || q.purchase || q.delivery || today;
    let y = win.fixed.y ?? Number(ref.slice(0, 4));
    let by = isoOf(y, win.fixed.m, win.fixed.d);
    if (win.fixed.y == null && (q.purchase || q.delivery) && by < (q.purchase || q.delivery)) by = isoOf(y + 1, win.fixed.m, win.fixed.d);
    if (!check && (q.askYesNo || /\bstill\b/i.test(q.question))) check = today;
    Object.assign(out, { base, baseRole, deadline: by, check });
    if (check) { out.verdict = check <= by; out.daysLeft = diffDays(check, by); }
    return out;
  }
  if (q.elapsed) {
    if (base) check = check || (q.elapsed.months ? addMonthsIso(base, q.elapsed.months) : addDaysIso(base, q.elapsed.days));
    else { check = today; base = q.elapsed.months ? addMonthsIso(today, -q.elapsed.months) : addDaysIso(today, -q.elapsed.days); baseRole = q.elapsed.from; out.elapsedOnly = true; }
  }
  if (!base) {
    if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: win.days, holds: !win.unlimited && Math.abs(q.claimedDays - win.days) < 0.5 };
    if (win.unlimited) out.unlimited = true;
    if (policy.credit && !win.unlimited && win.kind === "standard") out.credit = { ...policy.credit, deadline: null };
    return out;
  }
  if (!check && (q.askYesNo || /\bstill\b/i.test(q.question))) check = today;
  if (win.unlimited) {
    Object.assign(out, { base, baseRole, check, unlimited: true, verdict: check ? true : null });
    if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: 0, holds: false };
    return out;
  }
  let deadline = endOf(base, win, policy.inclusive);
  const hol = applicableHoliday(policy, q, q.purchase || base);
  if (hol && hol.by > deadline) { out.holiday = hol; deadline = hol.by; }
  Object.assign(out, { base, baseRole, deadline, check });
  if (policy.credit && win.kind === "standard") {
    const cd = endOf(base, policy.credit);
    if (cd > deadline) out.credit = { ...policy.credit, deadline: cd };
  }
  if (check) {
    out.verdict = check <= deadline;
    out.daysLeft = diffDays(check, deadline);
    if (!out.verdict && out.credit && check <= out.credit.deadline) {
      out.creditOnly = true;
      out.verdict = true;
      out.daysLeft = diffDays(check, out.credit.deadline);
    }
  }
  if (q.claimedDays != null) out.claim = { claimed: q.claimedDays, actual: win.days, holds: Math.abs(q.claimedDays - win.days) < 0.5 };
  return out;
}

// ---------- answer templates ----------
const basisWords = (b, role) => (role === "delivery" ? "delivery" : role === "purchase" ? "purchase" : b === "delivery_or_purchase" ? "delivery or purchase" : b === "delivery" ? "delivery" : b === "shipment" ? "shipment" : "purchase");
export const poss = (name) => (/'s$/i.test(name) ? name : /s$/i.test(name) ? `${name}'` : `${name}'s`);
function windowPhrase(win) {
  if (win.business) return `${win.days}-business-day`;
  if (win.hours && win.hours < 72) return `${win.hours}-hour`;
  if (win.months && win.months % 12 === 0) return win.months === 12 ? "one-year (365-day)" : `${win.months / 12}-year`;
  return `${win.days}-day`;
}
function kindPhrase(win) {
  if (win.kind === "tier") return "member";
  if (win.kind === "no receipt") return "no-receipt";
  if (win.kind === "gift receipt") return "gift receipt";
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
  // A policy that offers exchanges only: say so instead of "return".
  if (out.answer && args.dec?.window?.exchangeOnly && !args.dec.refundBlocked && !args.dec.blocked) {
    out.answer = out.answer.replace(/^Yes\./, "Yes, for an exchange.").replace(/accepts the return of/g, "accepts an exchange (not a refund) of")
      .replace(/standard return window/g, "exchange window").replace(/allows returns under/g, "allows exchanges under").replace(/the last day to return/g, "the last day to exchange");
  }
  if (out.answer) out.answer = (out.answer.charAt(0).toUpperCase() + out.answer.slice(1)).replace(/(\. )the retailer\b/g, "$1The retailer");
  return out;
}
const money = (v, cur = "$") => `${cur || "$"}${Number.isInteger(v) ? v : v.toFixed(2)}`;
function feeSentence(f) {
  if (!f) return "";
  const what = f.pct != null ? `A ${f.pct}% restocking fee` : `A ${money(f.amount, f.cur)} restocking fee`;
  const scope = f.tags.includes("opened") ? " to opened items" : "";
  if (f.fee != null) return ` ${what} applies${scope}, so ${money(f.fee, f.cur)} of the ${money(f.price, f.cur)} price is kept and the refund is ${money(f.refund, f.cur)}.`;
  return ` ${what} applies${scope}.`;
}
const quoteRule = (t) => `"${String(t).replace(/"/g, "'").replace(/\s*[.;]+\s*$/, "").slice(0, 200)}"`;

function renderRaw({ policy, q, dec, today, source, retailerName }) {
  const R = retailerName || q.retailerName;
  const win = dec.window;
  const sd = policy?.standard;
  const out = { return_window_days: win ? Math.round(win.days) : 0 };
  if (!win) return { ...out, answer: null };
  const wp = windowPhrase(win);
  const basis = basisWords(win.basis, dec.baseRole);
  const tail = source ? ` (${source})` : "";
  const what = q.itemWord ? `the ${/^[A-Z]/.test(q.itemWord) && /[A-Z]/.test(q.itemWord.slice(1)) ? q.itemWord : q.itemWord.toLowerCase()}` : q.itemPhrase ? `the ${q.itemPhrase}` : "the item";
  const yesNoAsk = q.askYesNo || q.check || q.elapsed;
  if (dec.blocked) {
    const b = dec.blocked;
    out.return_window_days = Math.round(win.days || 0);
    out.returnable = false;
    if (b.kind === "receipt") out.answer = `No. ${R} requires the original receipt for returns, so ${what} cannot be returned without one${tail}. The policy says ${quoteRule(b.text)}.`;
    else if (b.kind === "condition") {
      const cw = (/\b(unopened|unused|unworn|unwashed|sealed)\b/i.exec(b.text) || [null, "unopened"])[1].toLowerCase();
      const once = { unopened: "once opened", sealed: "once unsealed", unused: "once used", unworn: "once worn", unwashed: "once washed" }[cw];
      out.answer = `No. ${R} accepts returns only of ${cw} items, so ${what} cannot be returned ${once}: the policy says ${quoteRule(b.text)}${tail}.`;
    }
    else if (b.kind === "none") out.answer = `${yesNoAsk ? "No" : "No returns"}. ${R} does not accept returns${q.itemWord || q.itemPhrase ? ` of ${what}` : ""}: the policy says ${quoteRule(b.text)}${tail}.`;
    else out.answer = `${yesNoAsk ? "No" : "No returns"}. ${R} does not accept a return of ${what}: the policy says ${quoteRule(b.text)}${tail}.`;
    return out;
  }
  if (dec.refundBlocked) {
    const n = `${Math.round(win.days)} ${win.business ? "business days" : "days"}`;
    out.returnable = false;
    out.answer = `No. ${R} offers exchanges only (within ${n} of ${basis}) and gives no refunds, so ${what} cannot be refunded${tail}.`;
    if (dec.deadline) {
      out.return_by = dec.deadline;
      out.answer += dec.check && dec.check > dec.deadline ? ` The exchange window also closed on ${fmtDate(dec.deadline)}.` : ` An exchange is possible until ${fmtDate(dec.deadline)}.`;
    }
    return out;
  }
  if (win.varies) {
    out.answer = `No single window. ${R} lets each seller set its own return policy, so the window and conditions depend on the shop and are shown on each listing${tail}.`;
    return out;
  }
  if (win.fixed) {
    const D = fmtDate(dec.deadline);
    out.return_by = dec.deadline;
    if (dec.verdict != null) {
      const C = fmtDate(dec.check);
      out.answer = dec.verdict
        ? `Yes. ${R} accepts these returns until ${D}, so ${C} is within the window with ${dec.daysLeft} day${dec.daysLeft === 1 ? "" : "s"} to spare${tail}.`
        : `No. ${R} accepts these returns only until ${D}, so ${C} is ${-dec.daysLeft} day${dec.daysLeft === -1 ? "" : "s"} too late${tail}.`;
    } else out.answer = `${D} is the last day to return ${what} to ${R}: the policy says ${quoteRule(win.text)}${tail}.`;
    return out;
  }
  if (win.unlimited && yesNoAsk && !dec.claim) {
    out.no_time_limit = true;
    out.answer = `Yes. ${R} sets no fixed time limit for returns, so ${what} can still be returned${tail}.`;
    return out;
  }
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
      : `under the ${wp} ${kindPhrase(win)} return window counted from ${basis}${win.credit ? ", for store credit" : ""}`;
    const did = dec.baseRole === "delivery" ? "delivered" : "bought";
    const cr = dec.credit;
    const fee = feeSentence(dec.fee);
    if (cr && dec.check && (dec.creditOnly || dec.verdict === false)) {
      const C = fmtDate(dec.check), CD = fmtDate(cr.deadline);
      const asksKind = /\b(what (?:do|will|would|can) (?:i|we|they|she|he) get|refund or (?:an? )?(?:exchange|store credit|credit)|(?:exchange|store credit|credit) or (?:a )?refund|what kind of refund|how (?:will|would) (?:i|we) be refunded)\b/i.test(q.question);
      const asksRefund = !asksKind && /\b(?:get|receive|issue|give)\b[^?]{0,20}\brefund\b|\b(?:full )?refund\b[^?]{0,15}\?/i.test(q.question) && !/\bor\b[^?]{0,20}\b(?:exchange|credit)/i.test(q.question);
      if (dec.creditOnly && asksRefund) {
        out.answer = `No. ${R} gives a refund for ${what} ${did} on ${P} only until ${D} under the ${wp} refund window, so ${C} is too late for a refund, but it still qualifies for ${cr.kind} until ${CD}${tail}.`;
        out.returnable = false;
        out.return_by = dec.deadline;
        return out;
      }
      out.answer = dec.creditOnly
        ? `${asksKind ? (cr.kind === "exchange" ? "Exchange only." : "Store credit.") : `Yes, for ${cr.kind} only.`} ${R} gives a refund for ${what} ${did} on ${P} only until ${D} under the ${wp} refund window, but accepts returns for ${cr.kind} until ${CD}, so ${C} qualifies for ${cr.kind} with ${dec.daysLeft} day${dec.daysLeft === 1 ? "" : "s"} to spare${tail}.`
        : `No. ${R} gave a refund for ${what} ${did} on ${P} only until ${D} and accepted returns for ${cr.kind} until ${CD}, so ${C} is ${diffDays(cr.deadline, dec.check)} day${diffDays(cr.deadline, dec.check) === 1 ? "" : "s"} too late${tail}.`;
      out.return_by = cr.deadline;
      return out;
    }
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
        const k = q.elapsed?.shown ?? diffDays(dec.base, dec.check);
        out.answer = dec.verdict
          ? `Yes. ${k} days after ${basis} is within ${poss(R)} ${wp} ${kindPhrase(win)} return window${tail}.`
          : `No. ${k} days after ${basis} is past ${poss(R)} ${wp} ${kindPhrase(win)} return window${tail}.`;
      }
    } else {
      out.answer = `${D} is the last day to return ${what} to ${R}: it was ${dec.baseRole === "delivery" ? "delivered" : "bought"} on ${P} and ${R} allows returns ${rule}${tail}.`;
    }
    if (cr && dec.verdict !== false) out.answer += ` After ${D}, returns until ${fmtDate(cr.deadline)} get ${cr.kind} only.`;
    if (fee && dec.verdict !== false) out.answer += fee;
    // "How much will I get back?": the refund amount comes first.
    if (fee && dec.verdict !== false && dec.fee?.refund != null && /\bhow much\b|\bwhat (?:amount|refund)\b|\brefund amount\b|\bget back\b/i.test(q.factsText || q.question)) {
      out.answer = `${money(dec.fee.refund, dec.fee.cur)} back. ${out.answer.replace(/^Yes\.\s*/, "")}`;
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
  const n = win.hours && win.hours < 72 ? `${win.hours} hours` : `${Math.round(win.days)} ${win.business ? "business days" : "days"}`;
  const forWhat = win.kind === "tier" ? "members" : win.kind === "no receipt" ? "returns without a receipt" : win.kind === "gift receipt" ? "returns with a gift receipt"
    : win.kind === "category" && win.tag && !q.itemWord ? win.tag : (q.itemWord ? (/[A-Z]/.test(q.itemWord.slice(1)) ? q.itemWord : q.itemWord.toLowerCase()) : kindPhrase(win));
  const lead = win.kind === "standard"
    ? `${n}. ${poss(R)} standard return window is ${n}${win.basis ? ` from ${basis}` : ""} for most items${tail}.`
    : `${n}. ${poss(R)} return window for ${forWhat} is ${n}${win.basis ? ` from ${basis}` : ""}${sd && !sd.unlimited && !sd.fixed && Math.round(sd.days) !== Math.round(win.days) ? `, against ${Math.round(sd.days)} days as standard` : sd?.unlimited ? ", while most items have no fixed limit" : ""}${tail}.`;
  let extra = "";
  if (dec.credit) extra += ` Returns after that, up to ${Math.round(dec.credit.days)} days, get ${dec.credit.kind} only.`;
  if (dec.fee) extra += feeSentence(dec.fee);
  const tier = !q.member && win.kind === "standard" ? policy.tiers.filter((c) => !c.extra && c.days > win.days && c.days <= 400).sort((a, b) => b.score - a.score)[0] : null;
  const tierName = tier ? tierLabel(`${tier.header || ""} ${tier.text}`) : null;
  const activeHol = policy.holidays.filter((h) => !h.yearFree && h.by >= today && !h.tags.includes("membership"))[0] ||
    policy.holidays.find((h) => !h.yearFree && !h.tags.includes("membership"));
  if (q.askHoliday && activeHol) extra += ` Holiday purchases made ${activeHol.from ? `${fmtDate(activeHol.from)}${activeHol.to ? ` to ${fmtDate(activeHol.to)}` : " or later"}` : "in the holiday season"} can be returned until ${fmtDate(activeHol.by)}.`;
  else if (q.askHoliday && policy.holidays.find((h) => h.yearFree)) {
    const h = policy.holidays.find((x) => x.yearFree);
    extra += ` Holiday purchases made ${h.from ? `${MONTH_NAME[h.from.m - 1]} ${h.from.d}${h.to ? ` to ${MONTH_NAME[h.to.m - 1]} ${h.to.d}` : " or later"}` : "in the holiday season"} can be returned until ${MONTH_NAME[h.by.m - 1]} ${h.by.d} of the following year.`;
  } else if (q.askCondition) {
    const s = bestSentence(policy, q, policy.conditions);
    if (s) extra += ` The policy says: "${s.replace(/"/g, "'").slice(0, 220)}"`;
  } else if (tier) {
    extra += tierName ? ` For ${tierName.replace(/\s+/g, " ")} the window is ${Math.round(tier.days)} days.` : ` Members get ${Math.round(tier.days)} days.`;
  }
  out.answer = lead + extra;
  return out;
}

// ---------- answers from the question's own policy text ----------
// level "stated": policy text the question carries (quoted, marked or a declarative policy sentence), for any
// retailer name, real or invented; it is authoritative and wins before any page is read.
// level "asked": a window named only in the ask or in a claim ("Can I return it within 30 days ...?"); used only
// when no policy page can be read, with low confidence.
// A policy text that gives two or more dated versions ("Policy (2025): 60 days. Policy from January 1, 2026: 30 days.")
// keeps only the version in force on the purchase date (or the delivery, return or as-of date).
function versionOf(sent) {
  const first = durations(sent)[0];
  const head = first ? sent.slice(0, first.index) : "";
  if (!head || /\b(?:purchases? made|bought|purchased|ordered|returned|return(?:ed)? (?:until|through|by))\b/i.test(head)) return null;
  const date = (t) => { const d = findDates(t)[0]; return d && d.y ? isoOf(d.y, d.m, d.d) : null; };
  let m;
  if ((m = new RegExp(`\\b(?:from|effective|since|starting|beginning|as of|on or after|after)\\s+(?:the\\s+)?((?:${MON}\\.?\\s+\\d{1,2},?\\s+\\d{4})|(?:\\d{1,2}\\s+${MON}\\s+\\d{4})|\\d{4}-\\d{2}-\\d{2})`, "i").exec(head))) return { start: date(m[1]) };
  if ((m = new RegExp(`\\b(?:before|until|through|prior to)\\s+((?:${MON}\\.?\\s+\\d{1,2},?\\s+\\d{4})|(?:\\d{1,2}\\s+${MON}\\s+\\d{4})|\\d{4}-\\d{2}-\\d{2})`, "i").exec(head))) {
    const e = date(m[1]);
    return e ? { end: /before|prior/i.test(m[0]) ? addDaysIso(e, -1) : e } : null;
  }
  if ((m = /\((\d{4})\)|\b(?:in|during|for)\s+(\d{4})\b|\b(\d{4})\s+(?:policy|rules?|terms)\b/i.exec(head))) {
    const y = m[1] || m[2] || m[3];
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  }
  return null;
}
function pickVersion(text, ref) {
  const sents = splitSentences(text);
  const v = sents.map(versionOf);
  if (v.filter(Boolean).length < 2 || !ref) return text;
  const starts = v.filter((x) => x?.start).map((x) => x.start).sort();
  const spans = v.map((x) => {
    if (!x) return null;
    const end = x.end || (starts.find((st) => st > x.start) ? addDaysIso(starts.find((st) => st > x.start), -1) : "9999-12-31");
    return { start: x.start || "0000-01-01", end };
  });
  let keep = spans.map((sp) => sp && sp.start <= ref && ref <= sp.end);
  if (!keep.some(Boolean)) {
    const latest = spans.map((sp, i) => (sp && sp.start <= ref ? i : -1)).filter((i) => i >= 0).sort((a, b) => spans[b].start.localeCompare(spans[a].start))[0];
    if (latest == null) return text;
    keep = spans.map((_, i) => i === latest);
  }
  return sents.filter((_, i) => !v[i] || keep[i]).join("\n");
}

// "Effective March 1, 2026, the store cut its return window from 60 days to 30 days" becomes two dated versions
// ("Before March 1, 2026: returns within 60 days." and "From March 1, 2026: returns within 30 days.").
function changeVersions(text) {
  const DATE = `(?<date>(?:${MON}\\.?\\s+\\d{1,2},?\\s+\\d{4})|(?:\\d{1,2}\\s+${MON}\\s+\\d{4})|\\d{4}-\\d{2}-\\d{2})`;
  const UNIT = "(?:days?|weeks?|months?)";
  const A = `(?<a>\\d{1,3})\\s*(?<ua>${UNIT})?`, B = `(?<b>\\d{1,3})\\s*(?<ub>${UNIT})`;
  const VERB = "(?:shortened|reduced|cut|extended|lengthened|increased|changed|moved|updated|went|dropped|raised)";
  const WIN = "(?:its|the|their)?\\s*(?:standard\\s+)?(?:return|refund)?\\s*(?:window|period|policy|time limit)?\\s*";
  const pats = [
    // "Effective March 1, 2026, the store shortened its return window from 60 days to 30 days."
    new RegExp(`\\b(?:effective|from|as of|starting|beginning|since|on)\\s+${DATE},?\\s+(?:[^.]{0,80}?)\\b${VERB}\\s+(?:${WIN})?from\\s+${A}\\s+to\\s+${B}[^.]*\\.?`, "i"),
    // "The store cut its return window from 60 to 30 days on March 1, 2026."
    new RegExp(`\\b${VERB}\\s+(?:${WIN})?from\\s+${A}\\s+to\\s+${B}\\s+(?:on|from|as of|effective|starting|beginning|since)\\s+${DATE}[^.]*\\.?`, "i"),
    // "The return window used to be 60 days but is now 30 days since March 1, 2026."
    new RegExp(`\\b(?:used to be|was previously|was formerly|was once|previously was)\\s+${A}\\b[^.]{0,40}?\\b(?:but\\s+)?(?:it\\s+)?(?:is|has been)?\\s*(?:now|changed to|became|reduced to|cut to|extended to)\\s+${B}(?:\\s+(?:since|from|as of|effective|starting|beginning)\\s+${DATE})?[^.]*\\.?`, "i"),
  ];
  return String(text || "").split("\n").map((line) => {
    for (const re of pats) {
      const m = re.exec(line);
      if (!m) continue;
      const g = m.groups;
      const a = `${g.a} ${g.ua || g.ub}`, b = `${g.b} ${g.ub}`;
      const rep = g.date ? `Before ${g.date}: returns within ${a}.\nFrom ${g.date}: returns within ${b}.` : `Returns within ${b}.`;
      return line.slice(0, m.index) + rep + line.slice(m.index + m[0].length);
    }
    return line;
  }).join("\n");
}

export function answerFromQuestion(q, { today, refDate = null, checkToday = null, level = "stated" } = {}) {
  let text = level === "stated" ? q.policyText : level === "loose" ? q.loosePolicy : [q.askedPolicy, q.claimedPolicy].filter(Boolean).join("\n");
  if (text) text = changeVersions(text);
  if (text) text = pickVersion(text, q.purchase || q.delivery || q.check || q.asof || today);
  if (!text) return null;
  const policy = extractPolicy(text, { refDate: refDate || today, assumeReturn: true });
  if (!policy.standard && !policy.rules.length && !policy.candidates.length && !policy.fees.length && !policy.onlyNew) return null;
  const dec = decide(policy, q, { today: checkToday || today });
  if (!dec.window && policy.onlyNew) {
    // A condition with no time limit in the text ("accepts returns of unopened items only").
    const cw = (/\b(unopened|unused|unworn|unwashed|sealed|new)\b/i.exec(policy.onlyNew) || [null, "unopened"])[1].toLowerCase();
    const R = q.retailerName === "the retailer" ? "The retailer" : q.retailerName;
    const what = q.itemWord ? `the ${q.itemWord.toLowerCase()}` : q.itemPhrase ? `the ${q.itemPhrase}` : "the item";
    const answer = `Yes, if ${what} ${/[^s]s$/.test(what) ? "are" : "is"} still ${cw}. ${R} accepts returns only of ${cw} items and the policy text in the question sets no time limit: it says ${quoteRule(policy.onlyNew)}.`;
    return { policy, dec: { ...dec, window: { days: 0, kind: "condition", text: policy.onlyNew } }, out: { return_window_days: 0, answer }, level };
  }
  if (!dec.window) {
    // A fee rule with a price and no window still answers "how much do I get back".
    const f = feeFor(policy, q);
    if (!f || f.fee == null) return null;
    const answer = `${money(f.refund, f.cur)} back. ${q.retailerName === "the retailer" ? "The retailer" : q.retailerName} keeps ${f.pct != null ? `a ${f.pct}% restocking fee` : "a restocking fee"} of ${money(f.fee, f.cur)} on the ${money(f.price, f.cur)} price (per the policy text in the question).`;
    return { policy, dec: { ...dec, window: { days: 0, kind: "fee", text: f.text }, fee: f }, out: { return_window_days: 0, answer }, level };
  }
  const source = level === "stated" ? "per the policy text in the question" : level === "loose" ? "as read from the return terms the question describes" : "as the question itself states the window; no policy text or page could be read";
  const out = render({ policy, q, dec, today, source });
  if (!out.answer) return null;
  return { policy, dec, out, level };
}
