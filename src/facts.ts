// Facts about a trip that are worked out rather than sent by the sites: how far and how long the drive is, how much
// room the site's limits leave, the latest you can set off, and which cars on a route are really the same offer.

import { shortModel } from './carinfo';
import { count, tr } from './i18n';
import type { CarOffer, Corridor } from './types';

/** What the looked-up road says about a route. */
export interface Road {
  km?: number;
  min?: number;
  /** main roads as the routing server names them, e.g. "70, E 18" */
  via?: string;
}

export interface Drive {
  km: number | null;
  min: number | null;
  /** true when the numbers come from the looked-up road rather than from the site */
  fromRoad: boolean;
}

/** Distance and driving time of a route: the site's own estimate if it gives one, otherwise the fastest road. */
export function driveOf(c: Pick<Corridor, 'estKm' | 'estMin'>, road: Road | null | undefined): Drive {
  if (c.estKm != null) return { km: c.estKm, min: c.estMin ?? road?.min ?? null, fromRoad: false };
  return { km: road?.km ?? null, min: road?.min ?? null, fromRoad: road?.km != null };
}

export interface Margins {
  /** km you may drive beyond the fastest road (the site's limit minus the distance), or null if there is no limit */
  spareKm: number | null;
  /** minutes of driving allowed beyond the fastest road */
  spareMin: number | null;
  /** the latest you can set off and still hand the car back in time, or null if there is no return deadline */
  latestStart: Date | null;
}

/** How much room a car's limits leave around the drive. */
export function marginsOf(car: Pick<CarOffer, 'maxKm' | 'maxMin' | 'returnBy'>, drive: Drive): Margins {
  return {
    spareKm: car.maxKm != null && drive.km != null ? Math.round(car.maxKm - drive.km) : null,
    spareMin: car.maxMin != null && drive.min != null ? Math.round(car.maxMin - drive.min) : null,
    latestStart: car.returnBy && drive.min != null ? new Date(car.returnBy.getTime() - drive.min * 60000) : null,
  };
}

export interface CarGroup {
  /** the first car of the group stands for all of them */
  car: CarOffer;
  /** how many separate cars share these details */
  count: number;
}

/**
 * Cars on one route that are the same in every way you can see (model, times, limits, notes, booking link) are
 * shown once with a count, instead of the same block five times over.
 */
export function groupCars(cars: CarOffer[]): CarGroup[] {
  const groups = new Map<string, { car: CarOffer; offers: Set<string> }>();
  for (const car of cars) {
    const key = JSON.stringify([
      car.modelLabel,
      car.kind,
      car.transmission,
      car.availableFrom.getTime(),
      car.offerExpires.getTime(),
      car.returnBy?.getTime() ?? null,
      car.maxKm,
      car.maxMin,
      car.notes,
      car.terms,
      car.tags,
      car.bookUrl,
      car.alsoOfferedTo.map((s) => s.code).sort(),
    ]);
    const g = groups.get(key);
    if (g) g.offers.add(car.offerId);
    else groups.set(key, { car, offers: new Set([car.offerId]) });
  }
  return [...groups.values()].map((g) => ({ car: g.car, count: g.offers.size }));
}

/** The car models on a route in a few words: "Renault Austral", or "Volvo XC40 +2" when there are several. */
export function modelsLine(cars: (Pick<CarOffer, 'modelLabel'> & { name?: string })[]): string {
  const names = [...new Set(cars.map((x) => x.name || shortModel(x.modelLabel)).filter(Boolean))];
  if (!names.length) return '';
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}

/** What changed between two checks, in one sentence for the message after a refresh. */
export function changeSummary(appeared: number, gone: number): string {
  const parts: string[] = [];
  if (appeared) parts.push(count(appeared, ['new trip', 'new trips'], ['ny resa', 'nya resor']));
  if (gone) parts.push(count(gone, ['trip is gone', 'trips are gone'], ['resa är borta', 'resor är borta']));
  return parts.length ? `${parts.join(tr(' and ', ' och '))}.` : tr('Nothing has changed since the last check.', 'Inget har ändrats sedan förra kontrollen.');
}
