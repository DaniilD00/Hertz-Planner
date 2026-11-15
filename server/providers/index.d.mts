// Types for the site adapters, which the browser also runs in the website version (src/direct.ts).
import type { WireOffer, WireStation } from '../../src/types';

export interface FoundAddress {
  lat: number;
  lon: number;
  precision: 'address' | 'town';
  city: string | null;
}

export interface AddressQuery {
  /** full address, e.g. "Sanddynevägen 40, 311 32 Falkenberg" */
  text: string;
  /** fallback place name if the street can't be found */
  town?: string | null;
  /** where the site says the place is (often just the town centre) */
  near?: { lat: number; lon: number } | null;
  maxKm?: number;
}

/** What an adapter needs from whoever runs it. */
export interface ProviderContext {
  fetchJson(url: string, options?: { label?: string; headers?: Record<string, string>; timeoutMs?: number }): Promise<unknown>;
  locateAddress(query: AddressQuery): Promise<FoundAddress | null>;
  log?: { warn?: (...args: unknown[]) => void };
}

export interface ProviderData {
  stations: Record<string, WireStation>;
  offers: WireOffer[];
  /** trips that couldn't be put on the map */
  unplaced: number;
}

export interface SiteAdapter {
  id: WireOffer['provider'];
  name: string;
  site: string;
  /** the URL the trips are read from */
  feed: string;
  fetch(ctx: ProviderContext): Promise<ProviderData>;
}

export const PROVIDERS: SiteAdapter[];
