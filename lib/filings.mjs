// Regulatory filing miner (route filing-count, REGULATORY_FILING_MONITOR_GENERAL). Rules only, no model calls.
// SEC issuers: EDGAR submissions (recent block plus older pages) give forms, filing and report dates, acceptance times,
// accession numbers and 8-K items; XBRL company concepts give fiscal labels and reported figures. Agencies and topics
// that are not SEC issuers go to the Federal Register API. A filing excerpt carried in the question is used as given.
import { getJson, questionOf, nowIso } from "./core.mjs";
import * as sec from "./sec_edgar.mjs";

const today = () => new Date().toISOString().slice(0, 10);
const PERIODIC_RE = /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)$/;
const ANNUAL_RE = /^(10-K|20-F|40-F|10-KT)$/;
const plural = (n, one, many) => (n === 1 ? one : many);
const baseForm = (f) => String(f || "").replace(/\/A$/, "");

function displayName(c, fallback) {
  if (c?.phrase && (!/^[A-Z]{1,5}$/.test(c.phrase) || c.phrase !== String(c.ticker || "").replace("-", "."))) return c.phrase.replace(/[\s&]+$/, "");
  const n = c?.name || fallback || "The filer";
  return n === n.toUpperCase() ? n.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()) : n;
}

function describe(f) {
  return `${f.form} filed ${f.filingDate}${f.reportDate ? ` (period ${f.reportDate})` : ""}${f.items ? `, items ${f.items}` : ""}, accession ${f.accession}`;
}

function fiscalLabel(m) {
  if (!m?.fy) return null;
  return m.fp === "FY" ? `fiscal year ${m.fy}` : `${m.fp} fiscal ${m.fy}`;
}

// accession -> { fy, fp } from XBRL company concepts that every periodic report carries.
async function fiscalMap(cik) {
  const tries = [["us-gaap", "Assets"], ["dei", "EntityCommonStockSharesOutstanding"], ["ifrs-full", "Assets"], ["us-gaap", "StockholdersEquity"]];
  const res = await sec.settleAll(tries.map(([t, c]) => sec.getCompanyConcept(cik, t, c)), 10000);
  const map = new Map();
  for (const d of res) {
    for (const rows of Object.values(d?.units || {})) {
      for (const r of rows) if (r.accn && !map.has(r.accn)) map.set(r.accn, { fy: r.fy, fp: r.fp, form: r.form });
    }
  }
  return map;
}

// ---------- excerpt carried in the question ----------
// Table rows ("| 10-Q | 2024-05-02 | 2024-03-31 |" or CSV) use the header line to tell filing, period and acceptance columns apart.
function parseTable(lines) {
  const cells = (l) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split(/\s*[|,\t]\s*/).map((c) => c.trim());
  const head = lines.find((l) => /\bform\b/i.test(l) && /\b(filed|filing|date|period|report)\b/i.test(l) && !sec.findDates(l).length);
  if (!head) return [];
  const h = cells(head).map((c) => c.toLowerCase());
  const col = (re) => h.findIndex((c) => re.test(c));
  const ci = { form: col(/form|type/), filed: col(/filed|filing date|filing|^date$/), period: col(/period|report/), acc: col(/accept/), accn: col(/accession/) };
  const rows = [];
  for (const l of lines) {
    if (l === head || /^[\s|:-]+$/.test(l)) continue;
    const c = cells(l);
    if (c.length < 2) continue;
    const form = ci.form >= 0 ? sec.findForms(c[ci.form])[0] : sec.findForms(l)[0];
    const dt = (i) => (i >= 0 && c[i] ? sec.findDates(c[i])[0]?.iso || null : null);
    const filed = dt(ci.filed) || sec.findDates(l)[0]?.iso;
    if (!form || !filed) continue;
    const accRaw = ci.acc >= 0 ? c[ci.acc] : null;
    rows.push({ form, filingDate: filed, reportDate: dt(ci.period), acceptance: accRaw && /\d{2}:\d{2}/.test(accRaw) ? accRaw : null,
      accession: (ci.accn >= 0 ? sec.findAccessions(c[ci.accn])[0] : sec.findAccessions(l)[0]) || null, text: l.slice(0, 160) });
  }
  return rows;
}

function parseExcerpt(q) {
  const s = String(q || "");
  const lines = s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const tableLines = lines.filter((l) => (l.match(/\|/g) || []).length >= 2 || (l.match(/,/g) || []).length >= 2 && sec.findDates(l).length && !/\s(filed|for)\s/i.test(l));
  let rows = tableLines.length >= 2 ? parseTable(lines) : [];
  if (rows.length) return rows;
  const parts = s.split(/\r?\n|;\s+|\s\|\s|(?:^|\s)(?:\d+[.)]|[-*\u2022])\s+|(?<=\d)\.\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
  rows = [];
  for (const p of parts) {
    if (/\?\s*$/.test(p) && !/^\s*[-*\u2022|]/.test(p)) continue;
    const forms = sec.findForms(p.replace(/\b(annual|quarterly|current) reports?\b/gi, ""));
    const dates = sec.findDates(p);
    if (!forms.length || !dates.length) continue;
    const labelled = (re) => { const m = re.exec(p); if (!m) return null; const d = dates.find((x) => x.index >= m.index + m[0].length - 1 && x.index - (m.index + m[0].length) < 25); return d?.iso || null; };
    const filed = labelled(/\b(filed|filing date|submitted|received|dated)\b/i) || dates[0].iso;
    const period = labelled(/\b(period(?: of report)?|report date|(?:quarter|year|period|months) ended|ended|for the period)\b/i);
    const acc = /accept\w*\D{0,15}(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)\s*(UTC|Z|ET|EST|EDT)?/i.exec(p);
    const accn = sec.findAccessions(p)[0] || null;
    rows.push({ form: forms[0], filingDate: filed, reportDate: period && period !== filed ? period : null, acceptance: acc ? `${acc[1]}${acc[2] ? ` ${acc[2]}` : ""}` : null,
      accession: accn, text: p.slice(0, 160) });
  }
  return rows.length >= 2 || (rows.length === 1 && /\b(excerpt|snapshot|listing|index|table|below|following)\b/i.test(s)) ? rows : [];
}

function answerFromExcerpt(q, rows, forms, name) {
  const asOfM = /\bas of\s+([^,:;\n]+)/i.exec(q);
  const asOf = asOfM ? sec.findDates(asOfM[1])[0]?.iso : null;
  const want = forms.filter((f) => !/^(10-K|10-Q|8-K)$/.test(f) || rows.some((r) => r.form === f));
  let pool = want.length ? rows.filter((r) => want.includes(r.form)) : rows;
  if (asOf) pool = pool.filter((r) => r.filingDate <= asOf);
  const sorted = [...pool].sort((a, b) => (b.acceptance || b.filingDate).localeCompare(a.acceptance || a.filingDate));
  const who = name ? `${name}'s` : "the";
  const formWord = want.length ? want.join(" or ") : "filing";
  if (/\b(how many|number of|count)\b/i.test(q)) {
    const n = pool.length;
    return { answer: `The excerpt lists ${n} ${formWord} ${plural(n, "filing", "filings")}${asOf ? ` filed on or before ${asOf}` : ""}${sorted[0] ? `; the latest was filed ${sorted[0].filingDate}` : ""}.`,
      count: n, list: sorted };
  }
  const per = sec.parsePeriod(q.replace(/as of\s+[^,:;\n]+/i, ""), today());
  if (/\b(was|were|did|has|had)\b[^?]*\bfiled\b|\bfiled\b[^?]*\b(by|before|on time)\b/i.test(q) && (per.endDate || per.fy)) {
    const hit = pool.find((r) => (per.endDate && r.reportDate && Math.abs(Date.parse(r.reportDate) - Date.parse(per.endDate)) <= 7 * 86400000) ||
      (per.fy && r.reportDate && r.reportDate.startsWith(String(per.fy)) && (per.fp === "FY" ? ANNUAL_RE.test(r.form) : true)));
    if (hit) return { answer: `Yes. The excerpt shows ${who} Form ${hit.form} for the period ${hit.reportDate} filed on ${hit.filingDate}${hit.accession ? ` (accession ${hit.accession})` : ""}.`, count: 1, list: [hit] };
    const askWord = forms.length ? `Form ${forms.join(" or ")}` : "filing";
    const anyLatest = [...rows].filter((r) => !asOf || r.filingDate <= asOf).sort((a, b) => b.filingDate.localeCompare(a.filingDate))[0];
    return { answer: `No. The excerpt shows no ${askWord} for ${per.label}${asOf ? ` as of ${asOf}` : ""}${anyLatest ? `; its latest entry is a Form ${anyLatest.form} filed ${anyLatest.filingDate}` : ""}.`, count: 0, list: sorted };
  }
  const top = sorted[0];
  if (!top) return { answer: `The excerpt lists no ${formWord} filing${asOf ? ` on or before ${asOf}` : ""}.`, count: 0, list: [] };
  return { answer: `The latest ${want.length ? `Form ${formWord} ` : ""}filing in the excerpt is the Form ${top.form} filed ${top.filingDate}${top.reportDate ? ` for the period ended ${top.reportDate}` : ""}${top.accession ? ` (accession ${top.accession})` : ""}${top.acceptance ? `, accepted ${top.acceptance}` : ""}.`,
    count: pool.length, list: sorted };
}

// ---------- Federal Register ----------
const AGENCIES = {
  fda: ["food-and-drug-administration", "Food and Drug Administration"], "food and drug administration": ["food-and-drug-administration", "Food and Drug Administration"],
  epa: ["environmental-protection-agency", "Environmental Protection Agency"], "environmental protection agency": ["environmental-protection-agency", "Environmental Protection Agency"],
  nhtsa: ["national-highway-traffic-safety-administration", "National Highway Traffic Safety Administration"],
  "national highway traffic safety administration": ["national-highway-traffic-safety-administration", "National Highway Traffic Safety Administration"],
  faa: ["federal-aviation-administration", "Federal Aviation Administration"], "federal aviation administration": ["federal-aviation-administration", "Federal Aviation Administration"],
  fcc: ["federal-communications-commission", "Federal Communications Commission"], ftc: ["federal-trade-commission", "Federal Trade Commission"],
  "federal trade commission": ["federal-trade-commission", "Federal Trade Commission"], cpsc: ["consumer-product-safety-commission", "Consumer Product Safety Commission"],
  "consumer product safety commission": ["consumer-product-safety-commission", "Consumer Product Safety Commission"],
  osha: ["occupational-safety-and-health-administration", "Occupational Safety and Health Administration"],
  cfpb: ["consumer-financial-protection-bureau", "Consumer Financial Protection Bureau"], "consumer financial protection bureau": ["consumer-financial-protection-bureau", "Consumer Financial Protection Bureau"],
  ferc: ["federal-energy-regulatory-commission", "Federal Energy Regulatory Commission"], nrc: ["nuclear-regulatory-commission", "Nuclear Regulatory Commission"],
  "nuclear regulatory commission": ["nuclear-regulatory-commission", "Nuclear Regulatory Commission"], fdic: ["federal-deposit-insurance-corporation", "Federal Deposit Insurance Corporation"],
  "federal reserve": ["federal-reserve-system", "Federal Reserve System"], dea: ["drug-enforcement-administration", "Drug Enforcement Administration"],
  cms: ["centers-for-medicare-medicaid-services", "Centers for Medicare & Medicaid Services"], irs: ["internal-revenue-service", "Internal Revenue Service"],
  "internal revenue service": ["internal-revenue-service", "Internal Revenue Service"], usda: ["agriculture-department", "Agriculture Department"],
  "department of agriculture": ["agriculture-department", "Agriculture Department"], doe: ["energy-department", "Energy Department"],
  "department of energy": ["energy-department", "Energy Department"], "department of transportation": ["transportation-department", "Transportation Department"],
  dot: ["transportation-department", "Transportation Department"], fmcsa: ["federal-motor-carrier-safety-administration", "Federal Motor Carrier Safety Administration"],
  phmsa: ["pipeline-and-hazardous-materials-safety-administration", "Pipeline and Hazardous Materials Safety Administration"],
  bis: ["industry-and-security-bureau", "Industry and Security Bureau"], "bureau of industry and security": ["industry-and-security-bureau", "Industry and Security Bureau"],
  ofac: ["foreign-assets-control-office", "Foreign Assets Control Office"], "securities and exchange commission": ["securities-and-exchange-commission", "Securities and Exchange Commission"],
  cftc: ["commodity-futures-trading-commission", "Commodity Futures Trading Commission"], "commodity futures trading commission": ["commodity-futures-trading-commission", "Commodity Futures Trading Commission"],
  uspto: ["patent-and-trademark-office", "Patent and Trademark Office"], "fish and wildlife service": ["fish-and-wildlife-service", "Fish and Wildlife Service"],
  noaa: ["national-oceanic-and-atmospheric-administration", "National Oceanic and Atmospheric Administration"], treasury: ["treasury-department", "Treasury Department"],
  "department of the treasury": ["treasury-department", "Treasury Department"], "homeland security": ["homeland-security-department", "Homeland Security Department"],
  "coast guard": ["coast-guard", "Coast Guard"], "department of labor": ["labor-department", "Labor Department"], "department of education": ["education-department", "Education Department"],
};
const FR_TYPES = [[/\bproposed rules?\b/i, "PRORULE", "proposed rule"], [/\b(final )?rules?\b/i, "RULE", "rule"], [/\bnotices?\b/i, "NOTICE", "notice"],
  [/\b(presidential documents?|executive orders?)\b/i, "PRESDOCU", "presidential document"]];

function findAgency(q) {
  const low = ` ${String(q || "").toLowerCase()} `;
  let best = null;
  for (const [k, v] of Object.entries(AGENCIES)) {
    const re = k.length <= 5 ? new RegExp(`[^a-z]${k}[^a-z]`) : new RegExp(`\\b${k}\\b`);
    const hit = k.length <= 5 ? new RegExp(`(^|[^A-Za-z])${k.toUpperCase()}([^A-Za-z]|$)`).test(q) : re.test(low);
    if (hit && (!best || k.length > best.key.length)) best = { key: k, slug: v[0], name: v[1] };
  }
  return best;
}

function frTerm(q, agency, entityHint) {
  if (entityHint && !findAgency(entityHint)) return entityHint;
  const quoted = /["\u201c]([^"\u201d]{2,80})["\u201d]/.exec(q);
  if (quoted) return quoted[1];
  const about = /\b(?:about|on|concerning|regarding|related to|mentioning|for|involving|covering)\s+([A-Za-z0-9][\w\s&.\-]{2,60}?)(?=\s+(?:in|during|between|from|since|over|published|that|were|was|by|has|have|did)\b|[?.,;]|$)/i.exec(q);
  if (about) {
    const t = about[1].trim();
    if (!(agency && t.toLowerCase().includes(agency.key)) && !/^(the )?(federal register|last|past)\b/i.test(t) && !/^\d/.test(t)) return t.replace(/^the\s+/i, "");
  }
  const phrases = sec.namePhrases(q).filter((p) => !findAgency(p) && !/^(federal register|register|federal)$/i.test(p));
  return phrases[0] || null;
}

async function federalRegister(q, per, entityHint) {
  const agency = findAgency(q) || findAgency(entityHint || "");
  const term = frTerm(q, agency, entityHint);
  const type = FR_TYPES.find(([re]) => re.test(q));
  const start = per.start || null;
  const end = per.end || null;
  const build = (withAgency) => {
    const u = new URLSearchParams();
    if (term) u.set("conditions[term]", term);
    if (withAgency && agency) u.append("conditions[agencies][]", agency.slug);
    if (type) u.append("conditions[type][]", type[1]);
    if (start) u.set("conditions[publication_date][gte]", start);
    if (end) u.set("conditions[publication_date][lte]", end);
    u.set("per_page", "20");
    u.set("order", "newest");
    for (const f of ["title", "publication_date", "html_url", "type", "document_number"]) u.append("fields[]", f);
    return `https://www.federalregister.gov/api/v1/documents.json?${u.toString()}`;
  };
  let url = build(true);
  let d = await getJson(url, { timeout: 12000 });
  if (agency && term && !(d?.count > 0)) { url = build(false); d = await getJson(url, { timeout: 12000 }); }
  const count = Number(d?.count || 0);
  const results = d?.results || [];
  const range = start && end ? ` published between ${start} and ${end}` : start ? ` published since ${start}` : "";
  const what = `${type ? `${type[2]} ` : ""}${plural(count, "document", "documents")}`;
  const from = agency ? ` from the ${agency.name}` : "";
  const match = term ? ` matching "${term}"` : "";
  const title = (t) => (t.length > 180 ? t.slice(0, t.lastIndexOf(" ", 180)).replace(/[\s;,:]+(and|or|of|the|for|to|by|in|on)?[\s;,:]*$/i, "") : t);
  const latest = results[0] ? `; the most recent is "${title(results[0].title)}" (${results[0].type}, ${results[0].publication_date})` : "";
  return {
    answer: `The Federal Register lists ${count} ${what}${from}${match}${range}${latest}.`,
    entity: agency?.name || term || entityHint || "Federal Register", filing_count: count,
    filings: results.map((r) => `${r.type}: ${r.title} (${r.publication_date}, FR Doc ${r.document_number})`), urls: results.map((r) => r.html_url),
    reason: `Counted Federal Register API documents${from}${match}${range}.`, confidence: term || agency ? 0.75 : 0.4, sources: [url],
  };
}

// ---------- SEC tasks ----------
function detectTask(q, { forms, accns }) {
  if (/\baccept(ed|ance)\b/i.test(q)) return "acceptance";
  if (/\bitems?\b/i.test(q) && (forms.some((f) => /^8-K/.test(f)) || accns.length)) return "items";
  const metric = sec.metricKey(q.replace(/\b(annual|quarterly|current) reports?\b/gi, " ").replace(/\bfiling\b/gi, " "));
  if (metric && !/\b(how many|number of)\b/i.test(q) && (forms.some((f) => PERIODIC_RE.test(baseForm(f))) || accns.length || /\breport(s|ed)?\b|\bfiling\b/i.test(q))) return "figure";
  if (/\b(how many|number of|count of|count the|total number|tally)\b/i.test(q)) return "count";
  if (accns.length) return "accession";
  if (/^\s*(was|were|did|has|have|had|is|are)\b/i.test(q)) return "was_filed";
  if (/\b(latest|most recent|newest|last)\b/i.test(q) && !/\b(last|past)\s+\d+|\blast (year|quarter|month|twelve)/i.test(q)) return "latest";
  if (/\b(was|were|did|has|have|had|is)\b[^?]*\bfile[sd]?\b|\bwhen\b|\bfiling date\b|\bdate\b/i.test(q)) return "was_filed";
  return "count";
}

function wantedForms(forms, q) {
  const amendOnly = /\bamendments?\b|\bamended\b/i.test(q) && !/\bnot (count|includ)|exclud|original/i.test(q);
  const inclAmend = /\binclud\w* amendments?\b|\band amendments?\b|\bor amendments?\b|\bincluding \/A\b/i.test(q);
  let base = forms.length ? forms : [];
  if (amendOnly && !inclAmend) base = base.map((f) => (/\/A$/.test(f) ? f : `${f}/A`));
  const set = new Set(base);
  if (inclAmend) for (const f of base) { set.add(baseForm(f)); set.add(`${baseForm(f)}/A`); }
  return [...set];
}

function matchPeriodic(filings, form, per, fmap) {
  const want = baseForm(form);
  const isAnnual = ANNUAL_RE.test(want);
  const fp = per.fp || (isAnnual ? "FY" : null);
  const cands = filings.filter((f) => f.form === form);
  let hits = [];
  if (per.endDate) hits = cands.filter((f) => f.reportDate && Math.abs(Date.parse(f.reportDate) - Date.parse(per.endDate)) <= 7 * 86400000);
  else if (per.fy) {
    hits = cands.filter((f) => { const m = fmap.get(f.accession); return m && m.fy === per.fy && (isAnnual ? m.fp === "FY" : m.fp === fp); });
    if (!hits.length) {
      // No XBRL label: fall back to the report date (annual: year of the period end, quarter: calendar quarter of the period end).
      hits = cands.filter((f) => {
        if (!f.reportDate) return false;
        const y = Number(f.reportDate.slice(0, 4));
        const mo = Number(f.reportDate.slice(5, 7));
        if (isAnnual) return y === per.fy;
        return fp && /^Q/.test(fp) && y === per.fy && Math.ceil(mo / 3) === Number(fp.slice(1));
      });
    }
  }
  return hits;
}

async function secTask(q, task, comp, per, forms, accns) {
  const name = displayName(comp);
  const since = per.start ? sec.addDaysSafe(per.start, -400) : per.fy ? `${per.fy - 1}-01-01` : per.endDate ? sec.addDaysSafe(per.endDate, -400) : null;
  const needFiscal = ((task === "was_filed" || task === "figure" || task === "acceptance" || task === "count") && (per.fy || per.endDate) &&
    forms.some((f) => PERIODIC_RE.test(baseForm(f)))) || (task === "count" && per.fiscal && per.fy);
  const [data, fmap] = await Promise.all([
    sec.getFilings(comp.cik, { since }),
    needFiscal || task === "accession" || task === "latest" ? fiscalMap(comp.cik).catch(() => new Map()) : Promise.resolve(new Map()),
  ]);
  const all = data.filings;
  const sources = [sec.submissionsUrl(comp.cik)];
  const url = (f) => sec.filingIndexUrl(comp.cik, f.accession);
  const accText = (f) => (f.acceptance ? `${sec.toEastern(f.acceptance)} (${f.acceptance.replace("T", " ").replace(/\.000Z$/, "")} UTC)` : "an unrecorded time");
  const wf = wantedForms(forms, q);
  const amendNote = (base, list) => {
    const am = list.filter((f) => f.form === `${base}/A`);
    return am.length ? `; a Form ${base}/A amendment for the same period was filed ${am.map((f) => f.filingDate).join(", ")}` : "";
  };

  // Pick one target filing for single-filing tasks.
  const pickTarget = () => {
    if (accns.length) return all.find((f) => f.accession === accns[0]) || null;
    const form = wf[0] || (task === "items" ? "8-K" : null);
    if (form && PERIODIC_RE.test(baseForm(form)) && (per.fy || per.endDate)) {
      const hits = matchPeriodic(all, form, per, fmap);
      return hits.sort((a, b) => a.filingDate.localeCompare(b.filingDate))[0] || null;
    }
    let pool = form ? all.filter((f) => f.form === form) : all;
    if (per.on) pool = pool.filter((f) => f.filingDate === per.on || (f.acceptance && sec.toEastern(f.acceptance)?.startsWith(per.on)));
    else if (per.start && per.end) pool = pool.filter((f) => f.filingDate >= per.start && f.filingDate <= per.end);
    else if (per.dates?.length) pool = pool.filter((f) => f.filingDate === per.dates[0]);
    const hint = ITEM_HINTS.find(([re]) => re.test(q));
    if (task === "items" && hint) { const h = pool.filter((f) => f.items.split(",").includes(hint[1])); if (h.length) pool = h; }
    return pool[0] || null;
  };

  if (task === "count") {
    let start = per.start || sec.addDaysSafe(today(), -365);
    let end = per.end || today();
    let pool;
    let basis = "by EDGAR filing date";
    // "fiscal 2023" for event filings such as 8-Ks: the dates between the prior and the current annual report periods.
    if (per.fiscal && per.fy && per.fp === "FY" && !wf.some((f) => PERIODIC_RE.test(baseForm(f)))) {
      const annual = all.filter((f) => ANNUAL_RE.test(f.form) && f.reportDate).sort((a, b) => a.reportDate.localeCompare(b.reportDate));
      const cur = annual.find((f) => fmap.get(f.accession)?.fy === per.fy) || annual.find((f) => f.reportDate.startsWith(String(per.fy)));
      if (cur) {
        const prev = [...annual].reverse().find((f) => f.reportDate < sec.addDaysSafe(cur.reportDate, -300));
        start = prev ? sec.addDaysSafe(prev.reportDate, 1) : sec.addDaysSafe(cur.reportDate, -364);
        end = cur.reportDate;
        basis = `by EDGAR filing date (fiscal year ${per.fy})`;
      }
    }
    if (per.fiscal && per.fy && wf.some((f) => PERIODIC_RE.test(baseForm(f))) && fmap.size) {
      pool = all.filter((f) => (!wf.length || wf.includes(f.form)) && fmap.get(f.accession)?.fy === per.fy && (!/^Q/.test(per.fp || "") || fmap.get(f.accession)?.fp === per.fp));
      basis = `tagged fiscal ${per.fy}${per.fp && per.fp !== "FY" ? ` ${per.fp}` : ""} in XBRL`;
    } else pool = all.filter((f) => f.filingDate >= start && f.filingDate <= end && (!wf.length || wf.includes(f.form)));
    const n = pool.length;
    const formWord = wf.length ? `Form ${wf.join(" and ")}` : "EDGAR";
    const amends = wf.length && !wf.some((f) => /\/A$/.test(f)) ? all.filter((f) => f.filingDate >= start && f.filingDate <= end && wf.includes(baseForm(f.form)) && /\/A$/.test(f.form)).length : 0;
    const range = basis.startsWith("tagged") ? basis : `between ${start} and ${end} ${basis}`;
    let breakdown = "";
    if (!wf.length && n) {
      const byForm = {};
      for (const f of pool) byForm[f.form] = (byForm[f.form] || 0) + 1;
      breakdown = ` (${Object.entries(byForm).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${v} ${k}`).join(", ")})`;
    }
    const th = sec.findThreshold(q);
    const verdict = th ? (sec.compare(n, th) ? "Yes. " : "No. ") : "";
    const answer = n
      ? `${verdict}${name} filed ${n} ${formWord} ${plural(n, "filing", "filings")} ${range}${breakdown}${amends ? `, not counting ${amends} ${plural(amends, "amendment", "amendments")} (/A)` : ""}; the latest was filed ${pool[0].filingDate}.`
      : `${verdict}${name} filed no ${formWord} filings ${range}${amends ? ` (it filed ${amends} /A ${plural(amends, "amendment", "amendments")})` : ""}.`;
    return { answer, filing_count: n, list: pool, sources, conf: 0.9, url };
  }

  if (task === "latest") {
    const form = wf[0];
    const f = all.find((x) => !form || x.form === form);
    if (!f) return { answer: `${name} has no ${form ? `Form ${form} ` : ""}filing on EDGAR.`, filing_count: 0, list: [], sources, conf: 0.6, url };
    const m = fmap.get(f.accession);
    return { answer: `${name}'s most recent ${form ? `Form ${form}` : `filing is a Form ${f.form} and it`} was filed ${f.filingDate}${f.reportDate ? ` for the period ended ${f.reportDate}` : ""}${m && PERIODIC_RE.test(baseForm(f.form)) ? ` (${fiscalLabel(m)})` : ""}, accession ${f.accession}, accepted ${accText(f)}.`,
      filing_count: 1, list: [f], sources, conf: 0.9, url };
  }

  const target = pickTarget();
  if (!target) {
    if (task === "was_filed" || task === "acceptance" || task === "figure") {
      const form = wf[0] || "10-K";
      if (/\/A$/.test(form) && PERIODIC_RE.test(baseForm(form))) {
        const orig = matchPeriodic(all, baseForm(form), per, fmap)[0];
        return { answer: `No. ${name} filed no Form ${form} for ${per.label || "the period asked"}${orig ? `; its original Form ${orig.form} for that period was filed ${orig.filingDate} (accession ${orig.accession})` : ""}.`,
          filing_count: 0, list: orig ? [orig] : [], sources, conf: 0.85, url };
      }
      const same = all.filter((f) => baseForm(f.form) === baseForm(form));
      const amHits = PERIODIC_RE.test(baseForm(form)) ? matchPeriodic(all, `${baseForm(form)}/A`, per, fmap) : [];
      const files = [...new Set(all.filter((f) => ANNUAL_RE.test(f.form)).map((f) => f.form))];
      let note = "";
      if (amHits.length) note = `; only a Form ${amHits[0].form} amendment filed ${amHits[0].filingDate} covers that period (an amendment is not the original report)`;
      else if (!same.length && files.length && ANNUAL_RE.test(baseForm(form))) note = `; it files Form ${files[0]} annual reports instead`;
      else if (same[0]) note = `; its latest Form ${baseForm(form)} was filed ${same[0].filingDate} for the period ended ${same[0].reportDate}`;
      return { answer: `No. ${name} has no original Form ${baseForm(form)} on EDGAR for ${per.label || "the period asked"}${note}.`,
        filing_count: 0, list: amHits.length ? amHits : same.slice(0, 3), sources, conf: 0.75, url };
    }
    return { answer: `No matching filing was found on EDGAR for ${name}${accns.length ? ` with accession ${accns[0]}` : ""}.`, filing_count: 0, list: [], sources, conf: 0.4, url };
  }

  const m = fmap.get(target.accession);
  const fl = m && PERIODIC_RE.test(baseForm(target.form)) ? fiscalLabel(m) : null;
  const forPeriod = (extra) => {
    const R = target.reportDate && target.reportDate !== target.filingDate ? target.reportDate : null;
    if (fl && R) return ` for ${fl} (period ended ${R}${extra ? `, ${extra}` : ""})`;
    if (R) return ` for the period ended ${R}${extra ? ` (${extra})` : ""}`;
    return extra ? ` (${extra})` : "";
  };
  const periodPart = forPeriod("");

  if (task === "acceptance") {
    const etDay = sec.toEastern(target.acceptance)?.slice(0, 10);
    const later = etDay && etDay !== target.filingDate ? `; its filing date is ${target.filingDate}, the next business day, because it was accepted after the 5:30 p.m. ET cutoff` : `; its filing date is ${target.filingDate}`;
    return { answer: `EDGAR accepted ${name}'s Form ${target.form}${forPeriod(`accession ${target.accession}`)} at ${accText(target)}${later}.`,
      filing_count: 1, list: [target], sources, conf: 0.92, url };
  }

  if (task === "items") {
    const items = sec.itemList(target.items);
    const asked = [...q.matchAll(/\bitem\s+(\d\.\d{2})\b/gi)].map((x) => x[1]);
    const listText = items.map((i) => `Item ${i.code} (${i.name})`).join(items.length > 2 ? ", " : " and ").replace(/, ([^,]*)$/, " and $1");
    let verdict = "";
    if (asked.length) {
      const has = asked.every((a) => items.some((i) => i.code === a));
      verdict = has ? "Yes. " : "No. ";
    }
    return { answer: `${verdict}${name}'s Form ${target.form} filed ${target.filingDate} (accession ${target.accession}) reports ${items.length ? listText : "no item numbers in the EDGAR index"}.`,
      filing_count: 1, list: [target], sources, conf: items.length ? 0.92 : 0.5, url, items };
  }

  if (task === "figure") {
    const key = sec.metricKey(q.replace(/\b(annual|quarterly|current) reports?\b/gi, " ").replace(/\bfiling\b/gi, " "));
    const cf = await sec.getCompanyFacts(comp.cik).catch(() => null);
    sources.push(sec.companyFactsUrl(comp.cik));
    const fp = m?.fp || (ANNUAL_RE.test(baseForm(target.form)) ? "FY" : null);
    const res = cf ? sec.metricValue(cf, key, { accn: target.accession, reportDate: target.reportDate, fp }) : { best: null };
    const f = res.best;
    const spec = sec.METRICS[key] || { label: key };
    if (!f) {
      return { answer: `${name}'s Form ${target.form}${periodPart} (accession ${target.accession}, filed ${target.filingDate}) has no ${spec.label} fact for its own period in SEC XBRL data.`,
        filing_count: 1, list: [target], sources, conf: 0.4, url };
    }
    const val = /\/shares$/.test(f.unit) ? sec.fmtUsd(f.val, f.unit) : `${sec.fmtUsd(f.val, f.unit)} (${f.val.toLocaleString("en-US")} ${f.unit})`;
    const span = f.start ? `for the period from ${f.start} to ${f.end}` : `as of ${f.end}`;
    const th = sec.findThreshold(q);
    const verdict = th ? (sec.compare(f.val, th) ? "Yes. " : "No. ") : "";
    return { answer: `${verdict}${name}'s Form ${target.form}${fl ? ` for ${fl}` : ""} (accession ${target.accession}, filed ${target.filingDate}) reports ${spec.label} of ${val} ${span} (SEC EDGAR XBRL ${f.concept.split(":")[1]}).`,
      filing_count: 1, list: [target], sources, conf: 0.9, url, figure: { concept: f.concept, value: f.val, unit: f.unit, start: f.start, end: f.end } };
  }

  if (task === "accession") {
    const items = /^8-K/.test(target.form) && target.items ? `, reporting ${sec.itemList(target.items).map((i) => `Item ${i.code}`).join(", ")}` : "";
    return { answer: `Accession ${target.accession} is ${name}'s Form ${target.form}${periodPart}, filed ${target.filingDate} and accepted ${accText(target)}${items}.`,
      filing_count: 1, list: [target], sources, conf: 0.93, url };
  }

  // was_filed, with an optional deadline ("before February 5, 2025", "by March 1, 2024").
  const base = baseForm(target.form);
  const extra = !/\/A$/.test(target.form) && PERIODIC_RE.test(base) && (per.fy || per.endDate) ? amendNote(base, matchPeriodic(all, `${base}/A`, per, fmap)) : "";
  const isAm = /\/A$/.test(target.form) && !wf.some((f) => /\/A$/.test(f));
  const dl = /\b(before|by|no later than|on or before|prior to|ahead of)\s+/i.exec(q);
  const dlDate = dl ? sec.findDates(q.slice(dl.index)).find((d) => d.index <= dl[0].length + 2)?.iso : null;
  const yesNo = /^\s*(was|were|did|has|have|had|is|are|does)\b/i.test(q);
  let lead = yesNo ? "Yes. " : "";
  if (dlDate) {
    const strict = /before|prior to|ahead of/i.test(dl[1]);
    const ok = strict ? target.filingDate < dlDate : target.filingDate <= dlDate;
    lead = `${ok ? "Yes" : "No"}, it was filed ${ok ? "" : "after "}${ok ? `${strict ? "before" : "by"} ${dlDate}` : dlDate}. `;
  }
  if (isAm) lead = "No original was found, but ";
  return { answer: `${lead}${name} filed its Form ${target.form}${periodPart} on ${target.filingDate}; EDGAR accepted it at ${accText(target)}, accession ${target.accession}${extra}.`,
    filing_count: 1, list: [target], sources, conf: 0.9, url };
}

const ITEM_HINTS = [[/\bearnings|results of operations\b/i, "2.02"], [/\b(annual meeting|shareholder vote|stockholder vote|vote of security holders)\b/i, "5.07"],
  [/\b(ceo|cfo|officer|director|resign|departure|appoint)\w*/i, "5.02"], [/\bmaterial definitive agreement|merger agreement\b/i, "1.01"],
  [/\bacquisition (completed|closing)|completion of acquisition\b/i, "2.01"], [/\bcyber\w*/i, "1.05"], [/\bbylaws?\b/i, "5.03"], [/\breg(ulation)? fd\b/i, "7.01"]];

// ---------- entry ----------
async function solve(q, entityHint, periodHint) {
  const T = today();
  const text = q || [entityHint, periodHint].filter(Boolean).join(" ");
  let per = sec.parsePeriod(text, T);
  const hasPeriod = (p) => p.start || p.fy || p.endDate || p.on;
  if (!hasPeriod(per) && periodHint) per = { ...sec.parsePeriod(periodHint, T), dates: per.dates };
  const forms = sec.findForms(text);
  const accns = sec.findAccessions(text);

  const excerpt = parseExcerpt(q);
  if (excerpt.length) {
    const comp = await sec.companyFromQuestion(q.split(/\n/)[0], entityHint).catch(() => null);
    const name = comp ? displayName(comp) : entityHint || null;
    const ask = (q.match(/[^.\n?:]*\?/g) || [q.split(/\n/).pop()]).join(" ");
    const r = answerFromExcerpt(q, excerpt, sec.findForms(ask), name);
    return { answer: r.answer, entity: name || entityHint || "the filer in the excerpt", filing_count: r.count,
      filings: r.list.map((f) => `${f.form} filed ${f.filingDate}${f.reportDate ? ` (period ${f.reportDate})` : ""}${f.accession ? `, accession ${f.accession}` : ""}`),
      urls: comp && r.list.every((f) => f.accession) ? r.list.map((f) => sec.filingIndexUrl(comp.cik, f.accession)) : [],
      reason: `Read the ${excerpt.length} filing rows carried in the question.`, confidence: 0.85, sources: ["question excerpt"] };
  }

  const task = detectTask(text, { forms, accns });
  let comp = null;
  if (accns.length) {
    const hit = await sec.lookupAccession(accns[0]);
    if (hit?.cik) comp = await sec.resolveCompany(null, { cik: hit.cik });
    // Without full-text search, a self-filed accession starts with the filer's own CIK.
    if (!comp) {
      const prefix = Number(accns[0].slice(0, 10));
      const own = await sec.getFilings(prefix).catch(() => null);
      if (own?.filings.some((f) => f.accession === accns[0])) comp = { cik: prefix, name: own.name, ticker: own.tickers[0] || null, via: "accession" };
    }
    if (comp && hit?.names?.[0] && !comp.name) comp.name = hit.names[0];
    // Keep the question's own name for the company when it names one.
    const named = await sec.companyFromQuestion(q, entityHint).catch(() => null);
    if (named && comp && named.cik === comp.cik) comp = named;
    if (!comp) comp = named;
  } else {
    comp = await sec.companyFromQuestion(q, entityHint).catch(() => null);
    // Filers without a listed ticker (private issuers, funds): EDGAR company search on the named phrase.
    if (!comp && (forms.length || /\b(sec|edgar|filings?|filed|files)\b/i.test(text))) {
      for (const p of sec.namePhrases(q).filter((x) => x.length >= 4 && !/^(Form|Forms)\b/.test(x)).slice(0, 2)) {
        comp = await sec.resolveCompany(p).catch(() => null);
        if (comp) { comp.phrase = p; break; }
      }
    }
  }
  const frCue = /\b(federal register|rules?|rulemaking|proposed|notices?|regulations?|regulatory|agency|docket|recalls?|guidance|order|filings?|filed|documents?)\b/i.test(text);
  const frWanted = /\bfederal register\b/i.test(text) || (!comp && !forms.length && frCue) ||
    (findAgency(text) && !forms.length && !(comp && ["ticker", "alias", "name"].includes(comp.via)));
  if (frWanted) {
    const r = await federalRegister(q || text, per, entityHint);
    return { ...r };
  }
  if (!comp && !frCue && !forms.length && !entityHint) {
    return { answer: "This question does not ask about SEC filings or Federal Register documents, so no filings are counted.", entity: null,
      filing_count: 0, filings: [], urls: [], reason: "No filer, form type or filing term was found in the question.", confidence: 0.1, sources: [] };
  }
  if (!comp) {
    return { answer: `No SEC filer matching ${entityHint || "the entity named"} was found on EDGAR, so no filings are counted.`, entity: entityHint || null,
      filing_count: 0, filings: [], urls: [], reason: "The entity did not resolve to an SEC CIK.", confidence: 0.2, sources: ["https://www.sec.gov/files/company_tickers_exchange.json"] };
  }
  const r = await secTask(text, task, comp, per, forms, accns);
  const list = (r.list || []).slice(0, 20);
  return {
    answer: r.answer, entity: comp.name, filing_count: r.filing_count, filings: list.map(describe), urls: list.map((f) => r.url(f)),
    reason: `Read EDGAR submissions for CIK ${String(comp.cik).padStart(10, "0")} (${comp.name}) and applied the ${task.replace("_", " ")} rule.`,
    confidence: r.conf, sources: [...new Set(r.sources)], cik: String(comp.cik).padStart(10, "0"), task,
    ...(r.items ? { items: r.items } : {}), ...(r.figure ? { figure: r.figure } : {}),
  };
}

export async function handle(params = {}) {
  const q = questionOf(params);
  const entityHint = String(params.entity || "").trim();
  const periodHint = String(params.period || "").trim();
  try {
    let timer;
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("time limit")), 40000); });
    const out = await Promise.race([solve(q, entityHint, periodHint), limit]).finally(() => clearTimeout(timer));
    return { ...out, filing_count: Math.max(0, Math.round(Number(out.filing_count) || 0)), as_of: nowIso() };
  } catch (e) {
    return { answer: `EDGAR could not be read for ${entityHint || "this request"}, so no filing count is given.`, entity: entityHint || null, filing_count: 0,
      filings: [], urls: [], reason: `Source error: ${String(e?.message || e).slice(0, 160)}.`, confidence: 0.05, sources: [], as_of: nowIso() };
  }
}
