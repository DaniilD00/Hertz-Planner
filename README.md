# Free car trips

*In English and Swedish: the map follows your browser's language, and the **SV / EN** button in the top corner switches.*

*Dark and light: the map opens dark, and the **sun / moon** button next to it switches. Your choice is remembered in that browser.*

An interactive map of free one-way car trips ("relocation" trips) in Sweden and Norway, from three sites at once:

| Site | Colour on the map | What you get |
|---|---|---|
| [Hertz Freerider](https://www.hertzfreerider.se/sv-se/) | amber / yellow | Rental cars moved between Hertz stations. Station opening hours, key and parking instructions, return deadline, max distance and driving time. |
| [DriveBack](https://www.driveback.se/resor) | violet | Cars and vans moved between addresses. One car can go to several destinations (you pick one). Licence, age, deductible and deposit terms. Fuel included. |
| [Drive4Free](https://drive4free.io/) | teal | Trips between addresses or towns, matched by Drive4Free. Fuel and insurance included. |

## Reading the map

- **Colour** shows which site a trip is from. **Line style** shows when you can take it: solid and glowing = available now, dashed = opens within a day, dotted = opens later. Trips whose pickup window ends within 12 hours **pulse**.
- Thicker lines mean more cars on that route. Lines follow the fastest road once it has been looked up.
- **Direction:** small arrowheads along every line (dark, or white in light mode) point the way the car goes. The trip you select has a soft light running along it from pick-up to drop-off, and with a trip plan it runs your whole journey.
- **Shades:** routes that overlap on the map get slightly different shades of their site's colour (for Hertz: amber, soft orange, golden and deep amber), so trips running side by side can be told apart while the map still reads as one colour. A route that overlaps nothing keeps the site's main colour, and the stripe in the list matches the line.
- Pick-up points are white dots (dark ones in light mode) ringed in the site's colour. Hertz gives exact coordinates; for DriveBack and Drive4Free the street address is looked up on the map, and the details panel says when a position is only approximate (for example when just the town is known).
- Click a road for every car on it: model, electric/hybrid/fuel, automatic or manual, van or estate, warnings like summer tyres, a timeline of the pickup window, and the site's terms. Click a station to see only the trips to and from it.
- The **Book** button opens the trip on the site it came from. DriveBack links go straight to that trip. Booking always happens on the site, with your own account. The map never books anything.
- The button under the zoom buttons zooms back out to all the trips in the list.

## What you see about a trip

- **In the list:** how far and how long the drive is and which car it is, under the usual "available now, ends in…" line. Routes that weren't there a moment ago slide in.
- **Car names** are tidied: the sites' "RENAULT AUSTRAL AUT TCE 160 TE" is shown as **Renault Austral** with "TCE 160 TE" in small print, and what the chips already say (automatic, four-wheel drive, plug-in hybrid) isn't repeated.
- **In the details panel:** four numbers at a glance (distance, driving time, cars, time left to pick up), the main roads the fastest route takes ("via E18 and road 70"), and a line from pick-up to drop-off in the colour the trip has on the map. Cars that are identical in every way are shown once with a count ("× 3") instead of three times.
- **Per car:** how much room the site's limits leave ("263 km max, 44 km to spare"), and the latest you can set off and still return the car in time ("Set off by today 21:16").
- **Per station:** whether it is open right now and when that changes ("Closed now, opens tomorrow 07:00").
- **Driving directions** opens the drive in Google Maps. **Share** copies a link that opens the map with that trip selected (on a phone it opens the share sheet). The address bar carries the same link while a trip is open.
- On the map, the selected trip gets a **Pick up** and a **Drop off** tag, and the route under your pointer lights up in its own colour.

## Filters and alerts

- **Sites:** the coloured chips under the search boxes turn each site on or off and show how many cars it has. A dashed chip means that site didn't answer the last check (its last known trips are kept and a note at the top says from when).
- **When:** any time, now, today, tomorrow or this weekend. A car counts if its pickup window overlaps the time you pick.
- **More filters:** car type (electric, hybrid, petrol/diesel), automatic only, hide summer tyres, Sweden/Norway, and "I can leave between…".
- Your choices are remembered for next time: the trip plan, the sites, **When** and the car filters (not the "I can leave between" dates, which go out of date by themselves), and whether the map key is open.
- **Alerts (bell):** turn it on and the map notifies you when a new trip appears that matches your filters and trip plan. It checks every 3 minutes while the tab is open. If notifications are blocked, new trips show up as a message on the page and a count in the tab title.
- Trips that appeared since your last visit get a **New** badge.
- **Try:** the towns with the most cars to pick up, one click each, shown until you plan a trip.

## Getting current trips

Trips get booked quickly, so the map asks for fresh ones whenever you show you care:

- **The refresh button** asks all three sites again and tells you what changed ("2 new trips and 1 trip is gone").
- **A new search** (picking a From or To, swapping them, a "Try" town) does the same while your road is being looked up.
- Besides that the map checks by itself every few minutes, and when you come back to the tab.

On your own computer (`start.bat`) that is all there is to it: the answer is seconds old. The website needs one more step, described under [Live version](#live-version).

## Plan a trip

Type where you are in **From** (or press the target button to use your current location), and optionally where you're going in **To**. Pick a suggestion: towns with pick-up points come first, then any address, station or place in Sweden, Norway, Denmark or Finland. Then set how far you're willing to travel with the slider.

| You fill in | You see |
|---|---|
| From only | Trips you can pick up within that distance of you, nearest first |
| To only | Trips that drop off within that distance of your destination |
| From and To | Trips **along your way**. You take a train or bus to the pick-up, drive the car, then continue. Both ends must be within the distance of your route, the car must take you forward and head your way (trips going back or sideways are left out), and trips are ranked by how many km of your journey the car covers. |

While your road is being looked up, a light runs from your start towards your destination; then the road draws itself in that direction and the area you're willing to travel in fades in around it: a faint band along the road (or a circle around a single place), worked out in real kilometres. Small chevrons on your road point the way.

The **⇅** button next to To swaps From and To, so you can check the same trip the other way round.

Clicking a trip shows **Your trip** as numbered steps, draws the train/bus legs as dotted lines, and links to Google Maps public-transport directions. **Clear trip** removes the plan. If your system is set to reduce motion, everything appears without animation.

**Two cars in a row.** With a From and a To, the map also looks for pairs: one car that takes you part of the way and a second one that starts where the first ends (within 15 km) and carries you further. A pair is suggested above the list when together the two cover clearly more of your journey than any single car, and when the times work: you can still pick up the second car by the time you arrive, without waiting more than half a day. It says where you change, when to set off, and how long you'd wait; each car of the pair opens its own trip, which links to the other.

**Real train and bus times.** For the steps "get to the car" and "continue to your destination" the map asks a journey planner for an actual connection: "Train and bus (SJ 429): 3 h 33 min, 1 change. Leaves today 10:16, arrives 13:49." It is an example to plan with, not a ticket: check with the operator. The times come from [Transitous](https://transitous.org/sources/), a volunteer-run planner built on the operators' public timetables. It is asked only for the trip you open.

## On a phone

The trip list is a sheet at the bottom: drag it up and down by its handle or heading, or tap the handle. The browser's **Back** button closes what is open (trip details, or the list) instead of leaving the map.

## Live version

The map also runs on GitHub Pages: **<https://daniild00.github.io/Hertz-planner/>**

GitHub Pages only hosts files, and Hertz Freerider (most of the trips) and Drive4Free don't let a web page read their trips directly, so a GitHub Action ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)) does the server's job:

- It runs [`scripts/snapshot.mjs`](scripts/snapshot.mjs), which uses the same site adapters as the local server to fetch the trips, look up addresses and road shapes, and write `data/trips.json` and `data/shapes.json`.
- It then builds the site without a server (`npm run build:pages`) and publishes it. Addresses, road shapes and each site's last good answer are kept between runs in the Actions cache, so each run only looks up what is new. A run takes about a minute.
- In the browser, place search (Photon, with Nominatim as a backup), the road for your trip plan and roads missing from the published ones (OSRM) are asked directly, since those services allow it.
- **DriveBack** does let a web page read its trips, so the page always fetches those itself: they are current for every visitor, with nothing to set up.
- If a site doesn't answer, its trips from the last run are shown for up to a day, with the same note as the local version. If every site fails, the map that's already live stays as it is.

**How old are the trips?** The Action is scheduled for every 10 minutes, but GitHub starts scheduled runs when it has room, and for this repo that has meant several hours apart. The page always says when the trips were checked, looks for a newer batch every minute, and warns when they are more than 20 minutes old.

There are two ways to get current Hertz and Drive4Free trips onto the website. The proxy is the better one; connecting a browser needs nothing outside GitHub.

### Instant refresh on the website (a small proxy)

[`worker/proxy.js`](worker/proxy.js) is a tiny program for [Cloudflare Workers](https://workers.cloudflare.com/) (free for this much use). It fetches the three sites' public trip feeds, and only those, and passes them on in a way a web page may read. With it the website reads all three sites itself: refresh takes a second, for every visitor and every device, and the published trips are only a fallback.

1. Make a free Cloudflare account.
2. Put the proxy online. In a terminal, from this project's `worker` folder: `npx wrangler deploy` (it asks you to log in the first time, and prints the proxy's address, like `https://free-car-trips.yourname.workers.dev`). Or, in the Cloudflare dashboard, create a new Worker and replace its code with the contents of `worker/proxy.js`.
3. Check it: opening `<the address>/hertz` in a browser should show a page of trip data.
4. Tell the website: in the GitHub repo, **Settings → Secrets and variables → Actions → Variables → New repository variable**, name `LIVE_PROXY_URL`, value the proxy's address.
5. Rebuild the site: **Actions → Update the map → Run workflow**.

To switch it off again, delete the variable and run the workflow.

### Current trips whenever you ask (connecting a browser)

Without the proxy, the only way to get current trips onto the website sooner is to start the Action, and GitHub only lets the repository's owner do that. So the owner can connect the page once, and after that:

- the **refresh button**, every **new trip search**, and **opening the page** with old trips start the Action;
- the page shows the wait ("Checking Hertz, DriveBack and Drive4Free…") and swaps in the current trips as soon as they are published, about a minute later, with a note of what changed.

To connect: press **Get current trips** next to "Checked … ago" and follow the three steps. It asks for a GitHub token that can do one thing only, start and stop Actions in this repository ("Actions: Read and write", with repository access limited to this repo). The token is saved in that browser only, is only ever sent to api.github.com, and **Disconnect** in the same dialog removes it. Each browser or phone you use is connected separately; visitors who aren't connected simply see the published trips and how old they are.

Without connecting you can still update the live map by hand: open the repo's **Actions** tab, pick **Update the map** and press **Run workflow**. GitHub pauses scheduled runs in a repo that has had no activity for 60 days; pressing **Enable workflow** on the same page starts them again.

The local version below asks the sites itself, so its trips are seconds old without any of this.

## Run it (Windows)

1. Install [Node.js](https://nodejs.org/en/download) (the LTS version). This only has to be done once.
2. Double-click **`start.bat`**. A window opens with the server, and your browser opens the map at <http://localhost:3000>.
3. Close the window to stop the map.

With Node.js 20.13 or newer, the server restarts by itself when its files are updated, so an updated map works without closing the window: just reload the page.

## How it works

```
hertzfreerider.se  ─┐
driveback.se        ├─► local server (server/) ─► browser (MapLibre GL)
drive4free.io      ─┘     one common format, cached;
                          addresses and road shapes saved in cache/
```

- **Why a local server?** Hertz Freerider and Drive4Free don't allow other websites to read their data from the browser (no CORS headers), so the server fetches it and passes it on. (The website's proxy does the same job for them.) Each site is asked every 2.5 minutes while the map is open, and again right away when you press refresh or search for a trip (unless it answered within the last 10 seconds). If one site is slow or down, the others still show.
- **One format:** each site has a small adapter in `server/providers/` that turns its feed into the same stations and offers. Station ids carry the site (`hertz:SWJKG61`, `driveback:823`, `drive4free:halmstad`).
- **Times:** everything is shown in Swedish time. Hertz sends UTC without a `Z`; DriveBack sends Swedish wall-clock time *with* a `Z` (their own pages show `13:00:00Z` as 13:00); Drive4Free sends real UTC. `server/util.mjs` handles all three.
- **Addresses:** DriveBack and Drive4Free give street addresses (DriveBack also gives the town centre). Each address is looked up once with Photon (Nominatim as a backup), checked against the town so a same-named street elsewhere can't win, and saved in `cache/addresses.json`.
- **Counting cars:** one car can be listed for several destinations (Hertz's `transportOfferId`, DriveBack's destinations list). Booking one removes the others, so car counts use distinct cars and the details panel shows "also offered to…".
- **Roads:** every route is drawn along the fastest car route from OSRM, the routing engine behind OpenStreetMap's directions, which also gives the distance, the driving time and the main roads for sites that don't state them. Each pick-up→drop-off pair is looked up once and kept in `cache/geometry.json`. Lookups run one per second (the free servers' rule); available-now routes go first, and a route you click jumps the queue. Google's Directions API would need a paid key, and its terms don't allow showing or storing its routes on a non-Google map.

| File | What it does |
|---|---|
| `server/providers/*.mjs` | One adapter per site (fetch + convert to the common format) |
| `server/api.mjs` | The local API: trips from all sites, road-shape queue, place search |
| `server/geo.mjs` | Place search, address lookup and fastest-road routing, all cached |
| `server/geo-core.mjs` / `server/util-core.mjs` | Place search, routing, journey-planner, time and text helpers shared by the server and the browser |
| `worker/proxy.js` | Optional proxy for the website: passes the three trip feeds on to the page (Cloudflare Worker) |
| `server.mjs` | Serves the built site and the API (`npm start`) |
| `scripts/snapshot.mjs` | Makes `trips.json` and `shapes.json` for the GitHub Pages version |
| `.github/workflows/deploy.yml` | Updates and publishes the GitHub Pages version, on a schedule and on demand |
| `src/providers.ts` | Each site's name, colours and wording |
| `src/normalize.ts` | Turns the feed into routes, cars and stations |
| `src/map.ts` | MapLibre layers, styling, hover and click, animations |
| `src/buffer.ts` | The "within R km of my road" area as a real polygon |
| `src/shades.ts` | Different shades for routes that overlap |
| `src/panel.ts` | Trip and station details |
| `src/facts.ts` | What is worked out about a trip: drive, spare distance, latest start, identical cars |
| `src/list.ts` / `src/filters.ts` | Sidebar list, filters and sorting |
| `src/live.ts` / `src/connect.ts` | Website only: starting the update on GitHub, and the dialog that connects a browser |
| `src/direct.ts` | Website only: reading the sites from the browser (DriveBack always, all three through the proxy) |
| `src/chain.ts` | Two cars in a row: which trips connect, and how to time the change |
| `src/transit.ts` | Real train and bus times for a trip plan |
| `src/i18n.ts` | English and Swedish wording, side by side where it is used |
| `src/theme.ts` | Dark and light mode. The page's colours are in `src/styles.css`, the map's in `src/map.ts` and the sites' in `src/providers.ts` |
| `e2e/` | Browser checks against stand-in sites (`npm run e2e`) |

## Develop

```bash
npm install
npm run dev        # http://localhost:5173 with hot reload (the API runs inside Vite)
npm test           # unit tests: site adapters, times, car counting, trip planning, trip facts, address lookup
npm run e2e        # browser checks: builds the map and clicks through it against stand-in sites (needs Edge or Chrome)
npm run build      # type-check and build into dist/
npm start          # serve dist/ + the API on http://localhost:3000
npm run snapshot   # fetch the trips into dist/data/ (what the GitHub Action does)
npm run build:pages  # build the GitHub Pages version (no server; reads data/*.json)
```

## Notes

- The sites' feeds are public but unofficial and can change without notice. Each site's parsing is in its own file in `server/providers/`; if one breaks, the others keep working.
- The basemap is © OpenStreetMap contributors and © CARTO, free for non-commercial use. Road shapes and address lookups use free public OpenStreetMap services that aren't meant for heavy use, so this is a personal tool.
- Train and bus times come from [Transitous](https://transitous.org), which is run by volunteers for open-source, non-commercial projects that ask sparingly. The map asks only for the trip you open. If you publish your own copy of this map, read their [usage policy](https://transitous.org/api/) first: it asks for the source to be public under an open-source licence.
- Settings: `PORT` (default 3000), `OSRM_URL` (comma-separated OSRM-compatible servers to try in order), `TRANSIT_URL` (another journey planner with the same API), `CACHE_DIR` (where lookups are saved).
- To re-draw every road from scratch, delete `cache/geometry.json`. To look addresses up again, delete `cache/addresses.json`.
