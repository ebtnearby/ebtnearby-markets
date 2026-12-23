// Polite GET: one request at a time, at least PAUSE_MS apart, backoff on errors, Retry-After honored.
// The portal's firewall answers 403 to user agents that do not start with "Mozilla/5.0 (" (checked 2026-12-22,
// also to curl's and Node's defaults); ours keeps that form and still names the project, as bots usually do.
export const UA = 'Mozilla/5.0 (compatible; EBTNearby-markets/1.0; +https://ebtnearby.com)';
export const PAUSE_MS = 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0, pause = PAUSE_MS;

export async function get(url, { tries = 6, timeout = 120000, log = () => {} } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    const wait = last + pause - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let retryAfter = 0;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
      if (res.status === 429 || res.status === 503) {
        retryAfter = (Number(res.headers.get('retry-after')) || 0) * 1000;
        pause = Math.min(pause * 2, 10000);
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      err = e;
      if (i === tries - 1) break;
      log(`  retry ${i + 1} after ${e.message}`);
      await sleep(Math.max(Math.min(2000 * 2 ** i, 60000) + Math.random() * 1000, retryAfter));
    }
  }
  throw new Error(`${url}: ${err?.message}`);
}
