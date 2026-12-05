# Metro Map for LA

A live map of LA Metro trains and buses, buses from a dozen other Southern
California agencies, their stops and schedules, and Metro Bike Share stations.

- **Rail and bus** positions stream from LA Metro's realtime WebSockets
  (`wss://api.metro.net/ws/LACMTA_Rail/…` and `wss://api.metro.net/ws/LACMTA/…`,
  see the [API docs](https://lacmta.github.io/metro-api-v2/docs/websockets)).
  Click a train or bus to see its current trip (where it's headed, when it
  started), its delay and its upcoming stops with predicted times; those stops
  are also marked on the map.
- **Predictions** for stop arrival boards and the selected vehicle's trip come
  from [Swiftly](https://www.goswift.ly/) (`api.goswift.ly/real-time/{lametro|lametro-rail}/predictions`),
  polled every 30 seconds only while a panel is open. Stops are matched to
  Swiftly's stop ids by location. If the browser can't call Swiftly directly
  (CORS), requests go through the server's `/api/swiftly` proxy. If Swiftly
  has nothing, the panel falls back to Metro's own WebSocket trip updates. OC Bus
  is on Swiftly too (agency key `octa`), with OCTA's own trip updates and
  timetable as its fallback. The API key is in `public/js/core/config.js`.
- **Stops**: rail stations are always shown, bus stops once you zoom in. Click
  one for an arrivals board built from the GTFS-realtime trip updates.
  Stop names and locations come from `public/data/stops.json`, built from Metro's static
  GTFS ([bus](https://gitlab.com/LACMTA/gtfs_bus), [rail](https://gitlab.com/LACMTA/gtfs_rail)).
  Re-run `python3 scripts/build_stops.py` when Metro publishes a new schedule.
- **Other agencies**: Foothill Transit, OC Bus (OCTA), Pasadena Transit, LADOT
  (DASH and Commuter Express), Big Blue Bus, Long Beach Transit, Santa Clarita
  Transit, Antelope Valley Transit, BurbankBus, Montebello Bus Lines, Norwalk
  Transit, Commerce and Beach Cities Transit come from each agency's official
  GTFS-realtime feeds (vehicle positions and trip updates; none needs a key; URLs
  from the agencies and [Cal-ITP](https://dot.ca.gov/cal-itp)). The feeds are
  protobuf and can't be read from another site in the browser, so the Express
  server (`server/gtfsrt.js`) downloads and decodes them, caches them for 10 seconds and
  serves them as JSON at `/api/gtfsrt/{agency}/{vehicles|trips}` (`?routes=…` to
  keep only some routes; trip updates that leave out the route or bus get it from
  the vehicle positions). Positions are polled every 15 seconds; trip updates only
  while one of the agency's buses or stops is open. They're grouped under "Other
  agencies", each with its own toggle, and their stops show with the Stops layer
  while their buses are on. Torrance Transit and Culver CityBus aren't included:
  their feeds need a key.
- **Schedules** for those agencies come from their static GTFS, which the server
  downloads and indexes on first use (`server/gtfs-static.js`: the agency's own download,
  else the [Mobility Database](https://mobilitydatabase.org/) copy), so nothing has
  to be built or committed:
  `/api/static/{agency}/stops` (stops, route names and colours),
  `/api/static/{agency}/trips/{trip}` (a trip's timetable) and
  `/api/static/{agency}/stops/{stop}/departures` (scheduled departures, next 90
  minutes). The trip panel shows each stop's scheduled time beside the
  prediction, works out the delay when the feed only predicts times, carries on
  past the stops the feed predicts using the current delay, and shows the
  timetable when there's no prediction at all. Stop boards add scheduled
  departures that have no prediction yet. (LA Metro bus's timetable is too big to
  load this way; Swiftly covers its predictions.)
- **Agencies** all live in one file, [`public/data/agencies.json`](public/data/agencies.json):
  id, name, colour, website, [Wikimedia Commons](https://commons.wikimedia.org/)
  logo (`null` where Commons has none), realtime and static GTFS URLs, and where
  predictions come from (`swiftly` or the agency's own `gtfs-rt`). LA Metro's
  entry also holds its WebSocket URLs, Swiftly agency keys and rail line colours;
  Metro Bike Share's holds its GBFS URL. The server, the browser and
  `scripts/build_stops.py` all read it. **Adding an agency** is one new entry
  there (`"type": "gtfs-rt"`).
- **Light and dark mode**: the button in the panel header cycles System, Light
  and Dark (remembered). Bootstrap's own dark theme covers the panels, and the
  map uses the same keyless OpenStreetMap tiles, inverted with a CSS filter, so
  dark mode needs no API key either.
- **Metro Bike Share** stations and live bike / dock counts come from the public
  [GBFS feed](https://bikeshare.metro.net/about/data), refreshed every minute.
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

On Vercel, `vercel.json` serves `public/` from the CDN and sends `/api/*` to
`main.js`.

## Layout

```
main.js            Express server (Vercel entry): the site + /api/*
server/            server modules
public/            everything the browser gets (served as-is, no build step)
  data/            agencies.json (hand-edited), stops.json (generated)
  js/core/         config, helpers, theme, WebSocket feed
  js/sources/      where predictions and schedules come from
  js/layers/       what's drawn on the map
scripts/           data builders
test/              API tests (node --test)
```

| File | What it does |
| --- | --- |
| `main.js` | Express server: the site, `/api/gtfsrt`, `/api/static`, `/api/swiftly` |
| `server/agencies.js` | Reads `public/data/agencies.json` for the server |
| `server/gtfsrt.js` | Agencies' GTFS-realtime feeds: download, decode, cache |
| `server/gtfs-static.js` | Agencies' static GTFS: stops, trip timetables, scheduled departures |
| `server/swiftly.js` | Swiftly proxy, used only if CORS blocks direct calls |
| `public/index.html` | Page markup and the layer panel |
| `public/css/main.css` | Map, marker and panel styles on top of Bootstrap, light and dark |
| `public/data/agencies.json` | Every agency: names, colours, logos, feed URLs, prediction source |
| `public/data/stops.json` | Metro stop names, locations, lines and headsigns (generated) |
| `public/js/boot.js` | Loads `agencies.json`, then the scripts below in order |
| `public/js/core/config.js` | Settings and timings; agency tables derived from `agencies.json` |
| `public/js/core/util.js` | Escaping and formatting helpers |
| `public/js/core/theme.js` | Light / dark / system theme button |
| `public/js/core/feeds.js` | Self-reconnecting WebSocket feed |
| `public/js/sources/agencies.js` | Modes (Metro rail, Metro bus, each agency), routes, GTFS-realtime polling |
| `public/js/sources/schedule.js` | Scheduled times in trip panels and stop boards |
| `public/js/sources/swiftly.js` | Swiftly predictions for stop boards and trips (Metro, OC Bus) |
| `public/js/layers/stops.js` | Stops layer, stop arrivals board, the selected trip's stops on the map |
| `public/js/layers/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `public/js/layers/bikeshare.js` | Metro Bike Share stations and popups |
| `public/js/app.js` | Map setup, layer toggles, start-up |
| `scripts/build_stops.py` | Rebuilds `public/data/stops.json` from Metro's GTFS |
