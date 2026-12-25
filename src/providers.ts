import { tr } from './i18n';
import type { Theme } from './theme';
import type { ProviderId } from './types';

// Every site gets its own colour family. Hue tells you who offers the trip; line style (solid / dashed / dotted)
// tells you when it's available, so the two never compete.
//   Hertz Freerider  amber → yellow  (sodium-lamp amber, as before)
//   DriveBack        violet          (a step away from their blue, so it can't be mistaken for Drive4Free's teal)
//   Drive4Free       teal            (from their logo)
// Light mode uses deeper versions of the same three, since the dark ones would wash out on a pale map.

export interface SiteColors {
  now: string; // available now: solid line with glow
  soon: string; // opens within a day: dashed (and lighter in dark mode)
  later: string; // opens later: dotted, deeper and faint
  ink: string; // text on a `now` background
  text: string; // text in the site's colour ("Available now…")
  label: string; // the same on a wash of the site's colour (tags, counts)
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  short: string;
  site: string;
  siteLabel: string;
  colors: Record<Theme, SiteColors>;
  /**
   * Shades within the site's colour family. Routes that overlap on the map get different shades, so you can tell
   * them apart (the first is the site's main colour). Lighter "soon" and deeper "later" versions are mixed from these.
   * Both themes have the same number, so a route keeps its shade when you switch.
   */
  shades: Record<Theme, string[]>;
  /** What the provider calls the end of the pickup window */
  expiresLabel: string;
  bookLabel: string;
  bookNote: string;
  /** Things that hold for all of this provider's trips (shown in the trip panel) */
  notes: string[];
}

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  hertz: {
    id: 'hertz',
    name: 'Hertz Freerider',
    short: 'Hertz',
    site: 'https://www.hertzfreerider.se/sv-se/',
    siteLabel: 'hertzfreerider.se',
    colors: {
      dark: { now: '#ffb547', soon: '#ffd47e', later: '#c9994f', ink: '#1d1408', text: '#ffb547', label: '#ffd47e' },
      light: { now: '#d97706', soon: '#d97706', later: '#b4712a', ink: '#1d1408', text: '#924b00', label: '#874600' },
    },
    // close neighbours of the amber, so the map still reads as one colour: amber, soft orange, golden, deep amber
    shades: {
      dark: ['#ffb547', '#ff9d45', '#ffca5e', '#eea23f'],
      light: ['#d97706', '#cc5a14', '#b58500', '#a8620c'],
    },
    expiresLabel: tr('Offer expires', 'Erbjudandet går ut'),
    bookLabel: tr('Book on hertzfreerider.se', 'Boka på hertzfreerider.se'),
    bookNote: tr('You book on the Hertz site and need to log in there.', 'Du bokar på Hertz sajt och behöver logga in där.'),
    notes: [],
  },
  driveback: {
    id: 'driveback',
    name: 'DriveBack',
    short: 'DriveBack',
    site: 'https://www.driveback.se/resor',
    siteLabel: 'driveback.se',
    colors: {
      dark: { now: '#a48dff', soon: '#c7baff', later: '#7a6bc6', ink: '#150e33', text: '#a48dff', label: '#c7baff' },
      light: { now: '#6d4fe0', soon: '#6d4fe0', later: '#6755be', ink: '#ffffff', text: '#5a3dcb', label: '#5236bd' },
    },
    shades: {
      dark: ['#a48dff', '#b495ff', '#9690ff'],
      light: ['#6d4fe0', '#8f46d2', '#4c5fdc'],
    },
    expiresLabel: tr('Pick up by', 'Hämta senast'),
    bookLabel: tr('Book this trip on driveback.se', 'Boka resan på driveback.se'),
    bookNote: tr('The button opens this exact trip. Booking needs a DriveBack account.', 'Knappen öppnar just den här resan. För att boka behövs ett DriveBack-konto.'),
    notes: [tr('Fuel is included (up to one tank).', 'Bränsle ingår (upp till en tank).')],
  },
  drive4free: {
    id: 'drive4free',
    name: 'Drive4Free',
    short: 'Drive4Free',
    site: 'https://drive4free.io/',
    siteLabel: 'drive4free.io',
    colors: {
      dark: { now: '#35d0ba', soon: '#8be7d9', later: '#3a9c8e', ink: '#06261f', text: '#35d0ba', label: '#8be7d9' },
      light: { now: '#0a7f73', soon: '#0a7f73', later: '#237672', ink: '#ffffff', text: '#07685e', label: '#066057' },
    },
    shades: {
      dark: ['#35d0ba', '#46d7a9', '#34c5ca'],
      light: ['#0a7f73', '#12874f', '#0b7a96'],
    },
    expiresLabel: tr('Pick-up window ends', 'Hämtfönstret stänger'),
    bookLabel: tr('Register interest on drive4free.io', 'Anmäl intresse på drive4free.io'),
    bookNote: tr('Drive4Free matches drivers to trips. You register interest with a Drive4Free account.', 'Drive4Free matchar förare med resor. Du anmäler intresse med ett Drive4Free-konto.'),
    notes: [tr('Fuel and insurance are included.', 'Bränsle och försäkring ingår.')],
  },
};

export const PROVIDER_ORDER: ProviderId[] = ['hertz', 'driveback', 'drive4free'];

export const isProvider = (v: unknown): v is ProviderId => typeof v === 'string' && v in PROVIDERS;
