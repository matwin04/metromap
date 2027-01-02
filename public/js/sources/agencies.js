// =========================
// AGENCIES
// Every vehicle source on the map is a "mode": one per agency in GTFS_RT_AGENCIES,
// polled from the server's /api/gtfsrt JSON. LA Metro is two of them, "rail" and
// "bus". Vehicles, stops and panels are all keyed by mode.
// =========================

const MODES = Object.keys(GTFS_RT_AGENCIES);
const BUS_MODES = MODES.filter((m) => m !== "rail"); // everything drawn as a bus pin
const isMetro = (mode) => mode === "rail" || mode === "bus";
const OTHER_MODES = MODES.filter((m) => !isMetro(m)); // agencies besides LA Metro

// Kinds of service, for the mode filter. Each route has one (server/gtfs-static.js works it
// out from the GTFS route_type).
const KINDS = {
  subway: { label: "Subway", icon: "mdi-subway-variant" },
  lightrail: { label: "Light rail", icon: "mdi-tram" },
  rail: { label: "Commuter rail", icon: "mdi-train" },
  bus: { label: "Bus", icon: "mdi-bus" },
  bike: { label: "Bike", icon: RIDES.bike.icon },
  scooter: { label: "Scooter", icon: RIDES.scooter.icon }
};

function routeKind(mode, code) {
  if (mode === "rail") return RAIL_ROUTES[code]?.kind || "lightrail";
  return routeInfo(mode, code)?.kind || GTFS_RT_AGENCIES[mode].kind || "bus";
}

// Every kind a feed has (a few agencies run both trains and buses).
function feedKinds(mode) {
  const codes = Object.keys(mode === "rail" ? RAIL_ROUTES : stopIndex.routes[mode]);
  return [...new Set((codes.length ? codes : [""]).map((code) => routeKind(mode, code)))];
}

function routeFor(mode, code) {
  if (mode === "rail") return railRoute(code);
  if (mode === "bus") return busRoute(code);
  return agencyRoute(mode, code);
}

// Pin text: route numbers as they are, long names as initials ("Silver Streak" -> "SS").
function shortBadge(text) {
  const s = String(text).trim();
  if (s.length <= 4) return s;
  const initials = s
    .split(/[\s/-]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return initials.length > 1 ? initials.slice(0, 4) : s.slice(0, 4);
}

// Another agency's route, by GTFS route_id, with its name and colour from
// the agency's stop file.
function agencyRoute(mode, code) {
  if (code == null || code === "") return null;
  const agency = GTFS_RT_AGENCIES[mode];
  const id = String(code);
  const info = routeInfo(mode, id);
  const short = info?.short || agency.shortName?.(id) || id;
  return {
    code: id,
    name: `${agency.routeWord} ${short}`.trim(),
    badge: shortBadge(short),
    color: info?.color || agency.color,
    text: info?.text || null,
    type: agency.name,
    kind: routeKind(mode, id)
  };
}

// =========================
// GTFS-REALTIME POLLING
// =========================

const rtTripsLoaded = {}; // mode -> true once trip updates for the open panel came back (or failed)
const rtFailed = {}; // mode -> true while the vehicle feed is failing

async function rtGet(mode, feed, routes) {
  const qs = routes?.length ? `?routes=${routes.map(encodeURIComponent).join(",")}` : "";
  const res = await fetch(`${GTFS_RT_API}/${encodeURIComponent(mode)}/${feed}${qs}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`${GTFS_RT_AGENCIES[mode].name} ${feed}: HTTP ${res.status}`);
  return res.json();
}

// Polls an agency's vehicle positions until close() is called.
function startRtFeed(mode) {
  let closed = false;
  const poll = async () => {
    try {
      const feed = await rtGet(mode, "vehicles");
      if (closed) return;
      rtFailed[mode] = false;
      for (const e of feed.entity || []) {
        if (e.vehicle && !e.isDeleted) handlePosition(mode, e);
      }
      updateVehicleCounts();
    } catch (err) {
      console.error(err);
      rtFailed[mode] = true;
      if (!closed) updateVehicleCounts();
    }
  };
  poll();
  const timer = setInterval(poll, GTFS_RT_REFRESH_MS);
  return {
    close() {
      closed = true;
      clearInterval(timer);
    }
  };
}

// Trip updates are fetched by refreshPredictions (predictions.js) while a panel is open.
// Routes whose trip updates the open panel needs: the selected vehicle's route,
// or the routes serving the selected stop. null when nothing of this agency is open.
function rtTripRoutes(mode) {
  const v = selectedKey && vehicles[selectedKey];
  if (v?.mode === mode) return [v.route.code];
  if (selectedStop?.mode === mode) return findStop(mode, selectedStop.id)?.routes.slice(0, MAX_STOP_ROUTES) || [];
  return null;
}

async function refreshRtTrips(mode) {
  const routes = rtTripRoutes(mode);
  if (!routes?.length) return;
  try {
    const feed = await rtGet(mode, "trips", routes);
    for (const e of feed.entity || []) {
      if (e.tripUpdate && !e.isDeleted) handleTripUpdate(mode, e.tripUpdate);
    }
  } catch (err) {
    console.error(err);
  }
  rtTripsLoaded[mode] = true;
  refreshPanel();
}
