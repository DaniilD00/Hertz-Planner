import { withLiveTrips } from './direct';
import type { Place } from './plan';
import type { GeometryResponse, RoutesResponse } from './types';
import {
  ROUTER_URLS,
  nominatimSearchUrl,
  osrmRouteUrl,
  parseGeoKey,
  parseNominatim,
  parseOsrm,
  parsePhoton,
  parseTransit,
  photonSearchUrl,
  planEntry,
  shapeEntry,
  transitUrl,
  type FoundPlace,
  type TransitOption,
} from '../server/geo-core.mjs';

/**
 * Two ways to run the map:
 *  - local (start.bat / npm start / npm run dev): a small server on your computer answers /api/…
 *  - GitHub Pages (`npm run build:pages`, Vite mode "pages"): no server. A GitHub Action publishes
 *    data/trips.json and data/shapes.json, on a schedule and whenever the map's owner asks from the page (live.ts).
 *    On top of that the page reads the sites it can reach itself (direct.ts): DriveBack always, and all three if the
 *    owner has set up the proxy. Place search, your trip's road and roads missing from the published ones are
 *    asked straight from the browser (Photon, Nominatim and OSRM all allow that).
 */
export const STATIC = import.meta.env.MODE === 'pages';
const DATA = `${import.meta.env.BASE_URL}data/`;

async function getJson<T>(url: string, who = STATIC ? 'The map data' : 'The local server'): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, cache: STATIC ? 'no-cache' : 'default' });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error;
    throw new Error(msg || `${who} answered ${res.status}.`);
  }
  return body as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- trips ----------

let snapshot = ''; // which published snapshot the page has (GitHub Pages)
let shapesFor = '';
let lastPublished: RoutesResponse | null = null;

const isFeed = (r: unknown): r is RoutesResponse => !!r && Array.isArray((r as RoutesResponse).offers) && Array.isArray((r as RoutesResponse).providers);

/**
 * `fresh`: the refresh button or a new trip search. The local server asks the sites again unless it did so within
 * the last few seconds. The website re-reads the published trips, past every cache, and asks the sites it can read
 * itself.
 */
export async function fetchRoutes(fresh = false): Promise<RoutesResponse> {
  if (!STATIC) return getJson<RoutesResponse>(`/api/routes${fresh ? '?fresh=1' : ''}`);
  // GitHub Pages files are cached for up to 10 minutes; a new query string at most once a minute gets the latest
  const v = fresh ? Date.now() : Math.floor(Date.now() / 60000);
  let failure: unknown = null;
  try {
    const published = await getJson<RoutesResponse>(`${DATA}trips.json?v=${v}`);
    if (!isFeed(published)) throw new Error('The published trips are in a format this page doesn’t know. Reload the page.');
    snapshot = published.snapshotAt ?? published.fetchedAt;
    lastPublished = published;
  } catch (err) {
    failure = err;
  }
  // Without the published trips, the sites the page can read itself are still worth showing
  const base = lastPublished ?? { fetchedAt: new Date().toISOString(), providers: [], stations: {}, offers: [] };
  const merged = await withLiveTrips(base, fresh, searchPlaces);
  if (!lastPublished && !merged.providers.some((p) => p.live)) throw failure ?? new Error('No trips could be loaded.');
  return merged;
}

// ---------- road shapes ----------

// The website gets road shapes with the published trips. Roads that aren't among them (trips newer than the last
// update) are looked up from the browser, one at a time and at the public routing servers' pace.
const published = new Set<string>();
const askedRoads = new Set<string>();
const foundRoads: GeometryResponse['shapes'] = {}; // looked up here, not yet handed to the page
let roadQueue: string[] = [];
let roadBusy = false;
const MAX_ROAD_LOOKUPS = 150; // per visit
const ROAD_GAP_MS = 1200;

async function lookUpRoad(key: string): Promise<GeometryResponse['shapes'][string] | null> {
  const ends = parseGeoKey(key);
  if (!ends) return null;
  for (const base of ROUTER_URLS) {
    try {
      return shapeEntry(ends.from, ends.to, parseOsrm(await getJson(osrmRouteUrl(base, ends.from, ends.to, { steps: true }), new URL(base).host)));
    } catch {
      /* try the next routing server */
    }
  }
  return null; // stays a curve
}

async function workRoads() {
  if (roadBusy) return;
  roadBusy = true;
  try {
    while (roadQueue.length) {
      const key = roadQueue.shift()!;
      const road = await lookUpRoad(key);
      if (road) foundRoads[key] = road;
      if (roadQueue.length) await sleep(ROAD_GAP_MS);
    }
  } finally {
    roadBusy = false;
  }
}

/**
 * Road shapes that are new since the last call. `want`: roads the page is missing; the local server moves them to
 * the front of its queue, the website looks them up itself (the first one first: that's the trip you clicked).
 */
export async function fetchGeometry(since = 0, want: string[] = []): Promise<GeometryResponse> {
  if (!STATIC) return getJson<GeometryResponse>(`/api/geometry?since=${since}${want.length ? `&want=${encodeURIComponent(want.join(','))}` : ''}`);
  const shapes: GeometryResponse['shapes'] = {};
  // Published road shapes come with each snapshot: only fetch them when the trips changed
  if (snapshot && snapshot !== shapesFor) {
    const forSnapshot = snapshot;
    const r = await getJson<{ shapes: GeometryResponse['shapes'] }>(`${DATA}shapes.json?v=${encodeURIComponent(forSnapshot)}`);
    shapesFor = forSnapshot;
    Object.assign(shapes, r.shapes);
    for (const key of Object.keys(r.shapes)) published.add(key);
  }
  const urgent: string[] = [];
  for (const key of want) {
    if (published.has(key)) continue;
    if (askedRoads.has(key)) {
      // already waiting: a single wanted road is the one you clicked, so it jumps the queue
      if (want.length === 1 && roadQueue.includes(key)) roadQueue = [key, ...roadQueue.filter((k) => k !== key)];
      continue;
    }
    if (askedRoads.size >= MAX_ROAD_LOOKUPS) break;
    askedRoads.add(key);
    (want.length === 1 ? urgent : roadQueue).push(key);
  }
  roadQueue = [...urgent, ...roadQueue];
  void workRoads();
  for (const key of Object.keys(foundRoads)) {
    shapes[key] = foundRoads[key];
    delete foundRoads[key];
  }
  return { shapes, saved: published.size, pending: roadQueue.length + (roadBusy ? 1 : 0), serverTime: Date.now() };
}

// ---------- place search ----------

const placeCache = new Map<string, FoundPlace[]>();

/** Place search straight from the browser (website version): Photon, with Nominatim as a backup. */
async function searchPlaces(q: string): Promise<FoundPlace[]> {
  const key = q.trim().toLowerCase().replace(/\s+/g, ' ');
  const hit = placeCache.get(key);
  if (hit) return hit;
  let results: FoundPlace[] = [];
  try {
    results = parsePhoton(await getJson(photonSearchUrl(q), 'Photon'));
  } catch {
    /* try Nominatim */
  }
  if (!results.length) {
    try {
      results = parseNominatim(await getJson(`${nominatimSearchUrl(q)}&accept-language=en`, 'Nominatim'));
    } catch (err) {
      throw new Error(`Place search isn't working right now (${err instanceof Error ? err.message : err}).`);
    }
  }
  placeCache.set(key, results);
  return results;
}

export async function fetchPlaces(q: string): Promise<Place[]> {
  if (!STATIC) return getJson<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(q)}`).then((r) => r.results);
  return searchPlaces(q);
}

// ---------- trains and buses ----------

/** Journeys by train and bus between two points, leaving at `when` or later, soonest arrival first. */
export async function fetchTransit(from: { lat: number; lon: number }, to: { lat: number; lon: number }, when: Date): Promise<TransitOption[]> {
  if (STATIC) return parseTransit(await getJson(transitUrl(from, to, when), 'The journey planner'));
  const point = (p: { lat: number; lon: number }) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
  return getJson<{ options: TransitOption[] }>(`/api/transit?from=${point(from)}&to=${point(to)}&time=${encodeURIComponent(when.toISOString())}`).then((r) => r.options);
}

// ---------- your trip's road ----------

type PlanRoad = { p: string; km: number; min: number };
const roadCache = new Map<string, PlanRoad>();

/** Fastest road route between two places (encoded polyline), for trip planning. */
export async function fetchPlanRoute(from: Place, to: Place): Promise<PlanRoad> {
  const a: [number, number] = [Number(from.lon.toFixed(5)), Number(from.lat.toFixed(5))];
  const b: [number, number] = [Number(to.lon.toFixed(5)), Number(to.lat.toFixed(5))];
  if (!STATIC) return getJson<PlanRoad>(`/api/route?from=${a[0]},${a[1]}&to=${b[0]},${b[1]}`);
  const key = `${a.map((n) => n.toFixed(3))};${b.map((n) => n.toFixed(3))}`;
  const hit = roadCache.get(key);
  if (hit) return hit;
  let last: unknown = null;
  for (const base of ROUTER_URLS) {
    try {
      const road = planEntry(a, b, parseOsrm(await getJson(osrmRouteUrl(base, a, b), new URL(base).host)));
      roadCache.set(key, road);
      return road;
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`Couldn't find a road route (${last instanceof Error ? last.message : 'no routing server answered'}).`);
}
