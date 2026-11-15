import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-ignore plain JS module (the Cloudflare Worker)
import worker from '../worker/proxy.js';
// @ts-ignore plain JS server module
import { PROVIDERS as ADAPTERS } from '../server/providers/index.mjs';
// @ts-ignore plain JS server module
import { parseGeoKey, shapeEntry } from '../server/geo-core.mjs';
import { readable, resetDirect, withLiveTrips } from '../src/direct';
import { geoKey } from '../src/geometry';
import type { RoutesResponse } from '../src/types';
import drivebackRaw from './fixtures/driveback.json?raw';

const OLD = '2026-11-15T04:17:00.000Z'; // when the update job last published

// Hertz-shaped raw data: one trip Jönköping → Göteborg
const hertzStation = (tracCode: string, name: string, lat: number, lon: number) => ({ name, tracCode, country: 'se', city: name, geoLat: lat, geoLon: lon, kiosk: true, regularOpeningHours: {} });
const hertzFeed = [
  {
    routes: [
      {
        id: 1,
        transportOfferId: 11,
        pickupLocation: hertzStation('SWJKG61', 'Jönköping', 57.778, 14.1855),
        returnLocation: hertzStation('SWGOT50', 'Göteborg', 57.668, 12.297),
        availableAt: '2026-11-15T07:00:00',
        expireTime: '2026-11-16T14:00:00',
        latestReturn: '2026-11-16T17:00:00',
        distance: 180,
        originalDistance: 150,
        travelTime: 140,
        originalTravelTime: 110,
        carModel: 'VOLVO XC40 B3 AUT',
      },
    ],
  },
];

/** What GitHub published: one Hertz trip and one DriveBack trip, both from the early morning. */
const published = (): RoutesResponse => ({
  fetchedAt: OLD,
  snapshotAt: OLD,
  providers: [
    { id: 'hertz', name: 'Hertz Freerider', site: '', count: 1, unplaced: 0, fetchedAt: OLD, error: null, stale: false, loading: false },
    { id: 'driveback', name: 'DriveBack', site: '', count: 1, unplaced: 0, fetchedAt: OLD, error: null, stale: false, loading: false },
    { id: 'drive4free', name: 'Drive4Free', site: '', count: 0, unplaced: 0, fetchedAt: OLD, error: null, stale: false, loading: false },
  ],
  stations: {
    'hertz:A': { id: 'hertz:A', provider: 'hertz', name: 'A', lat: 59, lon: 18, precision: 'exact' },
    'hertz:B': { id: 'hertz:B', provider: 'hertz', name: 'B', lat: 58, lon: 16, precision: 'exact' },
    'driveback:1': { id: 'driveback:1', provider: 'driveback', name: 'Old street 1, 111 11 Oldtown', address: 'Old street 1, 111 11 Oldtown', lat: 57, lon: 12, precision: 'address' },
    'driveback:2': { id: 'driveback:2', provider: 'driveback', name: 'Old street 2, 111 11 Oldtown', address: 'Old street 2, 111 11 Oldtown', lat: 57.1, lon: 12.1, precision: 'address' },
  },
  offers: [
    { provider: 'hertz', id: 'hertz:old', offerId: 'hertz:old', from: 'hertz:A', to: 'hertz:B' } as RoutesResponse['offers'][number],
    { provider: 'driveback', id: 'driveback:old', offerId: 'driveback:old', from: 'driveback:1', to: 'driveback:2' } as RoutesResponse['offers'][number],
  ],
});

const noSearch = async () => [];
let asked: string[] = [];

/** Stand-in for the network: the three feeds, directly or through a proxy at p.example. */
function stubNetwork({ fail = [] as string[] } = {}) {
  asked = [];
  vi.stubGlobal('fetch', async (input: string | Request) => {
    const url = typeof input === 'string' ? input : input.url;
    asked.push(url);
    if (fail.some((f) => url.includes(f))) return new Response('down', { status: 503 });
    const body = /hertz/.test(url) ? hertzFeed : /driveback/.test(url) ? JSON.parse(drivebackRaw) : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

beforeEach(() => resetDirect());
afterEach(() => vi.unstubAllGlobals());

describe('the website reading the sites itself', () => {
  it('can read DriveBack without help, and everything through the proxy', () => {
    expect(readable('driveback', '')).toBe(true);
    expect(readable('hertz', '')).toBe(false);
    expect(readable('drive4free', '')).toBe(false);
    expect(readable('hertz', 'https://p.example')).toBe(true);
  });

  it('without a proxy: DriveBack is read now, the other sites keep their published trips', async () => {
    stubNetwork();
    const feed = await withLiveTrips(published(), true, noSearch, '');
    expect(asked).toEqual(['https://www.driveback.se/resor']);
    const status = Object.fromEntries(feed.providers.map((p) => [p.id, p]));
    expect(status.driveback.live).toBe(true);
    expect(Date.parse(status.driveback.fetchedAt!)).toBeGreaterThan(Date.parse(OLD));
    expect(status.hertz.live).toBe(false);
    expect(status.hertz.fetchedAt).toBe(OLD);
    // the published DriveBack trip is replaced by what DriveBack says now; the Hertz one is kept
    const ids = feed.offers.map((o) => o.id);
    expect(ids).toContain('hertz:old');
    expect(ids).not.toContain('driveback:old');
    expect(feed.offers.filter((o) => o.provider === 'driveback').length).toBe(status.driveback.count);
    expect(status.driveback.count).toBeGreaterThan(0);
    // "checked … ago" still means the oldest answer shown
    expect(feed.fetchedAt).toBe(OLD);
    expect(feed.snapshotAt).toBe(OLD);
  });

  it('with the proxy: every site is read through it and nothing published is left', async () => {
    stubNetwork();
    const feed = await withLiveTrips(published(), true, noSearch, 'https://p.example');
    expect(asked.sort()).toEqual(['https://p.example/drive4free', 'https://p.example/driveback', 'https://p.example/hertz']);
    expect(feed.providers.every((p) => p.live)).toBe(true);
    expect(feed.offers.map((o) => o.id)).toContain('hertz:1');
    expect(feed.offers.map((o) => o.id)).not.toContain('hertz:old');
    expect(Date.parse(feed.fetchedAt)).toBeGreaterThan(Date.parse(OLD));
    expect(feed.stations['hertz:SWJKG61'].lat).toBe(57.778);
  });

  it('a site that fails keeps its published trips and says so', async () => {
    stubNetwork({ fail: ['/hertz'] });
    const feed = await withLiveTrips(published(), true, noSearch, 'https://p.example');
    const hertz = feed.providers.find((p) => p.id === 'hertz')!;
    expect(hertz.live).toBe(false);
    expect(hertz.error).toContain('503');
    expect(hertz.stale).toBe(true);
    expect(hertz.fetchedAt).toBe(OLD);
    expect(feed.offers.map((o) => o.id)).toContain('hertz:old');
    expect(feed.providers.find((p) => p.id === 'driveback')!.live).toBe(true);
  });

  it('does not ask a site again within seconds, even when asked for fresh trips', async () => {
    stubNetwork();
    await withLiveTrips(published(), true, noSearch, '');
    await withLiveTrips(published(), true, noSearch, '');
    await withLiveTrips(published(), false, noSearch, '');
    expect(asked).toHaveLength(1);
  });

  it('places addresses the published trips already know without searching', async () => {
    stubNetwork();
    const searched: string[] = [];
    const snapshot = published();
    const first = JSON.parse(drivebackRaw)[0].from_station;
    const text = `${first.address1}, ${first.zip} ${first.area}`;
    snapshot.stations['driveback:known'] = { id: 'driveback:known', provider: 'driveback', name: text, address: text, lat: 1.5, lon: 2.5, precision: 'address' };
    const feed = await withLiveTrips(snapshot, true, async (q) => (searched.push(q), []), '');
    expect(feed.stations[`driveback:${first.id}`]).toMatchObject({ lat: 1.5, lon: 2.5, precision: 'address' });
    expect(searched).not.toContain(text);
  });
});

describe('the proxy (Cloudflare Worker)', () => {
  const get = (path: string, init?: RequestInit, env = {}) => worker.fetch(new Request(`https://proxy.example${path}`, init), env, { waitUntil() {} }) as Promise<Response>;

  it('passes a feed on with the header that lets a web page read it', async () => {
    stubNetwork();
    const res = await get('/hertz');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual(hertzFeed);
    expect(asked).toEqual(['https://www.hertzfreerider.se/api/transport-routes/']);
  });

  it('only fetches the three trip feeds', async () => {
    stubNetwork();
    expect((await (await get('/')).json()).feeds).toEqual(['/hertz', '/driveback', '/drive4free']);
    expect((await get('/https://example.org/')).status).toBe(404);
    expect((await get('/hertz/../secret')).status).toBe(404);
    expect((await get('/constructor')).status).toBe(404);
    expect((await get('/hertz', { method: 'POST' })).status).toBe(405);
    expect(asked).toEqual([]);
  });

  it('reads exactly the addresses the site adapters read', async () => {
    for (const site of ADAPTERS as { id: string; feed: string }[]) {
      stubNetwork();
      await get(`/${site.id}`);
      expect(asked).toEqual([site.feed]);
    }
  });

  it('answers the browser’s permission check', async () => {
    const res = await get('/hertz', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-methods')).toBe('GET');
  });

  it('can be limited to one website', async () => {
    stubNetwork();
    const res = await get('/driveback', undefined, { ALLOW_ORIGIN: 'https://someone.github.io' });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://someone.github.io');
  });

  it('says so when a site is down', async () => {
    stubNetwork({ fail: ['hertzfreerider'] });
    const res = await get('/hertz');
    expect(res.status).toBe(502);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect((await res.json()).error).toContain('503');
  });
});

describe('roads looked up from the browser', () => {
  it('reads both ends of a road back from its key', () => {
    const a = { lat: 59.638, lon: 17.94 };
    const b = { lat: 57.668, lon: 12.297 };
    expect(parseGeoKey(geoKey(a, b))).toEqual({ from: [17.94, 59.638], to: [12.297, 57.668] });
    expect(parseGeoKey('hertz:A>hertz:B')).toBeNull();
  });

  it('stores a road joined to both station dots, with its distance, time and main roads', () => {
    const entry = shapeEntry([17.94, 59.638], [12.297, 57.668], { coordinates: [[17.9, 59.6], [12.3, 57.7]], km: 450, min: 290, via: 'E 4, 40' });
    expect(entry).toMatchObject({ km: 450, min: 290, via: 'E 4, 40' });
    expect(typeof entry.p).toBe('string');
    expect(shapeEntry([1, 2], [3, 4], { coordinates: [[1, 2], [3, 4]], km: 1, min: 1 })).not.toHaveProperty('via');
  });
});
