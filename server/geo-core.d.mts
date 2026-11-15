// Types for server/geo-core.mjs, which the browser imports in the GitHub Pages version.
export interface FoundPlace {
  label: string;
  detail: string;
  lat: number;
  lon: number;
  kind: string;
  city: string | null;
}
export type LonLat = [number, number] | number[];

export const PHOTON_URL: string;
export const NOMINATIM_URL: string;
export const ROUTER_URLS: string[];
export const SEARCH_BBOX: number[];
export const PLAN_TOLERANCE: number;
export const SHAPE_TOLERANCE: number;
export const TOWNISH: RegExp;

export function geoKey(a: { lat: number; lon: number }, b: { lat: number; lon: number }): string;
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number;

export function photonSearchUrl(q: string, base?: string): string;
export function parsePhoton(json: unknown): FoundPlace[];
export function nominatimSearchUrl(q: string, base?: string): string;
export function parseNominatim(json: unknown): FoundPlace[];
export function dedupePlaces(list: FoundPlace[]): FoundPlace[];

export function osrmRouteUrl(base: string, from: LonLat, to: LonLat, options?: { steps?: boolean }): string;
export function parseOsrm(json: unknown): { coordinates: number[][]; km: number; min: number; via?: string };
export function shapeEntry(from: LonLat, to: LonLat, route: { coordinates: number[][]; km: number; min: number; via?: string }): { p: string; km: number; min: number; via?: string };
export function parseGeoKey(key: string): { from: [number, number]; to: [number, number] } | null;
export function planEntry(from: LonLat, to: LonLat, route: { coordinates: number[][]; km: number; min: number }): { p: string; km: number; min: number };

/** One way of getting somewhere by train and bus. */
export interface TransitOption {
  minutes: number;
  transfers: number;
  /** ISO times */
  departs: string;
  arrives: string;
  /** 'train', 'bus', 'tram', 'metro', 'ferry' in the order they are used */
  kinds: string[];
  /** e.g. "SJ 429" */
  lines: string[];
}
export const TRANSIT_URL: string;
export const TRANSIT_SOURCES: string;
export function transitUrl(from: { lat: number; lon: number }, to: { lat: number; lon: number }, time: Date | string | number, base?: string): string;
export function parseTransit(json: unknown): TransitOption[];

export function encodePolyline(points: number[][]): string;
export function simplify(points: number[][], tolerance: number): number[][];
