import assert from 'node:assert/strict';
import test from 'node:test';
import { addrParts, grade, matchMarkets, meters, nameDays, nameScore, nameTokens } from '../lib/match.mjs';
import { cleanDay, cleanProducts, cleanSeason, cleanTime, dayOf, ebtWay, parseSeasonProducts } from '../lib/parse.mjs';
import { assemble, check, dirRow, plan } from '../lib/build.mjs';

test('name tokens drop generic words, program codes, permit numbers', () => {
  assert.deepEqual([...nameTokens('Terre Haute Farmers Market NAFMNP')], ['terre', 'haute']);
  assert.deepEqual([...nameTokens("Ludlow Farmers Market Inc 80-0385000")], ['ludlow']);
  assert.deepEqual([...nameTokens('BURLINGTON FARMERS MKT')], ['burlington']);
  assert.deepEqual([...nameTokens('14 & U Farmers Market')], ['14', 'u']);
  assert.deepEqual([...nameTokens('Farmers Market')], []);
});

test('name score: same market, other market, unknown', () => {
  assert.equal(nameScore('Salem Farmers Market', "Salem Farmers' Market"), 1);
  assert.equal(nameScore('Oroville Certified Farmers Market', 'Chico Farmers Market'), 0);
  assert.equal(nameScore('Farmers Market', 'Farmers Market'), null);
  assert.equal(nameScore('Grinnel Farmers Market', 'Grinnell Farmers Market'), 1, 'one typo in a long word');
  // different weekdays are different markets, whatever the rest says
  assert.equal(nameScore('Santa Monica Farmers Market - Sat', 'Santa Monica Sunday Farmers Market'), 0);
  assert.equal(nameDays('Santa Monica Farmers Market - Sat'), 'sat');
});

test('address parts and distance', () => {
  assert.deepEqual(addrParts('7350 Pine Creek Road, Colorado Springs, Colorado 80919'), { num: '7350', zip: '80919' });
  assert.deepEqual(addrParts('Main Street, Ovid, NY, USA'), { num: null, zip: null });
  assert.ok(Math.abs(meters(33.75, -84.39, 33.751, -84.39) - 111) < 2);
});

test('grade: close and named alike is high; far or unnamed needs more', () => {
  assert.equal(grade(40, 1, 'none'), 'high');
  assert.equal(grade(40, 0.5, 'none'), 'maybe');
  assert.equal(grade(40, 0.5, 'zip'), 'high');
  assert.equal(grade(40, null, 'full'), 'high');
  assert.equal(grade(40, null, 'zip'), 'maybe');
  assert.equal(grade(800, 1, 'zip'), 'high');
  assert.equal(grade(800, 1, 'none'), 'maybe');
  assert.equal(grade(1500, 0.5, 'zip'), null);
});

const S = (id, name, lat, lon, street = '', zip = '') => ({ id, name, lat, lon, street, zip });
const D = (id, name, lat, lon, extra = {}) => ({ id, name, lat, lon, address: '', ...extra });

test('match: one to one, copies of one listing, two markets sharing a listing', () => {
  const snap = [
    S(1, 'Salem Farmers Market', 42.5, -70.9),
    S(2, 'Oak Park Farmers Market', 41.88, -87.78),           // two directory copies of one market
    S(3, 'Santa Monica Farmers Market - Sat', 34.01, -118.49), // two SNAP markets, one listing
    S(4, 'Santa Monica Farmers Market - Wed', 34.0101, -118.49),
    S(5, 'Lonely Farmers Market', 30, -90),                    // nothing near
  ];
  const dir = [
    D('a', "Salem Farmers' Market", 42.5003, -70.9),
    D('b1', 'Oak Park Farmers Market', 41.8801, -87.78, { webscraped: true, updated: '2023-03-27' }),
    D('b2', "Oak Park Farmers' Market", 41.8802, -87.78, { webscraped: false, updated: '2021-05-01' }),
    D('c', "Santa Monica Farmers' Market", 34.0102, -118.49),
  ];
  const r = matchMarkets(snap, dir);
  assert.equal(r.matches.get(1).dir.id, 'a');
  assert.equal(r.matches.get(2).dir.id, 'b2', 'the market-filled copy wins');
  assert.ok(!r.matches.has(3) && !r.matches.has(4), 'shared by two markets: ambiguous');
  assert.equal(r.ambiguous.filter((a) => a.why === 'shared listing').length, 2);
  assert.ok(!r.matches.has(5));
});

test('match: two different listings close by is ambiguous', () => {
  const r = matchMarkets([S(1, 'Hot Springs Farmers Market', 34.5, -93.05)], [
    D('x', 'Hot Springs County Farmers Market', 34.5003, -93.05),
    D('y', 'Hot Springs Historic Downtown Farmers Market', 34.5004, -93.05),
  ]);
  assert.equal(r.matches.size, 0);
  assert.equal(r.ambiguous[0].why, 'two listings');
});

test('times, days and seasons are cleaned without dashes', () => {
  assert.equal(cleanTime('09:00 AM'), '9 AM');
  assert.equal(cleanTime('01:30 PM'), '1:30 PM');
  assert.equal(cleanTime('12:00 PM'), 'noon');
  assert.equal(cleanTime('25:00 PM'), null);
  assert.equal(cleanDay('Saturday: 09:00 AM - 01:00 PM'), 'Saturday 9 AM to 1 PM');
  assert.equal(cleanDay('Monday: - 05:00 PM'), 'Monday');
  assert.equal(cleanDay('Someday: 9'), null);
  assert.deepEqual(cleanSeason('June to October'), { text: 'June to October' });
  assert.deepEqual(cleanSeason('Year-round'), { text: 'Year round' });
  assert.deepEqual(cleanSeason('05/01/2025 to 10/31/2025'), { text: 'May 1 to Oct 31, 2025', until: '2025-10-31' });
  assert.deepEqual(cleanSeason('11/01/2025 to 04/30/2026'), { text: 'Nov 1, 2025 to Apr 30, 2026', until: '2026-04-30' });
  assert.equal(cleanSeason('We open mid May, call Bob at 555 0100'), null, 'free text is never kept');
});

test('products: foods only, in a fixed order', () => {
  assert.deepEqual(cleanProducts(['Honey', 'Crafts/woodworking items', 'Fresh vegetables', 'Wine, spirits, beer, hard cider',
    'Fresh fruits', 'Soap/body care products', 'Red/other non-poultry meat and products', 'Dairy products.']),
  ['fruit', 'vegetables', 'honey', 'dairy', 'meat']);
});

const HTML = "<div class='mylisting_title'>Season(s)</div><div><div class='mytext'>June to October</div>" +
  "<div class='mytext'>Call Ruthie at 719 555 0100</div><div class='mybox'><ul class=\"myul\"><li>Saturday: 09:00 AM - 01:00 PM</li>" +
  "<li>Wednesday: 03:00 PM - 06:30 PM</li></ul></div><div class='mybox'><span class=\"mylisting_title\">Available Products</span>" +
  "<ul class=\"myul\"><li>Fresh fruits</li><li>Eggs</li><li>Cut flowers</li></ul></div><div class='mybox'>" +
  "<span class=\"mylisting_title\">Number of Vendors</span><ul class=\"myul\"><li>23</li></ul></div></div>";

test('parse a listinginfo block', () => {
  assert.deepEqual(parseSeasonProducts(HTML), {
    seasons: [{ text: 'June to October', days: ['Saturday 9 AM to 1 PM', 'Wednesday 3 PM to 6:30 PM'] }],
    products: ['fruit', 'eggs'],
  });
  assert.deepEqual(parseSeasonProducts(null), { seasons: [], products: [] });
});

test('EBT way from the directory fields', () => {
  assert.equal(ebtWay('SNAP;Accept EBT at a central location;;', 'Accept EBT at a central location;'), 'booth');
  assert.equal(ebtWay(null, 'Some/all market vendors will accept EBT through individual POS;'), 'vendors');
  assert.equal(ebtWay('SNAP;Accept EBT at a central location;Some/all market vendors will accept EBT through individual POS;;', ''), 'both');
  assert.equal(ebtWay('SNAP; Market Bucks; ', null), 'yes');
  assert.equal(ebtWay('WIC;Senior Farmers Market Nutrition Program;', null), null);
  assert.equal(dayOf('2025-08-12 10:00:00'), '2025-08-12');
  assert.equal(dayOf(null), null);
});

test('assemble and check: only market-filled listings with details, keyed by Record_ID', () => {
  const dirRaw = [
    { listing_id: '300002', listing_name: 'Salem Farmers Market', location_address: '32 Derby Square, Salem, Massachusetts 01970',
      location_x: '-70.9', location_y: '42.5', update_time: '2021-06-01 10:00:00', webscriping: null, FNAP: 'SNAP;Accept EBT at a central location;;', SNAP_option: null },
    { listing_id: '311197', listing_name: 'Lowell Farmers Market', location_address: '', location_x: '-71.3', location_y: '42.6',
      update_time: '2023-03-27 09:00:00', webscriping: '1', FNAP: null, SNAP_option: null },
  ];
  assert.equal(dirRow(dirRaw[1]).webscraped, true);
  const snapRaw = [
    { Record_ID: 101, Store_Name: 'Salem Farmers Market', Store_Street_Address: '32 Derby Sq', Zip_Code: '01970', Latitude: 42.5002, Longitude: -70.9, State: 'MA' },
    { Record_ID: 102, Store_Name: 'Lowell Farmers Market', Store_Street_Address: '', Zip_Code: '', Latitude: 42.6, Longitude: -71.3, State: 'MA' },
  ];
  const p = plan(dirRaw, snapRaw);
  assert.deepEqual([...p.need], ['300002'], 'web-gathered listings are never fetched');
  const out = assemble(p, new Map([['300002', { seasonproducts: HTML }]]), { today: '2026-12-22', source: {} });
  assert.deepEqual(Object.keys(out.markets), ['101']);
  const e = out.markets['101'];
  assert.equal(e.updated, '2021-06-01');
  assert.equal(e.ebt, 'booth');
  assert.deepEqual(e.foods, ['fruit', 'eggs']);
  assert.match(e.url, /lid=300002&directory_type=farmersmarket$/);
  assert.equal(out.counts.matchedWebGathered, 1);
  assert.match(check(out), /directory listings/, 'too small to publish');
});
