import { KIND_LABEL, tagText } from './carinfo';
import { h } from './dom';
import { driveOf, groupCars, marginsOf, type Drive, type Road } from './facts';
import { fmtHours, fmtKm, fmtMinutes, fmtSpan, fmtTime, fmtVia, fmtWhen, fmtWhenMid, openState, TZ, WEEKDAYS, weekdayIndex } from './format';
import { count as countOf, lang, locale, nCars, tr } from './i18n';
import { icon, type IconName } from './icons';
import { haversineKm, isMyLocation, transitLink, type Place, type PlanMatch } from './plan';
import { stationHeading, stationLabel } from './normalize';
import { PROVIDERS } from './providers';
import { setLineVars } from './shades';
import { bestOption, transitSentence, type TransitState } from './transit';
import type { CarOffer, Corridor, Station } from './types';
import { TRANSIT_SOURCES } from '../server/geo-core.mjs';

export interface PanelPlan {
  match: PlanMatch;
  from: Place | null;
  to: Place | null;
  totalKm: number | null;
  byRoad: boolean;
  /** other trips this one combines with, two cars in a row: `then` continues after this trip, `first` comes before it */
  chains?: { role: 'then' | 'first'; other: Corridor; carKm: number }[];
}

export interface PanelHandlers {
  onClose(): void;
  onSelectCorridor(id: string): void;
  onSelectStation(code: string): void;
  /** train and bus journeys between two points leaving at `when` or later (looked up in the background) */
  transit?(from: { lat: number; lon: number }, to: { lat: number; lon: number }, when: Date): TransitState | null;
}

/** A link that opens the map with this trip selected. */
export function tripUrl(id: string): string {
  return `${location.origin}${location.pathname}#trip=${encodeURIComponent(id)}`;
}

function closeButton(onClose: () => void) {
  return h('button', { type: 'button', class: 'icon-btn panel-close', 'aria-label': tr('Close details', 'Stäng detaljer'), onclick: onClose }, '×');
}

function statusLine(c: Corridor, now: Date) {
  if (c.status === 'now') {
    const left = c.soonestExpiry.getTime() - now.getTime();
    return c.expiresSoon
      ? tr(`Available now. The first pickup window ends in ${fmtSpan(left)}.`, `Tillgänglig nu. Första hämtfönstret stänger om ${fmtSpan(left)}.`)
      : tr('Available now', 'Tillgänglig nu');
  }
  const wait = fmtSpan(c.earliestFrom.getTime() - now.getTime());
  return tr(`Opens ${fmtWhenMid(c.earliestFrom, now)}, in ${wait}`, `Öppnar ${fmtWhenMid(c.earliestFrom, now)}, om ${wait}`);
}

const providerTag = (c: { provider: Corridor['provider'] }) => h('span', { class: 'ptag', 'data-provider': c.provider }, PROVIDERS[c.provider].name);

const mapsPoint = (s: { lat: number; lon: number }) => `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`;

/** One number with its label: the trip at a glance. */
function fact(name: IconName, value: string, label: string, tone = '') {
  return h('div', { class: `fact${tone ? ` ${tone}` : ''}` }, icon(name), h('strong', null, value), h('span', null, label));
}

/** Share the trip (phones open their share sheet; elsewhere the link is copied). */
function shareButton(c: Corridor) {
  const label = h('span', null, tr('Share', 'Dela'));
  const btn = h('button', { type: 'button', class: 'btn-action' }, icon('share'), label);
  btn.addEventListener('click', async () => {
    const url = tripUrl(c.id);
    const title = `${tr('Free car trip', 'Gratis bilresa')}: ${c.from.place} → ${c.to.place}`;
    try {
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      label.textContent = tr('Link copied', 'Länken kopierad');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return; // the share sheet was closed
      label.textContent = tr('Couldn’t copy', 'Kunde inte kopiera');
    }
    btn.classList.add('flash');
    window.setTimeout(() => {
      label.textContent = tr('Share', 'Dela');
      btn.classList.remove('flash');
    }, 2200);
  });
  return btn;
}

/**
 * @param road distance, time and main roads of the looked-up road, used when the provider doesn't give its own estimate
 * @param fresh the panel was just opened for this trip, so its parts animate in (not on every refresh)
 */
export function renderCorridorPanel(
  el: HTMLElement,
  c: Corridor,
  now: Date,
  handlers: PanelHandlers,
  fresh = true,
  plan: PanelPlan | null = null,
  road: Road | null = null,
) {
  const meta = PROVIDERS[c.provider];
  const drive = driveOf(c, road);
  const via = fmtVia(road?.via);
  // One booking link for the whole route if every car shares it (Hertz); otherwise each car gets its own (DriveBack)
  const urls = new Set(c.cars.map((x) => x.bookUrl));
  const sharedUrl = urls.size === 1 ? [...urls][0] : meta.site;
  const groups = groupCars(c.cars);
  const left = c.soonestExpiry.getTime() - now.getTime();
  const opensIn = c.earliestFrom.getTime() - now.getTime();
  const roadNote = via
    ? tr(`Fastest road: via ${via}.`, `Snabbaste vägen: via ${via}.`)
    : drive.km == null
      ? tr('The road is being looked up: distance and driving time appear in a moment.', 'Vägen slås upp: avstånd och körtid visas om en stund.')
      : drive.fromRoad
        ? tr('Distance and time are for the fastest road.', 'Avstånd och tid gäller snabbaste vägen.')
        : '';
  const head = h(
    'div',
    { class: 'panel-head', 'data-provider': c.provider },
    closeButton(handlers.onClose),
    providerTag(c),
    h('p', { class: `panel-status status-${c.status}${c.expiresSoon ? ' expiring' : ''}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), statusLine(c, now)),
    h('h2', { class: 'panel-title', tabindex: '-1' }, h('span', null, c.from.place), h('span', { class: 'arrow', 'aria-label': tr('to', 'till') }, ' → '), h('span', null, c.to.place)),
    // The trip as a line: pick-up on the left, drop-off on the right, in the colour of its line on the map
    h(
      'div',
      { class: 'strip', 'aria-label': `${c.from.short} ${tr('to', 'till')} ${c.to.short}` },
      h('span', { class: 'strip-line', 'aria-hidden': 'true' }, h('i')),
      h('span', { class: 'strip-end' }, h('span', { class: 'strip-label' }, tr('Pick up', 'Hämta')), h('span', { class: 'strip-name' }, c.from.short)),
      h('span', { class: 'strip-end strip-to' }, h('span', { class: 'strip-label' }, tr('Drop off', 'Lämna')), h('span', { class: 'strip-name' }, c.to.short)),
    ),
    h(
      'div',
      { class: 'facts' },
      fact('road', drive.km != null ? fmtKm(drive.km) : '–', tr('Distance', 'Avstånd')),
      fact('clock', drive.min != null ? fmtMinutes(drive.min) : '–', tr('Driving', 'Körtid')),
      fact('car', String(c.carCount), c.carCount === 1 ? tr('Car', 'Bil') : tr('Cars', 'Bilar')),
      c.status === 'now'
        ? fact('hourglass', fmtSpan(left), tr('Left to pick up', 'Kvar att hämta'), c.expiresSoon ? 'warn' : '')
        : fact('hourglass', fmtSpan(opensIn), tr('Until it opens', 'Till öppning')),
    ),
    roadNote ? h('p', { class: 'panel-via' }, roadNote) : null,
    h(
      'div',
      { class: 'panel-actions' },
      h(
        'a',
        {
          class: 'btn-action',
          href: `https://www.google.com/maps/dir/?api=1&origin=${mapsPoint(c.from)}&destination=${mapsPoint(c.to)}&travelmode=driving`,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        icon('directions'),
        h('span', null, tr('Driving directions', 'Vägbeskrivning')),
      ),
      shareButton(c),
    ),
  );
  setLineVars(head, c.provider, c.shade);
  el.classList.toggle('fresh', fresh);
  const wasOpen = fresh ? [] : [...el.querySelectorAll('details')].map((d) => d.open);
  el.replaceChildren(
    head,
    ...(plan ? [renderTripPlan(c, plan, drive, handlers, now)] : []),
    h(
      'section',
      { class: 'panel-section', 'aria-label': tr('Cars', 'Bilar'), 'data-provider': c.provider },
      h('h3', { class: 'section-title' }, groups.length === c.carCount ? nCars(c.carCount) : `${nCars(c.carCount)}, ${countOf(groups.length, ['kind', 'kinds'], ['sort', 'sorter'])}`),
      h('ol', { class: 'cars' }, groups.map((g) => h('li', null, renderCar(g.car, g.count, now, handlers, c, urls.size > 1, drive)))),
      meta.notes.length ? h('ul', { class: 'provider-notes' }, meta.notes.map((n) => h('li', null, n))) : null,
    ),
    h(
      'section',
      { class: 'panel-section stations', 'aria-label': tr('Stations', 'Stationer') },
      renderStation(tr('Pick up at', 'Hämta på'), c.from, now, handlers),
      renderStation(tr('Drop off at', 'Lämna på'), c.to, now, handlers),
    ),
    h(
      'div',
      { class: 'panel-foot', 'data-provider': c.provider },
      h('a', { class: 'btn-primary', href: sharedUrl, target: '_blank', rel: 'noopener noreferrer' }, h('span', null, urls.size === 1 ? meta.bookLabel : tr(`Open ${meta.siteLabel}`, `Öppna ${meta.siteLabel}`)), icon('external')),
      h('p', { class: 'muted small' }, `${meta.bookNote} ${tr('Bookings can’t be made from this map.', 'Det går inte att boka från den här kartan.')}`),
    ),
  );
  if (fresh) {
    el.scrollTop = 0;
    (el.querySelector('.panel-title') as HTMLElement | null)?.focus({ preventScroll: true });
  } else {
    const details = [...el.querySelectorAll('details')];
    if (details.length === wasOpen.length) details.forEach((d, i) => (d.open = wasOpen[i]));
  }
}

const placeName = (p: Place) => (isMyLocation(p.label) ? tr('where you are', 'där du är') : p.label);

/** Real train and bus times for a step, once they've been looked up. */
function transitLine(state: TransitState | null | undefined, now: Date) {
  if (!state) return null;
  if (state.status === 'loading') return h('p', { class: 'leg-transit-time loading' }, tr('Looking up trains and buses…', 'Söker tåg och bussar…'));
  if (state.status === 'failed') return null;
  const best = bestOption(state);
  return h('p', { class: 'leg-transit-time' }, best ? transitSentence(best, now) : tr('No train or bus was found around that time.', 'Inget tåg eller buss hittades runt den tiden.'));
}

/** Step-by-step: get to the car by train or bus, drive, then continue to where you're going. */
function renderTripPlan(c: Corridor, plan: PanelPlan, drive: Drive, handlers: PanelHandlers, now: Date) {
  const { match: m, from, to } = plan;
  const steps: HTMLElement[] = [];
  let looked = false; // any train or bus times shown (they need their source named)
  // When you'd leave for the car: now if it can be taken, otherwise a couple of hours before it opens
  const setOff = new Date(Math.max(now.getTime(), c.earliestFrom.getTime() - 2 * 3600e3));
  let atPickup = Math.max(now.getTime(), c.earliestFrom.getTime());
  const link = (a: { lat: number; lon: number }, b: { lat: number; lon: number }, text: string) =>
    h('a', { class: 'leg-link', href: transitLink(a, b), target: '_blank', rel: 'noopener noreferrer' }, text);

  if (from) {
    const near = m.mode === 'near' ? m.pickupKm : haversine(from, c.from);
    const close = near < 1;
    const detail = close
      ? m.mode === 'route'
        ? tr('Right by your starting point.', 'Precis vid din startpunkt.')
        : tr('Right by you.', 'Precis vid dig.')
      : m.mode === 'route' && m.pickupAlongKm! >= 5
        ? tr(
            `About ${fmtKm(m.pickupAlongKm!)} into your trip${m.pickupKm >= 2 ? `, ${fmtKm(m.pickupKm)} off your route` : ''}. Roughly ${fmtKm(near)} from ${placeName(from)} as the crow flies.`,
            `Ungefär ${fmtKm(m.pickupAlongKm!)} in på din resa${m.pickupKm >= 2 ? `, ${fmtKm(m.pickupKm)} från din rutt` : ''}. Cirka ${fmtKm(near)} från ${placeName(from)} fågelvägen.`,
          )
        : tr(`About ${fmtKm(near)} from ${placeName(from)} as the crow flies.`, `Ungefär ${fmtKm(near)} från ${placeName(from)} fågelvägen.`);
    // under a couple of km you walk; otherwise ask the journey planner
    const there = near >= 2 ? handlers.transit?.(from, c.from, setOff) : null;
    const best = bestOption(there);
    if (best) atPickup = Math.max(atPickup, Date.parse(best.arrives));
    if (there) looked = true;
    steps.push(
      h(
        'li',
        { class: 'leg leg-transit' },
        h('p', { class: 'leg-title' }, tr(`Get to ${c.from.short}`, `Ta dig till ${c.from.short}`)),
        h('p', { class: 'leg-detail' }, detail),
        transitLine(there, now),
        close ? null : link(from, c.from, tr('Train and bus directions', 'Vägbeskrivning med tåg och buss')),
      ),
    );
  }

  const carText =
    m.mode === 'route' && m.carKm != null
      ? tr(
          `The car covers about ${fmtKm(m.carKm)} of your ${plan.totalKm ? `${fmtKm(plan.totalKm)} ` : ''}trip${plan.byRoad ? '' : ' (straight-line estimate)'}.`,
          `Bilen täcker ungefär ${fmtKm(m.carKm)} av din resa${plan.totalKm ? ` på ${fmtKm(plan.totalKm)}` : ''}${plan.byRoad ? '' : ' (uppskattat fågelvägen)'}.`,
        )
      : drive.km != null
        ? tr(
            `About ${fmtKm(drive.km)}${drive.min != null ? ` and ${fmtMinutes(drive.min)}` : ''} of driving.`,
            `Ungefär ${fmtKm(drive.km)}${drive.min != null ? ` och ${fmtMinutes(drive.min)}` : ''} körning.`,
          )
        : tr(`Drive the ${PROVIDERS[c.provider].short} car to its drop-off.`, `Kör ${PROVIDERS[c.provider].short}-bilen till lämningsplatsen.`);
  steps.push(h('li', { class: 'leg leg-drive' }, h('p', { class: 'leg-title' }, tr(`Drive to ${c.to.short}`, `Kör till ${c.to.short}`)), h('p', { class: 'leg-detail' }, carText)));

  if (to) {
    const left = m.dropoffToDestKm ?? haversine(to, c.to);
    // you reach the drop-off after the drive (guessed from the distance until the road has been looked up)
    const driveMin = drive.min ?? ((haversine(c.from, c.to) * 1.3) / 75) * 60;
    const onward = left >= 2 ? handlers.transit?.(c.to, to, new Date(atPickup + driveMin * 60000)) : null;
    if (onward) looked = true;
    steps.push(
      h(
        'li',
        { class: 'leg leg-transit' },
        h('p', { class: 'leg-title' }, left < 1 ? tr(`You're at ${to.label}`, `Du är framme i ${to.label}`) : tr(`Continue to ${to.label}`, `Fortsätt till ${to.label}`)),
        h(
          'p',
          { class: 'leg-detail' },
          left < 1
            ? tr('The drop-off is right by your destination.', 'Lämningsplatsen ligger precis vid ditt mål.')
            : tr(`About ${fmtKm(left)} from the drop-off as the crow flies.`, `Ungefär ${fmtKm(left)} från lämningsplatsen fågelvägen.`),
        ),
        transitLine(onward, now),
        left < 1 ? null : link(c.to, to, tr('Train and bus directions', 'Vägbeskrivning med tåg och buss')),
      ),
    );
  }

  return h(
    'section',
    { class: 'panel-section trip-plan', 'aria-label': tr('Your trip', 'Din resa'), 'data-provider': c.provider },
    h('h3', { class: 'section-title' }, tr('Your trip', 'Din resa')),
    h('ol', { class: 'legs' }, steps),
    plan.chains?.length
      ? h(
          'div',
          { class: 'chain-links' },
          plan.chains.map((ch) =>
            h(
              'p',
              null,
              ch.role === 'then' ? tr('Goes further with a second car: ', 'Kommer längre med en andra bil: ') : tr('Can be your second car, after ', 'Kan vara din andra bil, efter '),
              h('button', { type: 'button', class: 'link', onclick: () => handlers.onSelectCorridor(ch.other.id) }, `${ch.other.from.place} → ${ch.other.to.place}`),
              tr(`. Together they cover ${fmtKm(ch.carKm)} of your trip.`, `. Tillsammans täcker de ${fmtKm(ch.carKm)} av din resa.`),
            ),
          ),
        )
      : null,
    looked
      ? h(
          'p',
          { class: 'muted small transit-source' },
          tr('Train and bus times are examples from public timetables, via ', 'Tåg- och busstider är exempel ur offentliga tidtabeller, via '),
          h('a', { href: TRANSIT_SOURCES, target: '_blank', rel: 'noopener noreferrer' }, 'Transitous'),
          tr('. Check with the operator before you travel.', '. Kontrollera hos trafikbolaget innan du reser.'),
        )
      : null,
  );
}

const haversine = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => haversineKm(a.lat, a.lon, b.lat, b.lon);

// The sites' terms are worded by the adapters in English; in Swedish they are put back
const TERM_SV: Record<string, string> = { Licence: 'Körkort', 'Minimum age': 'Lägsta ålder', Deductible: 'Självrisk', Deposit: 'Deposition' };
const termLabel = (label: string) => (lang === 'sv' ? (TERM_SV[label] ?? label) : label);
const termValue = (value: string) => (lang === 'sv' ? value.replace(/, held at least (\d+) years?/, ', innehaft i minst $1 år') : value);

/** `count`: how many separate cars on this route share exactly these details. */
function renderCar(car: CarOffer, count: number, now: Date, handlers: PanelHandlers, c: Corridor, ownLink: boolean, drive: Drive) {
  const meta = PROVIDERS[car.provider];
  const chips = [
    car.kind !== 'unknown' ? h('span', { class: `chip kind-${car.kind}` }, KIND_LABEL[car.kind]) : null,
    car.transmission ? h('span', { class: 'chip' }, tagText(car.transmission)) : null,
    car.awd ? h('span', { class: 'chip' }, tagText('AWD')) : null,
    ...car.tags.map((t) => h('span', { class: `chip${t.tone === 'warn' ? ' chip-warn' : ''}` }, tagText(t.label))),
  ];
  const opensIn = car.availableFrom.getTime() - now.getTime();
  const endsIn = car.offerExpires.getTime() - now.getTime();
  const margins = marginsOf(car, drive);
  const spare = (n: number | null, text: (n: number) => string) => (n == null ? null : h('span', { class: `rel${n < 0 ? ' warn' : ''}` }, n < 0 ? tr('less than the fastest road needs', 'mindre än snabbaste vägen kräver') : tr(`${text(n)} to spare`, `${text(n)} till godo`)));
  const limits = [
    car.maxKm != null ? h('div', null, h('dt', null, tr('Max distance', 'Maxsträcka')), h('dd', null, `${car.maxKm} km`, spare(margins.spareKm, (n) => `${n} km`))) : null,
    car.maxMin != null ? h('div', null, h('dt', null, tr('Max driving time', 'Max körtid')), h('dd', null, fmtMinutes(car.maxMin), spare(margins.spareMin, (n) => fmtMinutes(n)))) : null,
    ...car.terms.map((t) => h('div', null, h('dt', null, termLabel(t.label)), h('dd', null, termValue(t.value)))),
  ].filter((x): x is HTMLDivElement => !!x);
  // The latest you can set off and still hand the car back in time (only when there is a return deadline)
  const start = margins.latestStart;
  const tooLate = !!start && start.getTime() < Math.max(now.getTime(), car.availableFrom.getTime());
  return h(
    'article',
    { class: `car status-${car.status}` },
    h(
      'h3',
      { class: 'car-model' },
      // the car's name, then what else the site says about it in smaller type
      h('span', null, car.name || tr('Car model not specified', 'Bilmodell anges inte'), car.name && car.trim ? h('small', { class: 'car-trim' }, car.trim) : null),
      count > 1 ? h('span', { class: 'car-count', title: tr(`${count} cars with exactly these details`, `${count} bilar med exakt samma uppgifter`) }, `× ${count}`) : null,
    ),
    h('div', { class: 'chips' }, chips),
    renderTimeline(car, now),
    h(
      'dl',
      { class: 'times' },
      h(
        'div',
        null,
        h('dt', null, tr('Available from', 'Tillgänglig från')),
        h('dd', null, fmtWhen(car.availableFrom, now), h('span', { class: 'rel' }, opensIn > 0 ? tr(`in ${fmtSpan(opensIn)}`, `om ${fmtSpan(opensIn)}`) : tr('open now', 'öppen nu'))),
      ),
      h('div', null, h('dt', null, meta.expiresLabel), h('dd', null, fmtWhen(car.offerExpires, now), h('span', { class: 'rel' }, tr(`${fmtSpan(endsIn)} left`, `${fmtSpan(endsIn)} kvar`)))),
      car.returnBy ? h('div', null, h('dt', null, tr('Return by', 'Återlämnas senast')), h('dd', null, fmtWhen(car.returnBy, now))) : null,
      start
        ? h(
            'div',
            null,
            h('dt', null, tr('Set off by', 'Åk senast')),
            h(
              'dd',
              null,
              fmtWhen(start, now),
              h(
                'span',
                { class: `rel${tooLate ? ' warn' : ''}` },
                tooLate
                  ? tr('the drive may no longer fit before the return', 'körningen hinns kanske inte med före återlämningen')
                  : tr(`to return it in time (${fmtMinutes(drive.min)} drive)`, `för att hinna lämna tillbaka i tid (${fmtMinutes(drive.min)} körning)`),
              ),
            ),
          )
        : null,
    ),
    limits.length ? h('dl', { class: 'limits' }, limits) : null,
    car.notes.length ? h('p', { class: 'note' }, tr(`Note from ${meta.short}: `, `Kommentar från ${meta.short}: `), h('q', null, car.notes.join('; '))) : null,
    car.alsoOfferedTo.length
      ? h(
          'p',
          { class: 'shared' },
          count > 1 ? tr('These cars are also offered to ', 'De här bilarna erbjuds också till ') : tr('This car is also offered to ', 'Den här bilen erbjuds också till '),
          car.alsoOfferedTo.map((s, i) => [
            i ? (i === car.alsoOfferedTo.length - 1 ? tr(' and ', ' och ') : ', ') : '',
            h('button', { type: 'button', class: 'link', onclick: () => handlers.onSelectCorridor(`${c.from.code}>${s.code}`) }, stationLabel(s)),
          ]),
          tr('. Booking one destination removes the others.', '. Bokar du ett mål försvinner de andra.'),
        )
      : null,
    ownLink ? h('a', { class: 'car-book', href: car.bookUrl, target: '_blank', rel: 'noopener noreferrer' }, meta.bookLabel) : null,
  );
}

/** Bar from now (or opening) to the end of the pickup window, or the return deadline if there is one. */
function renderTimeline(car: CarOffer, now: Date) {
  const start = Math.min(now.getTime(), car.availableFrom.getTime());
  const end = Math.max(car.returnBy?.getTime() ?? 0, car.offerExpires.getTime(), start + 3600e3);
  const span = end - start;
  const pct = (t: number) => `${(((Math.min(Math.max(t, start), end) - start) / span) * 100).toFixed(2)}%`;
  const ticks: HTMLElement[] = [];
  const dayFmt = new Intl.DateTimeFormat(locale, { timeZone: TZ, weekday: 'short' });
  const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
  const startHour = Math.ceil(start / 3600e3) * 3600e3;
  const days = span / 864e5;
  for (let t = startHour; t < end; t += 3600e3) {
    if (hourFmt.format(t) === '00') {
      ticks.push(h('span', { class: 'tick', style: { left: pct(t) } }, days <= 9 ? h('span', null, dayFmt.format(t)) : null));
    }
  }
  const openLeft = pct(car.availableFrom.getTime());
  const openRight = pct(car.offerExpires.getTime());
  const label = tr(
    `Pickup window from ${fmtWhenMid(car.availableFrom, now)} until ${fmtWhenMid(car.offerExpires, now)}${car.returnBy ? `, return by ${fmtWhenMid(car.returnBy, now)}` : ''}`,
    `Hämtfönster från ${fmtWhenMid(car.availableFrom, now)} till ${fmtWhenMid(car.offerExpires, now)}${car.returnBy ? `, återlämnas senast ${fmtWhenMid(car.returnBy, now)}` : ''}`,
  );
  return h(
    'div',
    { class: 'timeline', role: 'img', 'aria-label': label },
    h(
      'div',
      { class: 'track' },
      h('span', { class: 'seg seg-open', style: { left: openLeft, width: `calc(${openRight} - ${openLeft})` } }),
      car.returnBy ? h('span', { class: 'seg seg-return', style: { left: openRight, right: '0' } }) : null,
      ...ticks,
      now.getTime() >= start && now.getTime() <= end ? h('span', { class: 'now-mark', style: { left: pct(now.getTime()) } }, h('span', null, tr('now', 'nu'))) : null,
    ),
    h(
      'div',
      { class: 'timeline-legend' },
      h('span', { class: 'lg lg-open' }, tr('Pickup window', 'Hämtfönster')),
      car.returnBy ? h('span', { class: 'lg lg-return' }, tr('Until return deadline', 'Till sista återlämning')) : null,
    ),
  );
}

function precisionNote(s: Station) {
  if (s.precision === 'exact') return null;
  return h(
    'p',
    { class: 'approx' },
    s.precision === 'address'
      ? tr('Map position looked up from the street address. Check the address before you go.', 'Kartpositionen är framsökt från gatuadressen. Kontrollera adressen innan du åker.')
      : tr(`Only the town is known for sure, so the dot sits in ${s.place}. Check the address before you go.`, `Bara orten är säker, så punkten ligger i ${s.place}. Kontrollera adressen innan du åker.`),
  );
}

/** "Open now, closes 18:00" with a lit dot, or "Closed now, opens tomorrow 07:00". */
function openLine(s: Station, now: Date) {
  const state = openState(s.hours, now);
  if (!state) return null;
  return h('p', { class: `open-state${state.open ? ' open' : ''}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), state.text);
}

function renderStation(label: string, s: Station, now: Date, handlers: PanelHandlers) {
  const today = weekdayIndex(now);
  const heading = stationHeading(s);
  const info = [
    s.info.location ? [tr('Finding the key', 'Hitta nyckeln'), s.info.location] : null,
    s.info.parking ? [tr('Where the car is parked', 'Var bilen står'), s.info.parking] : null,
    s.info.return ? [tr('Returning the car', 'Lämna tillbaka bilen'), s.info.return] : null,
    s.info.dropOff ? [tr('Drop-off', 'Avlämning'), s.info.dropOff] : null,
    s.info.misc ? [tr('Other', 'Övrigt'), s.info.misc] : null,
  ].filter((x): x is string[] => !!x);
  const hours = s.hours;
  const mapsLink = h(
    'a',
    {
      href: s.precision === 'exact' || !s.address ? `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}`,
      target: '_blank',
      rel: 'noopener noreferrer',
    },
    tr('Open in Google Maps', 'Öppna i Google Maps'),
  );
  return h(
    'div',
    { class: 'station' },
    h('p', { class: 'station-label' }, label),
    h('h3', null, h('button', { type: 'button', class: 'link station-name', title: tr('Show only the trips to and from here', 'Visa bara resorna till och härifrån'), onclick: () => handlers.onSelectStation(s.code) }, heading.title)),
    heading.sub ? h('p', { class: 'muted' }, heading.sub) : null,
    precisionNote(s),
    openLine(s, now),
    hours ? h('p', { class: 'muted' }, `${tr('Today', 'I dag')}: ${fmtHours(hours[today] ?? null)}`) : null,
    s.phone ? h('p', null, h('a', { href: `tel:${s.phone.replace(/[^\d+]/g, '')}` }, s.phone)) : null,
    s.kiosk ? h('p', { class: 'kiosk' }, tr('Self-service kiosk: you can get the key outside opening hours.', 'Självbetjäningskiosk: du kan hämta nyckeln utanför öppettiderna.')) : null,
    hours || info.length
      ? h(
          'details',
          { class: 'more' },
          h('summary', null, hours ? tr('Opening hours and directions', 'Öppettider och vägbeskrivning') : tr('Directions', 'Vägbeskrivning')),
          hours
            ? h(
                'table',
                { class: 'hours' },
                h(
                  'tbody',
                  null,
                  WEEKDAYS.map((d, i) => h('tr', { class: i === today ? 'today' : null }, h('th', { scope: 'row' }, d), h('td', null, fmtHours(hours[i] ?? null)))),
                ),
              )
            : null,
          info.map(([title, text]) => h('div', { class: 'info' }, h('h4', null, title), h('p', null, text))),
          h('p', null, mapsLink),
        )
      : h('p', null, mapsLink),
  );
}

export function renderStationPanel(
  el: HTMLElement,
  s: Station,
  outgoing: Corridor[],
  incoming: Corridor[],
  now: Date,
  handlers: PanelHandlers & { onShowAll(): void },
  fresh = true,
) {
  const row = (c: Corridor, other: Station) =>
    h(
      'li',
      null,
      setLineVars(
        h(
          'button',
          { type: 'button', class: `route-row status-${c.status}${c.expiresSoon ? ' expiring' : ''}`, 'data-provider': c.provider, onclick: () => handlers.onSelectCorridor(c.id) },
          h('span', { class: 'stripe', 'aria-hidden': 'true' }),
          h('span', { class: 'route-main' }, h('span', { class: 'route-title' }, other.place), h('span', { class: 'route-sub' }, c.status === 'now' ? tr('Available now', 'Tillgänglig nu') : tr(`Opens ${fmtWhenMid(c.earliestFrom, now)}`, `Öppnar ${fmtWhenMid(c.earliestFrom, now)}`))),
          h('span', { class: 'route-count' }, h('strong', null, String(c.carCount)), h('span', null, c.carCount === 1 ? tr('car', 'bil') : tr('cars', 'bilar'))),
        ),
        c.provider,
        c.shade,
      ),
    );
  el.classList.toggle('fresh', fresh);
  el.replaceChildren(
    h(
      'div',
      { class: 'panel-head', 'data-provider': s.provider },
      closeButton(handlers.onClose),
      providerTag(s),
      h('h2', { class: 'panel-title', tabindex: '-1' }, stationHeading(s).title),
      stationHeading(s).sub ? h('p', { class: 'panel-sub' }, stationHeading(s).sub) : null,
      h(
        'p',
        { class: 'panel-meta' },
        `${countOf(s.outCars, ['car leaves', 'cars leave'], ['bil åker', 'bilar åker'])} ${tr('from here and', 'härifrån och')} ${countOf(s.inCars, ['arrives', 'arrive'], ['kommer hit', 'kommer hit'])}.`,
      ),
      h('button', { type: 'button', class: 'btn-ghost', onclick: handlers.onShowAll }, tr('Show all trips again', 'Visa alla resor igen')),
    ),
    h(
      'section',
      { class: 'panel-section' },
      h('h3', { class: 'section-title' }, tr('Trips from here', 'Resor härifrån')),
      outgoing.length
        ? h('ul', { class: 'route-list' }, outgoing.map((c) => row(c, c.to)))
        : h('p', { class: 'muted' }, tr('No trips leave from here with the current filters.', 'Inga resor går härifrån med nuvarande filter.')),
    ),
    ...(incoming.length
      ? [h('section', { class: 'panel-section' }, h('h3', { class: 'section-title' }, tr('Trips ending here', 'Resor som slutar här')), h('ul', { class: 'route-list' }, incoming.map((c) => row(c, c.from))))]
      : []),
    h('section', { class: 'panel-section stations' }, renderStationDetails(s, now)),
  );
  if (fresh) {
    el.scrollTop = 0;
    (el.querySelector('.panel-title') as HTMLElement | null)?.focus({ preventScroll: true });
  }
}

function renderStationDetails(s: Station, now: Date) {
  const today = weekdayIndex(now);
  const hours = s.hours;
  return h(
    'div',
    { class: 'station' },
    precisionNote(s),
    openLine(s, now),
    s.phone ? h('p', null, h('a', { href: `tel:${s.phone.replace(/[^\d+]/g, '')}` }, s.phone)) : null,
    s.kiosk ? h('p', { class: 'kiosk' }, tr('Self-service kiosk: you can get the key outside opening hours.', 'Självbetjäningskiosk: du kan hämta nyckeln utanför öppettiderna.')) : null,
    hours
      ? h(
          'table',
          { class: 'hours' },
          h(
            'tbody',
            null,
            WEEKDAYS.map((d, i) => h('tr', { class: i === today ? 'today' : null }, h('th', { scope: 'row' }, d), h('td', null, fmtHours(hours[i] ?? null)))),
          ),
        )
      : null,
    s.info.location ? h('div', { class: 'info' }, h('h4', null, tr('Finding the key', 'Hitta nyckeln')), h('p', null, s.info.location)) : null,
    s.info.parking ? h('div', { class: 'info' }, h('h4', null, tr('Where cars are parked', 'Var bilarna står')), h('p', null, s.info.parking)) : null,
    h('p', { class: 'muted small' }, tr(`Times shown in Swedish time. Last checked ${fmtTime(now)}.`, `Tiderna visas i svensk tid. Senast kontrollerat ${fmtTime(now)}.`)),
  );
}
