import './styles.css';
import { STATIC, fetchGeometry, fetchPlanRoute, fetchRoutes } from './api';
import { findChains, type Chain } from './chain';
import { openConnectDialog } from './connect';
import { h } from './dom';
import { PROXY } from './direct';
import { changeSummary, driveOf, type Road } from './facts';
import { applyFilters, defaultFilters, type Filters } from './filters';
import { fmtAgo, fmtTime, fmtWhenMid } from './format';
import { lang, listOf, nCars, nRoutes, nTrips, tr } from './i18n';
import { decodePolyline, geoKey, lineFor, type Shapes } from './geometry';
import { logo } from './icons';
import { LiveError, actionsUrl, getToken, lastAskedAt, latestRunState, liveRepo, requestUpdate } from './live';
import { buildRoute, circlePolygon, haversineKm, isMyLocation, makeMatcher, planMode, type PlanMatch, type PlanRoute } from './plan';
import { PROVIDERS, PROVIDER_ORDER } from './providers';
import { transitBetween } from './transit';
import { Sidebar } from './list';
import { TripMap } from './map';
import { normalize } from './normalize';
import { renderCorridorPanel, renderStationPanel } from './panel';
import { assignShades } from './shades';
import type { Corridor, Model, ProviderId, ProviderStatus, RoutesResponse, Station } from './types';

// How often the page looks for trips by itself. The local server asks the sites every 2.5 minutes; the website can
// only pick up what GitHub has published, so it looks every minute to show a new batch as soon as it's out.
const REFRESH_MS = STATIC ? 60 * 1000 : 3 * 60 * 1000;
const TICK_MS = 60 * 1000;
// Website only: how old the published trips may be before…
const STALE_MS = 20 * 60 * 1000; // …the page warns that some may be taken
const FRESH_ENOUGH_MS = 2 * 60 * 1000; // …the refresh button or a new search starts an update on GitHub
const START_AFTER_MS = 5 * 60 * 1000; // …opening the page starts one
const LIVE_EXPECT_MS = 75 * 1000; // how long an update usually takes, for the progress bar
const LIVE_GIVE_UP_MS = 6 * 60 * 1000;
const SEEN_KEY = 'free-car-trips.seen.v2';
const OLD_SEEN_KEY = 'hertz-planner.seen-routes';
const ALERTS_KEY = 'free-car-trips.alerts';
const LEGEND_KEY = 'free-car-trips.legend';
const APP_TITLE = tr('Free car trips', 'Gratis bilresor');

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const sidebarEl = $('sidebar');
const panelEl = $('panel');
const bannerEl = $('banner');
const roadsEl = $('roads');
const toastEl = $('toast');
const veilEl = $('veil');
veilEl.prepend(logo('logo veil-logo'));

// The parts of the page that are written in index.html, in the chosen language
document.documentElement.lang = lang;
document.title = APP_TITLE;
(veilEl.querySelector('p') as HTMLElement).textContent = tr('Finding today’s free trips…', 'Letar fram dagens gratisresor…');
sidebarEl.setAttribute('aria-label', tr('Trips', 'Resor'));
panelEl.setAttribute('aria-label', tr('Trip details', 'Resedetaljer'));
$('map').setAttribute('aria-label', tr('Map of free car trips', 'Karta över gratis bilresor'));

// Each site's colours as CSS variables (--p, --p-soon, --p-later, --p-ink) on anything marked data-provider,
// generated from the same table the map uses so the two can't drift apart.
document.head.append(
  h(
    'style',
    null,
    PROVIDER_ORDER.map((id) => {
      const c = PROVIDERS[id].colors;
      return `[data-provider="${id}"]{--p:${c.now};--p-soon:${c.soon};--p-later:${c.later};--p-ink:${c.ink}}`;
    }).join('\n'),
  ),
);

const state = {
  feed: null as RoutesResponse | null,
  model: null as Model | null,
  fetchedAt: null as Date | null,
  lastLoad: 0,
  shapes: {} as Shapes,
  roads: new Map<string, Road>(), // distance, driving time and main roads per looked-up road
  shades: new Map<string, number>(), // route id → shade of its site's colour (overlapping routes differ)
  filters: defaultFilters() as Filters,
  selected: null as string | null,
  focusStation: null as string | null,
  visible: [] as Corridor[],
  matches: new Map<string, PlanMatch>(),
  chains: [] as Chain[], // two cars in a row that cover more of your trip than any single one
  planRoute: null as PlanRoute | null,
  planRouteKey: '',
  planRouteState: 'idle' as 'idle' | 'loading' | 'failed',
  newRouteIds: new Set<string>(),
  prevIds: {} as Partial<Record<ProviderId, Set<string>>>,
  autoFit: true,
  alerts: readAlerts(),
  unseenAlerts: 0,
};

const isMobile = () => window.matchMedia('(max-width: 820px)').matches;
const roadFor = (c: Corridor): Road | null => state.roads.get(geoKey(c.from, c.to)) ?? null;

const tripMap = new TripMap($('map'), $('tooltip'), {
  onSelectCorridor: (id) => selectCorridor(id),
  onSelectStation: (code) => selectStation(code),
  onClearSelection: () => closePanel(),
  onHoverCorridor: (id) => sidebar.highlight(id),
  onBasemapFailed: () => setBanner(
      'basemap',
      tr(
        'The dark background map couldn’t load, so only the trips are drawn. Check your internet connection and reload the page.',
        'Den mörka bakgrundskartan gick inte att ladda, så bara resorna ritas ut. Kontrollera internetanslutningen och ladda om sidan.',
      ),
    ),
  onResetView: () => resetView(),
  roadOf: roadFor,
});
// Once you move the map yourself, it stops re-centring when more trips arrive
tripMap.map.on('movestart', (e) => {
  if ((e as { originalEvent?: Event }).originalEvent) state.autoFit = false;
});

const sidebar = new Sidebar(sidebarEl, {
  onFiltersChange: (f) => {
    state.filters = f;
    render();
  },
  onSelect: (id) => selectCorridor(id),
  onHover: (id) => tripMap.hover(id),
  onRefresh: () => refreshNow('button'),
  onClearFocus: () => {
    if (!state.focusStation) return;
    state.focusStation = null;
    closePanel();
  },
  onPlanPlacesChange: () => {
    void updatePlanRoute();
    fitPlan();
    // a new search deserves current trips: ask the sites again while the road is looked up
    if (planMode(state.filters.fromPlace, state.filters.toPlace)) refreshNow('search');
  },
  onToggleAlerts: () => void toggleAlerts(),
  onOpenLive: () => openConnect(),
  onSheet: (open) => {
    if (open) noteOverlay(state.selected);
    else if (panelEl.hidden) overlayClosed();
  },
});
state.filters = sidebar.current(); // a trip plan remembered from last time applies straight away
sidebar.setAlerts(state.alerts);
void updatePlanRoute();

renderLegend($('legend'));
updatePadding();
window.addEventListener('resize', updatePadding);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  tripMap.closeChooser();
  if (!panelEl.hidden) closePanel();
});

// ---------- data ----------

/** auto: the page's own timer. button: the refresh button. search: a new trip search. live: waiting for an update started on GitHub. */
type Reason = 'auto' | 'button' | 'search' | 'live';

let loadingTimer = 0;
let loading = false;
let queued: Reason | null = null;
/** the last answer still had a site that was being asked (its trips shown are older): another answer follows shortly */
let sitesPending = false;

async function load(reason: Reason = 'auto'): Promise<void> {
  if (loading) {
    if (reason !== 'auto') queued = reason; // don't drop a request for fresh trips: run it right after this one
    return;
  }
  loading = true;
  clearTimeout(loadingTimer);
  showSync();
  try {
    const res = await fetchRoutes(reason !== 'auto');
    if (!Array.isArray(res.offers) || !Array.isArray(res.providers)) {
      throw new Error(tr('The map’s server is an older version. Close its window and start it again with start.bat.', 'Kartans server är en äldre version. Stäng dess fönster och starta den igen med start.bat.'));
    }
    await applyFeed(res, reason);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (state.model && state.fetchedAt) {
      setBanner('load', tr(`Couldn’t refresh: ${msg} Showing trips from ${fmtTime(state.fetchedAt)}.`, `Kunde inte uppdatera: ${msg} Visar resor från ${fmtTime(state.fetchedAt)}.`));
    } else {
      setBanner(
        'load',
        STATIC
          ? tr(`Couldn’t load trips. ${msg} Check your internet connection, then press refresh.`, `Kunde inte hämta resor. ${msg} Kontrollera internetanslutningen och tryck sedan på uppdatera.`)
          : tr(
              `Couldn’t load trips. ${msg} Check that the map’s window is still open, then press refresh.`,
              `Kunde inte hämta resor. ${msg} Kontrollera att kartans fönster fortfarande är öppet och tryck sedan på uppdatera.`,
            ),
      );
      sidebar.showError(tr('No trips loaded yet.', 'Inga resor hämtade än.'));
    }
    document.body.classList.add('ready');
  } finally {
    loading = false;
    showSync();
    if (queued) {
      const next = queued;
      queued = null;
      void load(next);
    }
  }
}

/** Put a new answer on the map and in the list, and say what changed if you asked for it. */
async function applyFeed(res: RoutesResponse, reason: Reason) {
  const first = !state.feed;
  state.feed = res;
  state.fetchedAt = new Date(res.fetchedAt);
  state.lastLoad = Date.now();
  setBanner('load', null);
  recompute();
  const { appeared, gone } = trackNewTrips(res);
  // The update started on GitHub has been published: these are the current trips
  const run = liveRun;
  const liveDone = !!run && !!res.snapshotAt && res.snapshotAt !== run.since && (!run.since || Date.parse(res.snapshotAt) > Date.parse(run.since));
  if (liveDone) endLive();
  sidebar.setProviders(res.providers);
  setBanner('sites', sitesBanner(res.providers));
  updateLateBanner();
  await tripMap.whenReady();
  const stillLoading = res.providers.some((p) => p.loading);
  sitesPending = stillLoading || res.providers.some((p) => p.refreshing);
  render();
  document.body.classList.add('ready');
  if (state.autoFit && state.model && state.model.stations.size && !state.selected && !state.focusStation) {
    if (planMode(state.filters.fromPlace, state.filters.toPlace)) fitPlan();
    else tripMap.fitStations([...state.model.stations.values()], 6.5);
    if (!stillLoading) state.autoFit = false;
  }
  if (first) openLinkedTrip();
  if (appeared.length) alertNew(appeared);
  void pollGeometry();
  // A site that hasn't answered yet usually does within seconds: ask again soon rather than in 3 minutes
  if (sitesPending) loadingTimer = window.setTimeout(() => void load(), 2500);

  if (liveDone) {
    if (!run!.quiet || appeared.length || gone) toast(`${tr('These are the current trips.', 'Det här är de aktuella resorna.')} ${changeSummary(appeared.length, gone)}`);
  } else if (reason === 'button') {
    announceCheck(res, appeared.length, gone);
  }
  // On the website, opening the page with old trips starts an update (if this browser is connected)
  if (first && STATIC) refreshNow('start');
}

const checkedNow = (down: number) =>
  down
    ? tr('Checked the sites that answered just now.', 'Kontrollerade nyss de sajter som svarade.')
    : tr('Checked all three sites just now.', 'Kontrollerade nyss alla tre sajterna.');

/** What the refresh button found. */
function announceCheck(res: RoutesResponse, appeared: number, gone: number) {
  const down = res.providers.filter((p) => p.error && !p.loading).length;
  if (!STATIC) {
    if (down === res.providers.length) return; // the banner already says the sites didn't answer
    toast(`${checkedNow(down)} ${changeSummary(appeared, gone)}`);
    return;
  }
  const old = staleNote();
  if (old) {
    toast(`${changeSummary(appeared, gone)} ${old}`, LIVE && !getToken() ? { label: tr('Get current trips', 'Få aktuella resor'), run: openConnect } : undefined, 12000);
  } else if (!publishedOnly().length) {
    toast(`${checkedNow(down)} ${changeSummary(appeared, gone)}`);
  } else {
    const at = snapshotTime();
    toast(
      `${tr(`Up to date: the sites were checked ${at ? fmtAgo(at) : 'recently'}.`, `Aktuellt: sajterna kontrollerades ${at ? fmtAgo(at) : 'nyligen'}.`)} ${changeSummary(appeared, gone)}`,
    );
  }
}

/** Re-derive statuses from the feed (cars become available, and offers end, as time passes). */
function recompute() {
  if (!state.feed) return;
  state.model = normalize(state.feed, new Date());
  applyShades();
}

/**
 * Give routes that overlap on the map different shades of their site's colour. Uses the road shapes where they're
 * known. Returns true if any route changed shade.
 */
function applyShades(): boolean {
  const model = state.model;
  if (!model) return false;
  const next = assignShades(model.corridors, (c) => lineFor(c, state.shapes), state.shades);
  let changed = false;
  for (const c of model.corridors) {
    const shade = next.get(c.id) ?? 0;
    if (c.shade !== shade) changed = true;
    c.shade = shade;
  }
  state.shades = next;
  return changed;
}

/** One line per site that didn't answer. */
function sitesBanner(list: ProviderStatus[]): string | null {
  const down = list.filter((p) => p.error && !p.loading);
  if (!down.length) return null;
  const parts = down.map((p) =>
    p.stale && p.fetchedAt
      ? tr(`${p.name} didn’t answer, so its trips are from ${fmtTime(new Date(p.fetchedAt))}`, `${p.name} svarade inte, så dess resor är från ${fmtTime(new Date(p.fetchedAt))}`)
      : tr(`${p.name} couldn’t be reached, so its trips are missing`, `${p.name} gick inte att nå, så dess resor saknas`),
  );
  return `${parts.join('. ')}. ${tr('The map tries again on the next refresh.', 'Kartan försöker igen vid nästa uppdatering.')}`;
}

// ---------- the website's trips: how old they are, and asking GitHub for current ones ----------

/** The repository that publishes this page (GitHub Pages version only). */
const LIVE = STATIC ? liveRepo() : null;
// With the proxy every site is read directly, so there is nothing to connect
const showLiveState = () => sidebar.setLive(LIVE && !PROXY ? (getToken() ? 'connected' : 'available') : null);
showLiveState();

/**
 * Website: the sites whose trips come from what GitHub published, because this page couldn't read them itself just
 * now (see direct.ts). Empty on the local version, and on the website when every site was read through the proxy.
 */
const publishedOnly = () => (STATIC ? (state.feed?.providers ?? []).filter((p) => !p.live) : []);

/** When the update job last published trips. */
const snapshotTime = () => {
  const at = state.feed?.snapshotAt ?? state.feed?.fetchedAt;
  return at ? new Date(at) : null;
};
const snapshotAge = () => {
  const at = snapshotTime();
  return at ? Date.now() - at.getTime() : null;
};

/** The published sites whose last answer is old, and since when: the trips that may already be taken. */
function staleSites(): { names: string[]; at: Date; all: boolean } | null {
  // a site that failed just now is already explained by the "didn't answer" line
  const old = publishedOnly().filter((p) => !p.error && p.fetchedAt && Date.now() - Date.parse(p.fetchedAt) >= STALE_MS);
  if (!old.length) return null;
  return { names: old.map((p) => p.name), at: new Date(Math.min(...old.map((p) => Date.parse(p.fetchedAt!)))), all: old.length === (state.feed?.providers.length ?? 0) };
}

function staleNote(): string | null {
  const s = staleSites();
  if (!s) return null;
  const when = `${fmtAgo(s.at)} (${fmtWhenMid(s.at)})`;
  if (lang === 'sv') return `${s.all ? 'De här resorna' : `Resorna från ${listOf(s.names)}`} kontrollerades ${when}, så en del kan redan vara tagna.`;
  return `${s.all ? 'These trips were' : `${listOf(s.names.map((n) => `${n}’s`))} trips were`} checked ${when}, so some may already be taken.`;
}

/** Website: say so when published trips are old, and offer the way to get current ones. */
function updateLateBanner() {
  const s = staleSites();
  const text = staleNote();
  if (liveRun || !s || !text) return setBanner('late', null);
  const action = !LIVE ? undefined : getToken() ? { label: tr('Check now', 'Kontrollera nu'), run: () => refreshNow('button') } : { label: tr('Get current trips', 'Få aktuella resor'), run: openConnect };
  setBanner('late', text, action, `${s.names.join()}@${s.at.toISOString()}`);
}

interface LiveRun {
  /** the published trips we had when the update was started: anything newer means it's done */
  since: string;
  startedAt: number;
  timer: number;
  clock: number;
  ticks: number;
  /** started by a search or by opening the page, so only speak up if something changed */
  quiet: boolean;
}
let liveRun: LiveRun | null = null;

/**
 * The refresh button, a new trip search, or opening the page: show current trips.
 * The local server simply asks the sites again, and so does the website for every site it can read itself. For
 * the rest the website asks GitHub to update what is published (if this browser is connected and the published
 * trips aren't fresh already), or else re-reads it.
 */
function refreshNow(reason: 'button' | 'search' | 'start') {
  if (!STATIC || !publishedOnly().length) {
    if (reason !== 'start') void load(reason);
    return;
  }
  if (liveRun) {
    if (reason === 'button') toast(tr('Already checking the three sites. The current trips will show up here in a moment.', 'Kontrollerar redan de tre sajterna. De aktuella resorna dyker upp här om en stund.'));
    return;
  }
  const token = LIVE ? getToken() : null;
  const age = snapshotAge();
  const freshEnough = age !== null && age < (reason === 'start' ? START_AFTER_MS : FRESH_ENOUGH_MS);
  if (!token || freshEnough || Date.now() - lastAskedAt() < 45000) {
    if (reason !== 'start') void load(reason);
    return;
  }
  void startLive(token, reason !== 'button');
}

async function startLive(token: string, quiet: boolean) {
  if (!LIVE) return;
  trackLive(quiet);
  try {
    await requestUpdate(LIVE, token);
  } catch (err) {
    endLive();
    const problem = err instanceof LiveError ? err : new LiveError(tr('Couldn’t start the update.', 'Kunde inte starta uppdateringen.'), false);
    toast(
      `${problem.message} ${tr('Showing the latest published trips instead.', 'Visar de senast publicerade resorna i stället.')}`,
      problem.tokenProblem ? { label: tr('Fix', 'Åtgärda'), run: openConnect } : undefined,
      14000,
    );
    void load('button');
  }
}

/** An update has been started on GitHub: keep looking for the newly published trips, and show the wait. */
function trackLive(quiet: boolean) {
  if (liveRun) return;
  const run: LiveRun = { since: state.feed?.snapshotAt ?? '', startedAt: Date.now(), timer: 0, clock: 0, ticks: 0, quiet };
  liveRun = run;
  run.clock = window.setInterval(showSync, 1000);
  run.timer = window.setTimeout(() => void tickLive(), 12000);
  showSync();
  updateLateBanner();
}

async function tickLive() {
  const run = liveRun;
  if (!run) return;
  run.ticks++;
  await load('live');
  if (liveRun !== run) return; // the new trips arrived
  const token = getToken();
  if (LIVE && token && run.ticks % 3 === 0 && (await latestRunState(LIVE, token, run.startedAt)) === 'failed' && liveRun === run) {
    endLive();
    const repo = LIVE;
    toast(
      tr('The update failed on GitHub, so these are still the earlier trips.', 'Uppdateringen misslyckades på GitHub, så det här är fortfarande de tidigare resorna.'),
      { label: tr('Open GitHub', 'Öppna GitHub'), run: () => window.open(actionsUrl(repo), '_blank', 'noopener') },
      14000,
    );
    return;
  }
  if (liveRun !== run) return;
  if (Date.now() - run.startedAt > LIVE_GIVE_UP_MS) {
    endLive();
    toast(
      tr('The update is taking longer than usual. The current trips will appear here as soon as it’s done.', 'Uppdateringen tar längre tid än vanligt. De aktuella resorna visas här så fort den är klar.'),
      undefined,
      12000,
    );
    return;
  }
  run.timer = window.setTimeout(() => void tickLive(), 5000);
}

function endLive() {
  if (!liveRun) return;
  clearTimeout(liveRun.timer);
  clearInterval(liveRun.clock);
  liveRun = null;
  showSync();
  updateLateBanner();
}

/** The refresh button spins for a quick fetch; a wait for GitHub is explained, with a progress bar. */
function showSync() {
  if (!liveRun) return sidebar.setSync({ busy: loading || sitesPending });
  const t = Date.now() - liveRun.startedAt;
  const label =
    t < 9000
      ? tr('Asking GitHub to check the three sites…', 'Ber GitHub kontrollera de tre sajterna…')
      : t < LIVE_EXPECT_MS
        ? tr('Checking Hertz, DriveBack and Drive4Free. This takes about a minute…', 'Kontrollerar Hertz, DriveBack och Drive4Free. Det tar ungefär en minut…')
        : t < LIVE_EXPECT_MS * 2
          ? tr('Publishing the current trips. Almost there…', 'Publicerar de aktuella resorna. Snart klart…')
          : tr('Still working on it. This is taking longer than usual…', 'Arbetar fortfarande. Det tar längre tid än vanligt…');
  // eases towards the end instead of stopping, since the wait isn't known exactly
  sidebar.setSync({ busy: true, label, progress: 1 - Math.exp(-t / (LIVE_EXPECT_MS * 0.55)) });
}

function openConnect() {
  if (!LIVE) return;
  openConnectDialog(LIVE, {
    onConnected: () => {
      toast(
        tr('Connected. Checking the three sites now. From here on, the refresh button does this for you.', 'Ansluten. Kontrollerar de tre sajterna nu. Från och med nu gör uppdateringsknappen det åt dig.'),
        undefined,
        10000,
      );
      showLiveState();
      trackLive(false);
    },
    onDisconnected: () => {
      toast(tr('Disconnected. This browser shows the published trips again.', 'Frånkopplad. Den här webbläsaren visar de publicerade resorna igen.'));
      showLiveState();
      updateLateBanner();
    },
  });
}

// ---------- "new" trips ----------

type SeenStore = Partial<Record<ProviderId, string[]>>;

function readSeen(): SeenStore {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as SeenStore;
    // Carry over what the Hertz-only version had seen, so the "New" badges stay meaningful
    const old = JSON.parse(localStorage.getItem(OLD_SEEN_KEY) || 'null');
    if (Array.isArray(old)) return { hertz: old.map((n) => `hertz:${n}`) };
  } catch {
    /* storage unavailable */
  }
  return {};
}

function writeSeen(seen: SeenStore) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    localStorage.removeItem(OLD_SEEN_KEY);
  } catch {
    /* storage unavailable: "new" badges just won't persist */
  }
}

/**
 * Marks trips that weren't there before as new: compared with your last visit on the first load,
 * then with the previous refresh. Returns the ones that appeared since the previous refresh (for alerts), and how
 * many of the previous ones are gone (booked or ended).
 * A site that hasn't answered is skipped, so its trips don't all look new when it comes back.
 */
function trackNewTrips(feed: RoutesResponse): { appeared: string[]; gone: number } {
  const ids = new Map<ProviderId, string[]>();
  for (const o of feed.offers) {
    if (!ids.has(o.provider)) ids.set(o.provider, []);
    ids.get(o.provider)!.push(o.id);
  }
  const seen = readSeen();
  const appeared: string[] = [];
  let gone = 0;
  for (const st of feed.providers) {
    if (st.loading || (st.error && !st.stale)) continue;
    const now = ids.get(st.id) ?? [];
    const prev = state.prevIds[st.id];
    if (!now.length && prev?.size) continue; // an empty answer right after a full one is more likely a hiccup
    if (prev) {
      const current = new Set(now);
      for (const id of now) {
        if (prev.has(id)) continue;
        state.newRouteIds.add(id);
        appeared.push(id);
      }
      for (const id of prev) if (!current.has(id)) gone++;
    } else if (seen[st.id]) {
      const before = new Set(seen[st.id]);
      for (const id of now) if (!before.has(id)) state.newRouteIds.add(id);
    }
    state.prevIds[st.id] = new Set(now);
    seen[st.id] = now;
  }
  writeSeen(seen);
  return { appeared, gone };
}

// ---------- alerts ----------

function readAlerts(): boolean {
  try {
    return localStorage.getItem(ALERTS_KEY) === '1';
  } catch {
    return false;
  }
}

const canNotify = () => 'Notification' in window && Notification.permission === 'granted';

async function toggleAlerts() {
  if (state.alerts) {
    state.alerts = false;
    toast(tr('Alerts are off.', 'Aviseringar är av.'));
  } else {
    if ('Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        /* older browsers: no promise, no notifications */
      }
    }
    state.alerts = true;
    toast(
      canNotify()
        ? tr(
            'Alerts are on. You’ll get a notification when a new trip matches your filters, as long as this tab stays open.',
            'Aviseringar är på. Du får ett meddelande när en ny resa matchar dina filter, så länge fliken är öppen.',
          )
        : tr(
            'Alerts are on, but this browser blocks notifications for the page. New trips will show up here and in the tab title while the tab is open.',
            'Aviseringar är på, men webbläsaren blockerar meddelanden från sidan. Nya resor visas här och i flikens titel medan fliken är öppen.',
          ),
    );
  }
  try {
    localStorage.setItem(ALERTS_KEY, state.alerts ? '1' : '0');
  } catch {
    /* not remembered */
  }
  sidebar.setAlerts(state.alerts);
}

/** Tell you about trips that appeared since the last refresh and fit your current filters and trip plan. */
function alertNew(fresh: string[]) {
  const model = state.model;
  if (!state.alerts || !model) return;
  const freshIds = new Set(fresh);
  const f = state.filters;
  const matcher = makeMatcher({ from: f.fromPlace, to: f.toPlace, radiusKm: f.radiusKm, route: state.planRoute });
  const hits = applyFilters(model.corridors, f, { focusStation: null, matcher }).list.filter((c) => c.cars.some((car) => freshIds.has(car.routeId)));
  if (!hits.length) return;

  const now = new Date();
  const since = (c: Corridor) => (c.status === 'now' ? tr('available now', 'tillgänglig nu') : tr(`from ${fmtWhenMid(c.earliestFrom, now)}`, `från ${fmtWhenMid(c.earliestFrom, now)}`));
  const line = (c: Corridor) => `${PROVIDERS[c.provider].short}: ${c.from.place} → ${c.to.place}, ${since(c)}`;
  const title =
    hits.length === 1
      ? `${tr('New trip', 'Ny resa')}: ${hits[0].from.place} → ${hits[0].to.place}`
      : tr(`${hits.length} new trips match your filters`, `${hits.length} nya resor matchar dina filter`);
  const body =
    hits.length === 1
      ? `${PROVIDERS[hits[0].provider].name}, ${nCars(hits[0].carCount)}, ${since(hits[0])}`
      : [...hits.slice(0, 3).map(line), hits.length > 3 ? tr(`and ${hits.length - 3} more`, `och ${hits.length - 3} till`) : ''].filter(Boolean).join('\n');

  if (document.hidden && canNotify()) {
    try {
      const n = new Notification(title, { body, icon: `${import.meta.env.BASE_URL}favicon.svg` });
      n.onclick = () => {
        window.focus();
        selectCorridor(hits[0].id);
        n.close();
      };
    } catch {
      /* some browsers only allow notifications from a service worker */
    }
  }
  if (document.hidden) {
    state.unseenAlerts += hits.length;
    document.title = `(${state.unseenAlerts}) ${APP_TITLE}`;
  }
  toast(hits.length === 1 ? `${title}. ${body}.` : `${title}.`, { label: hits.length === 1 ? tr('Show', 'Visa') : tr('Show the first', 'Visa den första'), run: () => selectCorridor(hits[0].id) }, 15000);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  state.unseenAlerts = 0;
  document.title = APP_TITLE;
});

let toastTimer = 0;
function toast(text: string, action?: { label: string; run: () => void }, ms = 8000) {
  const parts: HTMLElement[] = [h('p', null, text)];
  if (action) {
    parts.push(
      h(
        'button',
        {
          type: 'button',
          class: 'btn-small',
          onclick: () => {
            hideToast();
            action.run();
          },
        },
        action.label,
      ),
    );
  }
  parts.push(h('button', { type: 'button', class: 'icon-btn', 'aria-label': tr('Dismiss', 'Stäng'), onclick: hideToast }, '×'));
  // a thin line runs out along the bottom as the message's time does
  parts.push(h('span', { class: 'toast-time', 'aria-hidden': 'true', style: { animationDuration: `${ms}ms` } }));
  toastEl.replaceChildren(...parts);
  toastEl.hidden = true; // so the entrance plays again when one message replaces another
  void toastEl.offsetWidth;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, ms);
}
function hideToast() {
  toastEl.hidden = true;
}

// ---------- road shapes ----------

// The local server looks each road up once and keeps it on disk. We fetch only the shapes that are new
// since the last check, and keep them in memory for the whole session.
let geometryTimer = 0;
let geometrySince = 0;
const shapesWanted = new Set<string>();
const roadsAsked = new Set<string>();

/**
 * Website: routes that have no road shape among the published ones (trips newer than the last update), available
 * ones first. Each is asked for once; the page then looks the road up itself.
 */
function missingRoads(): string[] {
  if (!STATIC || !state.model) return [];
  const out: string[] = [];
  for (const c of [...state.model.corridors].sort((a, b) => a.rank - b.rank)) {
    const key = geoKey(c.from, c.to);
    if (state.shapes[key] || roadsAsked.has(key)) continue;
    roadsAsked.add(key);
    out.push(key);
  }
  return out;
}
async function pollGeometry() {
  clearTimeout(geometryTimer);
  try {
    const want = [...shapesWanted];
    shapesWanted.clear();
    const g = await fetchGeometry(geometrySince, want);
    geometrySince = g.serverTime;
    const keys = Object.keys(g.shapes);
    for (const k of keys) {
      const s = g.shapes[k];
      state.shapes[k] = decodePolyline(s.p);
      if (s.km != null || s.via) state.roads.set(k, { km: s.km, min: s.min, via: s.via });
    }
    if (keys.length) {
      // real road shapes can change which routes overlap (and so their shades), and bring distances for the list
      applyShades();
      render(true);
    }
    const more = missingRoads();
    more.forEach((k) => shapesWanted.add(k));
    showRoadStatus(g.pending + more.length);
    if (g.pending > 0 || more.length) geometryTimer = window.setTimeout(pollGeometry, more.length ? 150 : 3000);
  } catch {
    geometryTimer = window.setTimeout(pollGeometry, 20000);
  }
}

function showRoadStatus(pending: number) {
  roadsEl.hidden = pending === 0;
  roadsEl.textContent = tr(`Finding the fastest road for ${nRoutes(pending)}…`, `Letar snabbaste vägen för ${nRoutes(pending)}…`);
}

// ---------- rendering ----------

function visibleStations(corridors: Corridor[]): Station[] {
  if (!state.model) return [];
  const out = new Map<string, Set<string>>();
  const inn = new Map<string, Set<string>>();
  const hasNow = new Set<string>();
  for (const c of corridors) {
    for (const car of c.cars) {
      if (!out.has(c.from.code)) out.set(c.from.code, new Set());
      out.get(c.from.code)!.add(car.offerId);
      if (!inn.has(c.to.code)) inn.set(c.to.code, new Set());
      inn.get(c.to.code)!.add(car.offerId);
      if (car.status === 'now') hasNow.add(c.from.code);
    }
  }
  const codes = new Set([...out.keys(), ...inn.keys()]);
  if (state.focusStation) codes.add(state.focusStation);
  return [...codes]
    .map((code) => state.model!.stations.get(code))
    .filter((s): s is Station => !!s)
    .map((s) => ({ ...s, outCars: out.get(s.code)?.size ?? 0, inCars: inn.get(s.code)?.size ?? 0, hasNow: hasNow.has(s.code) }));
}

function renderMap(keepChooser = false) {
  tripMap.setData(state.visible, visibleStations(state.visible), state.shapes, keepChooser);
  updateFlow();
}

/**
 * The selected trip on the map: tags on its pick-up and drop-off, and a light that runs along it to show which way
 * it goes. With a trip plan the light runs the whole journey: from you to the pick-up, along the car's road, and on
 * to your destination.
 */
function updateFlow() {
  const c = state.selected ? state.model?.corridors.find((x) => x.id === state.selected) : undefined;
  tripMap.setPins(c ?? null);
  if (!c) return tripMap.setFlow(null);
  const f = state.filters;
  const road = lineFor(c, state.shapes);
  const planned = state.matches.has(c.id);
  const start: [number, number][] = planned && f.fromPlace ? [[f.fromPlace.lon, f.fromPlace.lat]] : [];
  const end: [number, number][] = planned && f.toPlace ? [[f.toPlace.lon, f.toPlace.lat]] : [];
  tripMap.setFlow([...start, ...road, ...end]);
}

// ---------- trip planning ----------

/** Look up the road route between your start and destination (cached on the server). */
async function updatePlanRoute() {
  const { fromPlace: a, toPlace: b } = state.filters;
  if (!a || !b) {
    state.planRoute = null;
    state.planRouteKey = '';
    state.planRouteState = 'idle';
    return;
  }
  const key = `${a.lat.toFixed(5)},${a.lon.toFixed(5)}>${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
  if (key === state.planRouteKey) return;
  state.planRouteKey = key;
  state.planRoute = null;
  state.planRouteState = 'loading';
  render();
  try {
    const r = await fetchPlanRoute(a, b);
    if (state.planRouteKey !== key) return;
    state.planRoute = buildRoute(decodePolyline(r.p), r.min, true);
    state.planRouteState = 'idle';
  } catch {
    if (state.planRouteKey === key) state.planRouteState = 'failed';
  }
  if (state.planRouteKey === key) {
    render();
    fitPlan();
  }
}

const who = (label: string) => (isMyLocation(label) ? tr('you', 'dig') : label);

function planNote(mode: ReturnType<typeof planMode>, count: number): string | null {
  const f = state.filters;
  const trips = nTrips(count);
  if (mode === 'near') {
    return tr(`${trips} ${count === 1 ? 'starts' : 'start'} within ${f.radiusKm} km of ${who(f.fromPlace!.label)}.`, `${trips} startar inom ${f.radiusKm} km från ${who(f.fromPlace!.label)}.`);
  }
  if (mode === 'arrive') {
    return tr(`${trips} ${count === 1 ? 'ends' : 'end'} within ${f.radiusKm} km of ${f.toPlace!.label}.`, `${trips} slutar inom ${f.radiusKm} km från ${f.toPlace!.label}.`);
  }
  if (mode === 'route') {
    const a = isMyLocation(f.fromPlace!.label) ? tr('Your trip', 'Din resa') : f.fromPlace!.label;
    const to = f.toPlace!.label;
    if (state.planRouteState === 'loading') return tr(`Finding the road from ${who(f.fromPlace!.label)} to ${to}…`, `Letar vägen från ${who(f.fromPlace!.label)} till ${to}…`);
    const straight = Math.round(haversineKm(f.fromPlace!.lat, f.fromPlace!.lon, f.toPlace!.lat, f.toPlace!.lon));
    const length = state.planRoute
      ? tr(`${a} → ${to} is ${Math.round(state.planRoute.totalKm)} km by road.`, `${a} → ${to} är ${Math.round(state.planRoute.totalKm)} km med bil.`)
      : tr(`${a} → ${to} is about ${straight} km in a straight line (the road route didn’t load).`, `${a} → ${to} är ungefär ${straight} km fågelvägen (vägen gick inte att hämta).`);
    const found = count
      ? tr(`${trips} can take you part of the way.`, `${trips} kan ta dig en del av vägen.`)
      : tr('No trips go your way right now.', 'Inga resor går åt ditt håll just nu.');
    return `${length} ${found}`;
  }
  return null;
}

/** Zoom to the area that matters for the trip plan. */
function fitPlan() {
  const f = state.filters;
  const mode = planMode(f.fromPlace, f.toPlace);
  if (!mode) return;
  const pts: [number, number][] = [];
  if (mode === 'near') {
    pts.push(...circlePolygon(f.fromPlace!.lat, f.fromPlace!.lon, f.radiusKm));
  } else if (mode === 'arrive') {
    pts.push(...circlePolygon(f.toPlace!.lat, f.toPlace!.lon, f.radiusKm));
  } else {
    pts.push(...(state.planRoute?.coords ?? []), [f.fromPlace!.lon, f.fromPlace!.lat], [f.toPlace!.lon, f.toPlace!.lat]);
    for (const c of state.visible) pts.push([c.from.lon, c.from.lat], [c.to.lon, c.to.lat]);
  }
  tripMap.fitPoints(pts, 10);
}

/** The "show all trips" button on the map: back to everything that's in the list. */
function resetView() {
  if (planMode(state.filters.fromPlace, state.filters.toPlace)) return fitPlan();
  const stations = state.visible.length ? visibleStations(state.visible) : [...(state.model?.stations.values() ?? [])];
  tripMap.fitStations(stations, 6.5);
}

/** Dotted train/bus legs: you → pick-up, and drop-off → destination. */
function legsFor(c: Corridor | undefined): [number, number][][] {
  const f = state.filters;
  if (!c || !state.matches.has(c.id)) return [];
  const legs: [number, number][][] = [];
  if (f.fromPlace) legs.push([[f.fromPlace.lon, f.fromPlace.lat], [c.from.lon, c.from.lat]]);
  if (f.toPlace) legs.push([[c.to.lon, c.to.lat], [f.toPlace.lon, f.toPlace.lat]]);
  return legs;
}

/** `keepChooser`: leave an open "which of these routes?" popup alone (used when only road shapes changed). */
function render(keepChooser = false) {
  const model = state.model;
  if (!model) return;
  const now = new Date();
  const f = state.filters;
  const mode = planMode(f.fromPlace, f.toPlace);
  const matcher = makeMatcher({ from: f.fromPlace, to: f.toPlace, radiusKm: f.radiusKm, route: state.planRoute });
  const result = applyFilters(model.corridors, f, { focusStation: state.focusStation, matcher, now, kmOf: (c) => driveOf(c, roadFor(c)).km });
  // While the road for a trip plan is being looked up, show nothing rather than guesses from a straight line
  const searching = mode === 'route' && state.planRouteState === 'loading';
  state.visible = searching ? [] : result.list;
  state.matches = searching ? new Map() : result.matches;
  const totalKm = mode === 'route' ? (state.planRoute?.totalKm ?? haversineKm(f.fromPlace!.lat, f.fromPlace!.lon, f.toPlace!.lat, f.toPlace!.lon)) : 0;
  state.chains = mode === 'route' && !searching ? findChains(state.visible, { matches: state.matches, now, minutesOf: (c) => driveOf(c, roadFor(c)).min, totalKm }) : [];
  sidebar.setChains(state.chains.slice(0, 3), totalKm, now);
  renderMap(keepChooser);
  tripMap.setPlan(
    mode ? { mode, from: f.fromPlace, to: f.toPlace, radiusKm: f.radiusKm, route: state.planRoute?.coords ?? null, loading: state.planRouteState === 'loading' } : null,
  );
  tripMap.setLegs(legsFor(model.corridors.find((c) => c.id === state.selected)));
  sidebar.setPlanNote(planNote(mode, result.list.length), mode === 'route' && state.planRouteState === 'loading');
  // "Updated" when the sites were just asked; "Checked" when the website shows what GitHub published earlier
  sidebar.setStats(model, state.fetchedAt, { word: publishedOnly().length ? 'Checked' : 'Updated', stale: !!staleSites(), pending: sitesPending });
  const newCorridors = new Set(model.corridors.filter((c) => c.cars.some((car) => state.newRouteIds.has(car.routeId))).map((c) => c.id));
  sidebar.setList(state.visible, newCorridors, state.selected, now, state.matches, searching, roadFor);
  sidebar.setFocus(state.focusStation ? (model.stations.get(state.focusStation) ?? null) : null);
  refreshPanel(false);
}

const panelHandlers = {
  onClose: () => closePanel(),
  onSelectCorridor: (id: string) => selectCorridor(id),
  onSelectStation: (code: string) => selectStation(code),
  onShowAll: () => {
    state.focusStation = null;
    closePanel();
  },
  // train and bus times for the open trip's plan: the panel is drawn again when they arrive
  transit: (from: { lat: number; lon: number }, to: { lat: number; lon: number }, when: Date) => transitBetween(from, to, when, () => refreshPanel(false)),
};

/** `fresh`: the panel was just opened for this trip or station, so it scrolls to the top and its parts animate in. */
function refreshPanel(fresh: boolean) {
  const model = state.model;
  if (!model || panelEl.hidden) return;
  const now = new Date();
  if (state.selected) {
    const c = model.corridors.find((x) => x.id === state.selected);
    const match = c ? state.matches.get(c.id) : undefined;
    const f = state.filters;
    const plan = match
      ? {
          match,
          from: f.fromPlace,
          to: f.toPlace,
          totalKm: state.planRoute?.totalKm ?? (f.fromPlace && f.toPlace ? haversineKm(f.fromPlace.lat, f.fromPlace.lon, f.toPlace.lat, f.toPlace.lon) : null),
          byRoad: !!state.planRoute,
          chains: c
            ? [
                ...state.chains.filter((ch) => ch.first.id === c.id).map((ch) => ({ role: 'then' as const, other: ch.second, carKm: ch.carKm })),
                ...state.chains.filter((ch) => ch.second.id === c.id).map((ch) => ({ role: 'first' as const, other: ch.first, carKm: ch.carKm })),
              ].slice(0, 3)
            : [],
        }
      : null;
    if (c) renderCorridorPanel(panelEl, c, now, panelHandlers, fresh, plan, roadFor(c));
    else {
      panelEl.replaceChildren(
        h(
          'div',
          { class: 'panel-head' },
          h('button', { type: 'button', class: 'icon-btn panel-close', 'aria-label': tr('Close details', 'Stäng detaljer'), onclick: () => closePanel() }, '×'),
          h('h2', { class: 'panel-title' }, tr('This trip is gone', 'Resan är borta')),
          h('p', { class: 'panel-sub' }, tr('Someone booked it or the offer ended since the last refresh.', 'Någon har bokat den eller så har erbjudandet gått ut sedan senaste uppdateringen.')),
          h('button', { type: 'button', class: 'btn-ghost', onclick: () => closePanel() }, tr('Back to all trips', 'Tillbaka till alla resor')),
        ),
      );
    }
  } else if (state.focusStation) {
    const s = model.stations.get(state.focusStation);
    if (!s) return closePanel();
    const outgoing = state.visible.filter((c) => c.from.code === s.code);
    const incoming = state.visible.filter((c) => c.to.code === s.code);
    renderStationPanel(panelEl, s, outgoing, incoming, now, panelHandlers, fresh);
  }
}

function openPanel() {
  panelEl.hidden = false;
  document.body.classList.add('panel-open');
  updatePadding();
}

/** `byBack`: the browser's Back button closed it, so the history entry is already gone. */
function closePanel(byBack = false) {
  tripMap.closeChooser();
  panelEl.hidden = true;
  document.body.classList.remove('panel-open');
  const hadFocus = !!state.focusStation;
  state.selected = null;
  state.focusStation = null;
  if (!byBack && !sidebar.isSheetOpen()) overlayClosed();
  tripMap.select(null);
  tripMap.setLegs([]);
  tripMap.setFlow(null);
  tripMap.setPins(null);
  sidebar.markSelected(null);
  updatePadding();
  if (hadFocus) render();
}

function selectCorridor(id: string) {
  const c = state.model?.corridors.find((x) => x.id === id);
  if (!c) return;
  state.autoFit = false;
  state.selected = id;
  noteOverlay(id);
  sidebar.dismissTip();
  if (isMobile()) sidebar.setSheet(false);
  openPanel();
  tripMap.select(id);
  sidebar.markSelected(id);
  refreshPanel(true);
  updatePadding();
  const legs = legsFor(c);
  tripMap.setLegs(legs);
  updateFlow();
  if (legs.length) tripMap.fitPoints([...lineFor(c, state.shapes), ...legs.flat()], 10);
  else tripMap.fitCorridor(c, state.shapes);
  // Ask the server to look this road up next if it isn't saved yet
  const key = geoKey(c.from, c.to);
  if (!state.shapes[key]) {
    shapesWanted.add(key);
    void pollGeometry();
  }
}

function selectStation(code: string) {
  const s = state.model?.stations.get(code);
  if (!s) return;
  state.autoFit = false;
  state.selected = null;
  state.focusStation = code;
  noteOverlay(null);
  tripMap.select(null);
  if (isMobile()) sidebar.setSheet(false);
  openPanel();
  render();
  refreshPanel(true);
  updatePadding();
  const related = visibleStations(state.visible);
  tripMap.fitStations(related.length > 1 ? related : [s], 9);
}

function updatePadding() {
  const panelOpen = !panelEl.hidden;
  if (isMobile()) {
    const sheet = panelOpen ? Math.min(panelEl.offsetHeight || window.innerHeight * 0.58, window.innerHeight * 0.58) : 128;
    // room at the sides for the "Pick up" and "Drop off" tags of a selected trip
    tripMap.setPadding({ top: 72, left: 48, right: 48, bottom: Math.round(sheet) + 16 });
  } else {
    tripMap.setPadding({ top: 60, left: 60, bottom: 60, right: panelOpen ? panelEl.offsetWidth + 40 || 460 : 60 });
  }
}

// ---------- the address and the Back button ----------
//
// While trip details are open (or, on a phone, the trip list is pulled up) there is one extra entry in the browser's
// history. So Back closes what is open instead of leaving the map, and the address carries the open trip
// (#trip=…), which makes it a link you can share or bookmark.

const linkedTrip = () => {
  const m = /^#trip=(.+)$/.exec(location.hash);
  try {
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
};

const addressFor = (tripId: string | null) => (tripId ? `#trip=${encodeURIComponent(tripId)}` : location.pathname + location.search);
let overlayInHistory = false;

/** Something opened over the map (or changed to another trip): give Back something to close. */
function noteOverlay(tripId: string | null) {
  try {
    if (overlayInHistory) history.replaceState({ overlay: true }, '', addressFor(tripId));
    else history.pushState({ overlay: true }, '', addressFor(tripId));
    overlayInHistory = true;
  } catch {
    /* no history to work with: Back just leaves the page, as before */
  }
}

/** Everything was closed with a button or a tap (not with Back): take the extra entry out of the history again. */
function overlayClosed() {
  if (!overlayInHistory) return;
  overlayInHistory = false;
  try {
    if ((history.state as { overlay?: boolean } | null)?.overlay) history.back();
  } catch {
    /* nothing to undo */
  }
}

window.addEventListener('popstate', () => {
  if ((history.state as { overlay?: boolean } | null)?.overlay) {
    // Forward, back onto an entry where something was open: open that trip again if the address names one
    overlayInHistory = true;
    if (state.model) openLinkedTrip();
    return;
  }
  if (!overlayInHistory) return;
  // Back: close whatever is open
  overlayInHistory = false;
  if (!panelEl.hidden) closePanel(true);
  sidebar.setSheet(false);
});

/** Open the trip named in the address, if it's still on offer. */
function openLinkedTrip() {
  const id = linkedTrip();
  if (!id || id === state.selected) return;
  const known = state.model?.corridors.some((c) => c.id === id);
  if (!overlayInHistory) {
    // arrived by a link: the entry under the trip is the plain map, so Back closes the trip rather than reopening it
    try {
      history.replaceState(null, '', addressFor(null));
    } catch {
      /* the address stays as it was */
    }
  }
  if (known) selectCorridor(id);
  else toast(tr('The trip in that link is no longer on offer. Someone may have booked it.', 'Resan i länken erbjuds inte längre. Någon kan ha bokat den.'));
}
window.addEventListener('hashchange', () => {
  if (state.model) openLinkedTrip();
});

// ---------- banner (one line per problem; dismissing hides those lines until they change) ----------

interface Banner {
  text: string;
  action?: { label: string; run: () => void };
  /** what a dismissal sticks to (the text, unless the text keeps changing, like "checked 25 min ago") */
  id: string;
}
const banners = new Map<string, Banner>();
const dismissed = new Set<string>();

function setBanner(key: string, text: string | null, action?: Banner['action'], id = text ?? '') {
  if (text) banners.set(key, { text, action, id: `${key}:${id}` });
  else banners.delete(key);
  renderBanner();
}

function renderBanner() {
  const list = [...banners.values()].filter((b) => !dismissed.has(b.id));
  bannerEl.hidden = !list.length;
  if (!list.length) return;
  bannerEl.replaceChildren(
    h(
      'div',
      { class: 'banner-text' },
      list.map((b) =>
        h(
          'p',
          null,
          b.text,
          b.action ? [' ', h('button', { type: 'button', class: 'link', onclick: b.action.run }, b.action.label)] : null,
        ),
      ),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        'aria-label': tr('Dismiss', 'Stäng'),
        onclick: () => {
          list.forEach((b) => dismissed.add(b.id));
          renderBanner();
        },
      },
      '×',
    ),
  );
}

// ---------- map key ----------

/** White dot inside a ring split between the sites' colours. */
function ringOfColours() {
  const step = 360 / PROVIDER_ORDER.length;
  const ring = PROVIDER_ORDER.map((id, i) => `${PROVIDERS[id].colors.now} ${i * step}deg ${(i + 1) * step}deg`).join(', ');
  return `radial-gradient(circle, #ece8df 0 4px, #0f1318 4.5px 5px, transparent 5.5px), conic-gradient(${ring})`;
}

/** Closed until you open it (it covers a good part of the map); after that, however you left it. */
function legendOpen(): boolean {
  try {
    return localStorage.getItem(LEGEND_KEY) === 'open';
  } catch {
    return false;
  }
}

function renderLegend(el: HTMLElement) {
  const line = (cls: string, label: string) => h('li', null, h('span', { class: `lg-line ${cls}`, 'aria-hidden': 'true' }), label);
  const details = h(
    'details',
    { open: legendOpen() },
    h('summary', null, tr('Map key', 'Teckenförklaring')),
    h('p', { class: 'lg-head' }, tr('Colour shows the site', 'Färgen visar sajten')),
    h(
      'ul',
      { class: 'lg-sites' },
      PROVIDER_ORDER.map((id) =>
        h(
          'li',
          { 'data-provider': id },
          // the site's shades side by side: overlapping routes are drawn in different ones
          h('span', { class: 'lg-line lg-site', 'aria-hidden': 'true', style: { background: `linear-gradient(90deg, ${PROVIDERS[id].shades.join(', ')})` } }),
          PROVIDERS[id].name,
        ),
      ),
    ),
    h('p', { class: 'lg-note' }, tr('Overlapping routes get different shades', 'Rutter som överlappar får olika nyanser')),
    h('p', { class: 'lg-head' }, tr('Line shows when', 'Linjen visar när')),
    h(
      'ul',
      null,
      line('lg-now', tr('Available now', 'Tillgänglig nu')),
      line('lg-expiring', tr('Pulsing: ends within 12 hours', 'Pulserar: slutar inom 12 timmar')),
      line('lg-soon', tr('Opens within a day', 'Öppnar inom ett dygn')),
      line('lg-later', tr('Opens later', 'Öppnar senare')),
      h('li', null, h('span', { class: 'lg-line lg-arrow', 'aria-hidden': 'true' }), tr('Arrow points the way you drive', 'Pilen visar körriktningen')),
      h('li', null, h('span', { class: 'lg-widths', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), tr('Thicker means more cars', 'Tjockare betyder fler bilar')),
      h('li', null, h('span', { class: 'lg-dot', 'aria-hidden': 'true', style: { background: ringOfColours() } }), tr('Pick-up point, ringed in the site’s colour', 'Hämtställe, med ring i sajtens färg')),
    ),
  );
  details.addEventListener('toggle', () => {
    try {
      localStorage.setItem(LEGEND_KEY, details.open ? 'open' : 'closed');
    } catch {
      /* not remembered */
    }
  });
  el.replaceChildren(details);
}

// ---------- refresh loop ----------

void load();
setInterval(() => {
  if (document.visibilityState === 'visible' || state.alerts) void load();
}, REFRESH_MS);
setInterval(() => {
  recompute();
  render();
  updateLateBanner();
}, TICK_MS);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || Date.now() - state.lastLoad < (STATIC ? 60 : 120) * 1000) return;
  // Back on this tab after a while: fetch the trips again. The website then also starts an update on GitHub if what
  // is published has gone stale (and this browser is connected)
  void load().then(() => {
    if (STATIC && state.feed) refreshNow('start');
  });
});

// Handy when poking at the map from the browser console.
Object.assign(window, { __tripMap: tripMap });
