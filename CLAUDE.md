# ebtnearby-markets

Farmers market details for EBTNearby (site repo `ebtnearby/ebtnearby`, see its CLAUDE.md for the site rules; the
same pattern as `ebtnearby/ebtnearby-data`). This repo downloads the USDA AMS farmers market directory, matches
its listings to SNAP retailers of type "Farmers and Markets" by Record_ID, and publishes one small JSON file,
`markets.json`, as a GitHub Release asset. The site's build downloads it with one request; a missing file only
leaves the lines out there. README.md has the sources, the matching rules and the file format.

## Rules
- Node 22+, `.mjs`, built-ins only (`fetch`, `fs`, `crypto`). No npm packages, no Python (owner).
- Never commit downloads or outputs (`.cache/`, `out/`). Outputs go out only as release assets.
- Public data only, **no key**. The directory's search API needs one; this repo does not use it (the bulk file and
  `listinginfo` need none). If a key is ever needed: a GitHub secret only, read from the environment, never in a
  file.
- **Only high-confidence matches are published.** When in doubt, leave it out: a wrong market's hours on a store
  card is worse than no hours. Changing `RULES` in `match.mjs` means rerunning and reporting the counts
  (`matched`, `ambiguous` by reason) and a sample of new matches checked by eye.
- **Only listings the market filled in.** `webscriping = 1` listings (gathered by USDA from the web in March 2023)
  are never published: they hold no details, and the site says "filled in by the market".
- **No free text.** Notes, descriptions, contact names, phones and emails in a listing are never kept: only the
  structured season ranges, day and time lines, product boxes and EBT options.
- No dashes (em or en) in anything published (the site's rule; `check()` fails on them).
- A check failing publishes nothing: the last release stays live.
- Be polite to the portal: one request at a time, 1 s apart, backoff on errors; details cached per listing date.
- Every release carries every published file (readers use `releases/latest/download/<file>`).

## Files
| Path | What |
| --- | --- |
| `scripts/markets.mjs` | Download (bulk directory, SNAP farmers markets, `listinginfo` per matched listing), build `out/markets.json` |
| `scripts/lib/match.mjs` | Name tokens and score, distance, address parts, `grade`, `matchMarkets` (one to one, copies, rivals) |
| `scripts/lib/parse.mjs` | Seasons, day and time lines, foods, EBT way, from the portal's HTML fragments |
| `scripts/lib/build.mjs` | Directory and SNAP rows, `plan`, `assemble`, `check` |
| `scripts/lib/net.mjs` | Polite GET (pause, backoff, Retry-After, user agent) |
| `scripts/tests/*.test.mjs`, `scripts/test.mjs` | Unit tests (no network) |
| `.github/workflows/markets.yml` | Monthly + by hand; publishes only when the markets changed |

## Facts learned (2026-12-22)
- No key needed for the bulk file or `listinginfo`; the search API (`/api/farmersmarket/`) answers "apikey error"
  without one. The portal's firewall wants a user agent starting `Mozilla/5.0 (`.
- Bulk: 7,192 listings, 87 fields, no hours or products. 5,326 web-gathered (March 2023), 1,866 market-filled.
- SNAP list: 7,033 "Farmers and Markets" records (many are farms and home vendors; the site hides their address).
- First match: 1,204 high (669 of them web-gathered, left out), 444 ambiguous (335 weak, 102 two listings, 6 shared, 1 rival); 527 published (494 with days or foods). Listing dates of the published: 2020 99, 2021 148, 2022 51, 2023 80, 2024 17, 2025 96, 2026 36.
- `listinginfo` for a listing id that does not exist answers PHP warnings (not JSON): treated as a failure.
- catalog.data.gov's record (CC BY 4.0) still points at the old `search.ams.usda.gov` address; the portal is
  usdalocalfoodportal.com.
