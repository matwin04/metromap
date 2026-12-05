# Metro Map for LA

A live map of LA Metro: trains, buses and Metro Bike Share stations.

- **Rail and bus** positions stream from LA Metro's realtime WebSockets
  (`wss://api.metro.net/ws/LACMTA_Rail/…` and `wss://api.metro.net/ws/LACMTA/…`,
  see the [API docs](https://lacmta.github.io/metro-api-v2/docs/websockets)).
  Click a train or bus to see its current trip (where it's headed, when it
  started), its delay and its upcoming stops with predicted times; those stops
  are also marked on the map.
- **Predictions** for stop arrival boards and the selected vehicle's trip come
  from the [Transitland REST API](https://www.transit.land/documentation/rest-api/)
  (feeds `f-9q5-metro~losangeles` and `f-9q5-metro~losangeles~rail`), polled
  every 30 seconds only while a panel is open. If Transitland has nothing, the
  panel falls back to Metro's own WebSocket trip updates. The API key is in
  `js/config.js`.
- **Stops**: rail stations are always shown, bus stops once you zoom in. Click
  one for an arrivals board built from the GTFS-realtime trip updates.
  Stop names and locations come from `data/stops.json`, built from Metro's static
  GTFS ([bus](https://gitlab.com/LACMTA/gtfs_bus), [rail](https://gitlab.com/LACMTA/gtfs_rail)).
  Re-run `python3 scripts/build_stops.py` when Metro publishes a new schedule.
- **Metro Bike Share** stations and live bike / dock counts come from the public
  [GBFS feed](https://bikeshare.metro.net/about/data), refreshed every minute.
- Each layer can be switched on or off from the panel; the choice is remembered.

Built with [Leaflet](https://leafletjs.com/) on [OpenStreetMap](https://www.openstreetmap.org/) tiles (no API key) and [Bootstrap 5](https://getbootstrap.com/),
no build step.

## Running it

Serve the folder with any static server and open `index.html`, for example:

```sh
python3 -m http.server 8000
```

## Layout

| File | What it does |
| --- | --- |
| `index.html` | Page markup and the layer panel |
| `main.css` | Map, marker and panel styles on top of Bootstrap |
| `js/config.js` | Feed URLs, line colours and timings |
| `js/util.js` | Escaping and formatting helpers |
| `js/feeds.js` | Self-reconnecting WebSocket feed |
| `js/stops.js` | Stops layer, stop arrivals board, the selected trip's stops on the map |
| `js/transitland.js` | Transitland predictions for stop boards and trips |
| `js/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `js/bikeshare.js` | Metro Bike Share stations and popups |
| `js/app.js` | Map setup, layer toggles, start-up |
| `data/stops.json` | Stop names, locations, lines and headsigns (generated) |
| `scripts/build_stops.py` | Rebuilds `data/stops.json` from Metro's GTFS |
