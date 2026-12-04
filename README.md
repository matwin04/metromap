# Metro Map for LA

A live map of LA Metro: trains, buses and Metro Bike Share stations.

- **Rail and bus** positions stream from LA Metro's realtime WebSockets
  (`wss://api.metro.net/ws/LACMTA_Rail/…` and `wss://api.metro.net/ws/LACMTA/…`,
  see the [API docs](https://lacmta.github.io/metro-api-v2/docs/websockets)).
  Click a train or bus to see its upcoming stops and delay.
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
| `js/vehicles.js` | Train and bus markers, trip updates, trip panel |
| `js/bikeshare.js` | Metro Bike Share stations and popups |
| `js/app.js` | Map setup, layer toggles, start-up |
