// From the directory rows, the SNAP farmers market rows and each matched listing's details to the published
// object (README has the format). Pure, no I/O.
import { matchMarkets } from './match.mjs';
import { dayOf, ebtWay, parseSeasonProducts } from './parse.mjs';

export const LISTING_URL = (id) => `https://www.usdalocalfoodportal.com/fe/flisting/?lid=${encodeURIComponent(id)}&directory_type=farmersmarket`;

/** Bulk directory row -> the fields the matcher and the output use. */
export function dirRow(x) {
  return {
    id: String(x.listing_id),
    name: x.listing_name || '',
    address: x.location_address || '',
    lat: Number(x.location_y),
    lon: Number(x.location_x),
    updated: dayOf(x.update_time),
    webscraped: String(x.webscriping) === '1',
    ebt: ebtWay(x.FNAP, x.SNAP_option),
  };
}

/** ArcGIS feed row -> matcher row. */
export const snapRow = (r) => ({ id: r.Record_ID, name: r.Store_Name || '', street: r.Store_Street_Address || '',
  zip: r.Zip_Code || '', lat: Number(r.Latitude), lon: Number(r.Longitude), state: r.State });

/** Match, then the listings whose details need a `listinginfo` call (filled in by the market, not web-gathered). */
export function plan(dirRaw, snapRaw) {
  const dir = dirRaw.map(dirRow).filter((d) => d.id && d.name);
  const snap = snapRaw.map(snapRow);
  const m = matchMarkets(snap, dir);
  const need = new Set();
  for (const v of m.matches.values()) if (!v.dir.webscraped) need.add(v.dir.id);
  return { ...m, dir, snap, need };
}

/**
 * details: Map(listingId -> listinginfo JSON). Entries without anything to show are left out.
 * Returns the published object.
 */
export function assemble(p, details, { today, source }) {
  const markets = {};
  const counts = { webscraped: 0, noDetails: 0, empty: 0 };
  const years = {};
  for (const [snapId, v] of [...p.matches].sort((a, b) => a[0] - b[0])) {
    const d = v.dir;
    if (d.webscraped) { counts.webscraped++; continue; }
    const info = details.get(d.id);
    if (!info || !d.updated) { counts.noDetails++; continue; }
    const { seasons, products } = parseSeasonProducts(info.seasonproducts);
    if (!seasons.length && !products.length && !d.ebt) { counts.empty++; continue; }
    const e = { listing: d.id, url: LISTING_URL(d.id), updated: d.updated };
    if (seasons.length) e.seasons = seasons.map((s) => ({ when: s.text, days: s.days, ...(s.until ? { until: s.until } : {}) }));
    if (products.length) e.foods = products;
    if (d.ebt) e.ebt = d.ebt;
    e.match = { meters: v.d, name: v.s == null ? null : Math.round(v.s * 100) / 100, address: v.addr };
    markets[snapId] = e;
    const y = (d.updated || 'unknown').slice(0, 4);
    years[y] = (years[y] || 0) + 1;
  }
  const amb = {};
  for (const a of p.ambiguous) amb[a.why] = (amb[a.why] || 0) + 1;
  return {
    generated: today,
    source,
    counts: {
      directoryListings: p.dir.length,
      directoryWebGathered: p.dir.filter((d) => d.webscraped).length,
      snapFarmersMarkets: p.snap.length,
      matched: p.matches.size,
      matchedWebGathered: counts.webscraped,
      ambiguous: p.ambiguous.length,
      ambiguousByReason: amb,
      published: Object.keys(markets).length,
      leftOutNoDetails: counts.noDetails + counts.empty,
      updatedByYear: Object.fromEntries(Object.entries(years).sort()),
    },
    markets,
  };
}

/** Fails (returns a reason) when the result looks wrong; the last release then stays live. */
export function check(out) {
  const c = out.counts;
  if (c.directoryListings < 5000) return `only ${c.directoryListings} directory listings`;
  if (c.snapFarmersMarkets < 3000) return `only ${c.snapFarmersMarkets} SNAP farmers markets`;
  if (c.published < 200) return `only ${c.published} markets published`;
  for (const [id, e] of Object.entries(out.markets)) {
    if (!/^\d+$/.test(id) || !e.listing || !/^\d{4}-\d{2}-\d{2}$/.test(e.updated || '')) return `bad entry ${id}`;
    const text = JSON.stringify(e);
    if (/[\u2013\u2014]/.test(text)) return `dash in entry ${id}`;
  }
  return null;
}
