// =========================
// CONFIG
// Shared constants for every layer. Loaded first (after boot.js), before the
// other scripts.
// =========================

// Agencies come from data/agencies.json (loaded by boot.js into AGENCY_DATA),
// the same file the server reads. Add or change an agency there.
const METRO = AGENCY_DATA.metro;

// Rail lines we draw. Anything else (missing or unknown route_code) is skipped.
const RAIL_ROUTES = METRO.railLines;

// Bus service types, used for marker colours and the legend.
const BUS_TYPES = METRO.busTypes;

// Bus routes that are branded as lettered lines.
const BUS_LINES = METRO.busLines;

// LA Metro realtime WebSockets: wss://api.metro.net/ws/{agency}/{endpoint}/{route codes (optional)}
// https://lacmta.github.io/metro-api-v2/docs/websockets
// Bus trip updates are only opened for the selected bus's route (all routes is a lot of data).
const FEEDS = Object.fromEntries(
  Object.entries(METRO.realtime).map(([mode, urls]) => [mode, { positions: urls.vehicles, tripUpdates: urls.trips }])
);

// Other bus agencies, from their GTFS-realtime feeds. The Express server
// (server/gtfsrt.js) downloads and decodes the protobuf and serves it as JSON at
// /api/gtfsrt/{agency}/{vehicles|trips}. Stops, route names and colours, and
// scheduled times come from the agency's static GTFS via /api/static/{agency}/…
// (server/gtfs-static.js). Each agency gets its own map layer and toggle; its id
// is used everywhere as its "mode".
// color: used where the GTFS has no route colour. shortName: route id to the
// number riders know until the agency's stops have loaded (Foothill's realtime
// route ids are "20280" for Line 280).
const GTFS_RT_AGENCIES = Object.fromEntries(
  Object.entries(AGENCY_DATA)
    .filter(([, a]) => a.type === "gtfs-rt")
    .map(([id, a]) => {
      const prefix = a.routeIdPrefix ? new RegExp(a.routeIdPrefix) : null;
      return [id, { ...a, shortName: prefix ? (routeId) => routeId.replace(prefix, "") : undefined }];
    })
);
const GTFS_RT_API = "/api/gtfsrt";
const STATIC_API = "/api/static";
const GTFS_RT_REFRESH_MS = 15000; // vehicle positions; trip updates refresh with predictions, only while a panel is open
const SCHEDULE_MINUTES = 90; // scheduled departures shown on a stop board

// Metro Bike Share GBFS feed (https://bikeshare.metro.net/about/data)
const GBFS_BASE = AGENCY_DATA.bikeshare.gbfs;
const BIKE_STATUS_REFRESH_MS = 60000; // live bike / dock counts
const BIKE_INFO_REFRESH_MS = 60 * 60000; // station names + locations rarely change

const STALE_SECONDS = 120; // ignore positions older than this
const REMOVE_AFTER_MS = 3 * 60000; // drop vehicles / trip updates not heard from in this long
const PRUNE_MS = 15000;
const ANIMATION_MS = 1000; // marker glide duration
const ANIMATE_MIN_ZOOM = 12; // below this, markers jump instead of gliding (cheaper with lots of buses)
const RECONNECT_MS = 5000;
const PING_MS = 30000;

// Swiftly realtime API: predictions for stop boards and the selected trip.
// Agency keys come from agencies.json ("lametro", "lametro-rail", "octa").
const SWIFTLY_BASE = "https://api.goswift.ly";
const SWIFTLY_API_KEY = "a083dc68622b251fd4fa2a63e055c3c9";
// Modes whose predictions come from Swiftly (predictions: "swiftly" in
// agencies.json): Metro rail and bus, and agencies such as OC Bus. Those agencies
// fall back to their own trip updates and timetable when Swiftly has nothing.
const SWIFTLY_AGENCIES = {
  ...METRO.swiftly,
  ...Object.fromEntries(Object.entries(GTFS_RT_AGENCIES).filter(([, a]) => a.predictions === "swiftly" && a.swiftly).map(([id, a]) => [id, a.swiftly]))
};
const hasSwiftly = (mode) => Object.hasOwn(SWIFTLY_AGENCIES, mode);
const SWIFTLY_PROXY = "/api/swiftly"; // Vercel function, used only if the browser can't reach Swiftly (CORS)
const SWIFTLY_REFRESH_MS = 30000; // predictions (Swiftly, or an agency's trip updates), only while a stop or vehicle panel is open
const SWIFTLY_TRIP_STOPS = 8; // upcoming stops to ask predictions for on the selected trip
const SWIFTLY_MAX_STOP_QUERIES = 6; // Swiftly stops queried for one map stop

// Stop names + locations, built from Metro's static GTFS by scripts/build_stops.py.
const STOPS_URL = "data/stops.json";
const STOP_ZOOM = 15; // bus stops appear at or above this zoom (rail stations always)
const MAX_STOP_ROUTES = 12; // bus routes to listen to for one stop's arrivals
const MAX_ARRIVALS = 15;

const LABEL_ZOOM = 12; // bus route numbers at or above this zoom (dots below)
const DETAIL_ZOOM = 14; // larger train markers + bike counts at or above this zoom
const LAYERS_STORAGE_KEY = "metromap.layers";
const AGENCIES_OPEN_KEY = "metromap.agenciesOpen";
const THEME_STORAGE_KEY = "metromap.theme"; // "light" | "dark", unset follows the system

const MPS_TO_MPH = 2.23694;
