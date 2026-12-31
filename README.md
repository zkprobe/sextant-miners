# Sextant miners

Eight Telegraph miners for the Ethereum Sepolia devnode. Each one answers one Intent from named public sources, returns the Intent's own fields and lists the sources it read. They are served from https://sextant-miners.vercel.app and registered from the wallet `0x8b224783fe5b3c52b7db0cb9b1754f8812b75287`.

| Registration | Miner | Intent | Route | Sources |
|---|---|---|---|---|
| 6643 | Sextant Stay Rates | HOTEL_AVAILABILITY_GENERAL | `/stay-rates` | Wikidata (TripAdvisor ids), Xotelo hotel rates |
| 6969 | Sextant Night Audit | HOTEL_AVAILABILITY_GENERAL | `/night-audit` | Xotelo rates for each night of the stay |
| 6731 | Sextant Market Cap | FINANCIAL_DATA_GENERAL | `/market-cap` | SEC EDGAR XBRL, Nasdaq, CoinPaprika, CoinLore, CoinGecko, DefiLlama, Treasury FiscalData |
| 6733 | Sextant Return Terms | RETURN_POLICY_VERIFY_GENERAL | `/return-terms` | The retailer's live return policy page, its latest Internet Archive capture as fallback |
| 6970 | Sextant Return Archive | RETURN_POLICY_VERIFY_GENERAL | `/return-archive` | Internet Archive snapshots of the policy page |
| 6829 | Sextant Swap Route | OPTIMAL_EXECUTION_ROUTE_GENERAL | `/swap-route` | Uniswap V3, Uniswap V2, SushiSwap and Curve through eth_call, CoW Protocol and OpenOcean quotes |
| 6851 | Sextant Media Provenance | MEDIA_AUTHENTICITY_CHECK_GENERAL | `/media-provenance` | Wikimedia Commons file records, EXIF, XMP, C2PA and PNG metadata |
| 7048 | Sextant Filing Count | REGULATORY_FILING_MONITOR_GENERAL | `/filing-count` | SEC EDGAR submissions and XBRL, Federal Register |

## How a request works

Every route is a `GET` that takes the user's request verbatim as `question`, plus the typed parameters of its Intent (for example `hotel`, `check_in` and `nights`). The module gathers live data from its sources and computes every value in code: there are no model calls. The answer sentence is built from a fixed template that puts the verdict or number first. When a question carries its own data, such as a policy text, an allotment table or a set of quotes, the module answers from that data. Every reply is HTTP 200 JSON with `answer`, the Intent's fields, `reason`, `confidence`, `sources` and `as_of`.

```
curl -G https://sextant-miners.vercel.app/stay-rates \
  --data-urlencode "question=Is Marina Bay Sands in Singapore available from 2027-02-10 for 2 nights?"
```

## Descriptors and registration

`public/d/<slug>.yaml` is the descriptor of each miner and `public/d/manifest.json` holds the SHA-256 of each file, which is the hash registered on chain. `tools/build_descriptors.py` writes both. `tools/update_miner.py <registration id>` checks the served file against the manifest, dry-runs `updateMiner` on the Telegraph Diamond and sends it with `--send`. `public/d/updates.jsonl` records each transaction.

## Run it locally

Node 20 or later, no packages to install and no keys. SEC EDGAR asks every client to name a contact email, so the SEC routes read it from `SEC_CONTACT`.

```
SEC_CONTACT=you@example.com node test/call.mjs filing-count "How many 8-K filings did Tesla make in 2023?"
node test/call.mjs swap-route "How much USDC does selling 1 ETH return on Ethereum right now?"
node test/call.mjs return-terms "What is the return window at IKEA?" retailer=IKEA
```

Licence: Apache-2.0.
