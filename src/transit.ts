// Real train and bus times for the "get to the car" and "continue to your destination" steps of a trip plan.
// Asked only for the trip you open, remembered for the visit, and never more than a modest number per visit:
// the journey planner (Transitous) is a volunteer service.

import { fetchTransit } from './api';
import { fmtMinutes, fmtTime, fmtWhen, fmtWhenMid } from './format';
import { count, lang, listOf, tr } from './i18n';
import type { TransitOption } from '../server/geo-core.mjs';

export type TransitState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; options: TransitOption[] };

interface Point {
  lat: number;
  lon: number;
}

const HALF_HOUR = 30 * 60000;
const MAX_LOOKUPS = 120; // per visit
const answers = new Map<string, TransitState>();
let lookups = 0;

/**
 * Journeys from \`from\` to \`to\` leaving at \`when\` or later. Answers at once with what is known ("loading" the first
 * time) and calls \`onChange\` when the answer has arrived, so the caller can draw itself again.
 * Null when the visit's allowance is used up.
 */
export function transitBetween(from: Point, to: Point, when: Date, onChange: () => void): TransitState | null {
  const at = Math.max(when.getTime(), Date.now());
  // one answer serves the same journey for half an hour, however often the panel is redrawn
  const key = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(3)},${to.lon.toFixed(3)}@${Math.floor(at / HALF_HOUR)}`;
  const known = answers.get(key);
  if (known) return known;
  if (lookups >= MAX_LOOKUPS) return null;
  lookups++;
  answers.set(key, { status: 'loading' });
  fetchTransit(from, to, new Date(at))
    .then((options) => answers.set(key, { status: 'ready', options }))
    .catch(() => answers.set(key, { status: 'failed' }))
    .finally(onChange);
  return answers.get(key)!;
}

/** The journey that gets you there first (the planner's answers are sorted that way). */
export const bestOption = (state: TransitState | null | undefined): TransitOption | null => (state?.status === 'ready' ? (state.options[0] ?? null) : null);

const KIND_SV: Record<string, string> = { train: 'tåg', bus: 'buss', tram: 'spårvagn', metro: 'tunnelbana', ferry: 'färja', 'public transport': 'kollektivtrafik' };

/** "Train and bus (SJ 429): 3 h 33 min, 1 change. Leaves today 10:16, arrives 13:49." */
export function transitSentence(o: TransitOption, now: Date = new Date()): string {
  const kinds = listOf(o.kinds.map((k) => (lang === 'sv' ? (KIND_SV[k] ?? k) : k)));
  const how = kinds.charAt(0).toUpperCase() + kinds.slice(1);
  const departs = new Date(o.departs);
  const arrives = new Date(o.arrives);
  // the day is only repeated for the arrival when it differs
  const sameDay = fmtWhen(arrives, now).replace(fmtTime(arrives), '') === fmtWhen(departs, now).replace(fmtTime(departs), '');
  const arrival = sameDay ? fmtTime(arrives) : fmtWhenMid(arrives, now);
  const changes = o.transfers ? count(o.transfers, ['change', 'changes'], ['byte', 'byten']) : tr('no changes', 'inga byten');
  const what = `${how}${o.lines.length ? ` (${o.lines[0]})` : ''}: ${fmtMinutes(o.minutes)}, ${changes}.`;
  return tr(`${what} Leaves ${fmtWhenMid(departs, now)}, arrives ${arrival}.`, `${what} Avgår ${fmtWhenMid(departs, now)}, framme ${arrival}.`);
}
