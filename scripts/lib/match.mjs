// Match USDA farmers market directory listings to SNAP retailer records (Record_ID).
// A match needs the two points close together AND the names to agree on their distinctive words; the street
// number + ZIP is the tie-breaker. Anything unclear is "ambiguous" and never published. Pure, no I/O.

// Words that every market name shares: they say nothing about which market it is.
const GENERIC = new Set(('a an and at of on in the de la el los las inc llc co corp company association assn asn ' +
  'farmer farmers farm farms market markets mkt marketplace fm cfm certified community open air outdoor ' +
  'snap ebt ffab fmnp sfmnp nafmnp wic program project weekly night evening morning summer winter seasonal year round ' +
  'local fresh produce food foods').split(' '));

// Weekdays in a name ("Santa Monica Farmers Market - Sat"): two names that name different days are two markets.
const DAYS = { monday: 'mon', mon: 'mon', tuesday: 'tue', tue: 'tue', tues: 'tue', wednesday: 'wed', wed: 'wed',
  thursday: 'thu', thu: 'thu', thur: 'thu', thurs: 'thu', friday: 'fri', fri: 'fri', saturday: 'sat', sat: 'sat',
  sunday: 'sun', sun: 'sun' };

const ABBR = { mkt: 'market', mkts: 'markets', frmr: 'farmer', frmrs: 'farmers', fmrs: 'farmers', mrkt: 'market', st: 'saint', ste: 'sainte', mt: 'mount', ft: 'fort', n: 'north', s: 'south',
  e: 'east', w: 'west', ctr: 'center', centre: 'center', twp: 'township', hts: 'heights', pk: 'park' };

export const fold = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/['\u2019`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Distinctive words of a market name (generic words dropped, plurals folded, abbreviations expanded). */
export function nameTokens(name) {
  const out = new Set();
  // permit and tax numbers ("38-024", "80-0385000", "CFM 0259") are not part of the name
  const words = fold(String(name ?? '').replace(/\b\d+(?:-\d+)+\b/g, ' ')).split(' ').filter((t) => !/^\d{3,}$/.test(t));
  for (let t of words) {
    if (!t) continue;
    t = ABBR[t] || t;
    if (GENERIC.has(t) || DAYS[t]) continue;
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
    out.add(t);
  }
  return out;
}

function near(a, b) {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  // one edit apart (typo in a long word)
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Weekdays a name mentions, as a sorted key ('' when none). */
export function nameDays(name) {
  return [...new Set(fold(name).split(' ').map((t) => DAYS[t]).filter(Boolean))].sort().join(',');
}

/** 0..1: Dice overlap of distinctive words. null when either name has none (the name cannot tell). */
export function nameScore(a, b) {
  const da = nameDays(a), db = nameDays(b);
  if (da && db && da !== db) return 0;
  const A = [...nameTokens(a)], B = [...nameTokens(b)];
  if (!A.length || !B.length) return null;
  let hit = 0;
  const used = new Set();
  for (const x of A) {
    const k = B.findIndex((y, i) => !used.has(i) && near(x, y));
    if (k >= 0) { used.add(k); hit++; }
  }
  return (2 * hit) / (A.length + B.length);
}

export function meters(lat1, lon1, lat2, lon2) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** House number and ZIP of a directory address ("7350 Pine Creek Road, Colorado Springs, Colorado 80919"). */
export function addrParts(addr) {
  const s = String(addr ?? '').trim();
  const num = s.match(/^(\d+)[a-z]?\b/i)?.[1] || null;
  const zip = s.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] || null;
  return { num, zip };
}

export const RULES = {
  NEAR_M: 150,       // "same place"
  FAR_M: 1000,       // geocoders disagree: allowed only with a strong name and the same ZIP
  NAME_NEAR: 0.5,    // within NEAR_M, with the same ZIP
  NAME_SURE: 0.66,   // within NEAR_M on the name alone (two words of three)
  RIVAL: 0.25,       // another listing close by and named nearly as well blocks the match
  NAME_FAR: 0.8,     // within FAR_M
  LOOK_M: 2000,      // candidates considered at all
};

const sameName = (a, b) => nameDays(a) === nameDays(b) && (nameScore(a, b) ?? (fold(a) === fold(b) ? 1 : 0)) >= RULES.NAME_FAR;
const sameMarket = (a, b) => sameName(a.name, b.name) && meters(a.lat, a.lon, b.lat, b.lon) <= RULES.NEAR_M;
/** Sort helper: the market-filled listing first, then the newest update. */
const newer = (a, b) => (!a.webscraped - !b.webscraped) || String(a.updated ?? '').localeCompare(String(b.updated ?? ''));

/** How sure one pair is: 'high', 'maybe' or null. */
export function grade(d, s, addr) {
  const { NEAR_M, FAR_M, NAME_NEAR, NAME_SURE, NAME_FAR } = RULES;
  if (d <= NEAR_M && s != null && s >= NAME_SURE) return 'high';
  if (d <= NEAR_M && s != null && s >= NAME_NEAR && addr !== 'none') return 'high';
  if (d <= NEAR_M && s == null && addr === 'full') return 'high'; // "Farmers Market" vs "Farmers Market" at one address
  if (d <= FAR_M && s != null && s >= NAME_FAR && addr !== 'none') return 'high';
  if (d <= NEAR_M && (s == null || s > 0)) return 'maybe';
  if (d <= FAR_M && s != null && s >= NAME_NEAR) return 'maybe';
  if (d <= RULES.LOOK_M && s != null && s >= NAME_FAR) return 'maybe';
  return null;
}

/**
 * snap: [{ id, name, street, zip, lat, lon }]; dir: [{ id, name, address, lat, lon, webscraped?, updated? }]
 * Returns { matches: Map(snapId -> { dir, d, s }), ambiguous: [...], stats }.
 * A SNAP record with two different "high" listings, or a listing that two different SNAP markets claim, is ambiguous.
 */
export function matchMarkets(snap, dir) {
  // grid index of directory points (about 2 km cells)
  const cell = (lat, lon) => `${Math.floor(lat * 50)}|${Math.floor(lon * 50)}`;
  const grid = new Map();
  for (const m of dir) {
    if (!Number.isFinite(m.lat) || !Number.isFinite(m.lon)) continue;
    const k = cell(m.lat, m.lon);
    (grid.get(k) || grid.set(k, []).get(k)).push(m);
    m._a = addrParts(m.address);
  }
  const pairs = new Map(); // snapId -> sorted candidate list
  for (const s of snap) {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    const cy = Math.floor(s.lat * 50), cx = Math.floor(s.lon * 50);
    const cands = [];
    const num = String(s.street ?? '').match(/^(\d+)/)?.[1] || null;
    const zip = String(s.zip ?? '').slice(0, 5) || null;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      for (const m of grid.get(`${cy + y}|${cx + x}`) || []) {
        const d = meters(s.lat, s.lon, m.lat, m.lon);
        if (d > RULES.LOOK_M) continue;
        const sc = nameScore(s.name, m.name);
        const zipEq = zip && m._a.zip === zip;
        const addr = zipEq && num && m._a.num === num ? 'full' : zipEq ? 'zip' : 'none';
        const g = grade(d, sc, addr);
        if (g) cands.push({ dir: m, d: Math.round(d), s: sc, addr, g });
      }
    }
    const rank = (c) => (c.g === 'high' ? 2 : 0) + (c.s ?? 0.4) + (c.addr === 'full' ? 0.3 : 0) - c.d / 5000;
    cands.sort((a, b) => rank(b) - rank(a));
    if (cands.length) pairs.set(s.id, { snap: s, cands });
  }
  // Pick each SNAP record's listing. Several "high" listings are fine only when they are copies of one market
  // (the directory has some twice): same place, same name, same days; the market-filled, newest copy wins.
  const chosen = new Map(), ambiguous = [];
  for (const [id, p] of pairs) {
    const highs = p.cands.filter((c) => c.g === 'high');
    if (!highs.length) { ambiguous.push({ snap: p.snap, why: 'weak', cands: p.cands.slice(0, 3) }); continue; }
    const same = highs.every((c) => c === highs[0] || sameMarket(c.dir, highs[0].dir));
    const rival = p.cands.find((c) => c.g !== 'high' && c.d <= RULES.NEAR_M && c.s != null && c.s >= RULES.NAME_NEAR
      && c.s >= (highs[0].s ?? 1) - RULES.RIVAL && !sameMarket(c.dir, highs[0].dir));
    if (rival) { ambiguous.push({ snap: p.snap, why: 'rival listing', cands: [highs[0], rival] }); continue; }
    if (!same) { ambiguous.push({ snap: p.snap, why: 'two listings', cands: highs.slice(0, 3) }); continue; }
    const best = highs.slice().sort((a, b) => newer(b.dir, a.dir))[0];
    chosen.set(id, { ...best, copies: highs.length });
  }
  // One listing for several SNAP records: only when those records are one market listed twice by USDA.
  const claims = new Map();
  for (const [id, c] of chosen) (claims.get(c.dir.id) || claims.set(c.dir.id, []).get(c.dir.id)).push(id);
  const byId = new Map(snap.map((x) => [x.id, x]));
  const matches = new Map();
  for (const [id, c] of chosen) {
    const ids = claims.get(c.dir.id);
    if (ids.length > 1 && !ids.every((o) => o === id || sameName(byId.get(o).name, byId.get(id).name))) {
      ambiguous.push({ snap: byId.get(id), why: 'shared listing', cands: [c] });
      continue;
    }
    matches.set(id, { dir: c.dir, d: c.d, s: c.s, addr: c.addr, copies: c.copies, shared: ids.length });
  }
  return { matches, ambiguous, stats: { snap: snap.length, dir: dir.length, withCandidate: pairs.size, high: matches.size, ambiguous: ambiguous.length } };
}
