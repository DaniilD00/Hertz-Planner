// Optional: a tiny Cloudflare Worker that lets the website read the trip sites directly.
//
// Why: the website has no server, and Hertz Freerider and Drive4Free don't let a web page read their trips. This
// Worker fetches the three public trip feeds and passes them on with the header that allows it, so the refresh
// button on the website gets current trips within a second, for everyone, with nothing to set up per browser.
//
// It is not an open proxy: it only ever fetches the three addresses below, and only answers GET.
// Each feed is kept for 20 seconds in Cloudflare's cache, so a busy page never asks a site more than three times a
// minute. Cloudflare only keeps that cache for Workers on your own domain: on the free *.workers.dev address every
// request goes to the site (the page itself waits at least 10 seconds between asks, so that is still gentle).
//
// Setting it up (once, about ten minutes, free): see "Instant refresh on the website" in README.md.
// The three addresses must stay the same as the `feed` of each adapter in server/providers/ (a test checks that).
//
//   GET /hertz        Hertz Freerider's trips
//   GET /driveback    DriveBack's trips
//   GET /drive4free   Drive4Free's trips
//
// Optional setting (Worker → Settings → Variables): ALLOW_ORIGIN, e.g. "https://yourname.github.io", to answer only
// pages on that address. Without it any page may read the feeds, which are public anyway.

const FEEDS = {
  hertz: 'https://www.hertzfreerider.se/api/transport-routes/',
  driveback: 'https://www.driveback.se/resor',
  drive4free: 'https://api.drive4free.io/api/v1/trips/public',
};

const KEEP_SECONDS = 20;
const USER_AGENT = 'free-car-trips-map/0.7 (personal trip map: Hertz Freerider, DriveBack, Drive4Free)';

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

export default {
  /**
   * @param {Request} request
   * @param {{ ALLOW_ORIGIN?: string }} [env]
   * @param {{ waitUntil(p: Promise<unknown>): void }} [ctx]
   */
  async fetch(request, env = {}, ctx) {
    const cors = { 'access-control-allow-origin': env.ALLOW_ORIGIN || '*', vary: 'origin' };
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'accept', 'access-control-max-age': '86400' } });
    }
    if (request.method !== 'GET') return json({ error: 'Only GET is answered.' }, 405, cors);

    const url = new URL(request.url);
    const name = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!Object.hasOwn(FEEDS, name)) {
      return json({ error: 'Unknown feed.', feeds: Object.keys(FEEDS).map((f) => `/${f}`) }, name ? 404 : 200, cors);
    }

    // The same answer serves everyone for a few seconds (Cloudflare's cache; absent when run elsewhere, e.g. in tests)
    const cache = globalThis.caches?.default;
    const key = new Request(`${url.origin}/${name}`);
    const kept = cache ? await cache.match(key) : undefined;
    if (kept) return withHeaders(kept, cors);

    let upstream;
    try {
      upstream = await fetch(FEEDS[name], { headers: { accept: 'application/json', 'user-agent': USER_AGENT } });
    } catch (err) {
      return json({ error: `${name} couldn't be reached (${err?.message || err}).` }, 502, cors);
    }
    if (!upstream.ok) return json({ error: `${name} answered ${upstream.status}.` }, 502, cors);

    const fresh = new Response(upstream.body, {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${KEEP_SECONDS}` },
    });
    if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(key, fresh.clone()));
    return withHeaders(fresh, cors);
  },
};

function withHeaders(response, headers) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}
