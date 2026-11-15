// Every site the map reads from. Add a new one by writing an adapter with { id, name, site, feed, fetch(ctx) }
// that returns { stations, offers, unplaced } in the common format (see hertz.mjs). `ctx` brings the two things an
// adapter needs from outside: fetchJson (how to read a URL) and locateAddress (where an address is on the map).
// The adapters use nothing from Node, so the website can run them in the browser too (src/direct.ts).

import { drive4free } from './drive4free.mjs';
import { driveback } from './driveback.mjs';
import { hertz } from './hertz.mjs';

export const PROVIDERS = [hertz, driveback, drive4free];
