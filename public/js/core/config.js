// =========================
// CONFIG
// Shared constants for every layer. Loaded first (after boot.js), before the
// other scripts.
// =========================

// Agencies come from data/agencies.json (loaded by boot.js into AGENCY_DATA),
// the same file the server reads. Add or change an agency there.
// LA Metro's "rail" and "bus" entries also hold their line names and colours.

// Rail lines we draw. Anything else (missing or unknown route id) is skipped.
const RAIL_ROUTES = AGENCY_DATA.rail.lines;

// Bus service types, used for marker colours and the legend.
const BUS_TYPES = AGENCY_DATA.bus.busTypes;

// Bus routes that are branded as lettered lines.
const BUS_LINES = AGENCY_DATA.bus.busLines;

// Every agency with vehicles, LA Metro included, from its GTFS-realtime feeds. The
// Express server (server/gtfsrt.js) downloads and decodes the protobuf and serves it
// as JSON at /api/gtfsrt/{agency}/{vehicles|trips}. Scheduled times come from the
// agency's static GTFS via /api/static/{agency}/… (server/gtfs-static.js), and so do
// stops, route names and colours, except LA Metro's (STOPS_URL below). Each agency
// gets its own map layer and toggle; its id is used everywhere as its "mode".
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
const PREDICTIONS_REFRESH_MS = 30000; // trip updates, only while a stop or vehicle panel is open

// LA Metro's stop names + locations, built from Metro's static GTFS by scripts/build_stops.py.
const STOPS_URL = "/public/data/stops.json";
const STOP_ZOOM = 15; // bus stops appear at or above this zoom (rail stations always)
const MAX_STOP_ROUTES = 12; // routes to fetch trip updates for, for one stop's arrivals
const MAX_ARRIVALS = 15;

const LABEL_ZOOM = 12; // bus route numbers at or above this zoom (dots below)
const DETAIL_ZOOM = 14; // larger train markers + bike counts at or above this zoom
const LAYERS_STORAGE_KEY = "metromap.layers";
const KINDS_STORAGE_KEY = "metromap.modes"; // the mode filter
const AGENCIES_OPEN_KEY = "metromap.agenciesOpen";
const THEME_STORAGE_KEY = "metromap.theme"; // "light" | "dark", unset follows the system

const MPS_TO_MPH = 2.23694;
