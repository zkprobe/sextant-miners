#!/usr/bin/env python3
"""Write one Telegraph miner descriptor per Sextant service into public/d/<slug>.yaml and a manifest with each
file's SHA-256 (the hash registered on chain).

    python3 tools/build_descriptors.py
"""
import hashlib
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://sextant-miners.vercel.app"
REPO = "https://github.com/zkprobe/sextant-miners"
QUESTION = "The user's complete request in plain language, copied verbatim, including any data, dates, tables or policy text it carries."

MINERS = [
    {
        "registration_id": 6643, "slug": "sextant-stay-rates", "route": "/stay-rates", "intent": "HOTEL_AVAILABILITY_GENERAL",
        "name": "Sextant Stay Rates",
        "description": "Live hotel availability and the lowest nightly rate for a named hotel and stay. The hotel is matched to its "
                       "TripAdvisor property through Wikidata or the Xotelo city list, then Xotelo returns the current offers of "
                       "booking channels such as Booking.com, Expedia, Agoda and the hotel's own site. Rooms count as available when "
                       "at least one channel quotes the whole stay.",
        "endpoint": "Checks whether a hotel has rooms for a check-in date and number of nights and returns available, the lowest "
                    "nightly rate, its currency and the channels that quote it.",
        "params": [("hotel", "string", "The hotel name with its city, for example Marina Bay Sands, Singapore."),
                   ("check_in", "string", "Check-in date as YYYY-MM-DD."),
                   ("nights", "integer", "Number of nights, 1 to 30.")],
        "fields": {"hotel": "string", "check_in": "string", "available": "boolean", "price_per_night": "number", "currency": "string"},
        "label": "available",
        "inputs": {"hotel": "hotel", "check_in": "check_in", "nights": "nights"},
    },
    {
        "registration_id": 6969, "slug": "sextant-night-audit", "route": "/night-audit", "intent": "HOTEL_AVAILABILITY_GENERAL",
        "name": "Sextant Night Audit",
        "description": "Night-by-night hotel availability audit. Every night of the stay is quoted on its own through Xotelo next to "
                       "the whole stay, so one sold-out night makes the stay unavailable, and the answer lists the lowest rate of each "
                       "night. Questions that carry their own allotments, stop-sell, minimum stay or closed-to-arrival rules are "
                       "decided from those rules.",
        "endpoint": "Audits each night of a hotel stay and returns available, the lowest nightly rate, the nights without offers "
                    "and the rate of every night.",
        "params": [("hotel", "string", "The hotel name with its city, for example Hotel Adlon Kempinski, Berlin."),
                   ("check_in", "string", "Check-in date as YYYY-MM-DD."),
                   ("nights", "integer", "Number of nights, 1 to 30.")],
        "fields": {"hotel": "string", "check_in": "string", "available": "boolean", "price_per_night": "number", "currency": "string",
                   "nights_without_offers": "array"},
        "label": "available",
        "inputs": {"hotel": "hotel", "check_in": "check_in", "nights": "nights"},
    },
    {
        "registration_id": 6731, "slug": "sextant-market-cap", "route": "/market-cap", "intent": "FINANCIAL_DATA_GENERAL",
        "name": "Sextant Market Cap",
        "description": "Market capitalisation and dated fundamentals for companies, tokens and markets. US listed companies: shares "
                       "outstanding and 10-K or 10-Q figures (revenue, net income, EPS, assets, cash flow) from SEC EDGAR XBRL company "
                       "facts, with the live market capitalisation from Nasdaq. Tokens: CoinPaprika, CoinLore or CoinGecko. Chain and "
                       "protocol TVL from DefiLlama and US public debt from Treasury FiscalData.",
        "endpoint": "Returns market_cap_usd, 24 hour volume and the other figures the question asks for, each with its period and source.",
        "params": [("asset", "string", "Company, ticker, token or market, for example Apple, NVDA, Solana or Ethereum TVL.")],
        "fields": {"asset": "string", "market_cap_usd": "number", "volume_24h_usd": "number", "metrics": "string", "as_of": "string"},
        "label": "metrics",
        "inputs": {"asset": "asset"},
    },
    {
        "registration_id": 6733, "slug": "sextant-return-terms", "route": "/return-terms", "intent": "RETURN_POLICY_VERIFY_GENERAL",
        "name": "Sextant Return Terms",
        "description": "A retailer's return window in days with its conditions and exceptions, read from the retailer's own live "
                       "return policy page (or its latest Internet Archive capture when the live page refuses automated reads), and "
                       "whether a purchase made on a given date can still be returned. Policy text carried in the question is used "
                       "as given.",
        "endpoint": "Returns return_window_days, the conditions, whether a policy page was read and the page used.",
        "params": [("retailer", "string", "The retailer, for example Target, John Lewis, IKEA or Best Buy.")],
        "fields": {"retailer": "string", "return_window_days": "integer", "conditions": "array", "verified": "boolean", "sources": "array"},
        "label": "verified",
        "inputs": {"retailer": "retailer"},
    },
    {
        "registration_id": 6970, "slug": "sextant-return-archive", "route": "/return-archive", "intent": "RETURN_POLICY_VERIFY_GENERAL",
        "name": "Sextant Return Archive",
        "description": "A retailer's return policy as it stood on a given date, read from the Internet Archive snapshot of the "
                       "retailer's policy page closest to that date, with the snapshot time and link. Without a date it reads the "
                       "latest snapshot.",
        "endpoint": "Returns return_window_days and the conditions in force on the date the question names, with the archived page used.",
        "params": [("retailer", "string", "The retailer, for example Walmart, Zara, Argos or Costco."),
                   ("date", "string", "Optional date the policy should be read for, as YYYY-MM-DD.")],
        "fields": {"retailer": "string", "return_window_days": "integer", "conditions": "array", "verified": "boolean", "sources": "array",
                   "snapshot": "string"},
        "label": "verified",
        "inputs": {"retailer": "retailer"},
    },
    {
        "registration_id": 6829, "slug": "sextant-swap-route", "route": "/swap-route", "intent": "OPTIMAL_EXECUTION_ROUTE_GENERAL",
        "name": "Sextant Swap Route",
        "description": "USDC received for selling exactly 1 ETH on Ethereum mainnet through the best route. On-chain quotes from "
                       "Uniswap V3 (0.01, 0.05 and 0.3 percent pools), Uniswap V2, SushiSwap and Curve tricrypto are read with "
                       "eth_call and compared with CoW Protocol and OpenOcean quotes.",
        "endpoint": "Returns amount_out in USDC base units (6 decimals) for 1 ETH, the best route and every venue quote with the block.",
        "params": [("pair", "string", "The swap to route. Only ETH/USDC: sell exactly 1 ETH for USDC on Ethereum.")],
        "fields": {"amount_out": "number", "route": "string", "venues": "array", "block": "number"},
        "label": "route",
        "inputs": {"pair": "pair"},
    },
    {
        "registration_id": 6851, "slug": "sextant-media-provenance", "route": "/media-provenance", "intent": "MEDIA_AUTHENTICITY_CHECK_GENERAL",
        "name": "Sextant Media Provenance",
        "description": "Whether an image is an authentic photograph, edited or AI-generated, decided from provenance first: the "
                       "Wikimedia Commons file record (author, date, source, licence, AI-generated categories) and the file's own "
                       "metadata (EXIF, XMP digital source type, C2PA manifest, generator text chunks). Without provenance the "
                       "verdict stays Likely or Inconclusive.",
        "endpoint": "Returns a verdict (Authentic, Likely authentic, Manipulated, Likely manipulated, Synthetic or Inconclusive), "
                    "its confidence, the evidence and a short summary.",
        "params": [("media_url", "string", "Public URL of the image or of its Wikimedia Commons file page.")],
        "fields": {"verdict": "string", "confidence": "number", "evidence": "array", "summary": "string"},
        "label": "verdict",
        "inputs": {"media_url": "media_url"},
    },
    {
        "registration_id": 7048, "slug": "sextant-filing-count", "route": "/filing-count", "intent": "REGULATORY_FILING_MONITOR_GENERAL",
        "name": "Sextant Filing Count",
        "description": "Counts and details of regulatory filings for a company or concern over a period. SEC EDGAR submissions give "
                       "form types, filing and report dates, acceptance times, accession numbers, 8-K items and amendments. Federal "
                       "Register documents cover agencies, products and concerns that are not SEC issuers.",
        "endpoint": "Returns filing_count for the entity and period, the matching filings newest first and their links.",
        "params": [("entity", "string", "Company, product or concern, for example Apple Inc, Boeing or lithium batteries."),
                   ("period", "string", "Period to search, for example last 12 months, 2024, Q3 2025 or 2025-01-01 to 2025-06-30.")],
        "fields": {"entity": "string", "filing_count": "integer", "filings": "array", "urls": "array"},
        "label": "filing_count",
        "inputs": {"entity": "entity", "period": "period"},
    },
]


INTENT_FIELDS = {
    "HOTEL_AVAILABILITY_GENERAL": ["hotel", "check_in", "available", "price_per_night", "currency"],
    "FINANCIAL_DATA_GENERAL": ["asset", "market_cap_usd", "volume_24h_usd", "metrics", "as_of"],
    "RETURN_POLICY_VERIFY_GENERAL": ["retailer", "return_window_days", "conditions", "verified", "sources"],
    "OPTIMAL_EXECUTION_ROUTE_GENERAL": ["amount_out"],
    "MEDIA_AUTHENTICITY_CHECK_GENERAL": ["verdict", "confidence", "evidence", "summary"],
    "REGULATORY_FILING_MONITOR_GENERAL": ["entity", "filing_count", "filings", "urls"],
}


# Registrations whose mapping also hands the node the answer sentence and its reason. The three registrations that
# passed validation with their first mapping keep that exact file, because its hash is the one registered on chain.
ANSWER_MAPPED = {6643, 6969, 6733, 6970, 6829}
# Registrations served without intent_mapping, so the node reads the whole answer (generic-judge Intents).
NO_MAPPING = set()  # the node schema requires intent_mapping for these descriptors


def descriptor(m):
    params = [{"name": "question", "type": "string", "intents": ["*"], "description": QUESTION}]
    optional = [{"name": n, "type": t, "intents": ["*"], "description": d} for n, t, d in m["params"]]
    mapping_input = {"question": {"from": "question"}}
    mapping_input.update({ours: {"from": theirs} for ours, theirs in m["inputs"].items()})
    output = {f: {"path": f} for f in INTENT_FIELDS[m["intent"]]}
    if m["registration_id"] in ANSWER_MAPPED:
        output["answer"] = {"path": "answer"}
        output["reason"] = {"path": "reason"}
    mapping = {m["intent"]: {"endpoint": m["route"], "input": mapping_input, "output": output}}
    props = {"question": {"type": "string", "description": QUESTION}}
    props.update({n: {"type": t, "description": d} for n, t, d in m["params"]})
    out_props = {"answer": {"type": "string"}, "reason": {"type": "string"}, "confidence": {"type": "number"},
                 "sources": {"type": "array"}, "as_of": {"type": "string"}}
    out_props.update({k: {"type": v} for k, v in m["fields"].items()})
    return {
        "version": "1", "kind": "miner", "slug": m["slug"], "protocol": "generic", "name": m["name"],
        "description": m["description"], "base_url": BASE, "auth": {"type": "none"},
        "rate_limit_per_sec": 5, "cache_ttl_sec": 0, "circuit_threshold": 5, "circuit_cooldown_seconds": 30,
        "docs": {"website": f"{BASE}/", "repository": REPO},
        "endpoints": [{
            "path": m["route"], "external_path": m["route"], "method": "GET", "description": m["endpoint"],
            "intents": [m["intent"]],
            "params": {"query": {"required": params, "optional": optional}},
        }],
        "input_schema": {"type": "object", "properties": props},
        "output_schema": {"type": "object", "properties": out_props},
        **({} if m["registration_id"] in NO_MAPPING else {"intent_mapping": mapping}),
        "semantics": {"signal_mapping": {"label_field": m["label"], "reason_field": "reason", "confidence_field": "confidence"},
                      "supported_intents": [m["intent"]]},
    }


def main():
    out = ROOT / "public" / "d"
    out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for m in MINERS:
        text = yaml.safe_dump(descriptor(m), sort_keys=False, allow_unicode=True, width=120)
        p = out / f"{m['slug']}.yaml"
        p.write_text(text)
        manifest.append({"registration_id": m["registration_id"], "slug": m["slug"], "intent": m["intent"],
                         "route": m["route"], "url": f"{BASE}/d/{m['slug']}.yaml",
                         "sha256": hashlib.sha256(text.encode()).hexdigest()})
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    for m in manifest:
        print(m["registration_id"], m["slug"], m["sha256"][:16])


if __name__ == "__main__":
    main()
