# Metro Map for LA

A live map of LA Metro trains and buses, buses from a dozen other Southern
California agencies, their stops and schedules, Metro Bike Share stations, and Veo bikes and scooters.

- **Every agency**, LA Metro included, comes from its GTFS-realtime feeds
  (vehicle positions and trip updates) and its static GTFS. No Swiftly API and no
  WebSockets. LA Metro rail and bus, NCTD and Metrolink are read through
  [Catenary Maps'](https://catenarymaps.org/) keyless relay of each agency's
  GTFS-realtime feed (`birch.catenarymaps.org/gtfs_rt`).
  Click a train or bus to see its current trip (where it's headed, when it
  started), its delay and its upcoming stops with predicted times; those stops
  are also marked on the map.
- **Stops**: rail stations are always shown, bus stops once you zoom in. Click
  one for an arrivals board built from the GTFS-realtime trip updates.
  LA Metro stop names and locations come from `public/data/stops.json`, built from Metro's static
  GTFS ([bus](https://gitlab.com/LACMTA/gtfs_bus), [rail](https://gitlab.com/LACMTA/gtfs_rail)).
  Re-run `python3 scripts/build_stops.py` when Metro publishes a new schedule.
- **Rail lines**: the tracks of every subway, light rail and commuter rail route
  (Metro Rail, Metrolink, NCTD's Coaster and Sprinter) are drawn in the line's
  colour, from the GTFS `shapes.txt`. `server/rail-lines.js` keeps one copy of each
  track and dashes the stretches lines share, so every colour shows. Metrolink's trips
  don't name their shape, so it's matched by the stations it passes.
- **Mode filter**: Subway, Light rail, Commuter rail, Bus and Bike buttons at the top of
  the panel, by GTFS `route_type`. They apply to vehicles, lines and stops.
- **Other agencies**: Foothill Transit, OC Bus (OCTA), Pasadena Transit, LADOT
  (DASH and Commuter Express), Big Blue Bus, Long Beach Transit, Santa Clarita
  Transit, Antelope Valley Transit, Montebello Bus Lines, Norwalk Transit,
  Commerce, NCTD, Metrolink and Beach Cities Transit use feeds that need no key (URLs
  from the agencies and [Cal-ITP](https://dot.ca.gov/cal-itp)). The feeds are
  protobuf and can't be read from another site in the browser, so the Express
  server (`server/gtfsrt.js`) downloads and decodes them, caches them for 10 seconds and
  serves them as JSON at `/api/gtfsrt/{agency}/{vehicles|trips}` (`?routes=…` to
  keep only some routes; trip updates that leave out the route or bus get it from
  the vehicle positions). Positions are polled every 15 seconds; trip updates only
  while one of the agency's vehicles or stops is open. Every feed, LA Metro's included, is
  in the panel's Feeds list: search it, switch feeds on or off (or all at once), or press
  Only to see one by itself. An agency's stops and rail lines show while its feed is on. Torrance Transit and Culver CityBus aren't included:
  their feeds need a key.
- **Schedules** come from their static GTFS, which the server
  downloads and indexes on first use (`server/gtfs-static.js`: the agency's own download,
  else the [Mobility Database](https://mobilitydatabase.org/) copy), so nothing has
  to be built or committed:
  `/api/static/{agency}/stops` (stops, route names and colours),
  `/api/static/{agency}/lines` (rail lines to draw),
  `/api/static/{agency}/trips/{trip}` (a trip's timetable) and
  `/api/static/{agency}/stops/{stop}/departures` (scheduled departures, next 90
  minutes). The trip panel shows each stop's scheduled time beside the
  prediction, works out the delay when the feed only predicts times, carries on
  past the stops the feed predicts using the current delay, and shows the
  timetable when there's no prediction at all. Stop boards add scheduled
  departures that have no prediction yet. LA Metro bus's timetable is 300 MB unzipped, so it
  is read in pieces; the first request after a cold start takes about 5 seconds.
- **Feed status**: `/feeds/realtime` and
  `/feeds/schedules` check every feed and
  color it green (working), yellow (up, but old, empty, not matching or about to
  expire) or red (down). The checks are in `server/status.js`, at
  `/api/status/{agency}/{realtime|schedule}`.
- **Agency pages**: `/agencies` lists every agency with its logo, and each has its own
  pages at `/agencies/{id}`: overview, routes, stops or stations, timetables, live
  vehicles, trips and alerts (where it has an alerts feed). They join the static GTFS with
  the realtime feeds in `server/explore.js`, at `/api/explore/{agency}/…`.
- **Agencies** all live in one file, [`public/data/agencies.json`](public/data/agencies.json):
  id, name, colour, website, [Wikimedia Commons](https://commons.wikimedia.org/)
  logo (`null` where Commons has none), and realtime and static GTFS URLs. LA
  Metro's `rail` and `bus` entries also hold their line names and colours. The server, the browser and
  `scripts/build_stops.py` all read it. **Adding an agency** is one new entry
  there (`"type": "gtfs-rt"`).
- **Light and dark mode**: the button in the panel header cycles System, Light
  and Dark (remembered). Bootstrap's own dark theme covers the panels, and the
  map uses the same keyless OpenStreetMap tiles, inverted with a CSS filter, so
  dark mode needs no API key either.
- **Bike and scooter share** systems have their own list, [`public/data/bikeshare.json`](public/data/bikeshare.json),
  their own section in the map panel and their own pages at `/bikeshare`. **Adding a system**
  is one new entry there with its GBFS address (`gbfs.json`, or the folder its files are
  in). The server reads the feeds (`server/gbfs.js`, GBFS 1 to 3): stations with live counts,
  and bikes and scooters parked without a station. For now that's
  [Metro Bike Share](https://bikeshare.metro.net/about/data) and [Veo](https://www.veoride.com)
  (Santa Monica and nearby).
- Each layer can be switched on or off from the panel; the choice is remembered.

Built with [Leaflet](https://leafletjs.com/) and [Material Design Icons](https://pictogrammers.com/library/mdi/) on [OpenStreetMap](https://www.openstreetmap.org/) tiles (no API key) and [Bootstrap 5](https://getbootstrap.com/),
no build step. A small [Express](https://expressjs.com/) server (`main.js`, laid
out like metro.go's) serves the site and the API.

## Running it

```sh
npm install
npm start        # http://localhost:8088 (PORT to change it)
npm test         # API tests, offline (feeds and timetables are stubbed)
```

On Vercel, `vercel.json` serves `/public/*` from the CDN and sends everything
else (pages and `/api/*`) to `main.js`.

## Layout

```
main.js            Express server (Vercel entry): the site + /api/*
server/            server modules
views/             pages, as Handlebars templates (.html), rendered with res.render
  partials/        shared pieces, such as the <head>
public/            files the browser fetches, served as-is at /public (no build step)
  data/            agencies.json and bikeshare.json (hand-edited), stops.json (generated)
  js/core/         config, helpers, theme
  js/sources/      where predictions and schedules come from
  js/layers/       what's drawn on the map
scripts/           data builders
test/              API tests (node --test)
```

| File | What it does |
| --- | --- |
| `main.js` | Express server: the site, `/api/gtfsrt`, `/api/static`, `/api/status` |
| `server/agencies.js` | Reads `public/data/agencies.json` for the server |
| `server/gtfsrt.js` | Agencies' GTFS-realtime feeds: download, decode, cache |
| `server/gtfs-static.js` | Agencies' static GTFS: stops, trip timetables, scheduled departures |
| `server/rail-lines.js` | Works out the rail lines to draw from GTFS shapes |
| `server/explore.js` | What the agency pages show: schedules and live data joined |
| `server/gbfs.js` | Bike and scooter share systems' GBFS feeds |
| `server/status.js` | Feed checks for the status pages |
| `public/feeds/` | Script and styles for the feed status pages |
| `server/pages.js` | The pages' routes and what they pass to their templates |
| `views/index.html` | The map page and its layer panel |
| `views/feeds.html` | Feed status page, used for both realtime and schedules |
| `views/agencies.html` | List of agencies, and of bike share systems |
| `views/agency.html` | Frame of every page about one agency or bike share system |
| `public/agencies/` | Scripts (one per tab, plus `common.js`) and styles for those pages |
| `views/partials/head.html` | `<head>` contents every page shares |
| `public/css/main.css` | Map, marker and panel styles on top of Bootstrap, light and dark |
| `public/data/agencies.json` | Every agency: names, colours, logos, feed URLs |
| `public/data/bikeshare.json` | Every bike share system: name, colour, logo, GBFS address |
| `public/data/stops.json` | Metro stop names, locations, lines and headsigns (generated) |
| `public/js/boot.js` | Loads `agencies.json`, then the scripts below in order |
| `public/js/core/config.js` | Settings and timings; agency tables derived from `agencies.json` |
| `public/js/core/util.js` | Escaping and formatting helpers |
| `public/js/core/theme.js` | Light / dark / system theme button |
| `public/js/sources/agencies.js` | Modes (Metro rail, Metro bus, each agency), routes, GTFS-realtime polling |
| `public/js/sources/schedule.js` | Scheduled times in trip panels and stop boards |
| `public/js/sources/predictions.js` | Refreshes the open panel's trip updates and timetable |
| `public/js/layers/lines.js` | Rail lines layer |
| `public/js/layers/stops.js` | Stops layer, stop arrivals board, the selected trip's stops on the map |
| `public/js/layers/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `public/js/layers/bikeshare.js` | Bike share stations, parked bikes and scooters, and their popups, a layer per system |
| `public/js/app.js` | Map setup, layer toggles, start-up |
| `scripts/build_stops.py` | Rebuilds `public/data/stops.json` from Metro's GTFS |
