// Turn one directory listing into the few facts EBTNearby shows: seasons with market days and hours, the foods
// sold, and how the market takes EBT. The portal answers HTML fragments (`listinginfo`); free text in them
// (notes, descriptions) is never kept: it is unchecked and can hold names, phone numbers or old news. Pure.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const MON = MONTHS.map((m) => m.slice(0, 3));
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const decode = (s) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\\"/g, '"').replace(/\s+/g, ' ').trim();

/** "09:00 AM" -> "9 AM", "01:30 PM" -> "1:30 PM", "12:00 PM" -> "noon". null when not a time. */
export function cleanTime(t) {
  const m = String(t ?? '').trim().match(/^(\d{1,2}):(\d{2})\s*([AP])\.?M\.?$/i);
  if (!m) return null;
  const h = +m[1], min = +m[2];
  if (h < 1 || h > 12 || min > 59) return null;
  const ap = m[3].toUpperCase() + 'M';
  if (h === 12 && min === 0) return ap === 'PM' ? 'noon' : 'midnight';
  return `${h}${min ? `:${m[2]}` : ''} ${ap}`;
}

/** "Saturday: 09:00 AM - 01:00 PM" -> "Saturday 9 AM to 1 PM". A day without both times -> the day alone. */
export function cleanDay(s) {
  const m = String(s ?? '').trim().match(/^([A-Za-z]+)\s*:\s*(.*)$/);
  if (!m) return null;
  const day = DAYS.find((d) => d.toLowerCase() === m[1].toLowerCase());
  if (!day) return null;
  const [a, b] = m[2].split(/\s+-\s+|\s*-\s*(?=\d)/);
  const from = cleanTime(a), to = cleanTime(b);
  return from && to ? `${day} ${from} to ${to}` : day;
}

/**
 * "June to October" -> { text: 'June to October' }; "Year-round" -> { text: 'Year round' };
 * "05/01/2025 to 10/31/2025" -> { text: 'May 1 to Oct 31, 2025', until: '2025-10-31' }. null for anything else.
 */
export function cleanSeason(s) {
  const t = String(s ?? '').trim();
  if (/^year[\s-]?round$/i.test(t)) return { text: 'Year round' };
  const mm = t.match(new RegExp(`^(${MONTHS.join('|')})\\s+to\\s+(${MONTHS.join('|')})$`, 'i'));
  if (mm) {
    const cap = (x) => MONTHS.find((m) => m.toLowerCase() === x.toLowerCase());
    return { text: `${cap(mm[1])} to ${cap(mm[2])}` };
  }
  const dd = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+to\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dd) {
    const [, m1, d1, y1, m2, d2, y2] = dd.map(Number);
    if (m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) return null;
    const a = `${MON[m1 - 1]} ${d1}`, b = `${MON[m2 - 1]} ${d2}`;
    const text = y1 === y2 ? `${a} to ${b}, ${y2}` : `${a}, ${y1} to ${b}, ${y2}`;
    return { text, until: `${y2}-${String(m2).padStart(2, '0')}-${String(d2).padStart(2, '0')}` };
  }
  return null;
}

// The directory's product boxes -> short plain words. Only foods are kept: the list answers "what can I buy
// here with my card", so crafts, soap, flowers, plants and alcohol are left out (never a SNAP claim per item).
const PRODUCTS = [
  [/^fresh fruits?/i, 'fruit'],
  [/^fresh vegetables?/i, 'vegetables'],
  [/^eggs/i, 'eggs'],
  [/^baked goods/i, 'baked goods'],
  [/^honey/i, 'honey'],
  [/^dairy/i, 'dairy'],
  [/^cheese/i, 'cheese'],
  [/^red\/other non-poultry meat|^meat/i, 'meat'],
  [/^poultry/i, 'poultry'],
  [/^fish|seafood/i, 'seafood'],
  [/^fresh\/dried herbs|^herbs/i, 'herbs'],
  [/^canned or preserved|^jams/i, 'jams and canned goods'],
  [/^maple syrup/i, 'maple syrup'],
  [/^nuts/i, 'nuts'],
  [/^mushrooms/i, 'mushrooms'],
  [/^grains|^flour/i, 'grains'],
  [/^dry beans/i, 'dry beans'],
  [/^juices/i, 'juice and cider'],
  [/^coffee\/tea/i, 'coffee and tea'],
  [/^tofu|^non-animal protein/i, 'tofu'],
  [/^prepared foods/i, 'prepared foods'],
];
export const PRODUCT_ORDER = PRODUCTS.map(([, w]) => w);

export function cleanProducts(items) {
  const out = new Set();
  for (const it of items) for (const [re, w] of PRODUCTS) if (re.test(String(it).trim())) { out.add(w); break; }
  return PRODUCT_ORDER.filter((w) => out.has(w));
}

/** Read the seasons and products block of a `listinginfo` answer. */
export function parseSeasonProducts(html) {
  const seasons = [], products = [];
  let section = null, cur = null;
  const re = /<(div|span) class=['"](mylisting_title|mytext)['"][^>]*>([\s\S]*?)<\/\1>|<li>([\s\S]*?)<\/li>/g;
  for (const m of String(html ?? '').matchAll(re)) {
    if (m[2] === 'mylisting_title') {
      const t = decode(m[3]);
      section = /^season/i.test(t) ? 'season' : /^available products/i.test(t) ? 'products' : /vendors/i.test(t) ? 'other' : section;
      continue;
    }
    const text = decode(m[2] ? m[3] : m[4]);
    if (section === 'season') {
      if (m[2] === 'mytext') {
        const s = cleanSeason(text);
        if (s) seasons.push((cur = { ...s, days: [] }));
      } else {
        const d = cleanDay(text);
        if (d) {
          if (!cur) seasons.push((cur = { text: null, days: [] }));
          if (!cur.days.includes(d)) cur.days.push(d);
        }
      }
    } else if (section === 'products' && !m[2]) products.push(text);
  }
  return { seasons: seasons.filter((s) => s.text || s.days.length), products: cleanProducts(products) };
}

/** How the market takes EBT, from the bulk file's FNAP and SNAP_option fields: 'booth', 'vendors', 'both', 'yes' or null. */
export function ebtWay(fnap, option) {
  const all = `${fnap ?? ''};${option ?? ''}`;
  const booth = /central location/i.test(all), vendors = /individual POS/i.test(all);
  if (booth && vendors) return 'both';
  if (booth) return 'booth';
  if (vendors) return 'vendors';
  return /\bSNAP\b|\bEBT\b/i.test(all) ? 'yes' : null;
}

/** "2025-08-12 10:00:00" -> "2025-08-12" (or null). */
export const dayOf = (s) => (/^\d{4}-\d{2}-\d{2}/.test(String(s ?? '')) ? String(s).slice(0, 10) : null);
