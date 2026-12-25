import { KIND_LABEL, tagText } from './carinfo';
import type { Chain } from './chain';
import { h, prefersReducedMotion } from './dom';
import { driveOf, modelsLine, type Road } from './facts';
import { activeExtraFilters, defaultFilters, type Filters, type KindFilter, type SortKey, type When } from './filters';
import { fmtAgo, fmtKm, fmtMinutes, fmtSpan, fmtWhenMid } from './format';
import { lang, nCars, nRoutes, nTrips, setLang, tr } from './i18n';
import { icon, logo } from './icons';
import { createPlacePicker } from './placepicker';
import { planMode, type Place, type PlanMatch, type PlanMode } from './plan';
import { stationLabel } from './normalize';
import { setLineVars } from './shades';
import { theme } from './theme';
import { PROVIDERS, PROVIDER_ORDER, isProvider } from './providers';
import type { Corridor, Model, ProviderId, ProviderStatus, Station } from './types';

const PLAN_KEY = 'hertz-planner.plan';
const TIP_KEY = 'free-car-trips.tip-seen';
const RADIUS_LABEL: Record<PlanMode, [string, string]> = {
  near: [tr('Pick up within', 'Hämta inom'), tr('of you', 'från dig')],
  arrive: [tr('Drop off within', 'Lämna inom'), tr('of your destination', 'från ditt mål')],
  route: [tr('Pick up and drop off within', 'Hämta och lämna inom'), tr('of your route', 'från din rutt')],
};

function loadSavedPlan(): Partial<Filters> {
  try {
    const v = JSON.parse(localStorage.getItem(PLAN_KEY) || 'null');
    if (!v || typeof v !== 'object') return {};
    const ok = (p: unknown): p is Place => !!p && typeof (p as Place).lat === 'number' && typeof (p as Place).lon === 'number' && typeof (p as Place).label === 'string';
    const providers = defaultFilters().providers;
    if (v.providers && typeof v.providers === 'object') for (const [k, on] of Object.entries(v.providers)) if (isProvider(k)) providers[k] = on !== false;
    const d = defaultFilters();
    return {
      fromPlace: ok(v.fromPlace) ? v.fromPlace : null,
      toPlace: ok(v.toPlace) ? v.toPlace : null,
      radiusKm: typeof v.radiusKm === 'number' ? Math.min(300, Math.max(5, v.radiusKm)) : 50,
      providers,
      // (not the "I can leave between" dates: those go out of date by themselves)
      when: ['any', 'now', 'today', 'tomorrow', 'weekend'].includes(v.when) ? v.when : d.when,
      kind: ['any', 'electric', 'plugin', 'fuel'].includes(v.kind) ? v.kind : d.kind,
      automatic: v.automatic === true,
      hideSummer: v.hideSummer === true,
      countries: { se: v.countries?.se !== false, no: v.countries?.no !== false },
    };
  } catch {
    return {};
  }
}

function savePlan(f: Filters) {
  try {
    localStorage.setItem(
      PLAN_KEY,
      JSON.stringify({
        fromPlace: f.fromPlace,
        toPlace: f.toPlace,
        radiusKm: f.radiusKm,
        providers: f.providers,
        when: f.when,
        kind: f.kind,
        automatic: f.automatic,
        hideSummer: f.hideSummer,
        countries: f.countries,
      }),
    );
  } catch {
    /* storage unavailable: the plan just won't be remembered */
  }
}

function tipSeen(): boolean {
  try {
    return localStorage.getItem(TIP_KEY) === '1';
  } catch {
    return true; // can't remember a dismissal, so don't nag
  }
}

export interface SidebarHandlers {
  onFiltersChange(f: Filters): void;
  onSelect(id: string): void;
  onHover(id: string | null): void;
  onRefresh(): void;
  onClearFocus(): void;
  /** a place was picked or cleared (the map re-centres on the plan, and the trips are checked again) */
  onPlanPlacesChange(): void;
  onToggleAlerts(): void;
  /** the sun/moon button was pressed: switch between dark and light */
  onToggleTheme(): void;
  /** the website's "current trips on demand" link was pressed */
  onOpenLive(): void;
  /** phone: you pulled the trip list up or pushed it down */
  onSheet(open: boolean): void;
}

/** Phone: how much of the trip list stays in view when it's down (matches the CSS). */
const SHEET_PEEK = 128;

/**
 * Website only: whether this browser can ask GitHub for current trips. `available`: it could, once connected.
 * Null on the local version, which always asks the sites itself.
 */
export type LiveState = 'connected' | 'available' | null;

/** What the map is doing about fresh trips right now. */
export interface SyncState {
  busy: boolean;
  /** a longer wait is explained in words ("Checking the three sites… about a minute") */
  label?: string | null;
  /** 0–1 when the wait has a known length; otherwise the bar just sweeps */
  progress?: number | null;
}

/** How to word the age of the trips: the local server "updates", the website's trips were "checked" by GitHub. */
export interface Freshness {
  word: 'Updated' | 'Checked';
  /** old enough that some trips may already be taken */
  stale: boolean;
  /** a site is still being asked, so a newer answer is seconds away: say that rather than how old this one is */
  pending?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const toLocalInput = (d: Date | null) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '');
const fromLocalInput = (v: string) => (v ? new Date(v) : null);

export class Sidebar {
  private filters: Filters = { ...defaultFilters(), ...loadSavedPlan() };
  private els!: {
    carsNow: HTMLElement;
    subText: HTMLElement;
    liveDot: HTMLElement;
    liveLink: HTMLButtonElement;
    sync: HTMLElement;
    syncLabel: HTMLElement;
    progress: HTMLElement;
    refresh: HTMLButtonElement;
    list: HTMLUListElement;
    shown: HTMLElement;
    extraCount: HTMLElement;
    focus: HTMLElement;
    planNote: HTMLElement;
    chains: HTMLElement;
    radius: HTMLElement;
    radiusLabel: HTMLElement;
    radiusOut: HTMLElement;
    radiusInput: HTMLInputElement;
    sort: HTMLSelectElement;
    planOption: HTMLOptionElement;
    providers: HTMLElement;
    quick: HTMLElement;
    tip: HTMLElement;
    bell: HTMLButtonElement;
    swap: HTMLButtonElement;
  };
  private statuses: ProviderStatus[] = [];
  private alertsOn = false;
  private rows = new Map<string, HTMLButtonElement>();
  private rowIds = new Set<string>(); // routes in the list last time, so only new ones animate in
  private lastFetched: Date | null = null;
  private freshness: Freshness = { word: 'Updated', stale: false };
  private model: Model | null = null;
  private sync: SyncState = { busy: false };
  private live: LiveState = null;
  private shownCars: number | null = null;
  private providersSig = '';
  private quickSig = '';
  private chainsSig = '';
  private errorText: string | null = null;

  constructor(
    private root: HTMLElement,
    private handlers: SidebarHandlers,
  ) {
    if (planMode(this.filters.fromPlace, this.filters.toPlace)) this.filters.sort = 'plan';
    this.build();
    setInterval(() => this.updateAgo(), 30000);
  }

  /** Filters as they are now (used once at start-up, so a remembered trip plan applies straight away). */
  current(): Filters {
    return { ...this.filters, countries: { ...this.filters.countries } };
  }

  private emit() {
    this.els.extraCount.textContent = activeExtraFilters(this.filters) ? String(activeExtraFilters(this.filters)) : '';
    this.syncPlanControls();
    savePlan(this.filters);
    this.handlers.onFiltersChange(this.current());
  }

  /** Show the distance slider and "best match" sort only while a trip is being planned. */
  private syncPlanControls() {
    const f = this.filters;
    const mode = planMode(f.fromPlace, f.toPlace);
    this.els.radius.hidden = !mode;
    this.els.planOption.hidden = !mode;
    this.els.planOption.disabled = !mode;
    if (mode) {
      const [before, after] = RADIUS_LABEL[mode];
      this.els.radiusLabel.textContent = before;
      this.els.radiusOut.textContent = `${f.radiusKm} km ${after}`;
    }
    // the filled part of the slider track follows the thumb
    this.els.radiusInput.style.setProperty('--fill', `${((f.radiusKm - 5) / 295) * 100}%`);
    if (!mode && f.sort === 'plan') f.sort = 'status';
    this.els.sort.value = f.sort;
    this.els.swap.disabled = !mode; // nothing to swap until a place is picked
    this.renderQuick();
    this.renderTip();
  }

  private placesChanged() {
    const f = this.filters;
    if (planMode(f.fromPlace, f.toPlace)) {
      f.sort = 'plan';
      this.dismissTip();
    }
    this.emit();
    this.handlers.onPlanPlacesChange();
  }

  /** Towns with pick-up points (averaged per town), for instant suggestions. */
  private localPlaces(): (Place & { cars: number })[] {
    if (!this.model) return [];
    const byPlace = new Map<string, Station[]>();
    for (const s of this.model.stations.values()) {
      if (!byPlace.has(s.place)) byPlace.set(s.place, []);
      byPlace.get(s.place)!.push(s);
    }
    return [...byPlace.entries()]
      .map(([label, list]) => ({
        label,
        detail: list.length === 1 ? `${PROVIDERS[list[0].provider].short}: ${list[0].short}` : tr(`${list.length} pick-up points`, `${list.length} hämtställen`),
        lat: list.reduce((a, s) => a + s.lat, 0) / list.length,
        lon: list.reduce((a, s) => a + s.lon, 0) / list.length,
        cars: list.reduce((a, s) => a + s.outCars, 0),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'sv'));
  }

  private build() {
    const f = this.filters;
    const toggle = (label: string, key: 'automatic' | 'hideSummer', cls = '') => {
      const btn = h('button', { type: 'button', class: `toggle ${cls}`, 'aria-pressed': String(f[key]) }, h('span', { class: 'toggle-mark', 'aria-hidden': 'true' }), label);
      btn.addEventListener('click', () => {
        f[key] = !f[key];
        btn.setAttribute('aria-pressed', String(f[key]));
        this.emit();
      });
      return btn;
    };
    const country = (label: string, key: 'se' | 'no') => {
      const btn = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(f.countries[key]) }, h('span', { class: 'toggle-mark', 'aria-hidden': 'true' }), label);
      btn.addEventListener('click', () => {
        f.countries[key] = !f.countries[key];
        btn.setAttribute('aria-pressed', String(f.countries[key]));
        this.emit();
      });
      return btn;
    };
    const place = (label: string, key: 'from' | 'to', placeholder: string, locate: boolean, trailing: HTMLElement | null = null) =>
      createPlacePicker({
        id: `hp-${key}`,
        label,
        placeholder,
        value: key === 'from' ? f.fromPlace : f.toPlace,
        text: f[key],
        locate,
        trailing,
        localPlaces: () => this.localPlaces(),
        onText: (text) => {
          f[key] = text; // remembered, but only a picked place filters the trips
        },
        onPick: (p) => {
          if (key === 'from') f.fromPlace = p;
          else f.toPlace = p;
          if (p) f[key] = '';
          this.placesChanged();
        },
      }).el;

    const radiusInput = h('input', { type: 'range', min: '5', max: '300', step: '5', value: String(f.radiusKm), 'aria-label': tr('How far you can travel to a car', 'Hur långt du kan ta dig till en bil') });
    const radiusLabel = h('span', { class: 'field-label' });
    const radiusOut = h('output', { class: 'radius-out' });
    let radiusTimer = 0;
    radiusInput.addEventListener('input', () => {
      f.radiusKm = Number(radiusInput.value);
      this.syncPlanControls();
      clearTimeout(radiusTimer);
      radiusTimer = window.setTimeout(() => this.emit(), 120);
    });
    const radius = h('div', { class: 'radius', hidden: true }, h('p', { class: 'radius-head' }, radiusLabel, ' ', radiusOut), radiusInput);
    const planNote = h('div', { class: 'plan-note', hidden: true, 'aria-live': 'polite' });
    const kinds: [KindFilter, string][] = [
      ['any', tr('Any', 'Alla')],
      ['electric', tr('Electric', 'El')],
      ['plugin', tr('Hybrid', 'Hybrid')],
      ['fuel', tr('Petrol / diesel', 'Bensin / diesel')],
    ];
    const kindGroup = h(
      'div',
      { class: 'segmented fit', role: 'radiogroup', 'aria-label': tr('Car type', 'Biltyp') },
      kinds.map(([value, label]) => {
        const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(f.kind === value), 'data-value': value }, label);
        b.addEventListener('click', () => {
          f.kind = value;
          kindGroup.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.value === value)));
          this.emit();
        });
        return b;
      }),
    );
    const leaveFrom = h('input', { type: 'datetime-local', 'aria-label': tr('Earliest departure', 'Tidigaste avresa') });
    const leaveTo = h('input', { type: 'datetime-local', 'aria-label': tr('Latest departure', 'Senaste avresa') });
    const onLeave = () => {
      f.leaveFrom = fromLocalInput(leaveFrom.value);
      f.leaveTo = fromLocalInput(leaveTo.value);
      this.emit();
    };
    leaveFrom.addEventListener('change', onLeave);
    leaveTo.addEventListener('change', onLeave);
    leaveFrom.value = toLocalInput(f.leaveFrom);
    leaveTo.value = toLocalInput(f.leaveTo);

    // When can you pick the car up? (a car fits if its pickup window overlaps the choice)
    const whens: [When, string][] = [
      ['any', tr('Any time', 'Alla')],
      ['now', tr('Now', 'Nu')],
      ['today', tr('Today', 'I dag')],
      ['tomorrow', tr('Tomorrow', 'I morgon')],
      ['weekend', tr('Weekend', 'Helgen')],
    ];
    const whenGroup = h(
      'div',
      { class: 'segmented when', role: 'radiogroup', 'aria-labelledby': 'hp-when-label' },
      whens.map(([value, label]) => {
        const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(f.when === value), 'data-value': value }, label);
        b.addEventListener('click', () => {
          f.when = value;
          whenGroup.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.value === value)));
          this.emit();
        });
        return b;
      }),
    );
    const providerChips = h('div', { class: 'provider-chips' });
    const quick = h('div', { class: 'quick', hidden: true, role: 'group', 'aria-label': tr('Towns with the most cars to pick up', 'Orter med flest bilar att hämta') });

    const sort = h(
      'select',
      { 'aria-label': tr('Sort routes', 'Sortera rutter') },
      ([
        ['plan', tr('Best for my trip', 'Bäst för min resa')],
        ['status', tr('Available first', 'Tillgängliga först')],
        ['expiry', tr('Ending soonest', 'Slutar snarast')],
        ['cars', tr('Most cars', 'Flest bilar')],
        ['distance', tr('Longest drive', 'Längst körning')],
        ['short', tr('Shortest drive', 'Kortast körning')],
      ] as [SortKey, string][]).map(([v, label]) => h('option', { value: v }, label)),
    );
    sort.addEventListener('change', () => {
      f.sort = sort.value as SortKey;
      this.emit();
    });

    const refresh = h(
      'button',
      { type: 'button', class: 'icon-btn refresh', 'aria-label': tr('Check for current trips', 'Hämta aktuella resor'), title: tr('Check for current trips', 'Hämta aktuella resor'), onclick: () => this.handlers.onRefresh() },
      icon('refresh'),
    );
    // Turn the trip around: From becomes To and To becomes From
    const swap = h(
      'button',
      {
        type: 'button',
        class: 'icon-btn swap',
        'aria-label': tr('Swap From and To', 'Byt plats på Från och Till'),
        title: tr('Swap From and To (the same trip the other way)', 'Byt plats på Från och Till (samma resa åt andra hållet)'),
        disabled: !f.fromPlace && !f.toPlace,
        onclick: () => this.swapPlaces(),
      },
      icon('swap'),
    );
    const bell = h(
      'button',
      {
        type: 'button',
        class: 'icon-btn bell',
        'aria-pressed': String(this.alertsOn),
        'aria-label': tr('Alert me about new trips that match my filters', 'Meddela mig om nya resor som matchar mina filter'),
        title: tr('Alert me about new trips that match my filters', 'Meddela mig om nya resor som matchar mina filter'),
        onclick: () => this.handlers.onToggleAlerts(),
      },
      icon('bell'),
    );
    // Dark ↔ light: the button shows (and names) what you get when you press it
    const themeSwitch = h('button', { type: 'button', class: 'icon-btn theme-switch' });
    const nameTheme = () => {
      const label = theme() === 'dark' ? tr('Switch to light mode', 'Byt till ljust läge') : tr('Switch to dark mode', 'Byt till mörkt läge');
      themeSwitch.setAttribute('aria-label', label);
      themeSwitch.title = label;
      themeSwitch.replaceChildren(icon(theme() === 'dark' ? 'sun' : 'moon'));
    };
    nameTheme();
    themeSwitch.addEventListener('click', () => {
      this.handlers.onToggleTheme();
      nameTheme();
    });
    const extraCount = h('span', { class: 'count-badge', 'aria-label': 'active filters' });
    const list = h('ul', { class: 'route-list', id: 'route-list' });
    list.addEventListener('mouseleave', () => this.handlers.onHover(null));

    const sheetToggle = h('button', { type: 'button', class: 'sheet-handle', 'aria-label': tr('Show or hide the trip list', 'Visa eller dölj reselistan'), 'aria-expanded': String(this.root.classList.contains('open')) });
    sheetToggle.addEventListener('click', () => {
      if (this.justDragged) return; // the tap that ends a drag isn't a second request
      const open = !this.root.classList.contains('open');
      this.setSheet(open);
      this.handlers.onSheet(open);
    });

    const form = h(
      'form',
      { class: 'filters', onsubmit: (e: Event) => e.preventDefault() },
      h('div', { class: 'places' }, place(tr('From', 'Från'), 'from', tr('Where are you?', 'Var är du?'), true), place(tr('To', 'Till'), 'to', tr('Anywhere', 'Var som helst'), false, swap)),
      quick,
      radius,
      h('div', { class: 'when-row' }, h('span', { class: 'field-label', id: 'hp-when-label' }, tr('When', 'När')), whenGroup),
      h('div', { class: 'provider-row', role: 'group', 'aria-label': tr('Sites to show', 'Sajter att visa') }, providerChips),
      h(
        'details',
        { class: 'more-filters' },
        h('summary', null, h('span', { class: 'chev', 'aria-hidden': 'true' }), tr('More filters', 'Fler filter'), extraCount),
        h(
          'div',
          { class: 'more-body' },
          h('div', { class: 'filter-block' }, h('p', { class: 'filter-label' }, tr('Car type', 'Biltyp')), kindGroup),
          h('div', { class: 'filter-block toggles' }, toggle(tr('Automatic only', 'Bara automat'), 'automatic'), toggle(tr('Hide summer-tyre cars', 'Dölj bilar med sommardäck'), 'hideSummer')),
          h('div', { class: 'filter-block' }, h('p', { class: 'filter-label' }, tr('Pick up in', 'Hämta i')), h('div', { class: 'toggles' }, country(tr('Sweden', 'Sverige'), 'se'), country(tr('Norway', 'Norge'), 'no'))),
          h(
            'div',
            { class: 'filter-block' },
            h('p', { class: 'filter-label' }, tr('I can leave between', 'Jag kan åka mellan')),
            h('div', { class: 'leave' }, leaveFrom, h('span', { class: 'muted' }, tr('and', 'och')), leaveTo),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn-ghost',
              onclick: () => this.reset(),
            },
            tr('Reset filters', 'Återställ filter'),
          ),
        ),
      ),
    );
    const focus = h('div', { class: 'focus-note', hidden: true });
    const chains = h('div', { class: 'chains', hidden: true });
    const tip = h('div', { class: 'tip', hidden: true });

    const carsNow = h('strong', { class: 'hero-num' }, this.shownCars === null ? '–' : String(this.shownCars));
    if (this.shownCars !== null) carsNow.dataset.value = String(this.shownCars);
    const subText = h('span', { class: 'sub-text' }, tr('Loading trips from Hertz Freerider, DriveBack and Drive4Free…', 'Hämtar resor från Hertz Freerider, DriveBack och Drive4Free…'));
    const liveDot = h('span', { class: 'live-dot', 'aria-hidden': 'true' });
    const liveLink = h('button', { type: 'button', class: 'link live-link', hidden: true, onclick: () => this.handlers.onOpenLive() });
    const syncLabel = h('span', { class: 'sync-label' });
    const syncRow = h('p', { class: 'sync', role: 'status', hidden: true }, syncLabel);
    const progress = h('div', { class: 'side-progress', 'aria-hidden': 'true' }, h('i'));
    // The button names the other language, in that language
    const other = lang === 'sv' ? 'en' : 'sv';
    const langSwitch = h(
      'button',
      { type: 'button', class: 'icon-btn lang-switch', lang: other, 'aria-label': other === 'sv' ? 'Byt till svenska' : 'Switch to English', title: other === 'sv' ? 'Byt till svenska' : 'Switch to English', onclick: () => setLang(other) },
      other.toUpperCase(),
    );
    this.root.replaceChildren(
      sheetToggle,
      h(
        'header',
        { class: 'side-head' },
        h('div', { class: 'brand' }, logo(), h('h1', null, tr('Free car trips', 'Gratis bilresor')), langSwitch, themeSwitch, bell, refresh),
        h('p', { class: 'headline' }, carsNow, h('span', null, tr(' cars you can take right now', ' bilar du kan ta just nu'))),
        h('p', { class: 'subline' }, liveDot, subText, liveLink),
        syncRow,
        progress,
      ),
      form,
      planNote,
      chains,
      focus,
      tip,
      h('div', { class: 'list-head' }, h('p', { class: 'shown', 'aria-live': 'polite' }), h('label', { class: 'sort' }, h('span', null, tr('Sort', 'Sortera')), sort)),
      list,
    );
    this.els = {
      carsNow,
      subText,
      liveDot,
      liveLink,
      sync: syncRow,
      syncLabel,
      progress,
      refresh,
      list,
      shown: this.root.querySelector('.shown') as HTMLElement,
      extraCount,
      focus,
      planNote,
      chains,
      radius,
      radiusLabel,
      radiusOut,
      radiusInput,
      sort,
      planOption: sort.querySelector('option[value="plan"]') as HTMLOptionElement,
      providers: providerChips,
      quick,
      tip,
      bell,
      swap,
    };
    this.enableSheetDrag(sheetToggle, this.root.querySelector('.side-head') as HTMLElement);
    this.providersSig = '';
    this.quickSig = '';
    this.chainsSig = '';
    this.renderProviders();
    this.syncPlanControls();
    this.setSync(this.sync);
    this.setLive(this.live);
    this.els.extraCount.textContent = activeExtraFilters(f) ? String(activeExtraFilters(f)) : '';
    if (!this.model) this.showSkeleton(tr('Loading trips…', 'Hämtar resor…'));
  }

  // ---------- phone: the trip list is a sheet you pull up and push down ----------

  private justDragged = false;
  private isSheet = () => window.matchMedia('(max-width: 820px)').matches;

  /** Pull the trip list up or push it down (phone layout). */
  setSheet(open: boolean) {
    this.root.classList.toggle('open', open);
    this.root.querySelector('.sheet-handle')?.setAttribute('aria-expanded', String(open));
  }

  isSheetOpen() {
    return this.isSheet() && this.root.classList.contains('open');
  }

  /**
   * The list follows your finger when you drag its handle or heading, and settles up or down when you let go:
   * the way you flicked it, or whichever is nearer.
   */
  private enableSheetDrag(handle: HTMLElement, head: HTMLElement) {
    const root = this.root;
    let drag: { id: number; startY: number; base: number; max: number; lastY: number; lastT: number; speed: number; moved: boolean } | null = null;
    const offsetAt = (y: number) => Math.min(drag!.max, Math.max(0, drag!.base + y - drag!.startY));
    const down = (e: PointerEvent) => {
      if (!this.isSheet() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      // the buttons in the heading (bell, refresh) keep working
      if (e.currentTarget !== handle && (e.target as Element).closest('button, a, input, select')) return;
      const max = Math.max(0, root.offsetHeight - SHEET_PEEK);
      drag = { id: e.pointerId, startY: e.clientY, base: root.classList.contains('open') ? 0 : max, max, lastY: e.clientY, lastT: e.timeStamp, speed: 0, moved: false };
      // keep getting the moves once the finger has left the handle (it leaves at once: the handle is thin)
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.abs(e.clientY - drag.startY) < 6) return; // still a tap
        drag.moved = true;
        root.classList.add('dragging');
      }
      const dt = e.timeStamp - drag.lastT;
      if (dt > 0) drag.speed = (e.clientY - drag.lastY) / dt;
      drag.lastY = e.clientY;
      drag.lastT = e.timeStamp;
      root.style.transform = `translateY(${offsetAt(e.clientY)}px)`;
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      const offset = offsetAt(e.clientY);
      drag = null;
      if (!d.moved) return; // a tap: the handle's own click toggles the list
      root.classList.remove('dragging');
      root.style.transform = '';
      this.justDragged = true;
      window.setTimeout(() => (this.justDragged = false), 50);
      const open = Math.abs(d.speed) > 0.35 ? d.speed < 0 : offset < d.max / 2;
      const was = root.classList.contains('open');
      this.setSheet(open);
      if (open !== was) this.handlers.onSheet(open);
    };
    for (const el of [handle, head]) {
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
  }

  /** Provider toggles: colour dot, name and how many cars each site has right now. */
  private renderProviders() {
    const f = this.filters;
    const byProvider = this.model?.byProvider;
    const chips = PROVIDER_ORDER.map((id: ProviderId) => {
      const meta = PROVIDERS[id];
      const st = this.statuses.find((x) => x.id === id);
      const cars = byProvider?.[id]?.cars ?? 0;
      let state = '';
      let title = tr(
        `${meta.name}: ${nCars(cars)}. Click to ${f.providers[id] ? 'hide' : 'show'} these trips.`,
        `${meta.name}: ${nCars(cars)}. Klicka för att ${f.providers[id] ? 'dölja' : 'visa'} de här resorna.`,
      );
      if (st?.loading || !this.model) {
        state = 'loading';
        title = tr(`${meta.name}: loading trips…`, `${meta.name}: hämtar resor…`);
      } else if (st?.error && !st.stale) {
        state = 'error';
        title = tr(`${meta.name} couldn't be reached (${st.error}).`, `${meta.name} gick inte att nå (${st.error}).`);
      } else if (st?.stale) {
        state = 'stale';
        title = tr(
          `${meta.name} didn't answer the last check, so these are its trips from ${st.fetchedAt ? fmtAgo(new Date(st.fetchedAt)) : 'earlier'}.`,
          `${meta.name} svarade inte vid senaste kontrollen. Resorna hämtades ${st.fetchedAt ? fmtAgo(new Date(st.fetchedAt)) : 'tidigare'}.`,
        );
      }
      if (st?.unplaced) title += tr(` ${nTrips(st.unplaced)} couldn't be placed on the map.`, ` ${nTrips(st.unplaced)} kunde inte placeras på kartan.`);
      return { id, meta, state, title, count: state === 'loading' ? '…' : state === 'error' ? '!' : String(cars), on: f.providers[id] };
    });
    // render() calls this on every refresh: only rebuild the chips when something about them changed
    const sig = JSON.stringify(chips.map((c) => [c.id, c.state, c.title, c.count, c.on]));
    if (sig === this.providersSig) return;
    this.providersSig = sig;
    this.els.providers.replaceChildren(
      ...chips.map(({ id, meta, state, title, count }) => {
        const btn = h(
          'button',
          { type: 'button', class: `pchip${state ? ` ${state}` : ''}`, 'data-provider': id, 'aria-pressed': String(f.providers[id]), title },
          h('span', { class: 'pchip-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'pchip-name' }, meta.short),
          h('span', { class: 'pchip-count' }, count),
        );
        btn.addEventListener('click', () => {
          f.providers[id] = !f.providers[id];
          btn.setAttribute('aria-pressed', String(f.providers[id]));
          this.emit();
        });
        return btn;
      }),
    );
  }

  /** One-click starting points: the towns with the most cars to pick up. Hidden once a trip is being planned. */
  private renderQuick() {
    const f = this.filters;
    const planning = !!planMode(f.fromPlace, f.toPlace) || !!f.from || !!f.to;
    const top = planning
      ? []
      : this.localPlaces()
          .filter((p) => p.cars > 0)
          .sort((a, b) => b.cars - a.cars || a.label.localeCompare(b.label, 'sv'))
          .slice(0, 3);
    const sig = top.map((p) => `${p.label}:${p.cars}`).join('|');
    if (sig === this.quickSig) return;
    this.quickSig = sig;
    this.els.quick.hidden = top.length < 2;
    if (top.length < 2) return;
    this.els.quick.replaceChildren(
      h('span', { class: 'field-label' }, tr('Try', 'Testa')),
      h(
        'div',
        { class: 'quick-chips' },
        top.map((p) =>
          h(
            'button',
            {
              type: 'button',
              class: 'qchip',
              title: tr(`Show trips you can pick up near ${p.label}`, `Visa resor du kan hämta nära ${p.label}`),
              onclick: () => {
                this.filters.fromPlace = { label: p.label, detail: p.detail, lat: p.lat, lon: p.lon };
                this.filters.from = '';
                this.rebuild();
                this.placesChanged();
              },
            },
            p.label,
            h('b', null, String(p.cars)),
          ),
        ),
      ),
    );
  }

  /** A short "how this works" card for a first visit. Gone for good once dismissed or once a trip is planned. */
  private renderTip() {
    const f = this.filters;
    const show = !tipSeen() && !planMode(f.fromPlace, f.toPlace);
    this.els.tip.hidden = !show;
    if (!show || this.els.tip.childElementCount) return;
    this.els.tip.replaceChildren(
      h(
        'p',
        null,
        h('strong', null, tr('New here? ', 'Ny här? ')),
        tr('Type where you are in ', 'Skriv var du är i '),
        h('em', null, tr('From', 'Från')),
        tr(' to find free trips near you, or click a line on the map.', ' för att hitta gratisresor nära dig, eller klicka på en linje på kartan.'),
      ),
      h('button', { type: 'button', class: 'btn-small', onclick: () => this.dismissTip() }, tr('Got it', 'Okej')),
    );
  }

  dismissTip() {
    try {
      localStorage.setItem(TIP_KEY, '1');
    } catch {
      /* it will show again next time */
    }
    this.els.tip.hidden = true;
  }

  setProviders(statuses: ProviderStatus[]) {
    this.statuses = statuses;
    this.renderProviders();
  }

  setAlerts(on: boolean) {
    this.alertsOn = on;
    this.els.bell.setAttribute('aria-pressed', String(on));
    this.els.bell.title = on
      ? tr(
          'Alerts are on: you get a notification when a new trip matches your filters (keep this tab open). Click to turn off.',
          'Aviseringar är på: du får ett meddelande när en ny resa matchar dina filter (ha fliken öppen). Klicka för att stänga av.',
        )
      : tr('Alert me about new trips that match my filters', 'Meddela mig om nya resor som matchar mina filter');
  }

  /** One line under the filters describing the trip being planned. `busy`: the road is still being looked up. */
  setPlanNote(text: string | null, busy = false) {
    const el = this.els.planNote;
    el.hidden = !text;
    el.classList.toggle('busy', busy);
    if (!text) return;
    el.replaceChildren(
      h('span', null, text),
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: () => {
            this.filters.fromPlace = null;
            this.filters.toPlace = null;
            this.filters.from = '';
            this.filters.to = '';
            this.rebuild();
            this.placesChanged();
          },
        },
        tr('Clear trip', 'Rensa resan'),
      ),
    );
  }

  /**
   * Two cars in a row that together cover more of your trip than any single car (trip plan with From and To).
   * `totalKm`: the length of your whole journey.
   */
  setChains(chains: Chain[], totalKm: number, now: Date) {
    const el = this.els.chains;
    const startText = (c: Chain) => (c.startAt.getTime() - now.getTime() < 10 * 60000 ? tr('now', 'nu') : fmtWhenMid(c.startAt, now));
    const lines = chains.map((c) => ({
      c,
      title: `${c.first.from.place} → ${c.first.to.place} → ${c.second.to.place}`,
      covers: tr(`The two cars cover ${fmtKm(c.carKm)} of your ${fmtKm(totalKm)}.`, `De två bilarna täcker ${fmtKm(c.carKm)} av dina ${fmtKm(totalKm)}.`),
      change:
        tr(
          `Change in ${c.first.to.place}${c.hopKm >= 1 ? ` (${fmtKm(c.hopKm)} between the cars)` : ''}. `,
          `Byte i ${c.first.to.place}${c.hopKm >= 1 ? ` (${fmtKm(c.hopKm)} mellan bilarna)` : ''}. `,
        ) +
        (c.waitMin < 5
          ? tr(`Set off ${startText(c)} and the second car is ready when you get there.`, `Åk ${startText(c)} så står den andra bilen redo när du kommer fram.`)
          : tr(
              `Set off ${startText(c)}; you wait about ${fmtSpan(c.waitMin * 60000)} for the second car.`,
              `Åk ${startText(c)}; du väntar ungefär ${fmtSpan(c.waitMin * 60000)} på den andra bilen.`,
            )),
    }));
    // render() calls this on every refresh: only rebuild when something about the suggestions changed
    const sig = JSON.stringify(lines.map((l) => [l.c.first.id, l.c.second.id, l.covers, l.change]));
    if (sig === this.chainsSig) return;
    this.chainsSig = sig;
    el.hidden = !lines.length;
    if (!lines.length) return;
    const leg = (n: number, c: Corridor) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'chain-leg',
          'data-provider': c.provider,
          title: tr('Show this trip', 'Visa den här resan'),
          onclick: () => this.handlers.onSelect(c.id),
          onmouseenter: () => this.handlers.onHover(c.id),
          onmouseleave: () => this.handlers.onHover(null),
          onfocus: () => this.handlers.onHover(c.id),
        },
        h('span', { class: 'chain-num', 'aria-hidden': 'true' }, String(n)),
        h('span', { class: 'chain-leg-name' }, `${c.from.place} → ${c.to.place}`),
        h('span', { class: 'ptag', 'data-provider': c.provider }, PROVIDERS[c.provider].short),
      );
      return setLineVars(btn, c.provider, c.shade);
    };
    el.replaceChildren(
      h('p', { class: 'chains-title' }, tr('Two cars in a row get you further', 'Två bilar i rad tar dig längre')),
      h(
        'ul',
        null,
        lines.map((l) =>
          h(
            'li',
            { class: 'chain' },
            h('p', { class: 'chain-title' }, l.title),
            h('p', { class: 'chain-note' }, l.covers, ' ', l.change),
            h('div', { class: 'chain-legs' }, leg(1, l.c.first), leg(2, l.c.second)),
          ),
        ),
      ),
    );
  }

  /** From becomes To and To becomes From, then the road is looked up again in the new direction. */
  private swapPlaces() {
    const f = this.filters;
    [f.fromPlace, f.toPlace] = [f.toPlace, f.fromPlace];
    [f.from, f.to] = [f.to, f.from];
    this.rebuild();
    const btn = this.root.querySelector<HTMLButtonElement>('.swap');
    btn?.classList.add('turned'); // half a turn, so you see it happen
    btn?.focus({ preventScroll: true });
    this.placesChanged();
  }

  /** Make the trip plan wider (from the "no trips" message). */
  private widen() {
    this.filters.radiusKm = Math.min(300, this.filters.radiusKm * 2);
    this.rebuild();
    this.emit();
  }

  private rebuild() {
    const keepSort = this.filters.sort;
    const moreOpen = !!this.root.querySelector<HTMLDetailsElement>('.more-filters')?.open;
    this.build();
    this.filters.sort = keepSort;
    const more = this.root.querySelector<HTMLDetailsElement>('.more-filters');
    if (more) more.open = moreOpen;
    if (this.model) this.setStats(this.model, this.lastFetched, this.freshness);
  }

  private reset() {
    const keep = { sort: this.filters.sort, fromPlace: this.filters.fromPlace, toPlace: this.filters.toPlace, radiusKm: this.filters.radiusKm };
    this.filters = { ...defaultFilters(), ...keep };
    this.rebuild();
    this.emit();
    this.handlers.onClearFocus();
  }

  /** Website only: a small link beside the "checked … ago" line that opens the on-demand dialog. */
  setLive(state: LiveState) {
    this.live = state;
    const el = this.els.liveLink;
    el.hidden = !state;
    el.textContent = state === 'connected' ? tr('On demand: on', 'På begäran: på') : tr('Get current trips', 'Få aktuella resor');
    el.title =
      state === 'connected'
        ? tr('This browser asks GitHub for current trips when you refresh or search. Click to change.', 'Den här webbläsaren ber GitHub om aktuella resor när du uppdaterar eller söker. Klicka för att ändra.')
        : tr('How to get current trips whenever you ask', 'Så får du aktuella resor när du vill');
  }

  /** The refresh button spins while trips are fetched; a longer wait gets a line of text and a progress bar. */
  setSync(s: SyncState) {
    const wasBusy = this.sync.busy;
    this.sync = s;
    const { refresh, sync, syncLabel, progress } = this.els;
    refresh.classList.toggle('spinning', s.busy);
    refresh.disabled = s.busy;
    sync.hidden = !s.label;
    syncLabel.textContent = s.label ?? '';
    progress.classList.toggle('on', s.busy);
    progress.classList.toggle('timed', s.busy && s.progress != null);
    progress.style.setProperty('--progress', String(Math.max(0, Math.min(1, s.progress ?? 0))));
    if (wasBusy && !s.busy) {
      // a ring spreads from the button when the check is done
      refresh.classList.remove('done');
      void refresh.offsetWidth;
      refresh.classList.add('done');
    }
  }

  setStats(model: Model, fetchedAt: Date | null, freshness: Freshness = this.freshness) {
    this.lastFetched = fetchedAt;
    this.freshness = freshness;
    this.model = model;
    this.errorText = null;
    this.countTo(model.totals.carsNow);
    this.updateAgo();
    this.renderProviders();
    this.renderQuick();
  }

  /** The big number counts up or down to its new value. */
  private countTo(to: number) {
    const el = this.els.carsNow;
    const from = this.shownCars ?? 0;
    this.shownCars = to;
    el.dataset.value = String(to);
    if (from === to || prefersReducedMotion()) {
      el.textContent = String(to);
      return;
    }
    const t0 = performance.now();
    const step = (ts: number) => {
      if (el.dataset.value !== String(to) || !el.isConnected) return; // a newer value took over
      const x = Math.min(1, (ts - t0) / 700);
      el.textContent = String(Math.round(from + (to - from) * (1 - (1 - x) ** 3)));
      if (x < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  private updateAgo() {
    if (!this.model || this.errorText) return;
    const t = this.model.totals;
    const { word, stale, pending } = this.freshness;
    const said = word === 'Updated' ? tr('Updated', 'Uppdaterat') : tr('Checked', 'Kontrollerat');
    const age = pending ? tr('Checking the sites…', 'Kontrollerar sajterna…') : this.lastFetched ? `${said} ${fmtAgo(this.lastFetched)}.` : '';
    this.els.subText.textContent = `${nCars(t.cars)} ${tr('on', 'på')} ${nRoutes(t.routes)}. ${age}`;
    this.els.liveDot.classList.toggle('stale', stale);
    this.els.liveDot.classList.add('on');
  }

  showError(message: string) {
    this.errorText = message;
    this.els.subText.textContent = message;
    this.els.liveDot.classList.remove('on');
    if (!this.model) {
      this.els.shown.textContent = '';
      this.els.list.replaceChildren(h('li', { class: 'empty' }, h('p', null, message), h('button', { type: 'button', class: 'btn-ghost', onclick: () => this.handlers.onRefresh() }, tr('Try again', 'Försök igen'))));
    }
  }

  setFocus(station: Station | null) {
    const el = this.els.focus;
    el.hidden = !station;
    if (station) {
      el.replaceChildren(
        h('span', null, tr('Showing trips to and from ', 'Visar resor till och från '), h('strong', null, stationLabel(station))),
        h('button', { type: 'button', class: 'link', onclick: () => this.handlers.onClearFocus() }, tr('Show all', 'Visa alla')),
      );
    }
  }

  /** Placeholder rows with a light sweeping across, while trips or a road are being fetched. */
  private showSkeleton(note: string, shown = '') {
    this.els.shown.textContent = shown;
    this.els.list.replaceChildren(
      h('li', { class: 'searching-note', role: 'status' }, note),
      ...[0, 1, 2, 3].map((i) => h('li', { class: 'skeleton', 'aria-hidden': 'true', style: { animationDelay: `${i * 0.1}s` } }, h('span', { class: 'sk-stripe' }), h('span', { class: 'sk-lines' }, h('i'), h('i'), h('i')))),
    );
  }

  /**
   * `searching`: the road for the trip plan is still being looked up, so the list shows placeholders.
   * `roadOf`: distance, driving time and main roads of a route, once its road has been looked up.
   */
  setList(
    corridors: Corridor[],
    newIds: Set<string>,
    selected: string | null,
    now: Date,
    matches: Map<string, PlanMatch> = new Map(),
    searching = false,
    roadOf: (c: Corridor) => Road | null = () => null,
  ) {
    this.rows.clear();
    if (searching) {
      this.rowIds.clear();
      this.showSkeleton(tr('Finding trips along your road…', 'Letar resor längs din väg…'), tr('Searching…', 'Söker…'));
      return;
    }
    const cars = new Set(corridors.flatMap((c) => c.cars.map((x) => x.offerId))).size;
    this.els.shown.textContent = `${nRoutes(corridors.length)} ${tr('with', 'med')} ${nCars(cars)}`;
    if (!corridors.length) {
      this.rowIds.clear();
      const mode = planMode(this.filters.fromPlace, this.filters.toPlace);
      const canWiden = !!mode && this.filters.radiusKm < 300;
      this.els.list.replaceChildren(
        h(
          'li',
          { class: 'empty' },
          h('span', { class: 'empty-art', 'aria-hidden': 'true' }),
          h(
            'p',
            null,
            mode
              ? tr(`No trips fit within ${this.filters.radiusKm} km right now.`, `Inga resor passar inom ${this.filters.radiusKm} km just nu.`)
              : tr('No trips match these filters.', 'Inga resor matchar filtren.'),
          ),
          h(
            'p',
            { class: 'muted small' },
            mode
              ? tr('New trips appear all day. Turn on alerts with the bell to hear about the next one.', 'Nya resor dyker upp hela dagen. Slå på aviseringar med klockan så får du veta när nästa kommer.')
              : tr('Try another day or site, or clear the filters.', 'Prova en annan dag eller sajt, eller återställ filtren.'),
          ),
          canWiden
            ? h(
                'button',
                { type: 'button', class: 'btn-ghost', onclick: () => this.widen() },
                tr(`Search within ${Math.min(300, this.filters.radiusKm * 2)} km`, `Sök inom ${Math.min(300, this.filters.radiusKm * 2)} km`),
              )
            : h('button', { type: 'button', class: 'btn-ghost', onclick: () => this.reset() }, tr('Reset filters', 'Återställ filter')),
        ),
      );
      return;
    }
    const before = this.rowIds;
    let entering = 0;
    this.els.list.replaceChildren(
      ...corridors.map((c) => {
        const drive = driveOf(c, roadOf(c));
        const facts = [drive.km != null ? fmtKm(drive.km) : null, drive.min != null ? fmtMinutes(drive.min) : null, modelsLine(c.cars) || null].filter((x): x is string => !!x);
        const btn = h(
          'button',
          {
            type: 'button',
            class: `route-row status-${c.status}${c.expiresSoon ? ' expiring' : ''}${c.id === selected ? ' selected' : ''}`,
            'data-provider': c.provider,
            'aria-current': c.id === selected ? 'true' : null,
            onclick: () => this.handlers.onSelect(c.id),
            onmouseenter: () => this.handlers.onHover(c.id),
            onfocus: () => this.handlers.onHover(c.id),
          },
          h('span', { class: 'stripe', 'aria-hidden': 'true' }),
          h(
            'span',
            { class: 'route-main' },
            h('span', { class: 'route-title' }, c.from.place, h('span', { class: 'route-arrow' }, ' → '), c.to.place),
            h('span', { class: 'route-sub' }, `${c.from.short} ${tr('to', 'till')} ${c.to.short}`),
            h('span', { class: 'route-when' }, whenLine(c, now)),
            facts.length ? h('span', { class: 'route-facts' }, icon('road'), facts.map((t, i) => [i ? h('span', { class: 'sep', 'aria-hidden': 'true' }, '·') : null, h('span', null, t)])) : null,
            matches.has(c.id) ? h('span', { class: 'route-plan' }, planLine(matches.get(c.id)!)) : null,
            badges(c, newIds.has(c.id)),
          ),
          h('span', { class: 'route-count' }, h('strong', null, String(c.carCount)), h('span', null, c.carCount === 1 ? tr('car', 'bil') : tr('cars', 'bilar'))),
        );
        setLineVars(btn, c.provider, c.shade); // the stripe matches the line's shade on the map
        this.rows.set(c.id, btn);
        // Routes that weren't in the list a moment ago slide in, one after the other
        const isNew = !before.has(c.id);
        const li = h('li', { class: isNew ? 'enter' : null });
        if (isNew) li.style.setProperty('--i', String(Math.min(entering++, 12)));
        li.append(btn);
        return li;
      }),
    );
    this.rowIds = new Set(corridors.map((c) => c.id));
  }

  highlight(id: string | null) {
    this.rows.forEach((row, rid) => row.classList.toggle('hovered', rid === id));
  }

  markSelected(id: string | null, scroll = true) {
    this.rows.forEach((row, rid) => {
      row.classList.toggle('selected', rid === id);
      if (rid === id) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    });
    // Scroll only the list itself; scrollIntoView would also scroll the page on mobile.
    const row = id && scroll ? this.rows.get(id) : undefined;
    const list = this.els.list;
    if (row && list.clientHeight > 0) {
      const r = row.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      if (r.top < l.top) list.scrollTop -= l.top - r.top + 8;
      else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom + 8;
    }
  }
}

function whenLine(c: Corridor, now: Date): string {
  if (c.status === 'now') {
    const left = c.soonestExpiry.getTime() - now.getTime();
    return c.expiresSoon
      ? tr(`Available now, ends in ${fmtSpan(left)}`, `Tillgänglig nu, slutar om ${fmtSpan(left)}`)
      : tr(`Available now, ends ${fmtWhenMid(c.soonestExpiry, now)}`, `Tillgänglig nu, slutar ${fmtWhenMid(c.soonestExpiry, now)}`);
  }
  return tr(`Opens ${fmtWhenMid(c.earliestFrom, now)}`, `Öppnar ${fmtWhenMid(c.earliestFrom, now)}`);
}

function planLine(m: PlanMatch): string {
  if (m.mode === 'near') return m.pickupKm < 2 ? tr('Pick-up right by you', 'Hämtning precis vid dig') : tr(`Pick-up ${fmtKm(m.pickupKm)} from you`, `Hämtning ${fmtKm(m.pickupKm)} från dig`);
  if (m.mode === 'arrive') {
    return m.dropoffToDestKm! < 2
      ? tr('Drops you right at your destination', 'Lämnas precis vid ditt mål')
      : tr(`Drop-off ${fmtKm(m.dropoffToDestKm!)} from your destination`, `Lämning ${fmtKm(m.dropoffToDestKm!)} från ditt mål`);
  }
  const off = Math.max(m.pickupKm, m.dropoffOffKm ?? 0);
  return tr(
    `Car covers ${fmtKm(m.carKm!)} of your trip${off >= 2 ? `, up to ${fmtKm(off)} off your route` : ''}`,
    `Bilen täcker ${fmtKm(m.carKm!)} av din resa${off >= 2 ? `, upp till ${fmtKm(off)} från din rutt` : ''}`,
  );
}

function badges(c: Corridor, isNew: boolean) {
  const items: HTMLElement[] = [h('span', { class: 'ptag', 'data-provider': c.provider }, PROVIDERS[c.provider].short)];
  if (isNew) items.push(h('span', { class: 'badge badge-new' }, tr('New', 'Ny')));
  for (const k of c.kinds) if (k === 'electric' || k === 'plugin') items.push(h('span', { class: `badge kind-${k}` }, KIND_LABEL[k]));
  if (c.cars.some((x) => x.tags.some((t) => t.label === 'Summer tyres'))) items.push(h('span', { class: 'badge badge-warn' }, tagText('Summer tyres')));
  return items.length ? h('span', { class: 'badges' }, items) : null;
}
