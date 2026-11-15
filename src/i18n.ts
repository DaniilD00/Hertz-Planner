// English and Swedish. The two wordings sit side by side where they are used — tr('Available now', 'Tillgänglig nu')
// — so a sentence and its translation are read (and changed) together. The language is chosen once per visit:
// what you picked last time, otherwise Swedish if your browser asks for Swedish, otherwise English. Switching
// reloads the page, which is simpler and safer than re-drawing every piece in place.

export type Lang = 'en' | 'sv';

const LANG_KEY = 'free-car-trips.lang';

function chosen(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'sv') return saved;
  } catch {
    /* nothing remembered */
  }
  const asked = typeof navigator !== 'undefined' && typeof document !== 'undefined' ? navigator.language || '' : '';
  return /^sv\b/i.test(asked) ? 'sv' : 'en';
}

export const lang: Lang = chosen();

/** Locale for dates and numbers. */
export const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';

/** The wording for the chosen language. */
export const tr = (en: string, sv: string): string => (lang === 'sv' ? sv : en);

/** "2 cars" / "2 bilar": the count with the right form of the word, in the chosen language. */
export function count(n: number, en: [one: string, many: string], sv: [one: string, many: string]): string {
  const [one, many] = lang === 'sv' ? sv : en;
  return `${n} ${n === 1 ? one : many}`;
}

export const nCars = (n: number) => count(n, ['car', 'cars'], ['bil', 'bilar']);
export const nRoutes = (n: number) => count(n, ['route', 'routes'], ['rutt', 'rutter']);
export const nTrips = (n: number) => count(n, ['trip', 'trips'], ['resa', 'resor']);

/** "a, b and c" / "a, b och c" */
export function listOf(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} ${tr('and', 'och')} ${words[words.length - 1]}`;
}

/** Remember the language and start again in it. */
export function setLang(next: Lang) {
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    /* can't be remembered: nothing changes */
    return;
  }
  location.reload();
}
