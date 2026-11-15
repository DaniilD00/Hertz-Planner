import './styles.css';
import { STATIC, fetchGeometry, fetchPlanRoute, fetchRoutes } from './api';
import { openConnectDialog } from './connect';
import { h, plural } from './dom';
import { changeSummary, driveOf, type Road } from './facts';
import { applyFilters, defaultFilters, type Filters } from './filters';
import { fmtAgo, fmtTime, fmtWhen } from './format';
import { decodePolyline, geoKey, lineFor, type Shapes } from './geometry';
import { logo } from './icons';
import { LiveError, actionsUrl, getToken, lastAskedAt, latestRunState, liveRepo, requestUpdate } from './live';
import { buildRoute, circlePolygon, haversineKm, makeMatcher, planMode, type PlanMatch, type PlanRoute } from './plan';
import { PROVIDERS, PROVIDER_ORDER } from './providers';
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
const APP_TITLE = 'Free car trips';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const sidebarEl = $('sidebar');
const panelEl = $('panel');
const bannerEl = $('banner');
const roadsEl = $('roads');
const toastEl = $('toast');
const veilEl = $('veil');
veilEl.prepend(logo('logo veil-logo'));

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
  onBasemapFailed: () => setBanner('basemap', 'The dark background map couldn’t load, so only the trips are drawn. Check your internet connection and reload the page.'),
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
      throw new Error('The map’s server is an older version. Close its window and start it again with start.bat.');
    }
    await applyFeed(res, reason);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (state.model && state.fetchedAt) {
      setBanner('load', `Couldn’t refresh: ${msg} Showing trips from ${fmtTime(state.fetchedAt)}.`);
    } else {
      setBanner(
        'load',
        STATIC ? `Couldn’t load trips. ${msg} Check your internet connection, then press refresh.` : `Couldn’t load trips. ${msg} Check that the map’s window is still open, then press refresh.`,
      );
      sidebar.showError('No trips loaded yet.');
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
    if (!run!.quiet || appeared.length || gone) toast(`These are the current trips. ${changeSummary(appeared.length, gone)}`);
  } else if (reason === 'button') {
    announceCheck(res, appeared.length, gone);
  }
  // On the website, opening the page with old trips starts an update (if this browser is connected)
  if (first && STATIC) refreshNow('start');
}

/** What the refresh button found. */
function announceCheck(res: RoutesResponse, appeared: number, gone: number) {
  const down = res.providers.filter((p) => p.error && !p.loading).length;
  if (!STATIC) {
    if (down === res.providers.length) return; // the banner already says the sites didn't answer
    toast(`${down ? 'Checked the sites that answered' : 'Checked all three sites'} just now. ${changeSummary(appeared, gone)}`);
    return;
  }
  const age = snapshotAge();
  const at = snapshotTime();
  if (age !== null && at && age >= STALE_MS) {
    toast(
      `These are the latest published trips, checked ${fmtAgo(at)}.`,
      LIVE && !getToken() ? { label: 'Get current trips', run: openConnect } : undefined,
      12000,
    );
  } else {
    toast(`Up to date: the sites were checked ${at ? fmtAgo(at) : 'recently'}. ${changeSummary(appeared, gone)}`);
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
    p.stale && p.fetchedAt ? `${p.name} didn’t answer, so its trips are from ${fmtTime(new Date(p.fetchedAt))}` : `${p.name} couldn’t be reached, so its trips are missing`,
  );
  return `${parts.join('. ')}. The map tries again on the next refresh.`;
}

// ---------- the website's trips: how old they are, and asking GitHub for current ones ----------

/** The repository that publishes this page (GitHub Pages version only). */
const LIVE = STATIC ? liveRepo() : null;
const showLiveState = () => sidebar.setLive(LIVE ? (getToken() ? 'connected' : 'available') : null);
showLiveState();

const snapshotTime = () => {
  const at = state.feed?.snapshotAt ?? state.feed?.fetchedAt;
  return at ? new Date(at) : null;
};
const snapshotAge = () => {
  const at = snapshotTime();
  return at ? Date.now() - at.getTime() : null;
};

/** Website: say so when the published trips are old, and offer the way to get current ones. */
function updateLateBanner() {
  const age = snapshotAge();
  const at = snapshotTime();
  if (!STATIC || liveRun || age === null || !at || age < STALE_MS) return setBanner('late', null);
  const action = !LIVE ? undefined : getToken() ? { label: 'Check now', run: () => refreshNow('button') } : { label: 'Get current trips', run: openConnect };
  setBanner('late', `These trips were checked ${fmtAgo(at)} (${fmtWhen(at)}), so some may already be taken.`, action, at.toISOString());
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
 * The local server simply asks the sites again. The website asks GitHub to (if this browser is connected and the
 * published trips aren't fresh already), or else re-reads what is published.
 */
function refreshNow(reason: 'button' | 'search' | 'start') {
  if (!STATIC) {
    void load(reason === 'start' ? 'auto' : reason);
    return;
  }
  if (liveRun) {
    if (reason === 'button') toast('Already checking the three sites. The current trips will show up here in a moment.');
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
    const problem = err instanceof LiveError ? err : new LiveError('Couldn’t start the update.', false);
    toast(`${problem.message} Showing the latest published trips instead.`, problem.tokenProblem ? { label: 'Fix', run: openConnect } : undefined, 14000);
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
    toast('The update failed on GitHub, so these are still the earlier trips.', { label: 'Open GitHub', run: () => window.open(actionsUrl(repo), '_blank', 'noopener') }, 14000);
    return;
  }
  if (liveRun !== run) return;
  if (Date.now() - run.startedAt > LIVE_GIVE_UP_MS) {
    endLive();
    toast('The update is taking longer than usual. The current trips will appear here as soon as it’s done.', undefined, 12000);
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
      ? 'Asking GitHub to check the three sites…'
      : t < LIVE_EXPECT_MS
        ? 'Checking Hertz, DriveBack and Drive4Free. This takes about a minute…'
        : t < LIVE_EXPECT_MS * 2
          ? 'Publishing the current trips. Almost there…'
          : 'Still working on it. This is taking longer than usual…';
  // eases towards the end instead of stopping, since the wait isn't known exactly
  sidebar.setSync({ busy: true, label, progress: 1 - Math.exp(-t / (LIVE_EXPECT_MS * 0.55)) });
}

function openConnect() {
  if (!LIVE) return;
  openConnectDialog(LIVE, {
    onConnected: () => {
      toast('Connected. Checking the three sites now. From here on, the refresh button does this for you.', undefined, 10000);
      showLiveState();
      trackLive(false);
    },
    onDisconnected: () => {
      toast('Disconnected. This browser shows the published trips again.');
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
    toast('Alerts are off.');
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
        ? 'Alerts are on. You’ll get a notification when a new trip matches your filters, as long as this tab stays open.'
        : 'Alerts are on, but this browser blocks notifications for the page. New trips will show up here and in the tab title while the tab is open.',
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
  const line = (c: Corridor) => `${PROVIDERS[c.provider].short}: ${c.from.place} → ${c.to.place}, ${c.status === 'now' ? 'available now' : `from ${fmtWhen(c.earliestFrom, now)}`}`;
  const title = hits.length === 1 ? `New trip: ${hits[0].from.place} → ${hits[0].to.place}` : `${hits.length} new trips match your filters`;
  const body = hits.length === 1 ? `${PROVIDERS[hits[0].provider].name}, ${plural(hits[0].carCount, 'car', 'cars')}, ${hits[0].status === 'now' ? 'available now' : `from ${fmtWhen(hits[0].earliestFrom, now)}`}` : [...hits.slice(0, 3).map(line), hits.length > 3 ? `and ${hits.length - 3} more` : ''].filter(Boolean).join('\n');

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
  toast(hits.length === 1 ? `${title}. ${body}.` : `${title}.`, { label: hits.length === 1 ? 'Show' : 'Show the first', run: () => selectCorridor(hits[0].id) }, 15000);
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
  parts.push(h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Dismiss', onclick: hideToast }, '×'));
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
    showRoadStatus(g.pending);
    if (g.pending > 0) geometryTimer = window.setTimeout(pollGeometry, 3000);
  } catch {
    geometryTimer = window.setTimeout(pollGeometry, 20000);
  }
}

function showRoadStatus(pending: number) {
  roadsEl.hidden = pending === 0;
  roadsEl.textContent = `Finding the fastest road for ${pending} ${pending === 1 ? 'route' : 'routes'}…`;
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

const who = (label: string) => (label === 'My location' ? 'you' : label);

function planNote(mode: ReturnType<typeof planMode>, count: number): string | null {
  const f = state.filters;
  const trips = count === 1 ? '1 trip' : `${count} trips`;
  if (mode === 'near') return `${trips} ${count === 1 ? 'starts' : 'start'} within ${f.radiusKm} km of ${who(f.fromPlace!.label)}.`;
  if (mode === 'arrive') return `${trips} ${count === 1 ? 'ends' : 'end'} within ${f.radiusKm} km of ${f.toPlace!.label}.`;
  if (mode === 'route') {
    const a = f.fromPlace!.label === 'My location' ? 'Your trip' : f.fromPlace!.label;
    if (state.planRouteState === 'loading') return `Finding the road from ${who(f.fromPlace!.label)} to ${f.toPlace!.label}…`;
    const length = state.planRoute
      ? `${a} → ${f.toPlace!.label} is ${Math.round(state.planRoute.totalKm)} km by road.`
      : `${a} → ${f.toPlace!.label} is about ${Math.round(haversineKm(f.fromPlace!.lat, f.fromPlace!.lon, f.toPlace!.lat, f.toPlace!.lon))} km in a straight line (the road route didn’t load).`;
    return `${length} ${count ? `${trips} can take you part of the way.` : 'No trips go your way right now.'}`;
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
  renderMap(keepChooser);
  tripMap.setPlan(
    mode ? { mode, from: f.fromPlace, to: f.toPlace, radiusKm: f.radiusKm, route: state.planRoute?.coords ?? null, loading: state.planRouteState === 'loading' } : null,
  );
  tripMap.setLegs(legsFor(model.corridors.find((c) => c.id === state.selected)));
  sidebar.setPlanNote(planNote(mode, result.list.length), mode === 'route' && state.planRouteState === 'loading');
  const age = snapshotAge();
  sidebar.setStats(model, state.fetchedAt, { word: STATIC ? 'Checked' : 'Updated', stale: STATIC && age !== null && age >= STALE_MS, pending: sitesPending });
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
        }
      : null;
    if (c) renderCorridorPanel(panelEl, c, now, panelHandlers, fresh, plan, roadFor(c));
    else {
      panelEl.replaceChildren(
        h(
          'div',
          { class: 'panel-head' },
          h('button', { type: 'button', class: 'icon-btn panel-close', 'aria-label': 'Close details', onclick: () => closePanel() }, '×'),
          h('h2', { class: 'panel-title' }, 'This trip is gone'),
          h('p', { class: 'panel-sub' }, 'Someone booked it or the offer ended since the last refresh.'),
          h('button', { type: 'button', class: 'btn-ghost', onclick: () => closePanel() }, 'Back to all trips'),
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

function closePanel() {
  tripMap.closeChooser();
  panelEl.hidden = true;
  document.body.classList.remove('panel-open');
  const hadFocus = !!state.focusStation;
  state.selected = null;
  state.focusStation = null;
  setTripLink(null);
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
  setTripLink(id);
  sidebar.dismissTip();
  if (isMobile()) sidebarEl.classList.remove('open');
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
  setTripLink(null);
  tripMap.select(null);
  if (isMobile()) sidebarEl.classList.remove('open');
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

// ---------- a link to the selected trip (#trip=…), so it can be shared or bookmarked ----------

const linkedTrip = () => {
  const m = /^#trip=(.+)$/.exec(location.hash);
  try {
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
};

function setTripLink(id: string | null) {
  const url = id ? `#trip=${encodeURIComponent(id)}` : location.pathname + location.search;
  try {
    history.replaceState(null, '', url);
  } catch {
    /* the address just isn't updated */
  }
}

/** Open the trip named in the address, if it's still on offer. */
function openLinkedTrip() {
  const id = linkedTrip();
  if (!id || id === state.selected) return;
  if (state.model?.corridors.some((c) => c.id === id)) selectCorridor(id);
  else {
    setTripLink(null);
    toast('The trip in that link is no longer on offer. Someone may have booked it.');
  }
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
        'aria-label': 'Dismiss',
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

/** Open on a big screen the first time; after that, however you left it. */
function legendOpen(): boolean {
  try {
    const saved = localStorage.getItem(LEGEND_KEY);
    if (saved) return saved === 'open';
  } catch {
    /* not remembered */
  }
  return !isMobile() && window.innerWidth >= 1200;
}

function renderLegend(el: HTMLElement) {
  const line = (cls: string, label: string) => h('li', null, h('span', { class: `lg-line ${cls}`, 'aria-hidden': 'true' }), label);
  const details = h(
    'details',
    { open: legendOpen() },
    h('summary', null, 'Map key'),
    h('p', { class: 'lg-head' }, 'Colour shows the site'),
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
    h('p', { class: 'lg-note' }, 'Overlapping routes get different shades'),
    h('p', { class: 'lg-head' }, 'Line shows when'),
    h(
      'ul',
      null,
      line('lg-now', 'Available now'),
      line('lg-expiring', 'Pulsing: ends within 12 hours'),
      line('lg-soon', 'Opens within a day'),
      line('lg-later', 'Opens later'),
      h('li', null, h('span', { class: 'lg-line lg-arrow', 'aria-hidden': 'true' }), 'Arrow points the way you drive'),
      h('li', null, h('span', { class: 'lg-widths', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), 'Thicker means more cars'),
      h('li', null, h('span', { class: 'lg-dot', 'aria-hidden': 'true', style: { background: ringOfColours() } }), 'Pick-up point, ringed in the site’s colour'),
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
