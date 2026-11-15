// Two cars in a row. When no single car covers your trip, two might: drive one to where the next one starts.
// A chain is two trips that both fit your plan (see plan.ts), where the second starts close to where the first
// ends, carries you further along your road, and can still be picked up by the time you get there.

import { haversineKm, type PlanMatch } from './plan';
import type { CarOffer, Corridor } from './types';

export interface Chain {
  first: Corridor;
  second: Corridor;
  /** km of your journey the two cars cover together */
  carKm: number;
  /** km between the first car's drop-off and the second car's pick-up */
  hopKm: number;
  /** when to set off with the first car, so the wait for the second is as short as it can be */
  startAt: Date;
  /** minutes you wait at the change for the second car to become available (0 if it's ready) */
  waitMin: number;
  /** higher is better */
  score: number;
}

export interface ChainOptions {
  /** how each trip fits the plan (route mode) */
  matches: Map<string, PlanMatch>;
  now: Date;
  /** driving minutes of a trip (the site's estimate or the looked-up road), null if not known yet */
  minutesOf(c: Corridor): number | null;
  /** length of your whole journey in km */
  totalKm: number;
  /** the furthest apart the first drop-off and the second pick-up may be */
  maxHopKm?: number;
  /** the longest wait for the second car that still counts as "fits" */
  maxWaitMin?: number;
}

const MIN = 60000;

/** Driving time when it isn't known yet: the straight line stretched a bit, at country-road speed. */
function guessMinutes(c: Corridor): number {
  return ((haversineKm(c.from.lat, c.from.lon, c.to.lat, c.to.lon) * 1.3) / 75) * 60;
}

/** Handing back one car, getting to the next and picking it up: a quarter of an hour, plus the way between them. */
export function changeMinutes(hopKm: number): number {
  return 15 + hopKm * 3;
}

/**
 * The best way to time one car after another: set off with the first as late as needed for the second to be
 * available when you arrive, within the first car's own pickup window and return deadline.
 * Null if the second car's pickup window is over before you can get there.
 */
export function timeChange(
  a: Pick<CarOffer, 'availableFrom' | 'offerExpires' | 'returnBy'>,
  b: Pick<CarOffer, 'availableFrom' | 'offerExpires'>,
  driveMin: number,
  changeMin: number,
  now: Date,
): { startAt: Date; waitMin: number } | null {
  const travel = (driveMin + changeMin) * MIN;
  const earliest = Math.max(now.getTime(), a.availableFrom.getTime());
  const latest = Math.min(a.offerExpires.getTime(), a.returnBy ? a.returnBy.getTime() - driveMin * MIN : Infinity);
  if (latest < earliest) return null; // the first car can't be taken any more
  const start = Math.min(latest, Math.max(earliest, b.availableFrom.getTime() - travel));
  const arrive = start + travel;
  if (arrive > b.offerExpires.getTime()) return null;
  return { startAt: new Date(start), waitMin: Math.max(0, Math.round((b.availableFrom.getTime() - arrive) / MIN)) };
}

/**
 * Pairs of trips that together cover clearly more of your journey than any single trip, best first.
 * `corridors` are the trips that fit your plan (after filters).
 */
export function findChains(corridors: Corridor[], opts: ChainOptions): Chain[] {
  const maxHop = opts.maxHopKm ?? 15;
  const maxWait = opts.maxWaitMin ?? 12 * 60;
  // "clearly more": at least 15 km, or 5% of the journey
  const gain = Math.max(15, opts.totalKm * 0.05);
  const fits = corridors
    .map((c) => ({ c, m: opts.matches.get(c.id) }))
    .filter((x): x is { c: Corridor; m: PlanMatch } => !!x.m && x.m.mode === 'route' && x.m.pickupAlongKm != null && x.m.carKm != null);
  const bestSingle = Math.max(0, ...fits.map((x) => x.m.carKm!));
  const chains: Chain[] = [];
  for (const { c: first, m: a } of fits) {
    const aStart = a.pickupAlongKm!;
    const aEnd = aStart + a.carKm!;
    const drive = opts.minutesOf(first) ?? guessMinutes(first);
    for (const { c: second, m: b } of fits) {
      if (second === first || second.from.code === first.from.code) continue;
      const bStart = b.pickupAlongKm!;
      const bEnd = bStart + b.carKm!;
      if (bEnd < aEnd + gain) continue; // the second car has to take you further
      const hopKm = haversineKm(first.to.lat, first.to.lon, second.from.lat, second.from.lon);
      if (hopKm > maxHop) continue;
      const carKm = aEnd - aStart + (bEnd - Math.max(bStart, aEnd)); // a stretch both cars cover counts once
      if (carKm < bestSingle + gain) continue;
      // the pair of cars with the shortest wait (then the earliest start)
      let best: { startAt: Date; waitMin: number } | null = null;
      for (const carA of first.cars) {
        for (const carB of second.cars) {
          const t = timeChange(carA, carB, drive, changeMinutes(hopKm), opts.now);
          if (!t || t.waitMin > maxWait) continue;
          if (!best || t.waitMin < best.waitMin || (t.waitMin === best.waitMin && t.startAt < best.startAt)) best = t;
        }
      }
      if (!best) continue;
      chains.push({
        first,
        second,
        carKm,
        hopKm,
        startAt: best.startAt,
        waitMin: best.waitMin,
        // an hour of waiting weighs like 10 km not covered, a km between the cars like 2
        score: carKm - 0.5 * (a.pickupKm + (b.dropoffOffKm ?? 0)) - 2 * hopKm - best.waitMin / 6,
      });
    }
  }
  return chains.sort((x, y) => y.score - x.score);
}
