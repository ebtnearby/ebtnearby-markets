# ebtnearby-markets

Farmers market details for [EBTNearby](https://github.com/ebtnearby/ebtnearby): the season, market days and hours,
the foods sold and how EBT is taken, from the **USDA AMS farmers market directory**, matched to the SNAP retailers
of type "Farmers and Markets" in USDA's SNAP retailer list. One small file, published as a release asset, so the
site's build reads it with one request and the site repo stays small.

## Sources (checked 2026-12-22)

| What | Where | Key |
| --- | --- | --- |
| Directory, whole file (7,192 listings, about 19 MB JSON) | `https://www.usdalocalfoodportal.com/api/download_by_directory/?directory=farmersmarket` (the "Download Selected Directory Data" button on the [Data Sharing page](https://www.usdalocalfoodportal.com/fe/datasharing/)) | none |
| One listing's seasons, hours and products (HTML fragments in JSON) | `https://www.usdalocalfoodportal.com/api/listinginfo/?lid=<id>&directory_type=farmersmarket` (what the portal's own listing page reads) | none |
| Directory search API | `https://www.usdalocalfoodportal.com/api/farmersmarket/?apikey=...&state=..` (by state, ZIP, city or point; radius up to 100 miles) | **yes**, applied for from USDA; not used |
| SNAP farmers markets (about 7,000) | USDA FNS SNAP retailer ArcGIS layer `snap_retailer_location_data`, `where=Store_Type='Farmers and Markets'` | none |

- **Licence:** catalog.data.gov lists the National Farmers Market Directory (publisher: Agricultural Marketing
  Service, USDA) as public, **CC BY 4.0**. Credit: "USDA AMS Local Food Directories". The portal's Terms of Service
  cover what users submit (listing owners grant USDA a licence) and set no limit on reading or reusing the data.
  No rate limit is published; this repo makes one request at a time, 1 s apart, with backoff.
- **The portal's firewall** answers 403 to user agents that do not start with `Mozilla/5.0 (` (curl's and Node's
  defaults included). The script sends `Mozilla/5.0 (compatible; EBTNearby-markets/1.0; +https://ebtnearby.com)`.
- **Bulk file fields** (87): `listing_id`, `update_time`, `listing_name`, `location_address` (one string),
  `location_x`/`location_y` (lon/lat), site and indoor fields, production methods, sales channels,
  `acceptedpayment*`, `FNAP*` (food assistance: WIC, SFMNP, SNAP), `SNAP_option*` (central booth, individual
  vendors), `webscriping`. **No hours, season or products**: those are only in `listinginfo`.
- **`webscriping = 1`:** 5,326 of 7,192 listings (74%) were gathered from the web by USDA on March 20 to 27, 2023,
  and are unclaimed ("Claim This Listing"). They have a name and a point and nothing else (no hours, products or
  payments). Their date is the gathering date, not an update by the market, so they are **never published**.
- **Self-reported:** every other listing is filled in by the market. Dates (2026-12-22): 2019 to 2026, most from
  2020 and 2021. EBTNearby shows the month and marks listings over 2 years old.

## Matching (`scripts/lib/match.mjs`)

For each SNAP record, directory listings within 2 km are scored:

- **Name:** Dice overlap of the distinctive words (generic words such as farmers, market, certified, inc, and
  program codes and permit numbers are dropped; abbreviations expanded; one typo allowed in words of 5+ letters).
  Names naming different weekdays ("Sat" against "Sunday") score 0.
- **Address:** house number and ZIP (`full`), ZIP only (`zip`) or neither.
- **High:** within 150 m and a name score of 2/3 or more; within 150 m, 1/2 or more and the same ZIP; within
  150 m, no distinctive words on either side ("Farmers Market") and the same house number and ZIP; or within
  1 km, 0.8 or more and the same ZIP.
- **Ambiguous (never published):** no high pair (`weak`); two different listings both high (`two listings`,
  unless they are copies of one market: same name, same days, 150 m apart, then the market-filled, newest copy
  wins); another listing within 150 m named nearly as well (`rival listing`); one listing claimed by two SNAP
  records with different names (`shared listing`, e.g. one "Santa Monica Farmers' Market" listing for the
  Wednesday and Saturday markets).

## markets.json

**Download:** `https://github.com/ebtnearby/ebtnearby-markets/releases/latest/download/markets.json` (about 220 KB).

```json
{
  "generated": "2026-12-22",
  "source": { "name": "...", "page": "...", "catalog": "...", "license": "CC BY 4.0 ...", "directorySha256": "..." },
  "counts": { "directoryListings": 7192, "directoryWebGathered": 5326, "snapFarmersMarkets": 7033, "matched": 1204,
              "matchedWebGathered": 669, "ambiguous": 444, "published": 527, "updatedByYear": { "2020": 98 } },
  "markets": {
    "366890": {
      "listing": "301318",
      "url": "https://www.usdalocalfoodportal.com/fe/flisting/?lid=301318&directory_type=farmersmarket",
      "updated": "2020-08-27",
      "seasons": [{ "when": "Year round", "days": ["Tuesday 10 AM to 2 PM", "Saturday 8 AM to 2 PM"] }],
      "foods": ["fruit", "vegetables", "eggs", "honey"],
      "ebt": "booth",
      "match": { "meters": 35, "name": 1, "address": "full" }
    }
  }
}
```

- Keys of `markets` are SNAP `Record_ID`s. Only high-confidence matches of market-filled listings with a date.
- `seasons[].when`: "June to October", "Year round", or a dated range "May 1 to Oct 31, 2025" (then `until`
  is its last day); `null` when the listing gives days only. `days`: "Saturday 9 AM to 1 PM" (or the day alone).
  Free text in a listing (notes, descriptions, contact names) is never kept.
- `foods`: foods only, from the listing's product boxes, in a fixed order (crafts, soap, flowers, plants, pet
  food and alcohol are left out). Not a statement about what SNAP pays for.
- `ebt`: `booth` (EBT at a central location), `vendors` (some vendors take EBT through their own card readers),
  `both`, `yes` (SNAP listed, no detail); missing when the listing names no SNAP.

## Run

    node scripts/markets.mjs             # download (about 19 MB + 8 calls + one call per new listing date) and build
    node scripts/markets.mjs --offline   # rebuild from .cache/ only
    node scripts/test.mjs

Node 22+, built-ins only. Fails and writes nothing if a check fails (5,000+ listings, 3,000+ SNAP markets, 200+
published, every entry with a date, no dashes). `.cache/listings/<id>@<date>.json` keeps each listing's details,
so a run asks only for listings whose date moved (first run about 500 calls, about 10 minutes).

## Publish

`.github/workflows/markets.yml` runs by hand and on the 3rd of every month. It publishes a release
`markets-YYYYMMDD-<run>` marked **Latest** only when `markets` changed (`-f force=true` to publish anyway), and
keeps the newest 6. The listing cache is kept between runs with `actions/cache`.

    gh workflow run markets.yml -R ebtnearby/ebtnearby-markets
