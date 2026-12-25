// Small line icons, drawn in the text colour. The markup below is fixed text, never anything from the trip sites.

import { PROVIDER_ORDER } from './providers';

const STROKE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const PATHS = {
  refresh: `<path d="M20 11a8 8 0 1 0-2.3 5.7" ${STROKE}/><path d="M20 4v7h-7" ${STROKE}/>`,
  bell: `<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 1.5h-15z" ${STROKE}/><path d="M10 20.5a2 2 0 0 0 4 0" ${STROKE}/>`,
  swap: `<path d="M8 19V5M8 5l-3.5 3.5M8 5l3.5 3.5" ${STROKE}/><path d="M16 5v14M16 19l-3.5-3.5M16 19l3.5-3.5" ${STROKE}/>`,
  locate: `<circle cx="12" cy="12" r="6.5" ${STROKE}/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" ${STROKE}/>`,
  // a road running into the distance
  road: `<path d="M9 3 5 21M15 3l4 18" ${STROKE}/><path d="M12 4v3M12 11v3M12 18v3" ${STROKE}/>`,
  clock: `<circle cx="12" cy="12" r="8.5" ${STROKE}/><path d="M12 7.5V12l3 2" ${STROKE}/>`,
  car: `<path d="M4 16v-3.2a2 2 0 0 1 .4-1.2L7 8.2A3 3 0 0 1 9.4 7h5.2A3 3 0 0 1 17 8.2l2.6 3.4a2 2 0 0 1 .4 1.2V16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" ${STROKE}/><path d="M4.5 12h15" ${STROKE}/><circle cx="7.5" cy="17.5" r="1.6" fill="currentColor"/><circle cx="16.5" cy="17.5" r="1.6" fill="currentColor"/>`,
  hourglass: `<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" ${STROKE}/>`,
  directions: `<path d="M12 2.8 21.2 12 12 21.2 2.8 12z" ${STROKE}/><path d="M9 14.5V12a1 1 0 0 1 1-1h5M13 8.5l2.5 2.5-2.5 2.5" ${STROKE}/>`,
  share: `<path d="M12 15V4M12 4 8 8M12 4l4 4" ${STROKE}/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" ${STROKE}/>`,
  external: `<path d="M14 5h5v5M19 5l-8 8" ${STROKE}/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" ${STROKE}/>`,
  // four corners: show everything
  fit: `<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" ${STROKE}/>`,
  check: `<path d="m5 12.5 4.5 4.5L19 7.5" ${STROKE}/>`,
  // light and dark mode
  sun: `<circle cx="12" cy="12" r="4.2" ${STROKE}/><path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6" ${STROKE}/>`,
  moon: `<path d="M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z" ${STROKE}/>`,
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, cls = ''): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon${cls ? ` ${cls}` : ''}`);
  svg.innerHTML = PATHS[name];
  return svg;
}

/** The map's mark: one road in all three sites' colours, between two pick-up points. The road draws itself in. */
export function logo(cls = 'logo'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const [a, b, c] = PROVIDER_ORDER.map((site) => `style="stop-color:var(--${site})"`); // as in siteCss, so they follow the theme
  const id = `logo-road-${cls.replace(/\W+/g, '-')}`; // one gradient per copy of the logo on the page
  svg.innerHTML =
    `<defs><linearGradient id="${id}" x1="6" y1="24" x2="26" y2="8" gradientUnits="userSpaceOnUse"><stop offset="0.1" ${a}/><stop offset="0.5" ${b}/><stop offset="0.9" ${c}/></linearGradient></defs>` +
    `<path class="logo-road" pathLength="1" d="M6 24 C 12 22, 14 10, 26 8" fill="none" stroke="url(#${id})" stroke-width="3.2" stroke-linecap="round"/>` +
    '<circle class="logo-end logo-start" cx="6" cy="24" r="3"/><circle class="logo-end logo-finish" cx="26" cy="8" r="3"/>';
  return svg;
}
