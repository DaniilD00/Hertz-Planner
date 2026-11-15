// Browser checks: builds the map, runs it against stand-in sites (e2e/fixtures.mjs) and clicks through it in a real
// browser, for the local version and for both kinds of website build. Nothing here touches the real trip sites,
// GitHub, or the saved lookups in cache/.
//
//   npm run e2e                 everything
//   npm run e2e -- local phone  only the named groups: local, phone, swedish, website, proxy
//
// Needs Microsoft Edge or Google Chrome installed (or run `npx playwright install chromium` once).
// Screenshots of the last state of each group are saved in e2e/.tmp/shots.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { PROVIDERS } from '../server/providers/index.mjs';
import worker from '../worker/proxy.js';
import { answer, startFixtures, state } from './fixtures.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'e2e', '.tmp');
const PORT = { fixtures: 4810, app: 4811, site: 4812, proxy: 4813, siteProxy: 4814 };
const FIX = `http://localhost:${PORT.fixtures}`;
const wanted = process.argv.slice(2);
const runs = (group) => !wanted.length || wanted.includes(group);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- results ----------

const results = [];
let group = '';
function check(name, ok, detail = '') {
  results.push({ group, name, ok: !!ok, detail: String(detail).replace(/\s+/g, ' ').slice(0, 200) });
  console.log(`  ${ok ? 'pass' : 'FAIL'}  ${name}${!ok && detail ? `  (${String(detail).replace(/\s+/g, ' ').slice(0, 200)})` : ''}`);
}
const pageErrors = [];

// ---------- processes and servers ----------

const children = [];
const servers = [];

/** Run one of the project's Node scripts to the end. */
function node(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${args.join(' ')} failed:\n${out.slice(-1500)}`))));
  });
}

const vite = (args, env) => node([path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', ...args], env);

/** Every outside service the server and the snapshot job talk to, pointed at the stand-ins. */
const SERVER_ENV = {
  HERTZ_URL: `${FIX}/hertz`,
  DRIVEBACK_URL: `${FIX}/driveback`,
  DRIVE4FREE_URL: `${FIX}/drive4free`,
  OSRM_URL: `${FIX}/osrm`,
  PHOTON_URL: `${FIX}/photon`,
  NOMINATIM_URL: `${FIX}/nominatim`,
  TRANSIT_URL: `${FIX}/transit`,
  OSRM_GAP_MS: '20',
  FRESH_MIN_MS: '1',
};

async function waitFor(url, what) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error(`${what} didn't start`);
}

/** Serves a folder the way GitHub Pages would: plain files, cached for ten minutes. */
function staticServer(dir, port) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://localhost');
    let file = path.normalize(path.join(dir, decodeURIComponent(pathname)));
    if (!file.startsWith(dir)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
    res.end(fs.readFileSync(file));
  });
  servers.push(server);
  return new Promise((resolve) => server.listen(port, resolve));
}

/** The Cloudflare Worker (worker/proxy.js) on this computer, reading the stand-in sites instead of the real ones. */
function proxyServer(port) {
  const realFetch = globalThis.fetch;
  const paths = { hertz: '/hertz/api/transport-routes/', driveback: '/driveback/resor', drive4free: '/drive4free/api/v1/trips/public' };
  const standIn = Object.fromEntries(PROVIDERS.map((site) => [site.feed, paths[site.id]])); // real address → stand-in
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    return standIn[url] ? Promise.resolve(new Response(JSON.stringify(answer(standIn[url])), { status: 200, headers: { 'content-type': 'application/json' } })) : realFetch(input, init);
  };
  const server = http.createServer(async (req, res) => {
    const response = await worker.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method }), {}, { waitUntil() {} });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  servers.push(server);
  return new Promise((resolve) => server.listen(port, resolve));
}

// ---------- the browser ----------

async function launch() {
  let last;
  for (const channel of ['msedge', 'chrome', undefined]) {
    try {
      // software WebGL, so the map draws without a graphics card
      return await chromium.launch({ channel, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`No browser to drive. Install Microsoft Edge or Google Chrome, or run "npx playwright install chromium". (${last?.message?.split('\n')[0]})`);
}

const PLAIN_MAP = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#11151b' } }] };

/**
 * A browser window whose view of the outside world is the stand-ins: a plain background instead of the map tiles,
 * no web fonts, and (for the website builds, which ask these straight from the page) the place search, the road
 * router, the journey planner and DriveBack.
 */
async function open(browser, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB', ...options });
  await ctx.route('https://basemaps.cartocdn.com/**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(PLAIN_MAP) }));
  await ctx.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
  await ctx.route(/^https:\/\/(photon\.komoot\.io|nominatim\.openstreetmap\.org|router\.project-osrm\.org|routing\.openstreetmap\.de|api\.transitous\.org|www\.driveback\.se)\//, (route) => {
    const u = new URL(route.request().url());
    const standIn =
      u.host === 'photon.komoot.io'
        ? `/photon${u.pathname}`
        : u.host === 'nominatim.openstreetmap.org'
          ? `/nominatim${u.pathname}`
          : u.host === 'api.transitous.org'
            ? '/transit'
            : u.host === 'www.driveback.se'
              ? `/driveback${u.pathname}`
              : `/osrm${u.pathname.replace('/routed-car', '')}`;
    const body = answer(standIn, u);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body ?? {}) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`[${group}] ${e.message}`));
  return { ctx, page };
}

const text = async (locator) => (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const shot = (page, name) => page.screenshot({ path: path.join(TMP, 'shots', `${name}.png`) }).catch(() => {});
const toastSays = (page, re, timeout = 20000) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('toast')?.innerText ?? ''), re.source, { timeout }).then(() => true, () => false);

/** Open the map and wait until every stand-in trip is in the list. */
async function ready(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => /^7 /.test(document.querySelector('.shown')?.textContent ?? ''), null, { timeout: 60000 });
  await page.waitForTimeout(1200);
}

// ---------- the checks ----------

async function localChecks(browser) {
  group = 'local';
  console.log('\nLocal version');
  const app = `http://localhost:${PORT.app}/`;
  const { ctx, page } = await open(browser);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const asked = [];
  page.on('request', (r) => r.url().includes('/api/routes') && asked.push(new URL(r.url()).search || '(plain)'));
  await page.goto('about:blank');
  await ready(page, app);

  check('every trip from the three sites is listed', /^7 routes with 8 cars$/.test(await text(page.locator('.shown'))), await text(page.locator('.shown')));
  check('the big number counts the cars you can take now', (await text(page.locator('.hero-num'))) === '5', await text(page.locator('.hero-num')));
  check('the loading screen is gone', await page.evaluate(() => getComputedStyle(document.getElementById('veil')).visibility === 'hidden'));
  const sto = page.locator('.route-row', { hasText: 'Stockholm → Jönköping' });
  check('a row says how far, how long and which car', /325 km · 3 h 25 min · Volvo XC40/.test(await text(sto.locator('.route-facts'))), await text(sto.locator('.route-facts')));
  check('a trip about to end says so', /Available now, ends in \d h/.test(await text(page.locator('.route-row.expiring .route-when'))), await text(page.locator('.route-row.expiring .route-when')));
  check('the map key starts closed', !(await page.locator('#legend details').evaluate((d) => d.open)));

  // ---- refresh asks the sites again and says what changed
  asked.length = 0;
  await page.locator('.refresh').click();
  check('refresh: says nothing changed', await toastSays(page, /Checked all three sites just now\. Nothing has changed/), await text(page.locator('#toast')));
  check('refresh: asks for fresh trips', asked.includes('?fresh=1'), asked.join(' '));
  state.gone.add(3);
  state.extra = true;
  await page.locator('.refresh').click();
  check('refresh: reports a new trip and a taken one', await toastSays(page, /1 new trip and 1 trip is gone/), await text(page.locator('#toast')));
  check('refresh: the new trip is marked New', (await page.locator('.badge-new').count()) >= 1);
  state.gone.clear();
  state.extra = false;
  await page.locator('.refresh').click();
  await toastSays(page, /1 new trip and 1 trip is gone/);

  // ---- a trip's details
  await sto.click();
  await page.waitForFunction(() => /via/.test(document.querySelector('.panel-via')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {});
  const panel = await text(page.locator('#panel'));
  check('details: four numbers at a glance', (await page.locator('.fact').count()) === 4);
  check('details: names the main roads', /Fastest road: via E4 and road 40\./.test(panel), await text(page.locator('.panel-via')));
  check('details: identical cars are shown once with a count', /× 2/.test(await text(page.locator('.car-count'))) && (await page.locator('.car').count()) === 1);
  check('details: car name and trim are split', /^Volvo XC40\s*B3 FWD PLUS DAR/.test(await text(page.locator('.car-model > span').first())), await text(page.locator('.car-model > span').first()));
  check('details: spare distance against the site’s limit', /380 km\s*55 km to spare/.test(panel));
  check('details: latest start for the return deadline', /Set off by/.test(panel) && /to return it in time \(3 h 25 min drive\)/.test(panel));
  check('details: says whether the station is open', (await page.locator('.open-state').count()) === 2, await text(page.locator('.open-state').first()));
  check('details: pick-up and drop-off are tagged on the map', (await page.locator('.pin').count()) === 2);
  check('details: the address carries the trip', /#trip=hertz/.test(page.url()), page.url());
  await page.locator('.btn-action', { hasText: 'Share' }).click();
  await page.waitForTimeout(300);
  check('details: Share copies a link to the trip', (await page.evaluate(() => navigator.clipboard.readText())) === page.url());
  const link = page.url();
  await shot(page, 'local-details');
  await page.goBack();
  await page.waitForTimeout(500);
  check('Back closes the details and stays on the map', (await page.locator('#panel').isHidden()) && page.url() === app, page.url());

  // ---- a link to a trip
  const other = await ctx.newPage();
  other.on('pageerror', (e) => pageErrors.push(`[${group}] ${e.message}`));
  await other.goto(link, { waitUntil: 'load' });
  await other.waitForSelector('.panel-title', { timeout: 60000 }).catch(() => {});
  check('a link opens the map on that trip', /Stockholm → Jönköping/.test(await text(other.locator('.panel-title'))));
  await other.goto(`${app}#trip=hertz%3ANOPE%3Ehertz%3ANOPE`, { waitUntil: 'load' });
  check('a link to a trip that is gone says so', await toastSays(other, /no longer on offer/, 60000));
  await other.close();

  // ---- planning a trip: a new search asks for fresh trips, two cars chain, and trains get real times
  asked.length = 0;
  await page.fill('#hp-from', 'Stockholm');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  check('a new search asks the sites again', asked.includes('?fresh=1'), asked.join(' '));
  check('near a place: trips you can pick up there', /3 trips start within 50 km of Stockholm\./.test(await text(page.locator('.plan-note'))), await text(page.locator('.plan-note')));
  check('the filters are remembered with the plan', await page.evaluate(() => 'when' in JSON.parse(localStorage.getItem('hertz-planner.plan') ?? '{}')));
  await page.fill('#hp-to', 'Göteborg');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /by road/.test(document.querySelector('.plan-note')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {});
  // Jönköping lies a little further from the straight stand-in road than the default 50 km
  await page.locator('.radius input').evaluate((el) => {
    el.value = '100';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForSelector('.chain', { timeout: 10000 }).catch(() => {});
  check('along a road: two cars in a row are suggested', /Stockholm → Jönköping → Göteborg/.test(await text(page.locator('.chain-title').first())), await text(page.locator('.chains')));
  check('the suggestion says where to change and when to leave', /Change in Jönköping\. Set off now and the second car is ready/.test(await text(page.locator('.chain-note').first())), await text(page.locator('.chain-note').first()));
  await page.locator('.chain-leg').first().click();
  await page.waitForFunction(() => !!document.querySelector('.leg-transit-time:not(.loading)'), null, { timeout: 20000 }).catch(() => {});
  check('your trip: real train and bus times for the last stretch', /Train and bus \(SJ 42\): 1 h 35 min, 1 change\. Leaves/.test(await text(page.locator('.leg-transit-time').last())), await text(page.locator('.legs')));
  check('your trip: the timetable source is named', /Transitous/.test(await text(page.locator('.transit-source'))));
  check('your trip: the second car is one click away', /Goes further with a second car: Jönköping → Göteborg/.test(await text(page.locator('.chain-links'))));
  await shot(page, 'local-plan');

  // ---- a pick-up point
  await page.locator('.station-name').first().click();
  await page.waitForTimeout(600);
  check('a station shows the trips to and from it', /leave from here/.test(await text(page.locator('.panel-meta'))), await text(page.locator('.panel-meta')));
  await page.keyboard.press('Escape');
  check('Escape closes the panel', await page.locator('#panel').isHidden());
  await ctx.close();
}

async function phoneChecks(browser) {
  group = 'phone';
  console.log('\nPhone');
  const app = `http://localhost:${PORT.app}/`;
  const { ctx, page } = await open(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto('about:blank');
  await ready(page, app);
  const sheetOpen = () => page.evaluate(() => document.getElementById('sidebar')?.classList.contains('open') ?? null);
  const sheetTop = () => page.evaluate(() => Math.round(document.getElementById('sidebar').getBoundingClientRect().top));

  const handle = await page.locator('.sheet-handle').boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  const top = await sheetTop();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 150, { steps: 6 });
  check('the trip list follows the finger', Math.abs((await sheetTop()) - (top - 150)) <= 3);
  await page.mouse.move(x, y - 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  check('dragging up opens the list', await sheetOpen());
  await page.goBack();
  await page.waitForTimeout(600);
  check('Back closes the list and stays on the map', (await sheetOpen()) === false && page.url() === app, page.url());

  await page.locator('.sheet-handle').tap();
  await page.waitForTimeout(500);
  await page.locator('.route-row').first().tap();
  await page.waitForTimeout(1200);
  check('a trip opens from the list', !(await page.locator('#panel').isHidden()) && /#trip=/.test(page.url()));
  check('the four numbers fit their tiles', (await page.evaluate(() => [...document.querySelectorAll('.fact')].filter((el) => el.scrollWidth > el.clientWidth + 1).length)) === 0);
  await shot(page, 'phone-details');
  await page.goBack();
  await page.waitForTimeout(600);
  check('Back closes the trip and stays on the map', (await page.locator('#panel').isHidden()) && page.url() === app, page.url());

  await page.locator('.sheet-handle').tap();
  await page.waitForTimeout(400);
  await page.locator('.route-row').nth(1).tap();
  await page.waitForTimeout(1000);
  await page.locator('.panel-close').tap();
  await page.waitForTimeout(600);
  check('× closes the trip and leaves nothing in the history', (await page.locator('#panel').isHidden()) && page.url() === app && (await page.evaluate(() => history.state)) === null);
  await ctx.close();
}

async function swedishChecks(browser) {
  group = 'swedish';
  console.log('\nSwedish');
  const { ctx, page } = await open(browser, { locale: 'sv-SE' });
  await ready(page, `http://localhost:${PORT.app}/`);
  check('a Swedish browser gets Swedish', (await page.evaluate(() => document.documentElement.lang)) === 'sv' && /bilar du kan ta just nu/.test(await text(page.locator('.headline'))), await text(page.locator('.headline')));
  check('counts and times are in Swedish', /^7 rutter med 8 bilar$/.test(await text(page.locator('.shown'))) && /Uppdaterat/.test(await text(page.locator('.subline'))), `${await text(page.locator('.shown'))} | ${await text(page.locator('.subline'))}`);
  await page.locator('.route-row', { hasText: 'Stockholm → Jönköping' }).click();
  await page.waitForTimeout(800);
  const panel = await text(page.locator('#panel'));
  check('trip details are in Swedish', /Tillgänglig nu/.test(panel) && /Maxsträcka/.test(panel) && /55 km till godo/.test(panel) && /Boka på hertzfreerider\.se/.test(panel), panel.slice(0, 160));
  check('station directions use the site’s own Swedish text', /Nyckelskåpet finns vid huvudentrén/.test(await page.locator('#panel').evaluate((el) => el.textContent)));
  await shot(page, 'swedish-details');
  await page.keyboard.press('Escape');
  check('the switch names the other language', (await text(page.locator('.lang-switch'))) === 'EN');
  await page.locator('.lang-switch').click();
  await page.waitForFunction(() => /cars you can take right now/.test(document.querySelector('.headline')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => {});
  check('switching gives English, and it sticks', /cars you can take right now/.test(await text(page.locator('.headline'))) && (await page.evaluate(() => localStorage.getItem('free-car-trips.lang'))) === 'en');
  await ctx.close();
}

/** Rewrite the published trips as if GitHub had fetched them `agoMs` ago, optionally without the first `drop` trips. */
function publish(dir, original, agoMs, drop = 0) {
  const feed = JSON.parse(original);
  const at = new Date(Date.now() - agoMs).toISOString();
  feed.snapshotAt = feed.fetchedAt = at;
  for (const p of feed.providers) p.fetchedAt = at;
  feed.offers = feed.offers.slice(drop);
  fs.writeFileSync(path.join(dir, 'data', 'trips.json'), JSON.stringify(feed));
}

async function websiteChecks(browser) {
  group = 'website';
  console.log('\nWebsite (GitHub Pages build, no proxy)');
  const dir = path.join(TMP, 'site');
  const site = `http://localhost:${PORT.site}/`;
  const original = fs.readFileSync(path.join(dir, 'data', 'trips.json'), 'utf8');
  publish(dir, original, 6 * 3600e3);
  const { ctx, page } = await open(browser);

  // GitHub, mocked: first it refuses the token, then it accepts
  let dispatchStatus = 403;
  const github = [];
  await ctx.route('https://api.github.com/**', (route) => {
    const req = route.request();
    github.push(`${req.method()} ${new URL(req.url()).pathname} ${req.headers().authorization ?? ''} ${req.postData() ?? ''}`);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (req.method() === 'POST') return route.fulfill({ status: dispatchStatus, headers: { 'access-control-allow-origin': '*' }, body: '' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ workflow_runs: [{ status: 'in_progress', conclusion: null, created_at: new Date().toISOString() }] }) });
  });

  await ready(page, site);
  const banner = await text(page.locator('#banner'));
  check('old trips: the page says whose and how old', /Hertz Freerider’s and Drive4Free’s trips were checked 6 h ago/.test(banner), banner);
  check('old trips: DriveBack is read live, so it isn’t among them', !/DriveBack/.test(banner));
  check('old trips: "Checked", not "Updated"', /Checked 6 h ago/.test(await text(page.locator('.subline'))), await text(page.locator('.subline')));
  check('nothing is sent to GitHub without a connection', github.length === 0);

  await page.locator('.refresh').click();
  check('refresh, not connected: offers the way to current trips', (await toastSays(page, /trips were checked 6 h ago/)) && /Get current trips/.test(await text(page.locator('#toast'))));
  await page.locator('#toast .btn-small').click();
  await page.waitForSelector('dialog.dialog[open]');
  const href = await page.locator('dialog a').first().getAttribute('href');
  check('connect: links to GitHub with the one permission filled in', /personal-access-tokens\/new\?.*actions=write/.test(href ?? ''), href);
  await page.fill('#gh-token', 'github_pat_TESTONLY');
  await page.locator('dialog .btn-primary').click();
  await page.waitForTimeout(600);
  check('connect: a refused token is explained and not kept', /Actions: Read and write/.test(await text(page.locator('.dialog-status'))) && (await page.evaluate(() => localStorage.getItem('free-car-trips.github-token'))) === null);
  dispatchStatus = 204;
  await page.locator('dialog .btn-primary').click();
  await page.waitForTimeout(1200);
  check('connect: an accepted token is kept in this browser', (await page.locator('dialog.dialog').count()) === 0 && (await page.evaluate(() => localStorage.getItem('free-car-trips.github-token'))) === 'github_pat_TESTONLY');
  const post = github.find((c) => c.startsWith('POST')) ?? '';
  check('connect: starts the right update job', /POST \/repos\/example\/free-car-trips\/actions\/workflows\/deploy\.yml\/dispatches Bearer github_pat_TESTONLY \{"ref":"main"\}/.test(github.filter((c) => c.startsWith('POST')).pop() ?? ''), post);
  check('waiting: the wait is explained and the warning is gone', /GitHub|Checking/.test(await text(page.locator('.sync'))) && (await page.locator('#banner').isHidden()));
  const before = await text(page.locator('.shown'));
  await sleep(3000);
  publish(dir, original, 0, 1);
  check('GitHub publishes: the page shows the current trips by itself', await toastSays(page, /These are the current trips\./, 40000), await text(page.locator('#toast')));
  check('GitHub publishes: the list changed and the wait is over', (await text(page.locator('.shown'))) !== before && (await page.locator('.sync').isHidden()), `${before} -> ${await text(page.locator('.shown'))}`);
  const posts = github.filter((c) => c.startsWith('POST')).length;
  await page.locator('.refresh').click();
  check('fresh trips: refresh doesn’t start another update', (await toastSays(page, /Up to date/)) && github.filter((c) => c.startsWith('POST')).length === posts);
  await shot(page, 'website');
  await page.locator('.live-link').click();
  await page.waitForSelector('dialog.dialog[open]');
  await page.locator('dialog .btn-ghost').click();
  await page.waitForTimeout(300);
  check('disconnect removes the token', (await page.evaluate(() => localStorage.getItem('free-car-trips.github-token'))) === null);
  fs.writeFileSync(path.join(dir, 'data', 'trips.json'), original);
  await ctx.close();
}

async function proxyChecks(browser) {
  group = 'proxy';
  console.log('\nWebsite with the proxy');
  const dir = path.join(TMP, 'site-proxy');
  const original = fs.readFileSync(path.join(dir, 'data', 'trips.json'), 'utf8');
  publish(dir, original, 6 * 3600e3, 2);
  const { ctx, page } = await open(browser);
  const proxied = [];
  const github = [];
  page.on('request', (r) => {
    if (r.url().includes(`:${PORT.proxy}/`)) proxied.push(new URL(r.url()).pathname);
    if (r.url().includes('api.github.com')) github.push(r.url());
  });
  await ready(page, `http://localhost:${PORT.siteProxy}/`);
  check('all three sites are read through the proxy', ['/hertz', '/driveback', '/drive4free'].every((p) => proxied.includes(p)), proxied.join(' '));
  check('the trips are current although the published ones are six hours old', /Updated (just now|1 min ago)/.test(await text(page.locator('.subline'))), await text(page.locator('.subline')));
  check('no warning, no "connect" link, nothing sent to GitHub', (await page.locator('#banner').isHidden()) && (await page.locator('.live-link').isHidden()) && github.length === 0);
  await sleep(10500); // the page doesn't ask a site again within ten seconds of its last answer
  proxied.length = 0;
  await page.locator('.refresh').click();
  check('refresh asks the sites again and reports', (await toastSays(page, /Checked all three sites just now\./)) && proxied.includes('/hertz'), await text(page.locator('#toast')));
  await shot(page, 'proxy');
  fs.writeFileSync(path.join(dir, 'data', 'trips.json'), original);
  await ctx.close();
}

// ---------- run ----------

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, 'shots'), { recursive: true });
  const fixtures = await startFixtures(PORT.fixtures);
  servers.push({ close: fixtures.close });
  const browser = await launch();
  try {
    if (runs('local') || runs('phone') || runs('swedish')) {
      console.log('Building the local version…');
      await vite([]);
      const server = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, ...SERVER_ENV, PORT: String(PORT.app), CACHE_DIR: path.join(TMP, 'cache') }, stdio: 'ignore' });
      children.push(server);
      await waitFor(`http://localhost:${PORT.app}/`, 'The local server');
      if (runs('local')) await localChecks(browser);
      if (runs('phone')) await phoneChecks(browser);
      if (runs('swedish')) await swedishChecks(browser);
    }
    for (const [name, dir, port, env, checks] of [
      ['website', 'site', PORT.site, {}, websiteChecks],
      ['proxy', 'site-proxy', PORT.siteProxy, { VITE_LIVE_PROXY: `http://localhost:${PORT.proxy}` }, proxyChecks],
    ]) {
      if (!runs(name)) continue;
      console.log(`Building the website${name === 'proxy' ? ' with the proxy' : ''}…`);
      const out = path.join(TMP, dir);
      await vite(['--mode', 'pages', '--outDir', out, '--emptyOutDir'], { VITE_GITHUB_REPOSITORY: 'example/free-car-trips', ...env });
      // what the GitHub Action does: fetch the trips and publish them next to the site
      await node(['scripts/snapshot.mjs', path.join(out, 'data')], { ...SERVER_ENV, CACHE_DIR: path.join(TMP, `cache-${dir}`), ROAD_BUDGET_MS: '20000' });
      await staticServer(out, port);
      if (name === 'proxy') await proxyServer(PORT.proxy);
      await checks(browser);
    }
  } finally {
    await browser.close();
    for (const child of children) child.kill();
    for (const server of servers) server.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  for (const f of failed) console.log(`  FAILED [${f.group}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  if (pageErrors.length) console.log(`\nErrors on the page:\n  ${[...new Set(pageErrors)].join('\n  ')}`);
  process.exit(failed.length || pageErrors.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message || err);
  for (const child of children) child.kill();
  process.exit(1);
});
