// =========================
// SCHEDULES
// Scheduled (static GTFS) times for every agency, from the server's
// /api/static/{agency}/…. They sit next to the predictions: the trip panel shows
// each stop's scheduled time and works out the delay where the feed only gives a
// predicted time, carries the trip on past the stops the feed predicts, and falls
// back to the timetable when there's no prediction at all. Stop boards list
// scheduled departures that have no prediction yet.
// =========================

const tripSchedules = {}; // "mode:tripId" -> { trip, error, fetchedAt } once loaded
const tripScheduleRequests = {}; // "mode:tripId" -> Promise
const stopSchedules = {}; // "mode:stopId" -> { departures, error, fetchedAt }

async function staticGet(path) {
  const res = await fetch(`${STATIC_API}/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

function loadTripSchedule(mode, tripId) {
  if (!tripId) return;
  const key = `${mode}:${tripId}`;
  if (tripSchedules[key] || tripScheduleRequests[key]) return;
  tripScheduleRequests[key] = staticGet(`${encodeURIComponent(mode)}/trips/${encodeURIComponent(tripId)}`)
    .then((trip) => (tripSchedules[key] = { trip, error: null, fetchedAt: Date.now() }))
    .catch((err) => (tripSchedules[key] = { trip: null, error: err.message, fetchedAt: Date.now() }))
    .finally(() => {
      delete tripScheduleRequests[key];
      refreshPanel();
    });
}

function tripScheduleFor(mode, tripId) {
  return tripId ? tripSchedules[`${mode}:${tripId}`] || null : null;
}

async function loadStopSchedule(stop) {
  const key = `${stop.mode}:${stop.id}`;
  try {
    const json = await staticGet(`${encodeURIComponent(stop.mode)}/stops/${encodeURIComponent(stop.id)}/departures?minutes=${SCHEDULE_MINUTES}`);
    stopSchedules[key] = { departures: json.departures || [], error: null, fetchedAt: Date.now() };
  } catch (err) {
    console.error(err);
    stopSchedules[key] = { departures: [], error: err.message, fetchedAt: Date.now() };
  }
  if (selectedStop && `${selectedStop.mode}:${selectedStop.id}` === key) renderStopPanel();
}

// =========================
// TRIP PANEL
// =========================

// Predicted stops with their scheduled times, the delay worked out where the feed
// has none, a time worked out where the feed only has a delay, and the rest of the
// trip estimated from the last known delay.
function withSchedule(mode, stops, trip, now) {
  if (!trip) return stops.filter((s) => Number.isFinite(s.time));
  const sched = trip.stops;
  // rail timetables name platforms, the map has stations: compare the stops they resolve to
  const sameStop = (x, s) => x.stopId === s.stopId || stopMatches(mode, findStop(mode, s.stopId)?.id, x.stopId);
  const out = [];
  let j = 0;
  let lastDelay = null;
  let lastIndex = -1;
  for (const s of stops) {
    let k = sched.findIndex((x, i) => i >= j && (sameStop(x, s) || (s.stopSequence != null && x.stopSequence === s.stopSequence && !s.stopId)));
    if (k < 0) k = sched.findIndex((x) => sameStop(x, s));
    const scheduled = k >= 0 ? sched[k].time : null;
    const row = { ...s, scheduled };
    if (scheduled != null) {
      if (row.delay == null && Number.isFinite(row.time)) row.delay = row.time - scheduled;
      if (!Number.isFinite(row.time) && row.delay != null) row.time = scheduled + row.delay;
      j = k + 1;
      lastIndex = Math.max(lastIndex, k);
    }
    if (row.delay != null) lastDelay = row.delay;
    if (Number.isFinite(row.time)) out.push(row);
  }
  // The feed may only predict the next few stops: carry on with the timetable.
  if (lastIndex >= 0) {
    for (const x of sched.slice(lastIndex + 1)) {
      if (x.time == null) continue;
      const time = x.time + (lastDelay ?? 0);
      if (time < now - 60) continue;
      out.push({ stopId: x.stopId, stopSequence: x.stopSequence, time, scheduled: x.time, delay: lastDelay, relationship: "SCHEDULED", estimated: true });
    }
  }
  return out;
}

// No prediction: the timetable from where the bus is now.
function scheduledRest(vehicle, trip, now) {
  const seq = vehicle.data.vehicle?.currentStopSequence;
  let from = seq != null ? trip.stops.findIndex((x) => x.stopSequence >= seq) : -1;
  if (from < 0) {
    // nearest scheduled stop to the bus, then the one after it if the bus is past it
    const pos = vehicle.marker.getLatLng();
    let best = -1;
    let bestDist = Infinity;
    trip.stops.forEach((x, i) => {
      const stop = findStop(vehicle.mode, x.stopId);
      const d = stop ? pos.distanceTo([stop.lat, stop.lon]) : Infinity;
      if (d < bestDist) [best, bestDist] = [i, d];
    });
    from = best < 0 ? trip.stops.findIndex((x) => x.time >= now - 60) : best;
  }
  if (from < 0) return [];
  return trip.stops
    .slice(from)
    .filter((x) => x.time != null)
    .map((x) => ({ stopId: x.stopId, stopSequence: x.stopSequence, time: x.time, scheduled: x.time, delay: null, relationship: "SCHEDULED", estimated: true }));
}

const tripInfo = (trip) => (trip ? { headsign: trip.headsign, start: trip.stops[0]?.time } : {});

// What the trip panel shows.
function tripPrediction(vehicle) {
  const now = Date.now() / 1000;
  const tripId = vehicle.data.vehicle?.trip?.tripId != null ? String(vehicle.data.vehicle.trip.tripId) : null;
  const sched = tripScheduleFor(vehicle.mode, tripId);
  const trip = sched?.trip || null;
  const tu = tripUpdates[vehicle.key];
  const tuOk = tu?.stops.length && (!tripId || String(tu.tripId) === tripId);

  if (tuOk) {
    const stops = withSchedule(vehicle.mode, tu.stops, trip, now);
    if (stops.length) return { source: "feed", tu: { ...tu, stops }, stops, all: trip?.stops || null, ...tripInfo(trip) };
  }
  if (trip) {
    const stops = scheduledRest(vehicle, trip, now);
    if (stops.length) return { source: "schedule", stops, all: trip.stops, ...tripInfo(trip) };
  }
  const waiting = !rtTripsLoaded[vehicle.mode] || (tripId && !sched);
  return { source: waiting ? "loading" : "none", stops: [] };
}

// =========================
// STOP BOARDS
// =========================

// Predicted arrivals with their scheduled times, then scheduled departures that
// have no prediction.
function stopBoardRows(stop, now) {
  const live = stopArrivals(stop, now);
  const sched = stopSchedules[`${stop.mode}:${stop.id}`];
  const deps = sched?.departures || [];
  const byTrip = new Map(deps.map((d) => [String(d.tripId), d]));
  const seen = new Set();
  for (const row of live) {
    const tripId = tripUpdates[row.key]?.tripId;
    const d = tripId != null && byTrip.get(String(tripId));
    if (!d) continue;
    seen.add(String(d.tripId));
    row.stop = { ...row.stop, scheduled: d.time };
    if (row.stop.delay == null) row.stop.delay = row.stop.time - d.time;
    if (d.headsign) row.headsign = d.headsign; // the timetable knows where the trip ends
  }
  const rows = [...live];
  for (const d of deps) {
    if (seen.has(String(d.tripId)) || d.time < now - 60) continue;
    const route = routeFor(stop.mode, d.routeId);
    if (!route) continue;
    const key = findVehicleByTrip(stop.mode, String(d.tripId));
    rows.push({
      key,
      vehicleId: key ? vehicles[key].id : null,
      route,
      headsign: d.headsign || routeHeadsign(stop.mode, d.routeId, d.directionId),
      realtime: false,
      stop: { time: d.time, scheduled: d.time, delay: null, relationship: "SCHEDULED" }
    });
  }
  rows.sort((a, b) => a.stop.time - b.stop.time);
  const loading = !rtTripsLoaded[stop.mode] && !sched;
  return { source: loading ? "loading" : "feed", rows: rows.slice(0, MAX_ARRIVALS) };
}
