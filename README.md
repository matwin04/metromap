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
  has nothing, the panel falls back to Metro's own WebSocket trip updates. The
  API key is in `js/config.js`.
- **Stops**: rail stations are always shown, bus stops once you zoom in. Click
  one for an arrivals board built from the GTFS-realtime trip updates.
  Stop names and locations come from `data/stops.json`, built from Metro's static
  GTFS ([bus](https://gitlab.com/LACMTA/gtfs_bus), [rail](https://gitlab.com/LACMTA/gtfs_rail)).
  Re-run `python3 scripts/build_stops.py` when Metro publishes a new schedule.
- **Other agencies**: Foothill Transit, OC Bus (OCTA), Pasadena Transit, LADOT
  (DASH and Commuter Express), Big Blue Bus, Long Beach Transit, Santa Clarita
  Transit, Antelope Valley Transit, BurbankBus, Montebello Bus Lines, Norwalk
  Transit, Commerce and Beach Cities Transit come from each agency's official
  GTFS-realtime feeds (vehicle positions and trip updates; none needs a key; URLs
  from the agencies and [Cal-ITP](https://dot.ca.gov/cal-itp)). The feeds are
  protobuf and can't be read from another site in the browser, so the Express
  server (`gtfsrt.js`) downloads and decodes them, caches them for 10 seconds and
  serves them as JSON at `/api/gtfsrt/{agency}/{vehicles|trips}` (`?routes=…` to
  keep only some routes; trip updates that leave out the route or bus get it from
  the vehicle positions). Positions are polled every 15 seconds; trip updates only
  while one of the agency's buses or stops is open. They're grouped under "Other
  agencies", each with its own toggle, and their stops show with the Stops layer
  while their buses are on. Torrance Transit and Culver CityBus aren't included:
  their feeds need a key.
- **Schedules** for those agencies come from their static GTFS, which the server
  downloads and indexes on first use (`gtfs-static.js`: the agency's own download,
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
- **Adding another agency**: add its feed and static GTFS URLs to `AGENCIES` in
  `gtfsrt.js`, and its name and colour to `GTFS_RT_AGENCIES` in `js/config.js`
  under the same id.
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

On Vercel, `vercel.json` serves the static files directly and sends `/api/*` to
`main.js`.

## Layout

| File | What it does |
| --- | --- |
| `index.html` | Page markup and the layer panel |
| `main.css` | Map, marker and panel styles on top of Bootstrap |
| `main.js` | Express server: the site, `/api/gtfsrt`, `/api/static`, `/api/swiftly` |
| `gtfsrt.js` | Agencies, and their GTFS-realtime feeds: download, decode, cache |
| `gtfs-static.js` | Agencies' static GTFS: stops, trip timetables, scheduled departures |
| `swiftly.js` | Swiftly proxy, used only if CORS blocks direct calls |
| `js/config.js` | Feed URLs, agencies, line colours and timings |
| `js/agencies.js` | Modes (Metro rail, Metro bus, each agency), routes, GTFS-realtime polling |
| `js/schedule.js` | Scheduled times in trip panels and stop boards |
| `js/util.js` | Escaping and formatting helpers |
| `js/feeds.js` | Self-reconnecting WebSocket feed |
| `js/stops.js` | Stops layer, stop arrivals board, the selected trip's stops on the map |
| `js/swiftly.js` | Swiftly predictions for stop boards and trips |
| `js/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `js/bikeshare.js` | Metro Bike Share stations and popups |
| `js/app.js` | Map setup, layer toggles, start-up |
| `data/stops.json` | Metro stop names, locations, lines and headsigns (generated) |
| `scripts/build_stops.py` | Rebuilds `data/stops.json` from Metro's GTFS |
| `test/` | API tests (`node --test`) |
