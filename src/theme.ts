// Dark or light. The map opens dark; the sun/moon button in the heading switches, and the choice is remembered in
// this browser. The page itself follows a `data-theme` attribute on <html> (see styles.css and siteCss in shades.ts),
// so nothing needs drawing again except the map, which gets the matching basemap (TripMap.setTheme).

export type Theme = 'dark' | 'light';

const THEME_KEY = 'free-car-trips.theme'; // also read in index.html, before anything is drawn

/** The browser's own bar around the page (phones) takes the colour of the sidebar: --night in styles.css. */
const BAR = { dark: '#0f1318', light: '#fcfcfb' };

const root = typeof document !== 'undefined' ? document.documentElement : null;
let current: Theme = root?.dataset.theme === 'light' ? 'light' : 'dark';
colourBar();

/** The theme the page is in now. */
export const theme = (): Theme => current;

export function setTheme(next: Theme) {
  current = next;
  if (root) root.dataset.theme = next;
  colourBar();
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* not remembered: it lasts until the page is closed */
  }
}

function colourBar() {
  root?.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[current]);
}
