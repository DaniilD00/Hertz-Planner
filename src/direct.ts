// GitHub Pages version only: reading the trip sites straight from the browser, where that is possible.
//
// The published trips (data/trips.json) are only as new as GitHub's last run of the update job. Some sites can be
// read from the page itself, with the very adapters the local server uses (server/providers):
//   - DriveBack lets any web page read its trips, so every visitor always gets those live.
//   - Hertz Freerider and Drive4Free don't. If the map's owner has set up the small proxy in worker/proxy.js
//     (VITE_LIVE_PROXY, see "Instant refresh on the website" in README.md), all three are read through it and the
//     website is as current as the local version.
// Whatever can't be read here comes from the published trips, and the page says how old those are.

import { TOWNISH, haversineKm, type FoundPlace } from '../server/geo-core.mjs';
import { PROVIDERS as SITES, type AddressQuery, type FoundAddress, type ProviderData, type SiteAdapter } from '../server/providers/index.mjs';
import type { ProviderId, ProviderStatus, RoutesResponse, WireOffer, WireStation } from './types';

/** Address of the owner's proxy, if one was configured when the site was built. */
export const PROXY = String((import.meta.env as Record<string, string | undefined>).VITE_LIVE_PROXY ?? '')
  .trim()
  .replace(/\/+$/, '');

/** Sites that let any web page read their trips. */
const OPEN_SITES: ProviderId[] = ['driveback'];

/** Can this page read the site itself? */
export const readable = (id: ProviderId, proxy = PROXY) => !!proxy || OPEN_SITES.includes(id);

const TTL_MS = 150 * 1000; // like the local server: ask a site again after 2.5 minutes…
const FRESH_MIN_MS = 10 * 1000; // …or after 10 seconds when you press refresh or search
const RETRY_MS = 60 * 1000;
const WAIT_MS = 12 * 1000; // answer with what's ready after this long
const ADDRESS_KEY = 'free-car-trips.addresses.v1';

interface Slot {
  data: ProviderData | null;
  at: number;
  error: string | null;
  errorAt: number;
  inflight: Promise<void> | null;
}
const slots = new Map<string, Slot>();
const slotFor = (id: string): Slot => {
  let s = slots.get(id);
  if (!s) slots.set(id, (s = { data: null, at: 0, error: null, errorAt: 0, inflight: null }));
  return s;
};

/** Forget everything read so far (tests). */
export function resetDirect() {
  slots.clear();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, label: string, timeoutMs = 15000): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new Error(`${label} couldn’t be reached`);
  }
  if (!res.ok) throw new Error(`${label} answered ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`${label} sent something that isn’t JSON`);
  }
}

// ---------- where addresses are ----------

type Search = (q: string) => Promise<FoundPlace[]>;

function readSavedAddresses(): Record<string, FoundAddress> {
  try {
    const v = JSON.parse(localStorage.getItem(ADDRESS_KEY) || 'null');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Addresses the published trips already place on the map: no need to look those up again. */
function knownAddresses(snapshot: RoutesResponse): Map<string, FoundAddress> {
  const known = new Map<string, FoundAddress>();
  for (const s of Object.values(snapshot.stations)) {
    if (s.provider === 'hertz' || !s.address || s.precision === 'exact') continue;
    known.set(s.address.trim().toLowerCase(), { lat: s.lat, lon: s.lon, precision: s.precision, city: s.city || null });
  }
  return known;
}

/**
 * Finds a site's pick-up address on the map, the way the local server does: first what is already known, then the
 * place search (kept only if it lands near where the site says the place is), then the site's own town position.
 */
function makeLocator(known: Map<string, FoundAddress>, search: Search) {
  const saved = readSavedAddresses();
  return async ({ text, town = null, near = null, maxKm = 60 }: AddressQuery): Promise<FoundAddress | null> => {
    const key = text.trim().toLowerCase();
    const hit = known.get(key) ?? saved[key];
    if (hit) return hit;
    let found: FoundAddress | null = null;
    try {
      let anchor = near;
      let townHit: FoundPlace | null = null;
      if (!anchor && town) {
        townHit = (await search(town))[0] ?? null;
        if (townHit) anchor = { lat: townHit.lat, lon: townHit.lon };
      }
      const ok = (r: FoundPlace) => !anchor || haversineKm(anchor.lat, anchor.lon, r.lat, r.lon) <= maxKm;
      const byAddress = (await search(text)).find(ok);
      if (byAddress) found = { lat: byAddress.lat, lon: byAddress.lon, precision: TOWNISH.test(byAddress.kind || '') ? 'town' : 'address', city: byAddress.city ?? null };
      else if (townHit) found = { lat: townHit.lat, lon: townHit.lon, precision: 'town', city: townHit.city || town };
    } catch {
      /* the place search isn't answering: use what the site says, and look again next time */
    }
    if (found) {
      saved[key] = found;
      try {
        localStorage.setItem(ADDRESS_KEY, JSON.stringify(saved));
      } catch {
        /* looked up again next visit */
      }
      return found;
    }
    return near ? { lat: near.lat, lon: near.lon, precision: 'town', city: town } : null;
  };
}

// ---------- reading the sites ----------

function refresh(site: SiteAdapter, maxAge: number, known: Map<string, FoundAddress>, search: Search, proxy: string): Promise<void> {
  const s = slotFor(site.id);
  if (s.inflight) return s.inflight;
  if (s.data && Date.now() - s.at < maxAge) return Promise.resolve();
  if (s.error && Date.now() - s.errorAt < Math.min(RETRY_MS, maxAge)) return Promise.resolve();
  s.inflight = (async () => {
    try {
      s.data = await site.fetch({
        fetchJson: (url, options) => getJson(proxy ? `${proxy}/${site.id}` : url, options?.label ?? site.name),
        locateAddress: makeLocator(known, search),
      });
      s.at = Date.now();
      s.error = null;
    } catch (err) {
      s.error = err instanceof Error ? err.message : String(err);
      s.errorAt = Date.now();
    } finally {
      s.inflight = null;
    }
  })();
  return s.inflight;
}

/**
 * The published trips, with every site this page can read itself replaced by what that site says right now.
 * `fresh`: the refresh button or a new search, so ask again unless the site answered seconds ago.
 */
export async function withLiveTrips(snapshot: RoutesResponse, fresh: boolean, search: Search, proxy = PROXY): Promise<RoutesResponse> {
  const sites = SITES.filter((s) => readable(s.id, proxy));
  if (!sites.length) return snapshot;
  const known = knownAddresses(snapshot);
  const jobs = sites.map((site) => refresh(site, fresh ? FRESH_MIN_MS : TTL_MS, known, search, proxy));
  await Promise.race([Promise.allSettled(jobs), sleep(WAIT_MS)]);

  const stations: Record<string, WireStation> = {};
  const offers: WireOffer[] = [];
  const providers: ProviderStatus[] = SITES.map((site) => {
    const published = snapshot.providers.find((p) => p.id === site.id) ?? { id: site.id, name: site.name, site: site.site, count: 0, unplaced: 0, fetchedAt: null, error: null, stale: false, loading: false };
    const slot = slots.get(site.id);
    const publishedAt = published.fetchedAt ? Date.parse(published.fetchedAt) : 0;
    if (slot?.data && slot.at >= publishedAt) {
      Object.assign(stations, slot.data.stations);
      offers.push(...slot.data.offers);
      return {
        ...published,
        count: slot.data.offers.length,
        unplaced: slot.data.unplaced,
        fetchedAt: new Date(slot.at).toISOString(),
        error: slot.error,
        stale: !!slot.error,
        loading: false,
        refreshing: !!slot.inflight,
        live: true,
      };
    }
    // Not read here (or it failed): what the update job published, and since when
    const own = snapshot.offers.filter((o) => o.provider === site.id);
    offers.push(...own);
    for (const [id, s] of Object.entries(snapshot.stations)) if (s.provider === site.id) stations[id] = s;
    const failed = slot?.error ?? null;
    return { ...published, error: failed ?? published.error, stale: failed ? own.length > 0 : published.stale, refreshing: !!slot?.inflight, live: false };
  });
  const ats = providers.filter((p) => p.fetchedAt).map((p) => Date.parse(p.fetchedAt!));
  return { ...snapshot, fetchedAt: new Date(ats.length ? Math.min(...ats) : Date.now()).toISOString(), providers, stations, offers };
}
