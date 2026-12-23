// Builds out/markets.json: USDA farmers market directory details (seasons, market days and hours, foods sold, how
// EBT is taken, listing date) for the SNAP retailers of type "Farmers and Markets", keyed by SNAP Record_ID.
//   node scripts/markets.mjs                     download everything, build
//   node scripts/markets.mjs --offline           rebuild from .cache/ only (no network)
// Public sources, no key. Built-ins only (Node 22+). Fails, and writes nothing, when a check does not pass.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get } from './lib/net.mjs';
import { assemble, check, plan } from './lib/build.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'out');
const args = process.argv.slice(2);
const OFFLINE = args.includes('--offline');
const TODAY = new Date().toISOString().slice(0, 10);
const log = (...a) => console.log(...a);

const PORTAL = 'https://www.usdalocalfoodportal.com';
const BULK = `${PORTAL}/api/download_by_directory/?directory=farmersmarket`;
const INFO = (id) => `${PORTAL}/api/listinginfo/?lid=${encodeURIComponent(id)}&directory_type=farmersmarket`;
const ARCGIS = 'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0/query';
const FIELDS = 'Record_ID,Store_Name,Store_Street_Address,City,State,Zip_Code,Latitude,Longitude,Store_Type';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** The whole directory, one request (about 19 MB of JSON). */
async function directory() {
  const f = path.join(CACHE, 'farmersmarket.json');
  if (OFFLINE) return { rows: readJson(f), sha256: sha(fs.readFileSync(f)) };
  log('directory: downloading the farmers market directory');
  const buf = await get(BULK, { log, timeout: 300000 });
  const rows = JSON.parse(buf.toString('utf8'));
  if (!Array.isArray(rows)) throw new Error('directory: not a list');
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(f, buf);
  return { rows, sha256: sha(buf) };
}

/** Every SNAP retailer of type "Farmers and Markets" (about 7,000 rows, 8 calls of 1,000). */
async function snapMarkets() {
  const f = path.join(CACHE, 'snap-farmers-markets.json');
  if (OFFLINE) return readJson(f);
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ where: "Store_Type='Farmers and Markets'", outFields: FIELDS, orderByFields: 'ObjectId',
      resultOffset: String(offset), resultRecordCount: '1000', returnGeometry: 'false', f: 'json' });
    const j = JSON.parse((await get(`${ARCGIS}?${q}`, { log })).toString('utf8'));
    if (j.error) throw new Error(`ArcGIS: ${JSON.stringify(j.error)}`);
    rows.push(...j.features.map((x) => x.attributes));
    if (!j.exceededTransferLimit) break;
  }
  log(`snap: ${rows.length} farmers markets in USDA's SNAP retailer list`);
  writeJson(f, rows);
  return rows;
}

/** listinginfo per listing (about 500 calls, 1 s apart), cached by listing and update date (.cache/listings, kept
 * between workflow runs by actions/cache), so a monthly run only asks for listings whose date moved. */
async function details(p) {
  const dir = path.join(CACHE, 'listings');
  fs.mkdirSync(dir, { recursive: true });
  const byId = new Map(p.dir.map((d) => [d.id, d]));
  const out = new Map();
  let fetched = 0, cached = 0, failed = 0;
  for (const id of [...p.need].sort()) {
    const upd = byId.get(id)?.updated || 'none';
    const f = path.join(dir, `${id}@${upd}.json`);
    if (fs.existsSync(f)) { out.set(id, readJson(f)); cached++; continue; }
    if (OFFLINE) continue;
    try {
      const j = JSON.parse((await get(INFO(id), { log, tries: 4 })).toString('utf8'));
      if (String(j?.listing_id) !== id) throw new Error('other listing');
      const keep = { listing_id: j.listing_id, update_time: j.update_time, seasonproducts: j.seasonproducts ?? null };
      writeJson(f, keep);
      out.set(id, keep);
      if (++fetched % 100 === 0) log(`  details: ${fetched} fetched`);
    } catch (e) {
      failed++;
      log(`  details ${id}: ${e.message}`);
    }
  }
  log(`details: ${out.size} listings (${fetched} fetched, ${cached} cached, ${failed} failed)`);
  if (failed > Math.max(20, p.need.size * 0.1)) throw new Error(`details: ${failed} of ${p.need.size} failed`);
  return out;
}

const [{ rows, sha256 }, snapRaw] = await Promise.all([directory(), snapMarkets()]);
const p = plan(rows, snapRaw);
log(`match: ${JSON.stringify(p.stats)}`);
const info = await details(p);
const out = assemble(p, info, {
  today: TODAY,
  source: {
    name: 'USDA Agricultural Marketing Service, Local Food Directories: National Farmers Market Directory',
    page: 'https://www.usdalocalfoodportal.com/fe/datasharing/',
    catalog: 'https://catalog.data.gov/dataset/national-farmers-market-directory',
    license: 'CC BY 4.0 (catalog.data.gov); listings are filled in by the markets themselves',
    directorySha256: sha256,
    snap: 'USDA FNS SNAP Retailer Locator (ArcGIS snap_retailer_location_data)',
  },
});
const bad = check(out);
if (bad) { console.error(`check failed: ${bad}. Nothing written.`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'markets.json'), JSON.stringify(out));
log(`out/markets.json: ${out.counts.published} markets, ${(fs.statSync(path.join(OUT, 'markets.json')).size / 1024).toFixed(0)} KB`);
log(JSON.stringify(out.counts));
