// Times come from the local server as ISO UTC; every site shows them in Swedish time, so do we.
// Wording follows the chosen language (i18n.ts).

import { lang, listOf, locale, tr } from './i18n';

export const TZ = 'Europe/Stockholm';

export function parseUtc(value: string | null | undefined): Date {
  if (!value) return new Date(NaN);
  const hasZone = /(?:[zZ]|[+-]\d\d:?\d\d)$/.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateFmt = new Intl.DateTimeFormat(locale, { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
// always English: only used to work out which day of the week it is
const weekdayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' });

const dayKey = (d: Date) => dayKeyFmt.format(d);

export function fmtTime(d: Date): string {
  return timeFmt.format(d);
}

/** "Today 12:00", "Tomorrow 09:30" or "Thu 22 Oct 19:50" */
export function fmtWhen(d: Date, now: Date = new Date()): string {
  if (Number.isNaN(d.getTime())) return '–';
  const k = dayKey(d);
  if (k === dayKey(now)) return `${tr('Today', 'I dag')} ${fmtTime(d)}`;
  if (k === dayKey(new Date(now.getTime() + 864e5))) return `${tr('Tomorrow', 'I morgon')} ${fmtTime(d)}`;
  if (k === dayKey(new Date(now.getTime() - 864e5))) return `${tr('Yesterday', 'I går')} ${fmtTime(d)}`;
  return `${dateFmt.format(d)} ${fmtTime(d)}`;
}

/** The same inside a sentence: "today 12:00", "tomorrow 09:30" ("Thu 22 Oct 19:50" keeps its capital). */
export function fmtWhenMid(d: Date, now: Date = new Date()): string {
  const s = fmtWhen(d, now);
  return /^(Today|Tomorrow|Yesterday|I dag|I morgon|I går) /.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Monday = 0 … Sunday = 6, in Swedish time */
export function weekdayIndex(d: Date = new Date()): number {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return names.indexOf(weekdayFmt.format(d));
}

const HOUR = 'h'; // the unit symbol, the same in Swedish ("tim" is too wide for the small tiles)

/** Rough human span: "45 min", "3 h 20 min", "2 d 5 h" */
export function fmtSpan(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) {
    const m = min % 60;
    return m && h < 10 ? `${h} ${HOUR} ${m} min` : `${h} ${HOUR}`;
  }
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d} d ${rh} ${HOUR}` : `${d} d`;
}

export function fmtMinutes(min: number | null | undefined): string {
  if (min == null || Number.isNaN(min)) return '–';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} ${HOUR} ${m} min` : `${h} ${HOUR}`;
}

export function fmtAgo(d: Date, now: Date = new Date()): string {
  const ms = now.getTime() - d.getTime();
  if (ms < 60000) return tr('just now', 'nyss');
  return lang === 'sv' ? `för ${fmtSpan(ms)} sedan` : `${fmtSpan(ms)} ago`;
}

/** Opening hours are "HH:MM" strings in Swedish time (converted by the server the way each site shows them). */
export function fmtHours(h: [string, string] | null | undefined): string {
  if (!h) return tr('Closed', 'Stängt');
  return `${h[0]}–${h[1]}`;
}

/** "8.5 km" under 10 km, whole kilometres above. */
export function fmtKm(n: number): string {
  const short = n.toFixed(1).replace(/\.0$/, '');
  return `${n < 10 ? (lang === 'sv' ? short.replace('.', ',') : short) : Math.round(n)} km`;
}

/**
 * The main roads of a route as the routing server names them ("70, E 18") in plain words: "road 70 and E18".
 * Street names are kept as they are.
 */
export function fmtVia(via: string | null | undefined): string {
  const roads: string[] = [];
  for (const part of (via || '').split(/[,;]/)) {
    const t = part.trim().replace(/\s+/g, ' ');
    if (!t) continue;
    const name = /^\d+[A-Za-z]?$/.test(t) ? `${tr('road', 'väg')} ${t}` : /^[A-Za-z]{1,2} \d+[A-Za-z]?$/.test(t) ? t.replace(' ', '') : t;
    if (!roads.includes(name)) roads.push(name);
  }
  return listOf(roads);
}

export const WEEKDAYS =
  lang === 'sv' ? ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'] : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * Whether a pick-up point is open right now, and when that changes: "Open now, closes 18:00",
 * "Closed now, opens tomorrow 07:00". `hours` is Monday first, in Swedish time. Null when no hours are known.
 */
export function openState(hours: ([string, string] | null)[] | null | undefined, now: Date = new Date()): { open: boolean; text: string } | null {
  if (!hours || !hours.some(Boolean)) return null;
  const today = weekdayIndex(now);
  const t = fmtTime(now);
  const h = hours[today];
  if (h) {
    const overnight = h[1] <= h[0]; // closes at or after midnight
    if (t >= h[0] && (overnight || t < h[1])) return { open: true, text: tr(`Open now, closes ${h[1]}`, `Öppet nu, stänger ${h[1]}`) };
    if (t < h[0]) return { open: false, text: tr(`Closed now, opens ${h[0]}`, `Stängt nu, öppnar ${h[0]}`) };
  }
  for (let i = 1; i <= 7; i++) {
    const day = (today + i) % 7;
    const next = hours[day];
    if (!next) continue;
    const when = i === 1 ? tr('tomorrow', 'i morgon') : lang === 'sv' ? `på ${WEEKDAYS[day].toLowerCase()}` : WEEKDAYS[day];
    return { open: false, text: tr(`Closed now, opens ${when} ${next[0]}`, `Stängt nu, öppnar ${when} ${next[0]}`) };
  }
  return { open: false, text: tr('Closed', 'Stängt') };
}

// ---------- Swedish calendar days (for "today", "tomorrow", "this weekend") ----------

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

function stockholmParts(ms: number) {
  const p = Object.fromEntries(partsFmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}

/** The instant at which Swedish clocks show this wall time (handles summer/winter time). */
export function stockholmWallTime(y: number, mo: number, d: number, h = 0, mi = 0): Date {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const p = stockholmParts(t);
    const next = t - (Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - wall);
    if (next === t) break;
    t = next;
  }
  return new Date(t);
}

/** Start of the Swedish calendar day `offset` days after the one containing `d`. */
export function startOfDay(d: Date, offset = 0): Date {
  const p = stockholmParts(d.getTime());
  const base = new Date(Date.UTC(p.y, p.mo - 1, p.d + offset)); // calendar arithmetic in UTC, then back to Sweden
  return stockholmWallTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate());
}
