import { describe, expect, it } from 'vitest';
// @ts-ignore plain JS server module
import { parseTransit, transitUrl } from '../server/geo-core.mjs';
import { stockholmWallTime } from '../src/format';
import { bestOption, transitSentence } from '../src/transit';

const leg = (mode: string, agencyName = '', routeShortName = '') => ({ mode, agencyName, routeShortName });
const itinerary = (startTime: string, endTime: string, transfers: number, legs: ReturnType<typeof leg>[]) => ({ startTime, endTime, transfers, duration: 0, legs });

describe('asking the journey planner', () => {
  it('asks for trains, buses and ferries between two points, leaving at a time', () => {
    const url = new URL(transitUrl({ lat: 59.33031, lon: 18.05861 }, { lat: 57.70887, lon: 11.97456 }, new Date('2026-11-16T09:00:00Z')));
    expect(url.origin + url.pathname).toBe('https://api.transitous.org/api/v5/plan');
    expect(url.searchParams.get('fromPlace')).toBe('59.33031,18.05861');
    expect(url.searchParams.get('toPlace')).toBe('57.70887,11.97456');
    expect(url.searchParams.get('time')).toBe('2026-11-16T09:00:00.000Z');
    expect(url.searchParams.get('transitModes')).not.toContain('AIRPLANE');
  });
});

describe('reading the journey planner’s answer', () => {
  const answer = {
    itineraries: [
      // arrives later, listed first by the planner
      itinerary('2026-11-16T10:50:00Z', '2026-11-16T14:37:00Z', 1, [leg('WALK'), leg('REGIONAL_RAIL', 'Mälartåg', '924'), leg('BUS', 'Västtrafik', '100'), leg('WALK')]),
      itinerary('2026-11-16T09:16:00Z', '2026-11-16T12:49:00Z', 0, [leg('WALK'), leg('HIGHSPEED_RAIL', 'SJ', '429'), leg('WALK')]),
      // walking all the way isn't a train or bus journey
      itinerary('2026-11-16T09:00:00Z', '2026-11-16T09:20:00Z', 0, [leg('WALK')]),
      // broken times are skipped
      itinerary('nonsense', '2026-11-16T12:00:00Z', 0, [leg('BUS')]),
    ],
  };

  it('keeps the real journeys, soonest arrival first', () => {
    const options = parseTransit(answer);
    expect(options).toHaveLength(2);
    expect(options[0]).toEqual({ minutes: 213, transfers: 0, departs: '2026-11-16T09:16:00.000Z', arrives: '2026-11-16T12:49:00.000Z', kinds: ['train'], lines: ['SJ 429'] });
    expect(options[1]).toMatchObject({ minutes: 227, transfers: 1, kinds: ['train', 'bus'], lines: ['Mälartåg 924', 'Västtrafik 100'] });
  });

  it('names what you ride', () => {
    const kinds = (mode: string) => parseTransit({ itineraries: [itinerary('2026-11-16T09:00:00Z', '2026-11-16T10:00:00Z', 0, [leg(mode)])] })[0].kinds;
    expect(kinds('COACH')).toEqual(['bus']);
    expect(kinds('LONG_DISTANCE')).toEqual(['train']);
    expect(kinds('NIGHT_RAIL')).toEqual(['train']);
    expect(kinds('SUBWAY')).toEqual(['metro']);
    expect(kinds('FERRY')).toEqual(['ferry']);
    expect(kinds('SOMETHING_NEW')).toEqual(['public transport']);
  });

  it('copes with an empty or odd answer', () => {
    expect(parseTransit({ itineraries: [] })).toEqual([]);
    expect(parseTransit(null)).toEqual([]);
    expect(parseTransit({ error: 'no' })).toEqual([]);
  });
});

describe('telling you about a journey', () => {
  const now = stockholmWallTime(2026, 11, 16, 9, 30);
  const option = (over = {}) => ({ minutes: 213, transfers: 0, departs: stockholmWallTime(2026, 11, 16, 10, 16).toISOString(), arrives: stockholmWallTime(2026, 11, 16, 13, 49).toISOString(), kinds: ['train'], lines: ['SJ 429'], ...over });

  it('says how, how long, and when it leaves and arrives', () => {
    expect(transitSentence(option(), now)).toBe('Train (SJ 429): 3 h 33 min, no changes. Leaves today 10:16, arrives 13:49.');
  });

  it('counts changes and lists what you ride', () => {
    expect(transitSentence(option({ transfers: 2, kinds: ['train', 'bus', 'ferry'], lines: [] }), now)).toBe('Train, bus and ferry: 3 h 33 min, 2 changes. Leaves today 10:16, arrives 13:49.');
  });

  it('names the day of arrival when it isn’t the day you leave', () => {
    const overnight = option({ minutes: 855, departs: stockholmWallTime(2026, 11, 16, 21, 14).toISOString(), arrives: stockholmWallTime(2026, 11, 17, 11, 29).toISOString() });
    expect(transitSentence(overnight, now)).toBe('Train (SJ 429): 14 h 15 min, no changes. Leaves today 21:14, arrives tomorrow 11:29.');
  });

  it('picks the journey that arrives first', () => {
    const a = option();
    expect(bestOption({ status: 'ready', options: [a, option({ minutes: 300 })] })).toBe(a);
    expect(bestOption({ status: 'ready', options: [] })).toBeNull();
    expect(bestOption({ status: 'loading' })).toBeNull();
    expect(bestOption(null)).toBeNull();
  });
});
