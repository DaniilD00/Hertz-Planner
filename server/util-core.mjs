// Time-zone and text helpers with no Node dependencies, shared by the local server and the browser (the website
// version reads some sites itself, with the same adapters as the server).

export const TZ = 'Europe/Stockholm';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Settings from the environment on the server (HERTZ_URL, OSRM_URL…); empty in the browser. */
export const env = (typeof process !== 'undefined' && process.env) || {};

// ---------- time zones ----------

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Swedish wall-clock parts (year, month 1-12, day, hour, minute, second) of an instant. */
export function stockholmParts(ms) {
  const p = Object.fromEntries(partsFmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}

/** The instant at which Swedish clocks show the given wall time (handles summer/winter time). */
export function stockholmWallToUtcMs(y, mo, d, h = 0, mi = 0, s = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const p = stockholmParts(t);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    const next = t - (shown - wall);
    if (next === t) break;
    t = next;
  }
  return t;
}

/**
 * Some sites store Swedish wall-clock time with a "Z" on the end (DriveBack shows "…T13:00:00.000Z" as 13:00).
 * Read the digits as Swedish local time and return the real instant as an ISO string.
 */
export function wallTimeAsStockholm(isoLike) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(isoLike || ''));
  if (!m) return null;
  return new Date(stockholmWallToUtcMs(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0))).toISOString();
}

/** Hertz sends UTC without the "Z". */
export function utcFromNaive(value) {
  if (!value) return null;
  const s = String(value);
  const d = new Date(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** End of the Swedish calendar day that contains the given instant (23:59). */
export function endOfStockholmDay(iso) {
  const p = stockholmParts(Date.parse(iso));
  return new Date(stockholmWallToUtcMs(p.y, p.mo, p.d, 23, 59, 0)).toISOString();
}

/** "HH:MM" in Swedish time for a stored opening time like "1970-01-01T07:00:00" (stored as UTC, like hertzfreerider.se reads it). */
export function hhmmStockholm(naiveUtc) {
  const iso = utcFromNaive(naiveUtc);
  if (!iso) return null;
  const p = stockholmParts(Date.parse(iso));
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
}

// ---------- text ----------

export function slug(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** "MALMÖ" → "Malmö", "THOMSONS VÄG 1" → "Thomsons Väg 1"; mixed-case text is left alone. */
export function tidyCase(s) {
  const t = String(s || '').trim().replace(/\s+/g, ' ');
  if (!t || t !== t.toUpperCase() || !/[A-ZÅÄÖÆØ]{3}/.test(t)) return t;
  return t.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}
