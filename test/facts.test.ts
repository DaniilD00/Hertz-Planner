import { describe, expect, it } from 'vitest';
// @ts-ignore plain JS server module
import { osrmRouteUrl, parseOsrm } from '../server/geo-core.mjs';
import { shortModel } from '../src/carinfo';
import { changeSummary, driveOf, groupCars, marginsOf, modelsLine } from '../src/facts';
import { sortCorridors } from '../src/filters';
import { fmtKm, fmtVia, openState, stockholmWallTime } from '../src/format';
import { dispatchProblem, newTokenUrl, parseRepo } from '../src/live';
import type { CarOffer, Corridor, Station } from '../src/types';

const car = (over: Partial<CarOffer> = {}): CarOffer => ({
  provider: 'hertz',
  routeId: 'hertz:1',
  offerId: 'hertz:o1',
  model: 'RENAULT AUSTRAL AUT TCE 160 TE',
  modelLabel: 'Renault AUSTRAL AUT TCE 160 TE',
  name: '',
  trim: '',
  kind: 'fuel',
  transmission: 'Automatic',
  awd: false,
  carType: null,
  tags: [],
  notes: [],
  terms: [],
  bookUrl: 'https://www.hertzfreerider.se/sv-se/',
  availableFrom: new Date('2026-11-02T14:00:00Z'),
  offerExpires: new Date('2026-11-15T19:47:00Z'),
  returnBy: new Date('2026-11-15T22:45:00Z'),
  maxKm: 263,
  estKm: 219,
  maxMin: 178,
  estMin: 149,
  status: 'now',
  alsoOfferedTo: [],
  ...over,
});

describe('distance and driving time of a route', () => {
  it('uses the site’s own estimate when there is one', () => {
    expect(driveOf({ estKm: 219, estMin: 149 }, { km: 230, min: 160 })).toEqual({ km: 219, min: 149, fromRoad: false });
  });

  it('falls back to the looked-up road (DriveBack and Drive4Free give no estimate)', () => {
    expect(driveOf({ estKm: null, estMin: null }, { km: 472, min: 301 })).toEqual({ km: 472, min: 301, fromRoad: true });
  });

  it('knows nothing until the road has been looked up', () => {
    expect(driveOf({ estKm: null, estMin: null }, null)).toEqual({ km: null, min: null, fromRoad: false });
  });
});

describe('room left by a car’s limits', () => {
  it('works out spare distance, spare time and the latest start', () => {
    const m = marginsOf(car(), { km: 219, min: 149, fromRoad: false });
    expect(m.spareKm).toBe(44);
    expect(m.spareMin).toBe(29);
    expect(m.latestStart?.toISOString()).toBe('2026-11-15T20:16:00.000Z'); // 22:45 minus 2 h 29 min
  });

  it('says nothing where the site sets no limit or the drive isn’t known', () => {
    expect(marginsOf(car({ maxKm: null, maxMin: null, returnBy: null }), { km: 219, min: 149, fromRoad: false })).toEqual({ spareKm: null, spareMin: null, latestStart: null });
    expect(marginsOf(car(), { km: null, min: null, fromRoad: false })).toEqual({ spareKm: null, spareMin: null, latestStart: null });
  });
});

describe('cars that are the same offer are shown once', () => {
  it('counts identical cars together and keeps different ones apart', () => {
    const groups = groupCars([
      car({ routeId: 'hertz:1', offerId: 'hertz:o1' }),
      car({ routeId: 'hertz:2', offerId: 'hertz:o2' }),
      car({ routeId: 'hertz:3', offerId: 'hertz:o3', modelLabel: 'Volvo XC40 B3' }),
      car({ routeId: 'hertz:4', offerId: 'hertz:o4', offerExpires: new Date('2026-11-16T10:00:00Z') }),
    ]);
    expect(groups.map((g) => [g.car.routeId, g.count])).toEqual([
      ['hertz:1', 2],
      ['hertz:3', 1],
      ['hertz:4', 1],
    ]);
  });

  it('keeps cars with their own booking link apart (DriveBack)', () => {
    const groups = groupCars([car({ offerId: 'a', bookUrl: 'https://www.driveback.se/resor/1/boka/2' }), car({ offerId: 'b', bookUrl: 'https://www.driveback.se/resor/3/boka/2' })]);
    expect(groups).toHaveLength(2);
  });
});

describe('short car names', () => {
  it('keeps the brand and model and calms shouting', () => {
    expect(shortModel('Renault AUSTRAL AUT TCE 160 TE')).toBe('Renault Austral');
    expect(shortModel('Volvo XC40 B3 FWD AUT PLUS DAR')).toBe('Volvo XC40');
    expect(shortModel('VW ID.4 PRO')).toBe('VW ID.4');
    expect(shortModel('Lynk & CO 08 AUT PHEV')).toBe('Lynk & Co 08');
    expect(shortModel('Car model not specified')).toBe('');
  });

  it('sums up the models on a route', () => {
    expect(modelsLine([car(), car()])).toBe('Renault Austral');
    expect(modelsLine([car(), car({ modelLabel: 'Volvo XC40 B3' }), car({ modelLabel: 'Kia EV6' })])).toBe('Renault Austral +2');
    expect(modelsLine([car({ modelLabel: 'Car model not specified' })])).toBe('');
  });
});

describe('what a refresh found', () => {
  it('describes new and gone trips', () => {
    expect(changeSummary(0, 0)).toBe('Nothing has changed since the last check.');
    expect(changeSummary(1, 0)).toBe('1 new trip.');
    expect(changeSummary(3, 1)).toBe('3 new trips and 1 trip is gone.');
    expect(changeSummary(0, 2)).toBe('2 trips are gone.');
  });
});

describe('formatting', () => {
  it('writes distances', () => {
    expect(fmtKm(8.46)).toBe('8.5 km');
    expect(fmtKm(3)).toBe('3 km');
    expect(fmtKm(218.6)).toBe('219 km');
  });

  it('names the main roads of a route', () => {
    expect(fmtVia('70, E 18')).toBe('road 70 and E18');
    expect(fmtVia('E 4')).toBe('E4');
    expect(fmtVia('E 6, Rv 3, 25')).toBe('E6, Rv3 and road 25');
    expect(fmtVia('Storgatan, E 4')).toBe('Storgatan and E4');
    expect(fmtVia('E 4, E 4')).toBe('E4');
    expect(fmtVia('')).toBe('');
    expect(fmtVia(undefined)).toBe('');
  });
});

describe('is a pick-up point open right now', () => {
  const weekdays: [string, string] = ['07:00', '18:00'];
  const hours = [weekdays, weekdays, weekdays, weekdays, weekdays, null, null]; // Monday first; closed at weekends
  const at = (d: number, h: number, mi = 0) => stockholmWallTime(2026, 11, d, h, mi); // 2 Nov 2026 is a Monday

  it('is open during opening hours', () => {
    expect(openState(hours, at(2, 12))).toEqual({ open: true, text: 'Open now, closes 18:00' });
  });

  it('says when it opens later the same day', () => {
    expect(openState(hours, at(2, 6, 30))).toEqual({ open: false, text: 'Closed now, opens 07:00' });
  });

  it('says when it opens next: tomorrow, or after the weekend', () => {
    expect(openState(hours, at(2, 19))).toEqual({ open: false, text: 'Closed now, opens tomorrow 07:00' });
    expect(openState(hours, at(6, 19))).toEqual({ open: false, text: 'Closed now, opens Monday 07:00' }); // Friday evening
    expect(openState(hours, at(8, 12))).toEqual({ open: false, text: 'Closed now, opens tomorrow 07:00' }); // Sunday
  });

  it('handles opening hours that run past midnight', () => {
    expect(openState([['06:00', '00:00'], null, null, null, null, null, null], at(2, 23, 30))?.open).toBe(true);
  });

  it('says nothing when no hours are known', () => {
    expect(openState(null, at(2, 12))).toBeNull();
    expect(openState([null, null, null, null, null, null, null], at(2, 12))).toBeNull();
  });
});

describe('sorting by how long the drive is', () => {
  const station = (code: string): Station => ({
    code,
    provider: 'hertz',
    precision: 'exact',
    name: code,
    short: code,
    place: code,
    city: code,
    country: 'se',
    lat: 59,
    lon: 18,
    address: '',
    phone: '',
    kiosk: false,
    hours: null,
    info: {},
    outCars: 1,
    inCars: 1,
    hasNow: true,
  });
  const corridor = (to: string, estKm: number | null): Corridor => ({
    id: `A>${to}`,
    provider: 'hertz',
    from: station('A'),
    to: station(to),
    cars: [],
    carCount: 1,
    status: 'now',
    rank: 0,
    earliestFrom: new Date(),
    soonestExpiry: new Date(),
    expiresSoon: false,
    estKm,
    estMin: null,
    kinds: [],
    routeIds: [],
  });
  const list = [corridor('B', 300), corridor('C', null), corridor('D', 120)];
  // C has no estimate from its site, but its road has been looked up: 40 km
  const kmOf = (c: Corridor) => (c.to.code === 'C' ? 40 : c.estKm);

  it('uses looked-up road distances where the site gives none', () => {
    expect(sortCorridors(list, 'short', undefined, kmOf).map((c) => c.to.code)).toEqual(['C', 'D', 'B']);
    expect(sortCorridors(list, 'distance', undefined, kmOf).map((c) => c.to.code)).toEqual(['B', 'D', 'C']);
  });

  it('puts routes of unknown length last when sorting shortest first', () => {
    expect(sortCorridors(list, 'short').map((c) => c.to.code)).toEqual(['D', 'B', 'C']);
  });
});

describe('main roads from the routing server', () => {
  const answer = (summary: string) => ({ code: 'Ok', routes: [{ distance: 210400, duration: 10500, geometry: { coordinates: [[15, 60], [18, 59]] }, legs: [{ summary }] }] });

  it('asks for the steps only when the main roads are wanted', () => {
    expect(osrmRouteUrl('https://r.example', [15, 60], [18, 59])).not.toContain('steps');
    expect(osrmRouteUrl('https://r.example', [15, 60], [18, 59], { steps: true })).toContain('&steps=true');
  });

  it('reads distance, time and the main roads', () => {
    expect(parseOsrm(answer('70, E 18'))).toEqual({ coordinates: [[15, 60], [18, 59]], km: 210, min: 175, via: '70, E 18' });
  });

  it('leaves the main roads out when the server names none', () => {
    expect(parseOsrm(answer(''))).not.toHaveProperty('via');
  });
});

describe('the website asking GitHub for current trips', () => {
  it('knows which repository publishes the page', () => {
    expect(parseRepo('DaniilD00/Hertz-planner', 'example.org', '/')).toEqual({ owner: 'DaniilD00', name: 'Hertz-planner', ref: 'main' });
    expect(parseRepo(undefined, 'daniild00.github.io', '/Hertz-planner/')).toEqual({ owner: 'daniild00', name: 'Hertz-planner', ref: 'main' });
    expect(parseRepo(undefined, 'daniild00.github.io', '/Hertz-planner/index.html', 'trunk')).toEqual({ owner: 'daniild00', name: 'Hertz-planner', ref: 'trunk' });
  });

  it('is unavailable anywhere else', () => {
    expect(parseRepo(undefined, 'localhost', '/')).toBeNull();
    expect(parseRepo('', 'daniild00.github.io', '/')).toBeNull();
    expect(parseRepo(undefined, 'daniild00.github.io', '/index.html')).toBeNull();
  });

  it('asks GitHub for a token with only the permission it needs', () => {
    const url = new URL(newTokenUrl({ owner: 'DaniilD00', name: 'Hertz-planner', ref: 'main' }));
    expect(url.origin + url.pathname).toBe('https://github.com/settings/personal-access-tokens/new');
    expect(url.searchParams.get('actions')).toBe('write');
    expect(url.searchParams.get('target_name')).toBe('DaniilD00');
    expect([...url.searchParams.keys()].sort()).toEqual(['actions', 'description', 'expires_in', 'name', 'target_name']);
  });

  it('explains why GitHub refused', () => {
    expect(dispatchProblem(401, 'a/b').tokenProblem).toBe(true);
    expect(dispatchProblem(403, 'a/b').message).toContain('Actions: Read and write');
    expect(dispatchProblem(404, 'a/b').message).toContain('a/b');
    expect(dispatchProblem(422, 'a/b').tokenProblem).toBe(false);
    expect(dispatchProblem(500, 'a/b').message).toContain('500');
  });
});
