// =========================
// SWIFTLY PREDICTIONS
// Realtime arrival predictions for stop boards and the selected vehicle's trip,
// from Swiftly's API (api.goswift.ly), which powers LA Metro's own realtime data.
// Metro's WebSocket trip updates are kept as a fallback when Swiftly has nothing
// or can't be reached.
//
// Swiftly's stop ids don't always match the GTFS ids in data/stops.json, so stops
// are matched by location against Swiftly's own route + stop lists (/info/…/routes).
// =========================

const swRouteList = {}; // mode -> Promise<[route]>
const swRouteInfo = {}; // "mode:routeId" -> Promise<{ directions: [{ id, headsign, stops }], stops }>
const swStopIds = {}; // "mode:stopId" -> Promise<[swiftly stop id]>
const swBoards = {}; // "mode:stopId" -> { rows, fetchedAt, error }
const swTrips = {}; // vehicle key -> { tripId, stops, all, nextIndex, fetchedAt, error }
let swTimer = null;
let swUseProxy = false; // switched on if the browser can't call Swiftly directly (CORS)

// =========================
// HTTP
// =========================

async function swGet(mode, kind, path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
  const rel = `${kind}/${SWIFTLY_AGENCIES[mode]}/${path}${qs ? `?${qs}` : ""}`;

  if (!swUseProxy) {
    try {
      const res = await fetch(`${SWIFTLY_BASE}/${rel}`, { headers: { Authorization: SWIFTLY_API_KEY }, cache: "no-store" });
      if (!res.ok) throw new Error(`Swiftly ${rel}: HTTP ${res.status}`);
      return res.json();
    } catch (err) {
      if (!(err instanceof TypeError)) throw err; // a real HTTP error, not CORS / network
      console.warn("Swiftly blocked in the browser, using the /api/swiftly proxy:", err.message);
      swUseProxy = true;
    }
  }
  const res = await fetch(`${SWIFTLY_PROXY}?path=${encodeURIComponent(rel)}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Swiftly proxy ${rel}: HTTP ${res.status}`);
  return res.json();
}

// =========================
// ROUTES + STOPS (static, cached)
// =========================

function swRoutes(mode) {
  swRouteList[mode] ??= swGet(mode, "info", "routes")
    .then((json) => json.data?.routes || [])
    .catch((err) => {
      delete swRouteList[mode];
      throw err;
    });
  return swRouteList[mode];
}

// Swiftly's route id for a map route code ("801", "720"). For other agencies the
// code is the GTFS route_id, so their short name ("43") is tried too.
async function swRouteId(mode, code) {
  const routes = await swRoutes(mode);
  const names = [String(code), isRtMode(mode) ? routeInfo(mode, code)?.short : null].filter(Boolean);
  for (const c of names) {
    const r = routes.find((x) => [x.id, x.shortName, x.routeShortName].some((v) => v != null && (String(v) === c || String(v).split("-")[0] === c)));
    if (r) return String(r.id ?? r.routeId);
  }
  return String(code);
}

const pointOf = (o) => {
  const lat = Number(o.lat ?? o.loc?.lat ?? o.latitude);
  const lon = Number(o.lon ?? o.lng ?? o.loc?.lon ?? o.loc?.lng ?? o.longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
};

// Every stop-like object (id + name + location) anywhere in a response.
function collectStops(node, out = new Map()) {
  if (Array.isArray(node)) node.forEach((n) => collectStops(n, out));
  else if (node && typeof node === "object") {
    const id = node.stopId ?? node.id;
    const name = node.stopName ?? node.name;
    const pt = pointOf(node);
    if (id != null && name && pt) out.set(String(id), { id: String(id), name, ...pt });
    Object.values(node).forEach((v) => typeof v === "object" && collectStops(v, out));
  }
  return out;
}

function swRoute(mode, code) {
  const cacheKey = `${mode}:${code}`;
  swRouteInfo[cacheKey] ??= (async () => {
    const id = await swRouteId(mode, code);
    const json = await swGet(mode, "info", "routes", { route: id, verbose: true });
    const stops = collectStops(json.data);

    // Ordered stops per direction, where the response has them.
    const directions = [];
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.stops) && (node.id != null || node.directionId != null)) {
        const list = node.stops
          .map((s) => (typeof s === "object" ? stops.get(String(s.stopId ?? s.id)) || collectStops(s).values().next().value : stops.get(String(s))))
          .filter(Boolean);
        if (list.length) directions.push({ id: String(node.directionId ?? node.id), headsign: node.headsign || node.title || node.name || "", stops: list });
      }
      Object.values(node).forEach((v) => typeof v === "object" && walk(v));
    };
    walk(json.data);
    return { id, stops: [...stops.values()], directions };
  })().catch((err) => {
    delete swRouteInfo[cacheKey];
    throw err;
  });
  return swRouteInfo[cacheKey];
}

// Swiftly stop ids for one of our stops: Swiftly stops on its routes within a short
// walk of it (rail stations spread over a few platforms, so they get more room).
function swiftlyStopIdsFor(stop) {
  const cacheKey = `${stop.mode}:${stop.id}`;
  swStopIds[cacheKey] ??= (async () => {
    const radius = stop.mode === "rail" ? 250 : 60;
    const here = L.latLng(stop.lat, stop.lon);
    const routes = stop.routes.slice(0, MAX_STOP_ROUTES);
    const infos = await Promise.allSettled(routes.map((c) => swRoute(stop.mode, c)));
    const ids = [];
    for (const r of infos) {
      if (r.status !== "fulfilled") continue;
      const near = r.value.stops.filter((s) => here.distanceTo([s.lat, s.lon]) <= radius).sort((a, b) => here.distanceTo([a.lat, a.lon]) - here.distanceTo([b.lat, b.lon]));
      // nearest per route + direction is enough; keep all within radius for rail platforms
      for (const s of stop.mode === "rail" ? near : near.slice(0, 2)) if (!ids.includes(s.id)) ids.push(s.id);
    }
    if (ids.length) return ids.slice(0, SWIFTLY_MAX_STOP_QUERIES);
    // No route info: try the GTFS ids as they are.
    if (stop.mode === "rail") return Object.keys(stopIndex.platforms).filter((p) => stopIndex.platforms[p] === stop.id);
    return [stop.id];
  })().catch((err) => {
    delete swStopIds[cacheKey];
    throw err;
  });
  return swStopIds[cacheKey];
}

// =========================
// PREDICTIONS
// =========================

async function swPredictions(mode, swStopId) {
  const json = await swGet(mode, "real-time", "predictions", { stop: swStopId });
  const out = [];
  for (const pd of json.data?.predictionsData || []) {
    for (const dest of pd.destinations || []) {
      for (const p of dest.predictions || []) {
        const time = Number(p.time) || (p.sec != null ? Date.now() / 1000 + Number(p.sec) : null);
        if (!time) continue;
        out.push({
          routeId: pd.routeId,
          routeShortName: pd.routeShortName,
          stopId: String(pd.stopId ?? swStopId),
          stopName: pd.stopName,
          directionId: dest.directionId,
          headsign: dest.headsign,
          time,
          tripId: p.tripId != null ? String(p.tripId) : null,
          vehicleId: p.vehicleId != null ? String(p.vehicleId) : null
        });
      }
    }
  }
  return out;
}

// "Metro A Line - Pomona Station" / "720 - Santa Monica" -> "Pomona Station" / "Santa Monica"
function cleanHeadsign(text, route) {
  const s = String(text || "").trim();
  const i = s.indexOf(" - ");
  if (i > 0) {
    const prefix = s.slice(0, i);
    if (/^Metro\b/i.test(prefix) || prefix === route?.code || prefix === route?.badge) return s.slice(i + 3);
  }
  return s;
}

// =========================
// STOP BOARDS
// =========================

async function fetchStopBoard(stop) {
  const id = `${stop.mode}:${stop.id}`;
  try {
    const ids = await swiftlyStopIdsFor(stop);
    const results = await Promise.allSettled(ids.map((sid) => swPredictions(stop.mode, sid)));
    const ok = results.filter((r) => r.status === "fulfilled");
    if (!ok.length) throw results[0]?.reason || new Error("Swiftly: no stops to query");

    const seen = new Set();
    const rows = [];
    for (const p of ok.flatMap((r) => r.value)) {
      const dedupe = `${p.tripId || p.vehicleId}:${Math.round(p.time / 60)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      const row = predictionRow(stop.mode, p);
      if (row) rows.push(row);
    }
    swBoards[id] = { rows, fetchedAt: Date.now(), error: null };
  } catch (err) {
    console.error(err);
    swBoards[id] = { ...swBoards[id], error: err.message, fetchedAt: Date.now() };
  }
  if (selectedStop && `${selectedStop.mode}:${selectedStop.id}` === id) renderStopPanel();
}

// A Swiftly route as one of an agency's GTFS routes: same id, else same short name.
function swAgencyRoute(mode, p) {
  const routes = stopIndex.routes[mode] || {};
  const id = [p.routeId, p.routeShortName].map((v) => (v == null ? "" : String(v))).find((v) => Object.hasOwn(routes, v));
  const byName = Object.keys(routes).find((k) => p.routeShortName != null && routes[k].short === String(p.routeShortName));
  return agencyRoute(mode, id || byName || p.routeShortName || p.routeId);
}

function predictionRow(mode, p) {
  const route =
    mode === "rail" ? railRoute(p.routeId) || railRoute(p.routeShortName) : mode === "bus" ? busRoute(p.routeShortName || p.routeId) : swAgencyRoute(mode, p);
  if (!route) return null;
  const key = p.vehicleId && vehicles[`${mode}:${p.vehicleId}`] ? `${mode}:${p.vehicleId}` : findVehicleByTrip(mode, p.tripId);
  const tu = key && tripUpdates[key];
  const tuStop = tu?.stops.find((s) => Math.abs(s.time - p.time) < 300);
  return {
    key,
    vehicleId: p.vehicleId || (key ? vehicles[key].id : null),
    route,
    headsign: cleanHeadsign(p.headsign, route) || routeHeadsign(mode, route.code, p.directionId),
    realtime: true,
    stop: { time: p.time, delay: tuStop?.delay ?? null, relationship: "SCHEDULED" }
  };
}

function findVehicleByTrip(mode, tripId) {
  if (!tripId) return null;
  return Object.keys(vehicles).find((k) => vehicles[k].mode === mode && String(vehicles[k].data.vehicle?.trip?.tripId) === tripId) || null;
}

// Rows for the open stop board: Swiftly when it answered, else Metro's WebSocket trip
// updates. GTFS-realtime agencies use Swiftly when they have it and it predicts
// something, else their own trip updates and timetable.
function stopBoardRows(stop, now) {
  const board = swBoards[`${stop.mode}:${stop.id}`];
  if (isRtMode(stop.mode) && !(hasSwiftly(stop.mode) && board?.rows?.length && !board.error)) return rtStopBoard(stop, now);
  if (board?.rows && !board.error) {
    return {
      source: "swiftly",
      rows: board.rows.filter((r) => r.stop.time >= now - 30).sort((a, b) => a.stop.time - b.stop.time).slice(0, MAX_ARRIVALS)
    };
  }
  return { source: board ? "metro" : "loading", rows: stopArrivals(stop, now) };
}

// =========================
// SELECTED VEHICLE'S TRIP
// =========================

// The stop the vehicle is heading to, as an index into its direction's stop list:
// Metro's trip update says which, otherwise the stop after the one it's closest to.
function nextStopIndex(vehicle, all) {
  const tu = tripUpdates[vehicle.key];
  const first = tu?.stops?.find((s) => s.time >= Date.now() / 1000 - 30);
  const firstStop = first && findStop(vehicle.mode, first.stopId);
  const nearest = (pt) => {
    let best = 0;
    let bestDist = Infinity;
    all.forEach((s, i) => {
      const d = pt.distanceTo([s.lat, s.lon]);
      if (d < bestDist) [best, bestDist] = [i, d];
    });
    return [best, bestDist];
  };
  if (firstStop) {
    const [i, d] = nearest(L.latLng(firstStop.lat, firstStop.lon));
    if (d < 300) return i;
  }
  const pos = vehicle.marker.getLatLng();
  const [best] = nearest(pos);
  const next = all[best + 1];
  if (next && L.latLng(all[best].lat, all[best].lon).distanceTo([next.lat, next.lon]) > pos.distanceTo([next.lat, next.lon])) return best + 1;
  return best;
}

async function fetchTripPrediction(key) {
  const vehicle = vehicles[key];
  if (!vehicle) return;
  const tripId = vehicle.data.vehicle?.trip?.tripId != null ? String(vehicle.data.vehicle.trip.tripId) : null;
  const directionId = vehicle.data.vehicle?.trip?.directionId ?? tripUpdates[key]?.directionId;

  try {
    const info = await swRoute(vehicle.mode, vehicle.route.code);
    // The direction this vehicle runs in: by id, else the one whose stops it's nearest.
    let dir = info.directions.find((d) => directionId != null && d.id === String(directionId));
    if (!dir && info.directions.length) {
      const pos = vehicle.marker.getLatLng();
      const dist = (d) => Math.min(...d.stops.map((s) => pos.distanceTo([s.lat, s.lon])));
      dir = [...info.directions].sort((a, b) => dist(a) - dist(b))[0];
    }
    if (!dir) throw new Error(`Swiftly: no stop list for route ${vehicle.route.code}`);

    const all = dir.stops;
    const nextIndex = nextStopIndex(vehicle, all);
    const upcoming = all.slice(nextIndex, nextIndex + SWIFTLY_TRIP_STOPS);
    const results = await Promise.allSettled(upcoming.map((s) => swPredictions(vehicle.mode, s.id)));
    if (!results.some((r) => r.status === "fulfilled")) throw results[0]?.reason || new Error("Swiftly: no predictions");

    const mine = (p) => (p.vehicleId && p.vehicleId === String(vehicle.id)) || (tripId && p.tripId === tripId);
    const stops = [];
    upcoming.forEach((s, i) => {
      const r = results[i];
      const p = r.status === "fulfilled" ? r.value.filter(mine).sort((a, b) => a.time - b.time)[0] : null;
      if (p) stops.push({ stopId: s.id, stopSequence: nextIndex + i, name: s.name, lat: s.lat, lon: s.lon, time: p.time, delay: null, relationship: "SCHEDULED" });
    });
    swTrips[key] = { tripId, stops, all, nextIndex, headsign: dir.headsign, fetchedAt: Date.now(), error: stops.length ? null : "no predictions for this vehicle" };
  } catch (err) {
    console.error(err);
    swTrips[key] = { tripId, error: err.message, fetchedAt: Date.now() };
  }
  if (selectedKey === key) renderTripPanel();
}

// What the trip panel shows: Swiftly's predictions when it has them for this vehicle,
// else Metro's WebSocket trip update.
// Other agencies on Swiftly fall back to their own trip updates and timetable.
function tripPrediction(vehicle) {
  const tripId = vehicle.data.vehicle?.trip?.tripId;
  const sw = swTrips[vehicle.key];
  const swOk = sw && !sw.error && (!tripId || sw.tripId === String(tripId));
  if (isRtMode(vehicle.mode)) {
    if (!(hasSwiftly(vehicle.mode) && swOk)) return rtTripPrediction(vehicle);
    const tu = tripUpdates[vehicle.key];
    const tuOk = tu?.stops.length && (!tripId || String(tu.tripId) === String(tripId));
    return { source: "swiftly", tu: tuOk ? tu : null, stops: sw.stops, all: sw.all, nextIndex: sw.nextIndex, headsign: sw.headsign || undefined };
  }
  const tu = tripUpdates[vehicle.key];
  const tuOk = tu && (!tripId || tu.tripId === tripId) && tu.stops.length;

  if (swOk) return { source: "swiftly", tu: tuOk ? tu : null, stops: sw.stops, all: sw.all, nextIndex: sw.nextIndex };
  if (tuOk) return { source: "metro", tu, stops: tu.stops, all: sw?.all || null };
  return { source: sw || tu ? "none" : "loading", stops: [] };
}

// =========================
// POLLING (only for what's open)
// =========================

function refreshPredictions() {
  const mode = selectedKey ? vehicles[selectedKey]?.mode : selectedStop?.mode;
  if (isRtMode(mode)) {
    // the agency's own trip updates, plus its timetable (the fallback when it's on Swiftly)
    refreshRtTrips(mode);
    if (selectedKey) loadTripSchedule(mode, vehicles[selectedKey]?.data.vehicle?.trip?.tripId);
    else {
      const stop = findStop(mode, selectedStop.id);
      if (stop) loadStopSchedule(stop);
    }
    if (!hasSwiftly(mode)) return;
  }
  if (selectedKey) fetchTripPrediction(selectedKey);
  else if (selectedStop) {
    const stop = findStop(selectedStop.mode, selectedStop.id);
    if (stop) fetchStopBoard(stop);
  }
}

function startPredictions() {
  clearInterval(swTimer);
  for (const mode of RT_MODES) rtTripsLoaded[mode] = false;
  refreshPredictions();
  swTimer = setInterval(refreshPredictions, SWIFTLY_REFRESH_MS);
}

function stopPredictions() {
  clearInterval(swTimer);
  swTimer = null;
}
