import { describe, expect, it } from 'vitest';
import { changeMinutes, findChains, timeChange } from '../src/chain';
import type { PlanMatch } from '../src/plan';
import type { CarOffer, Corridor, Station } from '../src/types';

const NOW = new Date('2026-11-16T08:00:00Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3600e3);

// A journey of 470 km straight north along 15°E. One degree of latitude is about 111 km.
const station = (code: string, km: number, lon = 15): Station => ({
  code,
  provider: 'hertz',
  precision: 'exact',
  name: code,
  short: code,
  place: code,
  city: code,
  country: 'se',
  lat: 56 + km / 111.2,
  lon,
  address: '',
  phone: '',
  kiosk: false,
  hours: null,
  info: {},
  outCars: 1,
  inCars: 1,
  hasNow: true,
});

const car = (id: string, from: Date, until: Date, returnBy: Date | null = null): CarOffer => ({
  provider: 'hertz',
  routeId: id,
  offerId: id,
  model: '',
  modelLabel: '',
  name: '',
  trim: '',
  kind: 'unknown',
  transmission: null,
  awd: false,
  carType: null,
  tags: [],
  notes: [],
  terms: [],
  bookUrl: '',
  availableFrom: from,
  offerExpires: until,
  returnBy,
  maxKm: null,
  estKm: null,
  maxMin: null,
  estMin: null,
  status: from <= NOW ? 'now' : 'soon',
  alsoOfferedTo: [],
});

/** A trip from `a` km to `b` km along the journey, with the cars given. */
function trip(name: string, a: number, b: number, cars: CarOffer[], lon = 15) {
  const corridor: Corridor = {
    id: name,
    provider: 'hertz',
    from: station(`${name}-from`, a, lon),
    to: station(`${name}-to`, b, lon),
    cars,
    carCount: cars.length,
    status: 'now',
    rank: 0,
    earliestFrom: cars[0].availableFrom,
    soonestExpiry: cars[0].offerExpires,
    expiresSoon: false,
    estKm: null,
    estMin: null,
    kinds: [],
    routeIds: [],
  };
  const match: PlanMatch = { mode: 'route', pickupKm: 0, pickupAlongKm: a, dropoffOffKm: 0, carKm: b - a, score: b - a };
  return { corridor, match };
}

function chainsOf(trips: ReturnType<typeof trip>[], minutes = 200) {
  return findChains(
    trips.map((t) => t.corridor),
    { matches: new Map(trips.map((t) => [t.corridor.id, t.match])), now: NOW, minutesOf: () => minutes, totalKm: 470 },
  );
}

describe('timing one car after another', () => {
  const ready = { availableFrom: at(-5), offerExpires: at(10), returnBy: null };

  it('sets off now when the second car is already waiting', () => {
    expect(timeChange(ready, { availableFrom: at(-1), offerExpires: at(30) }, 200, 15, NOW)).toEqual({ startAt: NOW, waitMin: 0 });
  });

  it('sets off later so you arrive as the second car opens', () => {
    // the second car opens in 8 h; driving and changing takes 3 h 35 min, so leave in 4 h 25 min
    const t = timeChange(ready, { availableFrom: at(8), offerExpires: at(30) }, 200, 15, NOW)!;
    expect(t.waitMin).toBe(0);
    expect(t.startAt.toISOString()).toBe(new Date(at(8).getTime() - 215 * 60000).toISOString());
  });

  it('waits at the change when the first car has to leave before then', () => {
    // the first car must be picked up within 10 h; the second opens in 20 h
    const t = timeChange(ready, { availableFrom: at(20), offerExpires: at(40) }, 200, 15, NOW)!;
    expect(t.startAt).toEqual(at(10));
    expect(t.waitMin).toBe(20 * 60 - (10 * 60 + 215));
  });

  it('respects the first car’s return deadline', () => {
    const t = timeChange({ ...ready, returnBy: at(6) }, { availableFrom: at(20), offerExpires: at(40) }, 200, 15, NOW)!;
    expect(t.startAt.toISOString()).toBe(new Date(at(6).getTime() - 200 * 60000).toISOString());
  });

  it('gives up when the second car’s window closes before you can get there', () => {
    expect(timeChange(ready, { availableFrom: at(-5), offerExpires: at(3) }, 200, 15, NOW)).toBeNull();
  });

  it('gives up when the first car can no longer be taken', () => {
    expect(timeChange({ availableFrom: at(-9), offerExpires: at(-1), returnBy: null }, { availableFrom: at(-5), offerExpires: at(30) }, 200, 15, NOW)).toBeNull();
  });

  it('allows a quarter of an hour for the change, plus the way between the cars', () => {
    expect(changeMinutes(0)).toBe(15);
    expect(changeMinutes(10)).toBe(45);
  });
});

describe('two cars in a row', () => {
  const south = () => trip('south', 0, 300, [car('s1', at(-2), at(10))]);
  const north = () => trip('north', 300, 470, [car('n1', at(-2), at(30))]);

  it('pairs a trip with one that starts where it ends and carries you further', () => {
    const [chain, ...rest] = chainsOf([south(), north()]);
    expect(rest).toHaveLength(0);
    expect(chain.first.id).toBe('south');
    expect(chain.second.id).toBe('north');
    expect(Math.round(chain.carKm)).toBe(470);
    expect(chain.hopKm).toBeLessThan(0.1);
    expect(chain.waitMin).toBe(0);
    expect(chain.startAt).toEqual(NOW);
  });

  it('counts a stretch both cars cover only once', () => {
    const overlapping = trip('north', 250, 470, [car('n1', at(-2), at(30))]);
    // the second pick-up is 50 km back down the road: too far to count as "where the first ends"
    expect(chainsOf([south(), overlapping])).toHaveLength(0);
    const near = trip('north', 290, 470, [car('n1', at(-2), at(30))]);
    expect(Math.round(chainsOf([south(), near])[0].carKm)).toBe(470); // 300 + 170, not 300 + 180
  });

  it('needs the second pick-up to be near the first drop-off', () => {
    const elsewhere = trip('north', 300, 470, [car('n1', at(-2), at(30))], 15.5); // ~30 km to the east
    expect(chainsOf([south(), elsewhere])).toHaveLength(0);
  });

  it('is not suggested when one car already covers about as much', () => {
    const whole = trip('whole', 0, 460, [car('w1', at(-2), at(30))]);
    expect(chainsOf([south(), north(), whole])).toHaveLength(0);
  });

  it('is not suggested when the second car opens more than half a day after you arrive', () => {
    const late = trip('north', 300, 470, [car('n1', at(40), at(60))]);
    expect(chainsOf([south(), late])).toHaveLength(0);
  });

  it('picks the pair of cars with the shortest wait', () => {
    const s = trip('south', 0, 300, [car('early', at(-2), at(2)), car('late', at(-2), at(10))]);
    const n = trip('north', 300, 470, [car('n1', at(9), at(30))]);
    const [chain] = chainsOf([s, n]);
    // with the early car you'd leave within 2 h and wait; with the late one you leave at 5 h 25 min and don't
    expect(chain.waitMin).toBe(0);
    expect(chain.startAt.toISOString()).toBe(new Date(at(9).getTime() - 215 * 60000).toISOString());
  });

  it('puts the pair with less waiting and less walking first', () => {
    const waiting = trip('north-late', 300, 470, [car('n2', at(14), at(40))]);
    const chains = chainsOf([south(), north(), waiting]);
    expect(chains.map((c) => c.second.id)).toEqual(['north', 'north-late']);
  });

  it('guesses the driving time when the road hasn’t been looked up yet', () => {
    const chains = findChains([south().corridor, north().corridor], {
      matches: new Map([south(), north()].map((t) => [t.corridor.id, t.match])),
      now: NOW,
      minutesOf: () => null,
      totalKm: 470,
    });
    expect(chains).toHaveLength(1);
  });
});
