// =========================
// TRANSITLAND PREDICTIONS
// Realtime arrival predictions for stop boards and the selected vehicle's trip,
// from Transitland's REST API (https://www.transit.land/documentation/rest-api/).
// Metro's own WebSocket trip updates are kept as a fallback when Transitland has
// nothing or can't be reached.
// =========================

const tlStopBoards = {}; // "mode:stopId" -> { rows, fetchedAt, error }
const tlTripStops = {}; // "mode:tripId" -> Promise<[{ stopId, stopSequence, name, seconds }]> (static, fetched once)
const tlTrips = {}; // vehicle key -> { tripId, stops, all, nextIndex, delay, realtime, fetchedAt }
let tlTimer = null;

// =========================
// HTTP
// =========================

async function tlGet(path, params = {}) {
  const url = new URL(TRANSITLAND_BASE + path);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  url.searchParams.set("apikey", TRANSITLAND_API_KEY);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Transitland ${path}: HTTP ${res.status}`);
  return res.json();
}

const tlKey = (mode, id) => `${TRANSITLAND_FEEDS[mode]}:${id}`;

// =========================
// TIME HELPERS
// GTFS times ("25:10:00") count from noon minus 12h on the service date, in LA time.
// =========================

function gtfsSeconds(hms) {
  const [h, m, s] = String(hms || "").split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 3600 + m * 60 + (s || 0) : null;
}

const laParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});

function laOffsetMs(utcMs) {
  const p = Object.fromEntries(laParts.formatToParts(utcMs).map((x) => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

function laDate(utcMs) {
  const p = Object.fromEntries(laParts.formatToParts(utcMs).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// Unix seconds at which GTFS time 00:00:00 falls on this service date ("YYYY-MM-DD" or "YYYYMMDD").
function serviceDayStart(date) {
  const d = String(date).replace(/-/g, "");
  const noon = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 12);
  return (noon - laOffsetMs(noon)) / 1000 - 12 * 3600;
}

function eventTime(ev) {
  const t = Date.parse(ev?.estimated_utc || ev?.scheduled_utc || "");
  return Number.isFinite(t) ? t / 1000 : null;
}

function eventDelay(ev) {
  if (!ev) return null;
  if (ev.delay != null) return ev.delay;
  if (ev.estimated_delay != null) return ev.estimated_delay;
  const est = Date.parse(ev.estimated_utc || "");
  const sch = Date.parse(ev.scheduled_utc || "");
  return Number.isFinite(est) && Number.isFinite(sch) ? Math.round((est - sch) / 1000) : null;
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
    const json = await tlGet(`/stops/${encodeURIComponent(tlKey(stop.mode, stop.id))}/departures`, {
      next: TRANSITLAND_WINDOW_S,
      limit: MAX_ARRIVALS
    });
    // A rail station's departures are on its platforms (children).
    const deps = [];
    for (const s of json.stops || []) {
      deps.push(...(s.departures || []));
      for (const c of s.children || []) deps.push(...(c.departures || []));
    }
    tlStopBoards[id] = { rows: deps.map((d) => departureRow(stop.mode, d)).filter(Boolean), fetchedAt: Date.now(), error: null };
  } catch (err) {
    console.error(err);
    tlStopBoards[id] = { ...tlStopBoards[id], error: err.message, fetchedAt: Date.now() };
  }
  if (selectedStop && `${selectedStop.mode}:${selectedStop.id}` === id) renderStopPanel();
}

function departureRow(mode, d) {
  const r = d.trip?.route || {};
  const route = mode === "rail" ? railRoute(r.route_id) : busRoute(r.route_id || r.route_short_name);
  if (!route || d.trip?.schedule_relationship === "CANCELED") return null;
  const ev = d.arrival?.scheduled_utc || d.arrival?.estimated_utc ? d.arrival : d.departure;
  const time = eventTime(ev);
  if (time == null) return null;

  const tripId = d.trip?.trip_id;
  const vehicleKey = Object.keys(vehicles).find((k) => vehicles[k].mode === mode && vehicles[k].data.vehicle?.trip?.tripId === tripId);
  const vehicleId = vehicleKey ? vehicles[vehicleKey].id : null;

  return {
    key: vehicleKey || null,
    vehicleId,
    route,
    headsign: cleanHeadsign(d.stop_headsign || d.trip?.trip_headsign, route) || routeHeadsign(mode, route.code, d.trip?.direction_id),
    realtime: !!ev?.estimated_utc,
    stop: { time, delay: ev?.estimated_utc ? eventDelay(ev) : null, relationship: d.schedule_relationship === "SKIPPED" ? "SKIPPED" : "SCHEDULED" }
  };
}

// Rows for the open stop board: Transitland when it answered, else Metro's WebSocket trip updates.
function stopBoardRows(stop, now) {
  const board = tlStopBoards[`${stop.mode}:${stop.id}`];
  if (board?.rows && !board.error) {
    return {
      source: "transitland",
      rows: board.rows.filter((r) => r.stop.time >= now - 30).sort((a, b) => a.stop.time - b.stop.time).slice(0, MAX_ARRIVALS)
    };
  }
  return { source: board ? "metro" : "loading", rows: stopArrivals(stop, now) };
}

// =========================
// SELECTED VEHICLE'S TRIP
// =========================

// The trip's whole stop list with scheduled times (static, so fetched once per trip).
function fetchTripStops(mode, routeId, tripId) {
  const cacheKey = `${mode}:${tripId}`;
  tlTripStops[cacheKey] ??= (async () => {
    const routeKey = encodeURIComponent(tlKey(mode, routeId));
    const found = await tlGet(`/routes/${routeKey}/trips`, { trip_id: tripId });
    const trip = found.trips?.[0];
    if (!trip) throw new Error(`Transitland: trip ${tripId} not found`);
    const full = await tlGet(`/routes/${routeKey}/trips/${trip.id}`);
    return (full.trips?.[0]?.stop_times || [])
      .map((st) => ({
        stopId: String(st.stop?.stop_id),
        stopSequence: st.stop_sequence,
        name: st.stop?.stop_name,
        lat: st.stop?.geometry?.coordinates?.[1],
        lon: st.stop?.geometry?.coordinates?.[0],
        seconds: gtfsSeconds(st.arrival_time || st.departure_time)
      }))
      .sort((a, b) => a.stopSequence - b.stopSequence);
  })().catch((err) => {
    delete tlTripStops[cacheKey]; // retry on the next refresh
    throw err;
  });
  return tlTripStops[cacheKey];
}

// Which stop the vehicle is heading to: Metro's trip update knows, otherwise the
// stop after the one it's closest to (or that one, if it hasn't reached it yet).
function nextStopIndex(vehicle, all) {
  const tu = tripUpdates[vehicle.key];
  const first = tu?.stops?.find((s) => s.time >= Date.now() / 1000 - 30);
  if (first) {
    const i = all.findIndex((s) => s.stopId === String(first.stopId));
    if (i >= 0) return i;
  }
  const pos = vehicle.marker.getLatLng();
  let best = 0;
  let bestDist = Infinity;
  all.forEach((s, i) => {
    if (!Number.isFinite(s.lat)) return;
    const d = pos.distanceTo([s.lat, s.lon]);
    if (d < bestDist) [best, bestDist] = [i, d];
  });
  const next = all[best + 1];
  if (next && Number.isFinite(next.lat) && L.latLng(all[best].lat, all[best].lon).distanceTo([next.lat, next.lon]) > pos.distanceTo([next.lat, next.lon])) {
    return best + 1;
  }
  return best;
}

// Service date for a running trip: the one its start date says, else today or (after midnight) yesterday.
function tripServiceDate(vehicle, all) {
  const startDate = vehicle.data.vehicle?.trip?.startDate;
  if (/^\d{8}$/.test(startDate || "")) return startDate;
  const now = Date.now();
  const firstSec = all[0]?.seconds ?? 0;
  const lastSec = all[all.length - 1]?.seconds ?? 0;
  for (const back of [0, 1]) {
    const date = laDate(now - back * 86400000);
    const base = serviceDayStart(date);
    if (now / 1000 >= base + firstSec - 3600 && now / 1000 <= base + lastSec + 3 * 3600) return date;
  }
  return laDate(now);
}

async function fetchTripPrediction(key) {
  const vehicle = vehicles[key];
  const tripId = vehicle?.data.vehicle?.trip?.tripId;
  if (!vehicle || !tripId) return;
  const routeId = vehicle.data.vehicle.trip.routeId || vehicle.data.route_code || vehicle.route.code;

  try {
    const all = await fetchTripStops(vehicle.mode, routeId, tripId);
    if (!all.length) throw new Error(`Transitland: no stops for trip ${tripId}`);
    let base = serviceDayStart(tripServiceDate(vehicle, all));
    const nextIndex = nextStopIndex(vehicle, all);

    // Realtime: this trip's departure at its next stop carries the current delay.
    let delay = null;
    let nextTime = null;
    const next = all[nextIndex];
    const json = await tlGet(`/stops/${encodeURIComponent(tlKey(vehicle.mode, next.stopId))}/departures`, {
      next: TRANSITLAND_WINDOW_S,
      limit: 50
    });
    const deps = (json.stops || []).flatMap((s) => [...(s.departures || []), ...(s.children || []).flatMap((c) => c.departures || [])]);
    const dep = deps.find((d) => d.trip?.trip_id === tripId);
    if (dep) {
      const ev = dep.arrival?.scheduled_utc ? dep.arrival : dep.departure;
      const sch = Date.parse(ev?.scheduled_utc || "");
      if (Number.isFinite(sch) && next.seconds != null) base = sch / 1000 - next.seconds; // exact service day
      if (ev?.estimated_utc) {
        delay = eventDelay(ev) ?? 0;
        nextTime = eventTime(ev);
      }
    }

    const stops = all.slice(nextIndex).map((s, i) => ({
      stopId: s.stopId,
      stopSequence: s.stopSequence,
      name: s.name,
      time: i === 0 && nextTime != null ? nextTime : base + s.seconds + (delay || 0),
      delay,
      relationship: "SCHEDULED"
    }));
    tlTrips[key] = { tripId, stops, all, nextIndex, realtime: delay != null, fetchedAt: Date.now(), error: null };
  } catch (err) {
    console.error(err);
    tlTrips[key] = { tripId, error: err.message, fetchedAt: Date.now() };
  }
  if (selectedKey === key) renderTripPanel();
}

// What the trip panel shows: Transitland's predictions when it has them, else Metro's
// WebSocket trip update, else Transitland's schedule.
function tripPrediction(vehicle) {
  const tripId = vehicle.data.vehicle?.trip?.tripId;
  const tl = tlTrips[vehicle.key];
  const tlOk = tl && !tl.error && (!tripId || tl.tripId === tripId);
  const tu = tripUpdates[vehicle.key];
  const tuOk = tu && (!tripId || tu.tripId === tripId) && tu.stops.length;

  if (tlOk && tl.realtime) return { source: "transitland", stops: tl.stops, all: tl.all, nextIndex: tl.nextIndex };
  if (tuOk) return { source: "metro", tu, stops: tu.stops, all: tlOk ? tl.all : null, nextIndex: tlOk ? tl.nextIndex : null };
  if (tlOk) return { source: "schedule", stops: tl.stops, all: tl.all, nextIndex: tl.nextIndex };
  return { source: tl || tu ? "none" : "loading", stops: [] };
}

// =========================
// POLLING (only for what's open)
// =========================

function refreshPredictions() {
  if (selectedKey) fetchTripPrediction(selectedKey);
  else if (selectedStop) {
    const stop = findStop(selectedStop.mode, selectedStop.id);
    if (stop) fetchStopBoard(stop);
  }
}

function startPredictions() {
  clearInterval(tlTimer);
  refreshPredictions();
  tlTimer = setInterval(refreshPredictions, TRANSITLAND_REFRESH_MS);
}

function stopPredictions() {
  clearInterval(tlTimer);
  tlTimer = null;
}
