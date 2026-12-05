# Metro Map for LA

A live map of LA Metro trains and buses, Foothill Transit and OC Bus (OCTA) buses,
their stops, and Metro Bike Share stations.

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
- **Foothill Transit and OC Bus** come from each agency's official GTFS-realtime
  feeds (vehicle positions and trip updates, no key needed:
  [Foothill](https://www.foothilltransit.org/developer-resources),
  [OCTA](https://www.octa.net/News-and-Resources/Open-Data/Overview/)). The
  feeds are protobuf and can't be read from another site in the browser, so the
  Express server (`gtfsrt.js`) downloads and decodes them, caches them for 10
  seconds and serves them as JSON at `/api/gtfsrt/{foothill|octa}/{vehicles|trips}`
  (`?routes=…` to keep only some routes). Positions are polled every 15 seconds;
  trip updates only while one of the agency's buses or stops is open. Each agency
  has its own layer toggle, and its stops show with the Stops layer while its
  buses are on. Their stops, route names and colours come from `data/foothill.json`
  and `data/octa.json`, built from their static GTFS with
  `python3 scripts/build_stops.py foothill octa`.
- **Adding another agency**: add its feed URLs to `AGENCIES` in `gtfsrt.js`, how
  it looks to `GTFS_RT_AGENCIES` in `js/config.js` (same id), and its static GTFS
  URL to `AGENCIES` in `scripts/build_stops.py`, then build its stop file.
- **Metro Bike Share** stations and live bike / dock counts come from the public
  [GBFS feed](https://bikeshare.metro.net/about/data), refreshed every minute.
- Each layer can be switched on or off from the panel; the choice is remembered.

Built with [Leaflet](https://leafletjs.com/) on [OpenStreetMap](https://www.openstreetmap.org/) tiles (no API key) and [Bootstrap 5](https://getbootstrap.com/),
no build step. A small [Express](https://expressjs.com/) server (`main.js`, laid
out like metro.go's) serves the site and the API.

## Running it

```sh
npm install
npm start        # http://localhost:8088 (PORT to change it)
npm test         # API tests, offline (feeds are stubbed)
python3 -m unittest discover -s test   # stop file builder
```

On Vercel, `vercel.json` serves the static files directly and sends `/api/*` to
`main.js`.

## Layout

| File | What it does |
| --- | --- |
| `index.html` | Page markup and the layer panel |
| `main.css` | Map, marker and panel styles on top of Bootstrap |
| `main.js` | Express server: the site, `/api/gtfsrt`, `/api/swiftly` |
| `gtfsrt.js` | GTFS-realtime feeds per agency: download, decode, cache |
| `swiftly.js` | Swiftly proxy, used only if CORS blocks direct calls |
| `js/config.js` | Feed URLs, agencies, line colours and timings |
| `js/agencies.js` | Modes (Metro rail, Metro bus, each agency), routes, GTFS-realtime polling |
| `js/util.js` | Escaping and formatting helpers |
| `js/feeds.js` | Self-reconnecting WebSocket feed |
| `js/stops.js` | Stops layer, stop arrivals board, the selected trip's stops on the map |
| `js/swiftly.js` | Swiftly predictions for stop boards and trips |
| `js/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `js/bikeshare.js` | Metro Bike Share stations and popups |
| `js/app.js` | Map setup, layer toggles, start-up |
| `data/stops.json` | Metro stop names, locations, lines and headsigns (generated) |
| `data/foothill.json`, `data/octa.json` | Same for Foothill Transit and OC Bus (generated) |
| `scripts/build_stops.py` | Rebuilds the stop files from each agency's GTFS |
| `test/` | API tests (`node --test`) and the stop builder's test |
