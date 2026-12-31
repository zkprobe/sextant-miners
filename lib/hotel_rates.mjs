// stay-rates miner (sextant-stay-rates), HOTEL_AVAILABILITY_GENERAL. Method: one live quote for the whole stay.
// The question is parsed with rules. Data carried in the question (a recorded search, a snapshot statement, an
// inventory table, room types, a booking engine reply) is authoritative and answered in code, also for unknown
// hotels and past dates. Otherwise the hotel is resolved to its TripAdvisor key (Wikidata P3134, then the Xotelo city
// list) and Xotelo rates are read for check-in to check-out: available = at least one channel quotes the stay,
// price_per_night = the lowest channel rate. When nothing decides it, the answer rests on the question's own wording.
import {
  questionText, parseQuestion, resolveHotel, xoteloRates, alternateKey, addDays, daysBetween, todayIso, HORIZON_DAYS,
  xoteloCurrency, normCurrency, fmtMoney, money, plural, stayDates, weekdayOf, verdictLead, stayPhrase, perNight, questionPolarity,
  rateFirst, dateLabel, wordingVerdict, rowsForUnit, unitMatches, cleanText,
} from "./hotel_lookup.mjs";

const SOURCE_NOTE = "Xotelo live TripAdvisor rates";

function base(q, extra = {}) {
  return {
    answer: "", hotel: q?.hotel || "", check_in: q?.check_in || null, available: false, price_per_night: null, currency: null,
    reason: "", confidence: 0.2, sources: [], as_of: new Date().toISOString(),
    check_out: q?.check_out || null, nights: q?.nights || null, method: "stay quote", ...extra,
  };
}
const unitLabel = (u) => (!u ? "" : u.unit_kind === "channel" ? ` on ${u.unit}` : ` in the ${u.unit.replace(/\s+rooms?$/i, "")} room`);
const list = (xs) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// Restrictions stated in the question checked against the stay with every night taken as open.
function ruleBlocks(q) {
  if (!q.data.any_rule) return [];
  return quote(q, stayDates(q.check_in, q.nights).map((d) => ({ date: d, open: true })), false).blocks;
}

// Quote the stay from per-date rows: every night must sell and the arrival, departure and length rules must allow it.
function quote(q, rowsIn, grid) {
  const rows = new Map(rowsIn.map((r) => [r.date, r]));
  const rules = q.data.rules;
  const nights = stayDates(q.check_in, q.nights);
  const blocks = [];
  let missing = 0;
  for (const d of nights) {
    const r = rows.get(d);
    const wd = weekdayOf(d);
    if (!r && !grid) { if (rules.closed_weekdays.includes(wd)) blocks.push(`${dateLabel(d, q)} (${wd}) is closed`); continue; }
    if (!r) { missing++; blocks.push(`${dateLabel(d, q)} is not in the table`); continue; }
    if (r.closed) blocks.push(`${dateLabel(d, q)} ${r.rooms === 0 ? "is closed with 0 rooms" : r.closed_as || "is closed (stop-sell or sold out)"}`);
    else if (r.rooms != null && r.rooms < q.rooms) blocks.push(`${dateLabel(d, q)} has only ${plural(r.rooms, "room")} for ${plural(q.rooms, "room")} requested`);
    else if (rules.closed_weekdays.includes(wd)) blocks.push(`${dateLabel(d, q)} (${wd}) is closed`);
  }
  const arr = rows.get(q.check_in) || {};
  const dep = rows.get(q.check_out) || {};
  const wdIn = weekdayOf(q.check_in), wdOut = weekdayOf(q.check_out);
  if (arr.cta || rules.cta_weekdays.includes(wdIn)) blocks.push(`arrival on ${dateLabel(q.check_in, q)} (${wdIn}) is closed to arrival`);
  if (dep.ctd || rules.ctd_weekdays.includes(wdOut)) blocks.push(`departure on ${dateLabel(q.check_out, q)} (${wdOut}) is closed to departure`);
  let minStay = arr.min_stay || rules.min_stay_weekday[wdIn] || rules.min_stay || null;
  if (rules.min_stay_basis === "through") minStay = Math.max(minStay || 0, ...nights.map((d) => rows.get(d)?.min_stay || rules.min_stay_weekday[weekdayOf(d)] || 0)) || null;
  if (minStay && q.nights < minStay) blocks.push(`a ${minStay}-night minimum stay applies and the stay is ${plural(q.nights, "night")}`);
  const thr = nights.map((d) => [d, rules.min_stay_through_weekday?.[weekdayOf(d)]]).find(([, m]) => m && q.nights < m);
  if (thr && !(minStay && q.nights < minStay)) blocks.push(`a ${thr[1]}-night minimum stay applies to ${weekdayOf(thr[0])} nights and the stay is ${plural(q.nights, "night")}`);
  const maxStay = arr.max_stay || rules.max_stay || null;
  if (maxStay && q.nights > maxStay) blocks.push(`a ${maxStay}-night maximum stay applies and the stay is ${plural(q.nights, "night")}`);
  const rates = nights.map((d) => rows.get(d)?.rate).filter((x) => x != null);
  const total = rates.length === nights.length && rates.length ? rates.reduce((a, b) => a + b, 0) : null;
  const roomsTxt = nights.map((d) => rows.get(d)?.rooms).filter((x) => x != null);
  return { available: blocks.length === 0, blocks, total, minRate: rates.length ? Math.min(...rates) : null, missing, minStay, roomsTxt, currency: rowsIn.find((r) => r.currency)?.currency || null };
}

// A stay quote from an inventory table. With channels or room types in the table, each one is quoted on its own
// (a guest stays in one room type); the question's room type is used when it names one.
function fromTable(q, rulesOnly = false) {
  const grid = rulesOnly ? false : q.data.grid;
  const rows = rulesOnly ? stayDates(q.check_in, q.nights).map((d) => ({ date: d, open: true })) : q.data.rows;
  const units = rulesOnly ? [] : q.data.units;
  let pick = null, res, tried = [];
  if (units.length) {
    const asked = q.room_type ? units.filter((u) => unitMatches(u.unit, q.room_type)) : [];
    const pool = asked.length ? asked : units;
    tried = pool.map((u) => ({ u, r: quote(q, rowsForUnit(rows, u.unit), grid) }));
    const ok = tried.filter((t) => t.r.available).sort((a, b) => (a.r.total ?? a.r.minRate ?? 1e12) - (b.r.total ?? b.r.minRate ?? 1e12));
    const best = ok[0] || tried[0];
    pick = best.u; res = best.r;
  } else res = quote(q, rows, grid);
  const cur = res.currency || q.data.currency || q.currency_asked || null;
  const available = res.available;
  const out = base(q, { method: rulesOnly ? "stay quote against the rules in the question" : "stay quote from the table in the question", blocking: res.blocks, min_stay: res.minStay, total_price: res.total != null ? money(res.total * q.rooms) : null, rooms_requested: q.rooms, ...(pick ? { unit: pick.unit, unit_kind: pick.unit_kind } : {}) });
  out.available = available;
  out.currency = cur;
  const pol = questionPolarity(q.question);
  const nightly = res.total != null ? res.total / q.nights : null;
  out.price_per_night = available ? money(pol.askedLowest && res.minRate != null ? res.minRate : nightly) : null;
  const name = q.hotel || "the hotel";
  const unitTxt = unitLabel(pick);
  if (available && rulesOnly) {
    out.answer = `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)} under the stated rules: the ${weekdayOf(q.check_in)} arrival, the ${weekdayOf(q.check_out)} departure and the ${q.nights}-night length break none of them.`;
  } else if (available) {
    const priceTxt = res.total != null ? `; the stay totals ${fmtMoney(res.total * q.rooms, cur)}${q.rooms > 1 ? ` for ${plural(q.rooms, "room")}` : ""}, ${fmtMoney(nightly, cur)} per night on average${res.minRate !== nightly ? `, lowest night ${fmtMoney(res.minRate, cur)}` : ""}` : res.minRate != null ? `; the lowest nightly rate is ${fmtMoney(res.minRate, cur)}` : "";
    const nightsTxt = grid ? `every night has rooms${res.roomsTxt.length ? ` (${res.roomsTxt.join(", ")})` : ""} and` : "no night of the stay is closed and";
    out.answer = rateFirst(q) && out.price_per_night != null
      ? `The ${pol.askedLowest ? "lowest nightly rate" : "nightly rate"} at ${name} ${stayPhrase(q)}${unitTxt} is ${fmtMoney(out.price_per_night, cur)}. The stay is available: ${nightsTxt} no stop-sell, arrival, departure or minimum-stay rule blocks it${res.total != null ? `; total ${fmtMoney(res.total * q.rooms, cur)}` : ""}.`
      : `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)}${unitTxt}: ${nightsTxt} no stop-sell, arrival, departure or minimum-stay rule blocks it${priceTxt}.`;
  } else if (tried.length > 1) {
    const why = tried.slice(0, 3).map((t) => `${t.u.unit}: ${t.r.blocks[0]}`);
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: no ${pick.unit_kind === "channel" ? "channel" : "room type"} is open for the whole stay (${why.join("; ")}).`;
  } else {
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}${unitTxt}: ${res.blocks.slice(0, 2).join(" and ")}.`;
  }
  out.reason = rulesOnly
    ? "The stay was quoted against the restrictions stated in the question, with rooms taken as open because no inventory was given."
    : `The inventory in the question was checked night by night for rooms and stop-sell${units.length ? `, one ${pick.unit_kind} at a time,` : ""} then against the arrival, departure and length-of-stay rules.`;
  out.confidence = rulesOnly ? 0.72 : res.missing ? 0.5 : 0.88;
  out.sources = [rulesOnly ? "question: stated restrictions" : "question: inventory table"];
  return out;
}

// Answer from offers in the question: channel quotes of a recorded search or room types with a state or a price.
function fromOffers(q) {
  const kindWord = q.data.offers.every((o) => o.unit_kind === "room type") ? "room type" : "channel";
  let offers = q.data.offers;
  const asked = kindWord === "room type" && q.room_type ? offers.filter((o) => unitMatches(o.channel, q.room_type)) : [];
  if (asked.length) offers = asked;
  const fits = (o) => o.available && (o.rate > 0 || o.rate == null && kindWord === "room type") && !(o.rooms != null && o.rooms < q.rooms);
  const open = offers.filter(fits).sort((a, b) => (a.rate ?? 1e12) - (b.rate ?? 1e12));
  const closed = offers.filter((o) => !fits(o));
  const cur = open.find((o) => o.currency)?.currency || q.data.currency || q.currency_asked || null;
  const rb = ruleBlocks(q);
  const available = open.length > 0 && !rb.length;
  const low = open[0];
  const out = base(q, { method: kindWord === "room type" ? "room types in the question" : "recorded search in the question", [kindWord === "room type" ? "room_types_open" : "channels_quoting"]: open.length, [kindWord === "room type" ? "room_types_closed" : "channels_without_rooms"]: closed.map((o) => o.channel), offers: open.slice(0, 6).map((o) => ({ [kindWord === "room type" ? "room_type" : "channel"]: o.channel, rate: o.rate, ...(o.total ? { total: o.total } : {}) })), ...(rb.length ? { blocking: rb } : {}) });
  out.available = available;
  out.price_per_night = available && low.rate != null ? money(low.rate) : null;
  out.currency = cur;
  const name = q.hotel || "the hotel";
  const priceTxt = low && low.rate != null ? `, the lowest at ${fmtMoney(low.rate, cur)} per night${kindWord === "room type" ? ` for the ${low.channel}` : ` on ${low.channel}`}${low.total ? ` (${fmtMoney(low.total, cur)} for the stay)` : ""}` : "";
  const closedTxt = closed.length ? `, while ${list(closed.map((o) => o.channel))} ${closed.length === 1 ? "shows" : "show"} no rooms` : "";
  const what = kindWord === "room type" ? (asked.length ? `the ${asked.map((o) => o.channel).join(" and ")}` : plural(open.length, "room type")) : `${plural(open.length, "channel")} in the recorded search`;
  if (rb.length) {
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${rb[0]}${open.length ? `, although ${what} ${open.length === 1 ? "quotes" : "quote"} it${priceTxt}` : ""}.`;
  } else if (available) {
    out.answer = rateFirst(q) && out.price_per_night != null
      ? `The lowest nightly rate at ${name} ${stayPhrase(q)} is ${fmtMoney(low.rate, cur)}${kindWord === "room type" ? ` for the ${low.channel}` : ` on ${low.channel}`}. The stay is available, with ${what} quoting it${closedTxt}.`
      : `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)}: ${what} ${open.length === 1 || asked.length ? "quotes" : "quote"} it${priceTxt}${closedTxt}.`;
  } else {
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${asked.length ? `the ${list(asked.map((o) => o.channel))} ${asked.length === 1 ? "has" : "have"} no rooms` : `no ${kindWord} in the question quotes a rate`}${!asked.length && closed.length ? ` (${list(closed.map((o) => o.channel))} ${closed.length === 1 ? "shows" : "show"} no rooms)` : ""}.`;
  }
  out.reason = rb.length ? "A restriction stated in the question blocks the stay even though rooms are quoted." : `The question lists each ${kindWord}'s result; one priced, open ${kindWord} is enough for availability.`;
  out.confidence = 0.88;
  out.sources = [kindWord === "room type" ? "question: room types" : "question: recorded search"];
  return out;
}

// Answer from a statement in the question: a recorded result, a booking engine reply, a quote with a total.
function fromStatement(q) {
  const sts = q.data.statements;
  const st = sts[sts.length - 1];
  const priced = [...sts].reverse().find((x) => x.available && x.lowest != null);
  const rb = ruleBlocks(q);
  const short = st.rooms != null && st.rooms > 0 && st.rooms < q.rooms;
  const out = base(q, { method: "recorded result in the question", ...(rb.length ? { blocking: rb } : {}) });
  out.available = !!st.available && !rb.length && !short;
  const lowest = st.available && priced ? priced.lowest : null;
  out.price_per_night = lowest != null ? money(lowest) : null;
  out.currency = priced?.currency || st.currency || q.data.currency || null;
  const quoteTxt = st.from === "data" ? `the data in the question (${st.text})` : `"${st.text.replace(/"/g, "'").slice(0, 160).replace(/[.;:,\s]+$/, "")}"`;
  const price = lowest != null ? `, from ${fmtMoney(lowest, out.currency)} per night${priced.total != null ? ` (${fmtMoney(priced.total, out.currency)} for the stay)` : ""}` : "";
  if (rb.length && st.available) out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${rb[0]}, although the question says ${quoteTxt}.`;
  else if (short) out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: only ${plural(st.rooms, "room")} ${st.rooms === 1 ? "is" : "are"} left for ${plural(q.rooms, "room")} requested, per ${quoteTxt}.`;
  else if (out.available && rateFirst(q) && lowest != null) out.answer = `The nightly rate at ${q.hotel || "the hotel"} ${stayPhrase(q)} is ${fmtMoney(lowest, out.currency)}${priced.total != null ? ` (${fmtMoney(priced.total, out.currency)} for the stay)` : ""}, and the stay is available per ${quoteTxt}.`;
  else out.answer = `${verdictLead(q.question, out.available, q.hotel, q.past)} ${stayPhrase(q)}, per ${st.from === "data" ? quoteTxt : `the result in the question: ${quoteTxt}`}${price}.`;
  out.reason = rb.length ? "A restriction stated in the question blocks the stay." : "The question carries a recorded result that states the availability.";
  out.confidence = st.from === "data" ? 0.88 : 0.85;
  out.sources = ["question: recorded result"];
  return out;
}

// No data and no live rate decide it: the answer rests on the question's own words, with low confidence.
function fromWording(q, why, extra = {}) {
  const w = wordingVerdict(q.question);
  const out = base(q, { method: "wording of the question", ...extra });
  out.available = w.available;
  out.currency = q.currency_asked || q.data?.currency || null;
  const basis = w.from === "statement" ? `the question states "${w.cue}"` : w.from === "question" ? `this rests only on the question's wording ("${w.cue}")` : "this rests only on the question, which gives no sign against it";
  out.answer = `${verdictLead(q.question, w.available, q.hotel, q.past)} ${stayPhrase(q)}, unconfirmed: ${basis}. ${why}`;
  out.reason = `No inventory data in the question and no live rate decided it, so the verdict follows the question's own words${w.cue ? ` ("${w.cue}")` : ""}.`;
  out.confidence = w.from === "statement" ? 0.4 : w.from === "question" ? 0.25 : 0.15;
  out.sources = ["question: wording"];
  return out;
}

// A past stay without a record in the question: live rates exist only for future nights, so the verdict rests on the
// question's words and is false only when they say sold out or no rooms.
function fromPast(q) {
  const w = wordingVerdict(q.question);
  const neg = w.available === false;
  const out = base(q, { method: "past date without a record" });
  out.available = !neg;
  out.currency = q.currency_asked || q.data?.currency || null;
  const cue = neg ? (w.from === "statement" ? `, as the question states ("${w.cue}")` : `, going only by the question's wording ("${w.cue}")`) : "";
  out.answer = `${verdictLead(q.question, out.available, q.hotel, true)} ${stayPhrase(q)}${cue}, unconfirmed: ${dateLabel(q.check_in, q)} has passed, so availability for that past night can only come from a record made at the time, and the question gives none.`;
  out.reason = "The stay date is in the past, live channel rates cover only future nights and the question carries no recorded result.";
  out.confidence = neg ? (w.from === "statement" ? 0.3 : 0.25) : 0.15;
  out.sources = ["question: wording"];
  return out;
}

async function live(q) {
  const cur = xoteloCurrency(q.currency_asked);
  const curNote = q.currency_asked && normCurrency(q.currency_asked) !== cur ? ` (Xotelo does not quote ${q.currency_asked}, so rates are in USD)` : "";
  const today = todayIso();
  const lead = daysBetween(today, q.check_in);
  const out = base(q, { currency: cur });

  if (lead < 0) return fromPast(q);
  if (!q.hotel && !q.key) return fromWording(q, "The question names no hotel to look up live.");
  const hotel = await resolveHotel({ hotel: q.hotel, city: q.city, key: q.key });
  if (!hotel.found) {
    return fromWording(q, `No TripAdvisor listing matches ${q.hotel}${q.city ? ` in ${q.city}` : ""}, so no live rates were read.`, { matched_hotel: null, lookup_note: hotel.note || "no match" });
  }
  out.matched_hotel = { name: hotel.name, key: hotel.key, via: hotel.via, tripadvisor_url: hotel.tripadvisor_url };
  out.sources = [hotel.tripadvisor_url, hotel.wikidata_url].filter(Boolean);
  const stayArgs = { chkIn: q.check_in, chkOut: q.check_out, currency: cur, rooms: q.rooms, adults: q.adults };
  let res = await xoteloRates({ key: hotel.key, ...stayArgs });
  let used = hotel;
  let ctl = null;
  const ctlDate = lead + 7 <= HORIZON_DAYS ? addDays(q.check_in, 7) : lead - 7 >= 1 ? addDays(q.check_in, -7) : addDays(today, 14);
  // No channels on the resolved listing. In parallel: other TripAdvisor ids on the same Wikidata item, another
  // listing with the same name in the city list and a control night on the same listing.
  if (res.ok && !res.offers.length && lead <= HORIZON_DAYS) {
    const [others, alt, control] = await Promise.all([
      Promise.all((hotel.other_keys || []).slice(0, 2).map((k) => xoteloRates({ key: k, ...stayArgs }).then((r) => ({ key: k, r })))),
      /Wikidata/.test(hotel.via)
        ? alternateKey(hotel, q.hotel, q.city).then((a) => (a ? xoteloRates({ key: a.key, ...stayArgs }).then((r) => ({ ...a, r })) : null)).catch(() => null)
        : null,
      xoteloRates({ key: hotel.key, chkIn: ctlDate, chkOut: addDays(ctlDate, 1), currency: cur }),
    ]);
    ctl = control;
    const other = others.find((o) => o.r.offers.length);
    if (other) { res = other.r; used = { ...hotel, key: other.key }; out.matched_hotel = { ...out.matched_hotel, key: other.key }; }
    else if (alt && alt.r.offers.length) {
      res = alt.r; used = { ...hotel, key: alt.key, name: alt.name, via: "Xotelo city list", score: alt.score };
      out.matched_hotel = { name: alt.name, key: alt.key, via: "Xotelo city list", tripadvisor_url: alt.url };
      out.sources.unshift(alt.url);
    }
  }
  out.sources.unshift(res.url);
  out.currency = res.currency || cur;
  const name = q.hotel || used.name;

  if (!res.ok) return fromWording(q, "The live rate service did not answer for this listing.", { matched_hotel: out.matched_hotel, sources: out.sources });
  if (res.offers.length) {
    const low = res.offers[0];
    out.available = true;
    out.price_per_night = money(low.rate);
    out.channels_quoting = res.offers.length;
    out.offers = res.offers.slice(0, 8).map((o) => ({ channel: o.channel, rate: o.rate }));
    const pol = questionPolarity(q.question);
    const facts = `${plural(res.offers.length, "booking channel")} ${res.offers.length === 1 ? "quotes" : "quote"} the stay, the lowest at ${fmtMoney(low.rate, out.currency)} ${perNight(q)} on ${low.channel}${curNote}`;
    out.answer = rateFirst(q)
      ? `The lowest nightly rate at ${name} ${stayPhrase(q)} is ${fmtMoney(low.rate, out.currency)}${q.rooms > 1 ? " per room" : ""} on ${low.channel}. The hotel is available, with ${plural(res.offers.length, "channel")} quoting the stay (${SOURCE_NOTE}).`
      : `${verdictLead(q.question, true, name, q.past)} ${stayPhrase(q)}: ${facts} (${SOURCE_NOTE}).`;
    out.reason = `Xotelo returned ${plural(res.offers.length, "channel offer")} for ${used.name} (${used.key}) for these dates.`;
    out.confidence = used.score >= 0.85 ? 0.85 : used.score >= 0.7 ? 0.75 : 0.6;
    return out;
  }

  // No offers for the stay. A control night tells a sold-out stay apart from a listing with no rate feed.
  out.channels_quoting = 0;
  if (ctl) out.control_night = { date: ctlDate, channels: ctl.offers.length };
  if (lead > HORIZON_DAYS) {
    out.answer = `${verdictLead(q.question, false, name, q.past)} ${stayPhrase(q)} yet: no booking channel quotes it. The check-in date is ${lead} days ahead, beyond the usual booking window (${SOURCE_NOTE}).`;
    out.reason = "No channel offers exist because the dates are past the period that channels have opened for sale.";
    out.confidence = 0.4;
  } else if (ctl && ctl.offers.length) {
    out.answer = `${verdictLead(q.question, false, name, q.past)} ${stayPhrase(q)}: none of the booking channels quote the stay, while ${plural(ctl.offers.length, "channel")} ${ctl.offers.length === 1 ? "quotes" : "quote"} the night of ${ctlDate} (${SOURCE_NOTE}).`;
    out.reason = `Xotelo returned no offers for the stay but ${ctl.offers.length} for a control night, so the stay itself has no rooms on sale.`;
    out.confidence = used.score >= 0.7 ? 0.75 : 0.6;
  } else {
    out.answer = `${verdictLead(q.question, false, name, q.past)} ${stayPhrase(q)} on any channel: Xotelo returned no offers for the stay or for a control night on ${ctlDate}, so the listing may have no live rate feed (${SOURCE_NOTE}).`;
    out.reason = `No offers for ${used.name} (${used.key}) on the stay dates or a control night.`;
    out.confidence = 0.35;
  }
  return out;
}

function outOfScope(q) {
  const out = base(q);
  out.answer = /^something other/.test(q.out_of_scope)
    ? "No hotel availability verdict: the question does not name a hotel stay, so no room rates were checked."
    : `No hotel availability verdict: the question asks about ${q.out_of_scope}, not a hotel stay, so no room rates were checked.`;
  out.reason = "The question is outside hotel availability.";
  out.confidence = 0.1;
  out.in_scope = false;
  return out;
}

export async function handle(params = {}) {
  const question = questionText(params);
  let q = null;
  try {
    q = parseQuestion(question, params);
    q.question = q.norm_question || question;
    q.key = params.hotel_key || null;
    if (!q.in_scope) return outOfScope({ ...q, hotel: "", check_in: null, check_out: null, nights: null });
    let out;
    if (q.data.kind === "table") out = fromTable(q);
    else if (q.data.kind === "rules_only") out = fromTable(q, true);
    else if (q.data.kind === "offers") out = fromOffers(q);
    else if (q.data.kind === "statement") out = fromStatement(q);
    else out = await live(q);
    if (q.notes.length) out.notes = q.notes;
    out.answer = cleanText(out.answer);
    out.reason = cleanText(out.reason);
    return out;
  } catch (e) {
    if (q && q.check_in) {
      try { const out = fromWording(q, "The data check could not be completed."); out.confidence = 0.1; return out; } catch { /* plain answer below */ }
    }
    const out = base(q || { hotel: params.hotel, check_in: params.check_in, nights: params.nights });
    out.answer = `No verdict: the availability check for ${q?.hotel || params.hotel || "the hotel"} could not be completed, so availability is unknown.`;
    out.reason = `Internal error: ${String(e?.message || e).slice(0, 120)}`;
    out.confidence = 0.05;
    return out;
  }
}
