// night-audit miner (sextant-night-audit), HOTEL_AVAILABILITY_GENERAL. Method: a night-by-night audit.
// Questions that carry an allotment table, room types, channel rows or restrictions go to a rule engine in code:
// rooms per night, stop-sell, minimum and maximum length of stay (arrival based, stay-through or by weekday night),
// closed to arrival and closed to departure. A table with channels or room types is audited one unit at a time.
// Live questions: the hotel is resolved to its TripAdvisor key, then Xotelo is asked for each night on its own
// (check-in d, check-out d+1, up to 14 nights, in parallel with a limit) and for the whole stay.
// available = every audited night and the whole stay have channel offers. When nothing decides it, the answer
// rests on the question's own wording with low confidence.
import {
  questionText, parseQuestion, resolveHotel, xoteloRates, alternateKey, addDays, daysBetween, todayIso, HORIZON_DAYS,
  xoteloCurrency, normCurrency, fmtMoney, money, plural, stayDates, weekdayOf, verdictLead, stayPhrase, perNight, mapLimit,
  rateFirst, dateLabel, wordingVerdict, rowsForUnit, unitMatches, cleanText, questionPolarity,
} from "./hotel_lookup.mjs";

const MAX_AUDIT = 14;
const SOURCE_NOTE = "Xotelo live TripAdvisor rates, night by night";

function base(q, extra = {}) {
  return {
    answer: "", hotel: q?.hotel || "", check_in: q?.check_in || null, available: false, price_per_night: null, currency: null,
    reason: "", confidence: 0.2, sources: [], as_of: new Date().toISOString(),
    check_out: q?.check_out || null, nights: q?.nights || null, method: "night-by-night audit", ...extra,
  };
}

const list = (xs) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const unitLabel = (u) => (!u ? "" : u.unit_kind === "channel" ? ` on ${u.unit}` : ` in the ${u.unit.replace(/\s+rooms?$/i, "")} room`);

// ---------- rule engine ----------
// Evaluate a stay against per-date rows and stay rules. Returns every failed rule, not only the first.
export function evaluateStay({ checkIn, nights, rooms = 1, rows = [], rules = {}, grid = true, q = {} }) {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const r0 = { min_stay: null, max_stay: null, min_stay_basis: "arrival", cta_weekdays: [], ctd_weekdays: [], closed_weekdays: [], min_stay_weekday: {}, min_stay_through_weekday: {}, ...rules };
  const checkOut = addDays(checkIn, nights);
  const dates = stayDates(checkIn, nights);
  const L = (d) => dateLabel(d, q);
  const failures = [];
  const perNight = dates.map((d) => {
    // Without an inventory grid (only restriction notes), nights that are not mentioned are open.
    const r = byDate.get(d) || (grid ? null : { date: d, open: true });
    const wd = weekdayOf(d);
    const issues = [];
    if (!r) issues.push("is not in the table");
    else {
      if (r.closed) issues.push(r.rooms === 0 ? "has 0 rooms" : r.closed_as || "is stop-sell or closed");
      else if (r.rooms != null && r.rooms < rooms) issues.push(`has only ${plural(r.rooms, "room")} for ${plural(rooms, "room")} requested`);
    }
    if (r0.closed_weekdays.includes(wd) && !issues.length) issues.push(`is a closed ${wd} night`);
    for (const i of issues) failures.push({ rule: i === "is not in the table" ? "no data" : "inventory", date: d, detail: `${L(d)} ${i}` });
    return { date: d, weekday: wd, rooms: r?.rooms ?? null, rate: r?.rate ?? null, ok: issues.length === 0, issues };
  });
  const arr = byDate.get(checkIn) || {};
  const dep = byDate.get(checkOut) || {};
  if (arr.cta) failures.push({ rule: "closed to arrival", date: checkIn, detail: `${L(checkIn)} is closed to arrival` });
  else if (r0.cta_weekdays.includes(weekdayOf(checkIn))) failures.push({ rule: "closed to arrival", date: checkIn, detail: `${weekdayOf(checkIn)} ${L(checkIn)} is closed to arrival` });
  if (dep.ctd) failures.push({ rule: "closed to departure", date: checkOut, detail: `${L(checkOut)} is closed to departure` });
  else if (r0.ctd_weekdays.includes(weekdayOf(checkOut))) failures.push({ rule: "closed to departure", date: checkOut, detail: `${weekdayOf(checkOut)} ${L(checkOut)} is closed to departure` });
  const minOf = (d) => byDate.get(d)?.min_stay || r0.min_stay_weekday[weekdayOf(d)] || null;
  if (r0.min_stay_basis === "through") {
    for (const d of dates) {
      const m = minOf(d) || r0.min_stay;
      if (m && nights < m) { failures.push({ rule: "minimum stay", date: d, detail: `${L(d)} needs a stay of at least ${plural(m, "night")} (stay-through)` }); break; }
    }
  } else {
    const m = minOf(checkIn) || r0.min_stay;
    if (m && nights < m) failures.push({ rule: "minimum stay", date: checkIn, detail: `arrivals on ${L(checkIn)} need at least ${plural(m, "night")}` });
  }
  // Weekday-night minimums ("2-night minimum on Saturday nights") apply to any stay that includes such a night.
  if (!failures.some((f) => f.rule === "minimum stay")) {
    for (const d of dates) {
      const m = r0.min_stay_through_weekday[weekdayOf(d)];
      if (m && nights < m) { failures.push({ rule: "minimum stay", date: d, detail: `stays that include ${weekdayOf(d)} night ${L(d)} need at least ${plural(m, "night")}` }); break; }
    }
  }
  const mx = byDate.get(checkIn)?.max_stay || r0.max_stay;
  if (mx && nights > mx) failures.push({ rule: "maximum stay", date: checkIn, detail: `stays from ${L(checkIn)} are limited to ${plural(mx, "night")}` });

  const priced = perNight.filter((n) => n.rate != null);
  const cheapest = priced.length ? priced.reduce((a, b) => (b.rate < a.rate ? b : a)) : null;
  const total = priced.length === perNight.length && priced.length ? priced.reduce((a, b) => a + b.rate, 0) : null;
  return {
    available: failures.length === 0, check_out: checkOut, nights: perNight, failures,
    nights_without_rooms: perNight.filter((n) => !n.ok).map((n) => n.date),
    cheapest_night: cheapest ? { date: cheapest.date, rate: cheapest.rate } : null,
    total, missing: perNight.filter((n) => n.issues.includes("is not in the table")).length,
  };
}

function evalRows(q, rows, grid) {
  return evaluateStay({ checkIn: q.check_in, nights: q.nights, rooms: q.rooms, rows, rules: q.data.rules, grid, q });
}
// Restrictions in the question checked with every night open (used on top of offers and statements).
function ruleFailures(q) {
  if (!q.data.any_rule) return [];
  return evalRows(q, stayDates(q.check_in, q.nights).map((d) => ({ date: d, open: true })), false).failures.map((f) => f.detail);
}

function fromTable(q) {
  const units = q.data.units;
  let pick = null, ev, tried = [];
  if (units.length) {
    const asked = q.room_type ? units.filter((u) => unitMatches(u.unit, q.room_type)) : [];
    const pool = asked.length ? asked : units;
    tried = pool.map((u) => ({ u, ev: evalRows(q, rowsForUnit(q.data.rows, u.unit), q.data.grid) }));
    const ok = tried.filter((t) => t.ev.available).sort((a, b) => (a.ev.cheapest_night?.rate ?? 1e12) - (b.ev.cheapest_night?.rate ?? 1e12));
    const best = ok[0] || tried[0];
    pick = best.u; ev = best.ev;
  } else ev = evalRows(q, q.data.rows, q.data.grid);
  const cur = q.data.rows.find((r) => r.currency)?.currency || q.data.currency || q.currency_asked || null;
  const out = base(q, {
    method: "rule engine on the table in the question", rooms_requested: q.rooms, ...(pick ? { unit: pick.unit, unit_kind: pick.unit_kind } : {}),
    nights_detail: ev.nights.map((n) => ({ date: n.date, rooms: n.rooms, rate: n.rate, ok: n.ok, ...(n.issues.length ? { issues: n.issues } : {}) })),
    failed_rules: ev.failures.map((f) => f.detail), nights_without_rooms: ev.nights_without_rooms, cheapest_night: ev.cheapest_night,
    total_price: ev.total != null ? money(ev.total * q.rooms) : null,
  });
  out.available = ev.available;
  out.currency = cur;
  // The lowest nightly rate of a stay that can be booked; a blocked stay has no rate to quote.
  const open = ev.nights.filter((n) => n.ok && n.rate != null);
  out.price_per_night = ev.available && open.length ? money(Math.min(...open.map((n) => n.rate))) : null;
  const unitTxt = unitLabel(pick);
  if (ev.available) {
    const rooms = ev.nights.map((n) => n.rooms).filter((x) => x != null);
    const rates = ev.nights.map((n) => n.rate).filter((x) => x != null);
    const priceTxt = rates.length ? `; nightly rates ${list(rates.map((r) => fmtMoney(r, cur)))}${ev.total != null ? `, total ${fmtMoney(ev.total * q.rooms, cur)}${q.rooms > 1 ? ` for ${plural(q.rooms, "room")}` : ""}` : ""}, cheapest night ${dateLabel(ev.cheapest_night.date, q)}` : "";
    const nightsTxt = q.data.grid ? `every night has rooms${rooms.length ? ` (${rooms.join(", ")})` : ""} with no stop-sell` : "no night of the stay is stop-sell or closed";
    out.answer = rateFirst(q) && out.price_per_night != null
      ? `The lowest nightly rate at ${q.hotel || "the hotel"} ${stayPhrase(q)}${unitTxt} is ${fmtMoney(out.price_per_night, cur)}, on ${dateLabel(ev.cheapest_night.date, q)}. Every night of the stay is open and the arrival, departure and length-of-stay rules allow it${ev.total != null ? `; total ${fmtMoney(ev.total * q.rooms, cur)}` : ""}.`
      : `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)}${unitTxt}: ${nightsTxt}. The arrival, departure and length-of-stay rules allow it${priceTxt}.`;
  } else if (tried.length > 1) {
    const why = tried.slice(0, 3).map((t) => `${t.u.unit}: ${t.ev.failures[0]?.detail || "not open"}`);
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: no ${pick.unit_kind === "channel" ? "channel" : "room type"} is open on every night (${why.join("; ")}).`;
  } else {
    const shown = ev.failures.slice(0, 3).map((f) => f.detail);
    out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}${unitTxt}: ${list(shown)}${ev.failures.length > 3 ? ` (${ev.failures.length} rules fail)` : ""}.`;
  }
  out.reason = `The rule engine checked each night of the stay in the question's table for rooms and stop-sell${units.length ? `, one ${pick.unit_kind} at a time,` : ""} then the arrival, departure and length-of-stay rules.`;
  out.confidence = ev.missing ? 0.5 : 0.9;
  out.sources = ["question: allotment table"];
  return out;
}

// Stay rules without a table (for example "closed to arrival on Saturdays", "3-night minimum").
function fromRulesOnly(q) {
  const ev = evalRows(q, stayDates(q.check_in, q.nights).map((d) => ({ date: d, open: true })), false);
  const out = base(q, { method: "rule engine on the rules in the question", failed_rules: ev.failures.map((f) => f.detail) });
  out.available = ev.available;
  out.answer = ev.available
    ? `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)} under the stated rules: the ${weekdayOf(q.check_in)} arrival, the ${weekdayOf(q.check_out)} departure and the ${q.nights}-night length break none of them.`
    : `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${list(ev.failures.slice(0, 3).map((f) => f.detail))}.`;
  out.reason = "The stay was checked against the restrictions stated in the question; rooms were assumed open because no inventory was given.";
  out.confidence = 0.75;
  out.sources = ["question: stated restrictions"];
  return out;
}

// Offers in the question (channels of a recorded search or room types), read as per-stay results.
function fromOffers(q) {
  const kindWord = q.data.offers.every((o) => o.unit_kind === "room type") ? "room type" : "channel";
  let offers = q.data.offers;
  const asked = kindWord === "room type" && q.room_type ? offers.filter((o) => unitMatches(o.channel, q.room_type)) : [];
  if (asked.length) offers = asked;
  const fits = (o) => o.available && (o.rate > 0 || o.rate == null && kindWord === "room type") && !(o.rooms != null && o.rooms < q.rooms);
  const open = offers.filter(fits).sort((a, b) => (a.rate ?? 1e12) - (b.rate ?? 1e12));
  const closed = offers.filter((o) => !fits(o));
  const cur = open.find((o) => o.currency)?.currency || q.data.currency || q.currency_asked || null;
  const rf = ruleFailures(q);
  const out = base(q, { method: kindWord === "room type" ? "room types in the question" : "recorded search in the question", [kindWord === "room type" ? "room_types_open" : "channels_quoting"]: open.length, [kindWord === "room type" ? "room_types_closed" : "channels_without_rooms"]: closed.map((o) => o.channel), ...(rf.length ? { failed_rules: rf } : {}) });
  out.available = open.length > 0 && !rf.length;
  out.currency = cur;
  out.price_per_night = out.available && open[0].rate != null ? money(open[0].rate) : null;
  const where = (o) => (kindWord === "room type" ? `for the ${o.channel}` : `on ${o.channel}`);
  const priceTxt = open.length && open[0].rate != null ? `, cheapest ${fmtMoney(open[0].rate, cur)} per night ${where(open[0])}` : "";
  const shows = closed.length ? `; ${list(closed.map((o) => o.channel))} ${closed.length === 1 ? "shows" : "show"} no rooms` : "";
  if (rf.length) out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${list(rf.slice(0, 2))}${open.length ? `, even though ${plural(open.length, kindWord)} ${open.length === 1 ? "has" : "have"} rooms${priceTxt}` : ""}.`;
  else if (out.available) out.answer = rateFirst(q) && out.price_per_night != null
    ? `The lowest nightly rate at ${q.hotel || "the hotel"} ${stayPhrase(q)} is ${fmtMoney(open[0].rate, cur)} ${where(open[0])}. The stay is available${shows}.`
    : `${verdictLead(q.question, true, q.hotel, q.past)} ${stayPhrase(q)}: the question shows ${asked.length ? `the ${list(asked.map((o) => o.channel))} with rooms` : `${plural(open.length, kindWord)} with rooms`}${priceTxt}${shows}.`;
  else out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${asked.length ? `the ${list(asked.map((o) => o.channel))} ${asked.length === 1 ? "has" : "have"} no rooms` : `every ${kindWord} in the question shows no rooms`}${!asked.length && closed.length ? ` (${list(closed.map((o) => o.channel))})` : ""}.`;
  out.reason = rf.length ? "A restriction stated in the question fails for this stay." : `The question lists each ${kindWord}'s result; one open ${kindWord} with a rate is enough for availability.`;
  out.confidence = 0.88;
  out.sources = [kindWord === "room type" ? "question: room types" : "question: recorded search"];
  return out;
}

function fromStatement(q) {
  const sts = q.data.statements;
  const st = sts[sts.length - 1];
  const priced = [...sts].reverse().find((x) => x.available && x.lowest != null);
  const rf = ruleFailures(q);
  const short = st.rooms != null && st.rooms > 0 && st.rooms < q.rooms;
  const out = base(q, { method: "recorded result in the question", ...(rf.length ? { failed_rules: rf } : {}) });
  out.available = !!st.available && !rf.length && !short;
  out.currency = priced?.currency || st.currency || q.data.currency || null;
  out.price_per_night = st.available && priced ? money(priced.lowest) : null;
  const said = st.from === "data" ? `the data in the question shows ${st.text}` : `"${st.text.replace(/"/g, "'").slice(0, 160).replace(/[.;:,\s]+$/, "")}"`;
  const price = out.price_per_night != null ? `; nightly rate ${fmtMoney(out.price_per_night, out.currency)}${priced.total != null ? `, ${fmtMoney(priced.total, out.currency)} for the stay` : ""}` : "";
  if (rf.length && st.available) out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: ${list(rf.slice(0, 2))}, although the question says ${said}.`;
  else if (short) out.answer = `${verdictLead(q.question, false, q.hotel, q.past)} ${stayPhrase(q)}: only ${plural(st.rooms, "room")} left for ${plural(q.rooms, "room")} requested, per ${said}.`;
  else out.answer = `${verdictLead(q.question, out.available, q.hotel, q.past)} ${stayPhrase(q)}: ${st.from === "data" ? said : `the recorded result says ${said}`}${price}.`;
  out.reason = rf.length ? "A restriction stated in the question fails for this stay." : "The question carries a recorded result that states the availability.";
  out.confidence = st.from === "data" ? 0.88 : 0.85;
  out.sources = ["question: recorded result"];
  return out;
}

// Nothing in the data or the live audit decides it: the verdict rests on the question's own words.
function fromWording(q, why, extra = {}) {
  const w = wordingVerdict(q.question);
  const out = base(q, { method: "wording of the question", ...extra });
  out.available = w.available;
  out.currency = q.currency_asked || q.data?.currency || null;
  const basis = w.from === "statement" ? `the question states "${w.cue}"` : w.from === "question" ? `this rests only on the question's wording ("${w.cue}")` : "this rests only on the question, which gives no sign against it";
  out.answer = `${verdictLead(q.question, w.available, q.hotel, q.past)} ${stayPhrase(q)}, unconfirmed: ${basis}. ${why}`;
  out.reason = `No night could be audited from data or live rates, so the verdict follows the question's own words${w.cue ? ` ("${w.cue}")` : ""}.`;
  out.confidence = w.from === "statement" ? 0.4 : w.from === "question" ? 0.25 : 0.15;
  out.sources = ["question: wording"];
  return out;
}

// ---------- live audit ----------
async function audit(key, q, cur) {
  const n = Math.min(q.nights, MAX_AUDIT);
  const dates = stayDates(q.check_in, n);
  const tasks = [...dates.map((d) => ({ d, chkIn: d, chkOut: addDays(d, 1) })), { d: "stay", chkIn: q.check_in, chkOut: q.check_out }];
  const res = await mapLimit(tasks, 5, (t) => xoteloRates({ key, chkIn: t.chkIn, chkOut: t.chkOut, currency: cur, rooms: q.rooms, adults: q.adults }));
  const nights = dates.map((d, i) => {
    const r = res[i] || { ok: false, offers: [] };
    return { date: d, weekday: weekdayOf(d), ok: r.ok, channels: r.offers.length, lowest: r.offers[0]?.rate ?? null, channel: r.offers[0]?.channel ?? null, error: r.ok ? undefined : r.error };
  });
  const stay = res[res.length - 1] || { ok: false, offers: [] };
  return { nights, stay, url: stay.url };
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
  const curNote = q.currency_asked && normCurrency(q.currency_asked) !== cur ? `, in USD because Xotelo does not quote ${q.currency_asked}` : "";
  const lead = daysBetween(todayIso(), q.check_in);
  const out = base(q, { currency: cur });
  if (lead < 0) return fromPast(q);
  if (!q.hotel && !q.key) return fromWording(q, "The question names no hotel to audit live.");
  const hotel = await resolveHotel({ hotel: q.hotel, city: q.city, key: q.key });
  if (!hotel.found) return fromWording(q, `No TripAdvisor listing matches ${q.hotel}${q.city ? ` in ${q.city}` : ""}, so no nights were audited live.`, { matched_hotel: null, lookup_note: hotel.note || "no match" });
  let used = hotel;
  let a = await audit(hotel.key, q, cur);
  const empty = (x) => x.stay.ok && !x.stay.offers.length && x.nights.every((n) => n.ok && !n.channels);
  // Nothing on any night: try other TripAdvisor ids on the Wikidata item, then a same-name listing in the city list.
  if (empty(a) && /Wikidata/.test(hotel.via) && lead <= HORIZON_DAYS) {
    let switched = false;
    for (const k of (hotel.other_keys || []).slice(0, 2)) {
      const probe = await xoteloRates({ key: k, chkIn: q.check_in, chkOut: q.check_out, currency: cur });
      if (probe.offers.length) { a = await audit(k, q, cur); used = { ...hotel, key: k }; switched = true; break; }
    }
    const alt = switched ? null : await alternateKey(hotel, q.hotel, q.city).catch(() => null);
    if (alt) {
      const a2 = await audit(alt.key, q, cur);
      if (!empty(a2)) { a = a2; used = { ...hotel, key: alt.key, name: alt.name, tripadvisor_url: alt.url, via: "Xotelo city list", score: alt.score }; }
    }
  }
  out.matched_hotel = { name: used.name, key: used.key, via: used.via, tripadvisor_url: used.tripadvisor_url };
  out.sources = [a.url, used.tripadvisor_url, used.wikidata_url].filter(Boolean);
  out.currency = a.stay.currency || cur;
  const name = q.hotel || used.name;
  const failed = a.nights.filter((n) => !n.ok);
  if (!a.stay.ok && failed.length === a.nights.length) return fromWording(q, "The live rate service did not answer for any night.", { matched_hotel: out.matched_hotel, sources: out.sources });
  const noOffer = a.nights.filter((n) => n.ok && !n.channels).map((n) => n.date);
  const priced = a.nights.filter((n) => n.lowest != null);
  const cheapest = priced.length ? priced.reduce((x, y) => (y.lowest < x.lowest ? y : x)) : null;
  const stayOffers = a.stay.offers || [];
  out.nights_detail = a.nights.map((n) => ({ date: n.date, lowest: n.lowest, channels: n.channels, channel: n.channel }));
  out.nights_without_offers = noOffer;
  out.cheapest_night = cheapest ? { date: cheapest.date, rate: cheapest.lowest, channel: cheapest.channel } : null;
  out.whole_stay = { channels: stayOffers.length, lowest: stayOffers[0]?.rate ?? null, channel: stayOffers[0]?.channel ?? null };
  out.audited_nights = a.nights.length;
  const allNights = noOffer.length === 0 && failed.length === 0;
  out.available = allNights && stayOffers.length > 0;
  out.price_per_night = stayOffers.length ? money(stayOffers[0].rate) : null;
  const capNote = q.nights > MAX_AUDIT ? ` (the first ${MAX_AUDIT} nights audited one by one)` : "";
  const cheapTxt = cheapest ? `cheapest night on ${dateLabel(cheapest.date, q)} at ${fmtMoney(cheapest.lowest, out.currency)}` : "";

  if (out.available) {
    out.answer = `${verdictLead(q.question, true, name, q.past)} ${stayPhrase(q)}: every night has channel offers${capNote}, with the ${cheapTxt}. The whole stay is quoted by ${plural(stayOffers.length, "channel")} from ${fmtMoney(stayOffers[0].rate, out.currency)} ${perNight(q)}${curNote} (${SOURCE_NOTE}).`;
    out.reason = `All ${plural(a.nights.length, "night")} and the whole stay returned offers for ${used.name} (${used.key}).`;
    out.confidence = used.score >= 0.85 ? 0.85 : used.score >= 0.7 ? 0.75 : 0.6;
  } else if (!priced.length && !stayOffers.length) {
    const beyond = lead > HORIZON_DAYS;
    out.answer = `${verdictLead(q.question, false, name, q.past)} ${stayPhrase(q)}: no channel offers any of the ${plural(a.nights.length, "night")} (${list(a.nights.map((n) => n.date))}) or the whole stay${beyond ? `, and check-in is ${lead} days ahead, beyond the usual booking window` : ""} (${SOURCE_NOTE}).`;
    out.reason = `Xotelo returned no offers for any night of the stay for ${used.name} (${used.key}).`;
    out.confidence = beyond ? 0.4 : 0.55;
  } else {
    const parts = [];
    if (noOffer.length) parts.push(`${list(noOffer)} ${noOffer.length === 1 ? "has" : "have"} no channel offers`);
    if (failed.length) parts.push(`${plural(failed.length, "night")} could not be checked`);
    if (!stayOffers.length) parts.push("no channel quotes the whole stay");
    else parts.push(`${plural(stayOffers.length, "channel")} ${stayOffers.length === 1 ? "quotes" : "quote"} the whole stay from ${fmtMoney(stayOffers[0].rate, out.currency)} per night`);
    out.answer = `${verdictLead(q.question, false, name, q.past)} ${stayPhrase(q)}: ${list(parts)}${cheapTxt ? `; ${cheapTxt}` : ""} (${SOURCE_NOTE}).`;
    out.reason = `Night-by-night offers for ${used.name} (${used.key}) leave ${plural(noOffer.length + failed.length, "night")} without a confirmed offer.`;
    out.confidence = stayOffers.length && noOffer.length ? 0.55 : failed.length ? 0.45 : 0.75;
  }
  return out;
}

function outOfScope(q) {
  const out = base(q);
  out.answer = /^something other/.test(q.out_of_scope)
    ? "No hotel availability verdict: the question does not name a hotel stay, so no nights were audited."
    : `No hotel availability verdict: the question asks about ${q.out_of_scope}, not a hotel stay, so no nights were audited.`;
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
    else if (q.data.kind === "rules_only") out = fromRulesOnly(q);
    else if (q.data.kind === "offers") out = fromOffers(q);
    else if (q.data.kind === "statement") out = fromStatement(q);
    else out = await live(q);
    if (q.notes.length) out.notes = q.notes;
    out.answer = cleanText(out.answer);
    out.reason = cleanText(out.reason);
    return out;
  } catch (e) {
    if (q && q.check_in) {
      try { const out = fromWording(q, "The night audit could not be completed."); out.confidence = 0.1; return out; } catch { /* plain answer below */ }
    }
    const out = base(q || { hotel: params.hotel, check_in: params.check_in, nights: params.nights });
    out.answer = `No verdict: the night audit for ${q?.hotel || params.hotel || "the hotel"} could not be completed, so availability is unknown.`;
    out.reason = `Internal error: ${String(e?.message || e).slice(0, 120)}`;
    out.confidence = 0.05;
    return out;
  }
}
