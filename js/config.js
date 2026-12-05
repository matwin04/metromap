// =========================
// CONFIG
// Shared constants for every layer. Loaded first, before the other scripts.
// =========================

const ICON_BASE = "https://lacmta.github.io/metro-iconography/";

// Rail lines we draw. Anything else (missing or unknown route_code) is skipped.
const RAIL_ROUTES = {
  801: { name: "A Line", badge: "A", color: "#0072BC", icon: ICON_BASE + "Service_ALine.svg" },
  802: { name: "B Line", badge: "B", color: "#EB131B", icon: ICON_BASE + "Service_BLine.svg" },
  803: { name: "C Line", badge: "C", color: "#58A738", icon: ICON_BASE + "Service_CLine.svg" },
  805: { name: "D Line", badge: "D", color: "#A05DA5", icon: ICON_BASE + "Service_DLine.svg" },
  804: { name: "E Line", badge: "E", color: "#FDB913", icon: ICON_BASE + "Service_ELine2.svg" },
  807: { name: "K Line", badge: "K", color: "#E56DB1", icon: ICON_BASE + "Service_KLine.svg" }
};

// Bus service types, used for marker colours and the legend.
const BUS_TYPES = {
  local: { label: "Local", color: "#E16710" },
  rapid: { label: "Rapid", color: "#D11F2E" },
  brt: { label: "G / J Line", color: "#5B6670" }
};

// Bus routes that are branded as lettered lines.
const BUS_LINES = {
  901: { name: "G Line", badge: "G" },
  910: { name: "J Line", badge: "J" },
  950: { name: "J Line", badge: "J" }
};

// LA Metro realtime WebSockets: wss://api.metro.net/ws/{agency}/{endpoint}/{route codes (optional)}
// https://lacmta.github.io/metro-api-v2/docs/websockets
const WS_BASE = "wss://api.metro.net/ws";
const FEEDS = {
  rail: {
    positions: `${WS_BASE}/LACMTA_Rail/vehicle_positions`,
    tripUpdates: `${WS_BASE}/LACMTA_Rail/trip_updates`
  },
  bus: {
    positions: `${WS_BASE}/LACMTA/vehicle_positions`,
    // Bus trip updates are only opened for the selected bus's route (all routes is a lot of data).
    tripUpdates: `${WS_BASE}/LACMTA/trip_updates`
  }
};

// Other bus agencies, from their GTFS-realtime feeds. The Express server (gtfsrt.js)
// downloads and decodes the protobuf and serves it as JSON at
// /api/gtfsrt/{agency}/{vehicles|trips}. Stops, route names and colours, and
// scheduled times come from the agency's static GTFS via /api/static/{agency}/…
// (gtfs-static.js). Each agency gets its own map layer and toggle; the key is used
// everywhere as its "mode", and must match AGENCIES in gtfsrt.js.
// color: used where the GTFS has no route colour. icon: Material Design Icons name.
const GTFS_RT_AGENCIES = {
  foothill: {
    name: "Foothill Transit",
    routeWord: "Line",
    color: "#00843D",
    // Until its stops have loaded: realtime route ids are "20280" for Line 280
    // (operating contract digit + zero-padded line number).
    shortName: (routeId) => routeId.replace(/^[12]0*(?=\d)/, "")
  },
  octa: { name: "OC Bus", routeWord: "Route", color: "#0075BF" },
  pasadena: { name: "Pasadena Transit", routeWord: "Route", color: "#C5003E" },
  ladot: { name: "LADOT DASH & Commuter Express", short: "LADOT", routeWord: "Line", color: "#00A1DE" },
  bigbluebus: { name: "Big Blue Bus", routeWord: "Line", color: "#0067B1" },
  longbeach: { name: "Long Beach Transit", routeWord: "Route", color: "#00A3E0" },
  santaclarita: { name: "Santa Clarita Transit", routeWord: "Route", color: "#00843D" },
  avta: { name: "Antelope Valley Transit", short: "AVTA", routeWord: "Route", color: "#E31837" },
  burbank: { name: "BurbankBus", routeWord: "Route", color: "#4B8B3B" },
  montebello: { name: "Montebello Bus Lines", routeWord: "Line", color: "#00529B" },
  norwalk: { name: "Norwalk Transit", routeWord: "Route", color: "#1B4F9C" },
  commerce: { name: "Commerce Bus", routeWord: "Route", color: "#6D2077" },
  beachcities: { name: "Beach Cities Transit", routeWord: "Line", color: "#0093B2" }
};
const GTFS_RT_API = "/api/gtfsrt";
const STATIC_API = "/api/static";
const GTFS_RT_REFRESH_MS = 15000; // vehicle positions; trip updates refresh with predictions, only while a panel is open
const SCHEDULE_MINUTES = 90; // scheduled departures shown on a stop board

// Metro Bike Share GBFS feed (https://bikeshare.metro.net/about/data)
const GBFS_BASE = "https://gbfs.bcycle.com/bcycle_lametro/";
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
// Agency keys: "lametro" (bus) and "lametro-rail".
const SWIFTLY_BASE = "https://api.goswift.ly";
const SWIFTLY_API_KEY = "a083dc68622b251fd4fa2a63e055c3c9";
const SWIFTLY_AGENCIES = { rail: "lametro-rail", bus: "lametro" };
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

const MPS_TO_MPH = 2.23694;
