// stay-rates miner (sextant-stay-rates), HOTEL_AVAILABILITY_GENERAL. Method: one live quote for the whole stay.
// The question is parsed with rules. Data carried in the question (a recorded search, a snapshot statement or an
// inventory table) is authoritative and answered in code. Otherwise the hotel is resolved to its TripAdvisor key
// (Wikidata P3134, then the Xotelo city list) and Xotelo rates are read for check-in to check-out:
// available = at least one channel quotes the stay, price_per_night = the lowest channel rate.
import {
  questionText, parseQuestion, resolveHotel, xoteloRates, alternateKey, addDays, daysBetween, todayIso, HORIZON_DAYS,
  xoteloCurrency, normCurrency, fmtMoney, money, plural, stayDates, weekdayOf, verdictLead, stayPhrase, perNight, questionPolarity,
} from "./hotel_lookup.mjs";

const SOURCE_NOTE = "Xotelo live TripAdvisor rates";

function base(q, extra = {}) {
  return {
    answer: "", hotel: q?.hotel || "", check_in: q?.check_in || null, available: false, price_per_night: null, currency: null,
    reason: "", confidence: 0.2, sources: [], as_of: new Date().toISOString(),
    check_out: q?.check_out || null, nights: q?.nights || null, method: "stay quote", ...extra,
  };
}

// Answer from a recorded search with channel offers.
function fromOffers(q) {
  const open = q.data.offers.filter((o) => o.available && o.rate > 0).sort((a, b) => a.rate - b.rate);
  const closed = q.data.offers.filter((o) => !o.available);
  const cur = q.data.currency || q.currency_asked || null;
  const available = open.length > 0;
  const low = open[0];
  const out = base(q, { method: "recorded search in the question", channels_quoting: open.length, channels_without_rooms: closed.map((o) => o.channel), offers: open.slice(0, 6).map((o) => ({ channel: o.channel, rate: o.rate, ...(o.total ? { total: o.total } : {}) })) });
  out.available = available;
  out.price_per_night = available ? money(low.rate) : null;
  out.currency = cur;
  const closedTxt = closed.length ? `, while ${closed.map((o) => o.channel).join(" and ")} ${closed.length === 1 ? "shows" : "show"} no rooms` : "";
  out.answer = available
    ? `${verdictLead(q.question, true, q.hotel)} ${stayPhrase(q)}: ${plural(open.length, "channel")} in the recorded search ${open.length === 1 ? "quotes" : "quote"} it, the lowest at ${fmtMoney(low.rate, cur)} per night on ${low.channel}${closedTxt}.`
    : `${verdictLead(q.question, false, q.hotel)} ${stayPhrase(q)}: no channel in the recorded search quotes a rate${closed.length ? ` (${closed.map((o) => o.channel).join(", ")} show no rooms)` : ""}.`;
  out.reason = "The recorded search in the question lists the channel offers. One priced offer is enough for availability.";
  out.confidence = 0.9;
  out.sources = ["question: recorded search"];
  return out;
}

// Answer from a snapshot statement such as "the search returned no offers".
function fromStatement(q) {
  const st = q.data.statements[q.data.statements.length - 1];
  const out = base(q, { method: "recorded result in the question" });
  out.available = !!st.available;
  out.price_per_night = st.lowest != null ? money(st.lowest) : null;
  out.currency = st.currency || q.data.currency || null;
  const price = st.lowest != null ? `, from ${fmtMoney(st.lowest, out.currency)} per night` : "";
  out.answer = `${verdictLead(q.question, out.available, q.hotel)} ${stayPhrase(q)}, per the recorded result in the question: "${st.text.replace(/"/g, "'").slice(0, 160).replace(/[.;:,\s]+$/, "")}"${price}.`;
  out.reason = "The question carries a recorded search result that states the availability.";
  out.confidence = 0.85;
  out.sources = ["question: recorded result"];
  return out;
}

// A stay quote from an inventory table: the stay is quotable only when every night sells and the arrival and
// departure rules allow it. Reports the first blocking reason and the quoted total.
function fromTable(q, rulesOnly = false) {
  const rows = new Map((rulesOnly ? stayDates(q.check_in, q.nights).map((d) => ({ date: d, open: true })) : q.data.rows).map((r) => [r.date, r]));
  const rules = q.data.rules;
  const nights = stayDates(q.check_in, q.nights);
  const blocks = [];
  let missing = 0;
  for (const d of nights) {
    const r = rows.get(d);
    if (!r && !q.data.grid) continue;
    if (!r) { missing++; blocks.push(`${d} is not in the table`); continue; }
    if (r.closed) blocks.push(`${d} ${r.rooms === 0 ? "is closed with 0 rooms" : r.closed_as || "is closed (stop-sell or sold out)"}`);
    else if (r.rooms != null && r.rooms < q.rooms) blocks.push(`${d} has only ${plural(r.rooms, "room")} for ${plural(q.rooms, "room")} requested`);
    else if (rules.closed_weekdays.includes(weekdayOf(d))) blocks.push(`${d} (${weekdayOf(d)}) is closed`);
  }
  const arr = rows.get(q.check_in) || {};
  const dep = rows.get(q.check_out) || {};
  const wdIn = weekdayOf(q.check_in), wdOut = weekdayOf(q.check_out);
  if (arr.cta || rules.cta_weekdays.includes(wdIn)) blocks.push(`arrival on ${q.check_in} is closed to arrival`);
  if (dep.ctd || rules.ctd_weekdays.includes(wdOut)) blocks.push(`departure on ${q.check_out} is closed to departure`);
  let minStay = arr.min_stay || rules.min_stay_weekday[wdIn] || rules.min_stay || null;
  if (rules.min_stay_basis === "through") minStay = Math.max(minStay || 0, ...nights.map((d) => rows.get(d)?.min_stay || rules.min_stay_weekday[weekdayOf(d)] || 0)) || null;
  if (minStay && q.nights < minStay) blocks.push(`a ${minStay}-night minimum stay applies and the stay is ${plural(q.nights, "night")}`);
  const maxStay = arr.max_stay || rules.max_stay || null;
  if (maxStay && q.nights > maxStay) blocks.push(`a ${maxStay}-night maximum stay applies and the stay is ${plural(q.nights, "night")}`);

  const rates = nights.map((d) => rows.get(d)?.rate).filter((x) => x != null);
  const total = rates.length === nights.length ? rates.reduce((a, b) => a + b, 0) : null;
  const cur = q.data.currency || q.currency_asked || null;
  const available = blocks.length === 0;
  const out = base(q, { method: "stay quote from the table in the question", blocking: blocks, min_stay: minStay, total_price: total != null ? money(total * q.rooms) : null, rooms_requested: q.rooms });
  out.available = available;
  out.currency = cur;
  out.price_per_night = available && total != null ? money(total / q.nights) : null;
  const roomsTxt = nights.map((d) => rows.get(d)?.rooms).filter((x) => x != null);
  if (available && rulesOnly) {
    out.answer = `${verdictLead(q.question, true, q.hotel)} ${stayPhrase(q)} under the stated rules: the ${weekdayOf(q.check_in)} arrival, the ${weekdayOf(q.check_out)} departure and the ${q.nights}-night length break none of them.`;
  } else if (available) {
    const priceTxt = total != null ? `; the stay totals ${fmtMoney(total * q.rooms, cur)}${q.rooms > 1 ? ` for ${plural(q.rooms, "room")}` : ""}, ${fmtMoney(total / q.nights, cur)} per night on average` : "";
    const nightsTxt = q.data.grid ? `every night has rooms${roomsTxt.length ? ` (${roomsTxt.join(", ")})` : ""} and` : "no night of the stay is closed and";
    out.answer = `${verdictLead(q.question, true, q.hotel)} ${stayPhrase(q)}: ${nightsTxt} no stop-sell, arrival, departure or minimum-stay rule blocks it${priceTxt}.`;
  } else {
    out.answer = `${verdictLead(q.question, false, q.hotel)} ${stayPhrase(q)}: ${blocks.slice(0, 2).join(" and ")}.`;
  }
  out.reason = rulesOnly
    ? "The stay was quoted against the restrictions stated in the question, with rooms taken as open because no inventory was given."
    : "The inventory table in the question was checked night by night for rooms and stop-sell, then against the arrival, departure and length-of-stay rules.";
  out.confidence = rulesOnly ? 0.72 : missing ? 0.5 : 0.88;
  out.sources = [rulesOnly ? "question: stated restrictions" : "question: inventory table"];
  if (rulesOnly) out.method = "stay quote against the rules in the question";
  return out;
}

async function live(q) {
  const cur = xoteloCurrency(q.currency_asked);
  const curNote = q.currency_asked && normCurrency(q.currency_asked) !== cur ? ` (Xotelo does not quote ${q.currency_asked}, so rates are in USD)` : "";
  const today = todayIso();
  const lead = daysBetween(today, q.check_in);
  const out = base(q, { currency: cur });

  if (lead < 0) {
    out.answer = `No live availability can be confirmed for ${q.hotel || "the hotel"} ${stayPhrase(q)}: the check-in date is in the past. Live channel rates exist only for future stays.`;
    out.reason = "The stay date has passed, so no live quote exists.";
    out.confidence = 0.2;
    return out;
  }
  const hotel = await resolveHotel({ hotel: q.hotel, city: q.city, key: q.key });
  out.matched_hotel = hotel.found ? { name: hotel.name, key: hotel.key, via: hotel.via, tripadvisor_url: hotel.tripadvisor_url } : null;
  if (!hotel.found) {
    out.answer = `No verdict: ${q.hotel ? `"${q.hotel}"${q.city ? ` in ${q.city}` : ""}` : "the hotel"} could not be matched to a TripAdvisor listing, so no live rates were checked ${stayPhrase(q)}.`;
    out.reason = hotel.note || "The hotel name was not resolved.";
    out.confidence = 0.1;
    out.sources = ["https://www.wikidata.org", "https://data.xotelo.com/api/list"];
    return out;
  }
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

  if (!res.ok) {
    out.answer = `No live verdict for ${name} ${stayPhrase(q)}: the rate service did not answer (${String(res.error).slice(0, 80)}), so availability is unknown.`;
    out.reason = "The live rate call failed.";
    out.confidence = 0.1;
    return out;
  }
  if (res.offers.length) {
    const low = res.offers[0];
    out.available = true;
    out.price_per_night = money(low.rate);
    out.channels_quoting = res.offers.length;
    out.offers = res.offers.slice(0, 8).map((o) => ({ channel: o.channel, rate: o.rate }));
    const pol = questionPolarity(q.question);
    const facts = `${plural(res.offers.length, "booking channel")} ${res.offers.length === 1 ? "quotes" : "quote"} the stay, the lowest at ${fmtMoney(low.rate, out.currency)} ${perNight(q)} on ${low.channel}${curNote}`;
    out.answer = !pol.yesNo && pol.askedRate
      ? `The lowest nightly rate at ${name} ${stayPhrase(q)} is ${fmtMoney(low.rate, out.currency)}${q.rooms > 1 ? " per room" : ""} on ${low.channel}. The hotel is available, with ${plural(res.offers.length, "channel")} quoting the stay (${SOURCE_NOTE}).`
      : `${verdictLead(q.question, true, name)} ${stayPhrase(q)}: ${facts} (${SOURCE_NOTE}).`;
    out.reason = `Xotelo returned ${plural(res.offers.length, "channel offer")} for ${used.name} (${used.key}) for these dates.`;
    out.confidence = used.score >= 0.85 ? 0.85 : used.score >= 0.7 ? 0.75 : 0.6;
    return out;
  }

  // No offers for the stay. A control night tells a sold-out stay apart from a listing with no rate feed.
  out.channels_quoting = 0;
  if (ctl) out.control_night = { date: ctlDate, channels: ctl.offers.length };
  if (lead > HORIZON_DAYS) {
    out.answer = `${verdictLead(q.question, false, name)} ${stayPhrase(q)} yet: no booking channel quotes it. The check-in date is ${lead} days ahead, beyond the usual booking window (${SOURCE_NOTE}).`;
    out.reason = "No channel offers exist because the dates are past the period that channels have opened for sale.";
    out.confidence = 0.4;
  } else if (ctl && ctl.offers.length) {
    out.answer = `${verdictLead(q.question, false, name)} ${stayPhrase(q)}: none of the booking channels quote the stay, while ${plural(ctl.offers.length, "channel")} ${ctl.offers.length === 1 ? "quotes" : "quote"} the night of ${ctlDate} (${SOURCE_NOTE}).`;
    out.reason = `Xotelo returned no offers for the stay but ${ctl.offers.length} for a control night, so the stay itself has no rooms on sale.`;
    out.confidence = used.score >= 0.7 ? 0.75 : 0.6;
  } else {
    out.answer = `${verdictLead(q.question, false, name)} ${stayPhrase(q)} on any channel: Xotelo returned no offers for the stay or for a control night on ${ctlDate}, so the listing may have no live rate feed (${SOURCE_NOTE}).`;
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
    q.question = question;
    q.key = params.hotel_key || null;
    if (!q.in_scope) return outOfScope({ ...q, hotel: "", check_in: null, check_out: null, nights: null });
    let out;
    if (q.data.kind === "table") out = fromTable(q);
    else if (q.data.kind === "rules_only") out = fromTable(q, true);
    else if (q.data.kind === "offers") out = fromOffers(q);
    else if (q.data.kind === "statement") out = fromStatement(q);
    else out = await live(q);
    if (q.notes.length) out.notes = q.notes;
    return out;
  } catch (e) {
    const out = base(q || { hotel: params.hotel, check_in: params.check_in, nights: params.nights });
    out.answer = `No verdict: the availability check for ${q?.hotel || params.hotel || "the hotel"} could not be completed, so availability is unknown.`;
    out.reason = `Internal error: ${String(e?.message || e).slice(0, 120)}`;
    out.confidence = 0.05;
    return out;
  }
}
