// Route table: path segment -> module and the miner slug it is registered as.
export const ROUTES = {
  "stay-rates": { slug: "sextant-stay-rates", load: () => import("./hotel_rates.mjs") },
  "night-audit": { slug: "sextant-night-audit", load: () => import("./hotel_nights.mjs") },
  "market-cap": { slug: "sextant-market-cap", load: () => import("./financial.mjs") },
  "return-terms": { slug: "sextant-return-terms", load: () => import("./return_live.mjs") },
  "return-archive": { slug: "sextant-return-archive", load: () => import("./return_archive.mjs") },
  "swap-route": { slug: "sextant-swap-route", load: () => import("./swap_route.mjs") },
  "media-provenance": { slug: "sextant-media-provenance", load: () => import("./media.mjs") },
  "filing-count": { slug: "sextant-filing-count", load: () => import("./filings.mjs") },
};
