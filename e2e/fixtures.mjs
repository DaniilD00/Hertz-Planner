// Stand-ins for everything the map talks to, so the browser checks don't depend on what the real sites offer today:
// the three trip sites, the road router (OSRM), the place search (Photon, Nominatim) and the journey planner.
// All trips are dated relative to "now", so some are always available, one is about to end and some open later.
//
//   /hertz/api/transport-routes/      /driveback/resor      /drive4free/api/v1/trips/public
//   /osrm/route/v1/driving/…          /photon/api/?q=…      /nominatim/search?q=…      /transit?fromPlace=…
//
// `state` lets a check change what the sites offer between two refreshes.

import http from 'node:http';

const H = 3600e3;
const naive = (ms) => new Date(ms).toISOString().slice(0, 19); // Hertz: UTC without a "Z"

/** Swedish wall-clock time with a "Z" on the end, the way DriveBack sends it. */
function swedishWallZ(ms) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, '0')}:${p.minute}:${p.second}.000Z`;
}

export const TOWNS = {
  stockholm: [59.3303, 18.0586],
  arlanda: [59.6498, 17.9238],
  jönköping: [57.7826, 14.1618],
  göteborg: [57.7089, 11.9746],
  malmö: [55.6093, 13.0007],
  linköping: [58.4109, 15.6216],
};

const weekdays = { openingTime: '1970-01-01T06:00:00', closingTime: '1970-01-01T17:00:00' };
const station = (tracCode, name, city, [lat, lon]) => ({
  name,
  tracCode,
  country: 'se',
  city,
  address: 'Stationsgatan 1',
  phoneNumber: '+46 (0)8 123 45 67',
  geoLat: lat,
  geoLon: lon,
  kiosk: true,
  regularOpeningHours: { 1: weekdays, 2: weekdays, 3: weekdays, 4: weekdays, 5: weekdays, 6: { openingTime: null, closingTime: null }, 7: { openingTime: null, closingTime: null } },
  infoTextLocationEnglish: 'The key box is by the main entrance.',
  infoTextLocationNative: 'Nyckelskåpet finns vid huvudentrén.',
  infoTextParkingEnglish: 'The cars are parked behind the station.',
  infoTextParkingNative: 'Bilarna står bakom stationen.',
});

const STO = station('SWSTO01', 'Stockholm Centralstation / Self Service Kiosk', 'Stockholm', TOWNS.stockholm);
const ARN = station('SWARN01', 'Stockholm Arlanda Flygplats', 'Arlanda', TOWNS.arlanda);
const JKG = station('SWJKG01', 'Jönköping City', 'Jönköping', TOWNS.jönköping);
const GOT = station('SWGOT01', 'Göteborg Centralstation', 'Göteborg', TOWNS.göteborg);
const MMA = station('SWMMA01', 'Malmö Centralstation', 'Malmö', TOWNS.malmö);

function hertzRoute(id, offer, from, to, { opens, ends, returns, model, km, min, info = '' }, now) {
  return {
    id,
    transportOfferId: offer,
    pickupLocation: from,
    returnLocation: to,
    availableAt: naive(now + opens * H),
    expireTime: naive(now + ends * H),
    latestReturn: naive(now + returns * H),
    distance: Math.round(km * 1.17),
    originalDistance: km,
    travelTime: Math.round(min * 1.25),
    originalTravelTime: min,
    carModel: model,
    publicDescription: '',
    publicInformation: info,
  };
}

/** What the sites offer. A check can change it: `gone` (Hertz route ids that were booked), `extra` (a new trip appears). */
export const state = { gone: new Set(), extra: false };

function hertzFeed(now) {
  const routes = [
    // two identical cars Stockholm → Jönköping, available now
    hertzRoute(1, 11, STO, JKG, { opens: -2, ends: 30, returns: 34, model: 'VOLVO XC40 B3 FWD AUT PLUS DAR', km: 325, min: 205 }, now),
    hertzRoute(2, 12, STO, JKG, { opens: -2, ends: 30, returns: 34, model: 'VOLVO XC40 B3 FWD AUT PLUS DAR', km: 325, min: 205 }, now),
    // continues where the first one ends: together they make Stockholm → Göteborg
    hertzRoute(3, 13, JKG, GOT, { opens: -1, ends: 20, returns: 24, model: 'RENAULT AUSTRAL AUT TCE 160 TE', km: 150, min: 100 }, now),
    // opens tomorrow
    hertzRoute(4, 14, ARN, STO, { opens: 20, ends: 44, returns: 46, model: 'Personbil', km: 42, min: 38 }, now),
    // about to end
    hertzRoute(5, 15, GOT, MMA, { opens: -5, ends: 5, returns: 9, model: 'KIA SPORTAGE AUT PHEV GT LINE', km: 272, min: 170, info: 'SOMMARDÄCK' }, now),
    // opens in three days
    hertzRoute(6, 16, MMA, GOT, { opens: 72, ends: 120, returns: 124, model: 'VW ID 3 AUT BEV 58KWH', km: 272, min: 170 }, now),
  ].filter((r) => !state.gone.has(r.id));
  if (state.extra) routes.push(hertzRoute(7, 17, GOT, STO, { opens: -1, ends: 40, returns: 44, model: 'TOYOTA YARIS CR 5D AUT 4X4 HYB', km: 470, min: 300 }, now));
  return routes.map((r) => ({ pickupLocationName: r.pickupLocation.name, returnLocationName: r.returnLocation.name, routes: [r] }));
}

const drivebackStation = (id, street, zip, town) => ({ id, address1: street, address2: '', zip, area: town, location: { city: town, latitude: TOWNS[town.toLowerCase()][0], longitude: TOWNS[town.toLowerCase()][1] } });
const drivebackFeed = (now) => [
  {
    id: 9001,
    first_pickup: swedishWallZ(now - 24 * H),
    last_deliver: swedishWallZ(now + 48 * H),
    deductible: 9500,
    license_req: 'B',
    minimum_license_years: 2,
    deposition: 3000,
    min_age: 21,
    extra_costs: false,
    from_station: drivebackStation(501, 'Kungsgatan 1', '411 19', 'Göteborg'),
    to_stations: [drivebackStation(502, 'Storgatan 5', '211 42', 'Malmö')],
    vehicle: { gearbox: false, car_size: 'Kombi', car_model: 'Volvo V60' },
  },
];

const drive4freeFeed = (now) => [
  {
    id: 'd4f-1',
    pickup_location: 'Drottninggatan 10, 111 51 Stockholm',
    dropoff_location: 'Stora Torget 1, 582 19 Linköping',
    pickup_time: new Date(now + 1 * H).toISOString(),
    pickup_time_end: new Date(now + 26 * H).toISOString(),
    vehicle_info: 'Toyota Corolla',
    transmission_type: 'automatic',
  },
];

// ---------- place search ----------

/** Photon-shaped answer: a town for a town's name, a building in that town for an address that mentions it. */
function photon(q) {
  const text = q.toLowerCase();
  const town = Object.keys(TOWNS).find((t) => text.includes(t));
  if (!town) return { type: 'FeatureCollection', features: [] };
  const [lat, lon] = TOWNS[town];
  const name = town.charAt(0).toUpperCase() + town.slice(1);
  const isTown = text.trim() === town;
  return {
    type: 'FeatureCollection',
    features: [
      isTown
        ? { type: 'Feature', properties: { name, osm_key: 'place', osm_value: 'city', country: 'Sweden' }, geometry: { type: 'Point', coordinates: [lon, lat] } }
        : { type: 'Feature', properties: { name: q.split(',')[0], osm_key: 'building', osm_value: 'yes', city: name, country: 'Sweden' }, geometry: { type: 'Point', coordinates: [lon + 0.004, lat + 0.003] } },
    ],
  };
}

// ---------- roads ----------

const km = ([lon1, lat1], [lon2, lat2]) => {
  const r = Math.PI / 180;
  const x = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

/** OSRM-shaped answer: a gently bent line between the two points, a fifth longer than the straight one. */
function osrm(pathname) {
  const m = /\/route\/v1\/driving\/(-?[\d.]+),(-?[\d.]+);(-?[\d.]+),(-?[\d.]+)/.exec(pathname);
  if (!m) return { code: 'InvalidUrl', message: 'bad coordinates' };
  const a = [Number(m[1]), Number(m[2])];
  const b = [Number(m[3]), Number(m[4])];
  const coordinates = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const bend = Math.sin(t * Math.PI) * 0.06;
    coordinates.push([a[0] + (b[0] - a[0]) * t + bend, a[1] + (b[1] - a[1]) * t + bend * 0.5]);
  }
  const distance = km(a, b) * 1.2 * 1000;
  return { code: 'Ok', routes: [{ distance, duration: (distance / 1000 / 85) * 3600, geometry: { type: 'LineString', coordinates }, legs: [{ summary: 'E 4, 40' }] }] };
}

// ---------- trains and buses ----------

/** Journey-planner-shaped answer: one journey of 1 h 35 min with a change, leaving 20 minutes after the time asked for. */
function transit(url) {
  const asked = Date.parse(url.searchParams.get('time') || '') || Date.now();
  const start = Math.ceil(asked / 60000) * 60000 + 20 * 60000;
  const iso = (ms) => new Date(ms).toISOString();
  return {
    itineraries: [
      {
        duration: 95 * 60,
        startTime: iso(start),
        endTime: iso(start + 95 * 60000),
        transfers: 1,
        legs: [
          { mode: 'WALK', startTime: iso(start), endTime: iso(start + 5 * 60000) },
          { mode: 'REGIONAL_RAIL', agencyName: 'SJ', routeShortName: '42', startTime: iso(start + 5 * 60000), endTime: iso(start + 65 * 60000) },
          { mode: 'BUS', agencyName: 'Lokaltrafiken', routeShortName: '7', startTime: iso(start + 70 * 60000), endTime: iso(start + 90 * 60000) },
          { mode: 'WALK', startTime: iso(start + 90 * 60000), endTime: iso(start + 95 * 60000) },
        ],
      },
    ],
  };
}

// ---------- the server ----------

/** What a path answers with, or null. Used by the HTTP server below and to stub `fetch` for the proxy. */
export function answer(pathname, url = new URL(`http://x${pathname}`)) {
  const now = Date.now();
  if (pathname === '/hertz/api/transport-routes/') return hertzFeed(now);
  if (pathname === '/driveback/resor') return drivebackFeed(now);
  if (pathname === '/drive4free/api/v1/trips/public') return drive4freeFeed(now);
  if (pathname.startsWith('/osrm/')) return osrm(pathname);
  if (pathname.startsWith('/photon/')) return photon(url.searchParams.get('q') || '');
  if (pathname.startsWith('/nominatim/')) return [];
  if (pathname.startsWith('/transit')) return transit(url);
  return null;
}

export function startFixtures(port) {
  const asked = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`);
    asked.push(url.pathname);
    const body = answer(url.pathname, url);
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(body ?? { error: 'not a fixture' }));
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ base: `http://localhost:${port}`, asked, close: () => server.close() })));
}
