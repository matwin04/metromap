// server/explore.js
// What the agency pages (/agencies/…) show: an agency's routes, stops, timetables,
// live vehicles, trips and alerts. Joins the static GTFS (gtfs-static.js) with the
// realtime feeds (gtfsrt.js), so each page needs one request. The pages themselves
// are in views/ and public/agencies/.
//
//   agencySummary(agency)             counts, schedule dates and trips per day
//   agencyRoutes(agency)              every route, with today's trips
//   routeTimetable(agency, route)     each direction's stops and trips on a day
//   agencyStops(agency)               stops, platforms folded into their station
//   stopBoard(agency, stop)           next departures, predicted where possible
//   agencyVehicles(agency)            live vehicles with destination, next stop and delay
//   tripDetail(agency, trip)          one trip's stops, scheduled and predicted
//   agencyAlerts(agency)              service alerts
//   tripsWithRoutes(agency)           the trip updates feed, with each trip's route and bus filled in
import { AGENCIES, FeedError, getFeed } from "./gtfsrt.js";
import { findStopIndexes, getStatic, loadedStatic, localDate, serviceDayStart, servicesOn, shiftDate, tidyName } from "./gtfs-static.js";

const DAYS_AHEAD = 14; // days in the summary's trips-per-day list
const BOARD_MINUTES = 120;
const BOARD_ROWS = 60;
const LATE_LOOKBACK = 3600; // a departure this long ago may still be coming, if it's late
const DEPARTED_GRACE = 30;
const MAX_DELAY = 4 * 3600; // further off than this is the wrong day's trip, not a delay

const nowSeconds = () => Math.floor(Date.now() / 1000);
const round = (x) => Math.round(x * 1e6) / 1e6;

function findAgency(id) {
  if (!Object.hasOwn(AGENCIES, id)) throw new FeedError(`Unknown agency "${id}"`, 404);
  return AGENCIES[id];
}

// Trip updates don't always say which route or bus they're for (the route filter
// and the map both need that): fill it in from the vehicle positions, then from the
// schedule when it's already loaded.
export async function tripsWithRoutes(agency) {
  findAgency(agency);
  const [trips, vehicles] = await Promise.all([getFeed(agency, "trips"), getFeed(agency, "vehicles").catch(() => ({ entity: [] }))]);
  const byTrip = new Map();
  for (const e of vehicles.entity || []) if (e.vehicle?.trip?.tripId) byTrip.set(e.vehicle.trip.tripId, e.vehicle);
  const g = loadedStatic(agency);
  for (const e of trips.entity || []) {
    const tu = e.tripUpdate;
    if (!tu?.trip?.tripId) continue;
    const v = byTrip.get(tu.trip.tripId);
    if (!tu.trip.routeId) tu.trip.routeId = v?.trip?.routeId || g?.tripRoute(tu.trip.tripId) || undefined;
    if (tu.trip.directionId == null && v?.trip?.directionId != null) tu.trip.directionId = v.trip.directionId;
    if (!tu.vehicle?.id && v?.vehicle?.id) tu.vehicle = { ...v.vehicle };
  }
  return trips;
}

// =========================
// SCHEDULE LOOKUPS (worked out once per loaded schedule)
// =========================

const derived = new WeakMap();

function extras(g) {
  if (!derived.has(g)) {
    const stationOf = new Map(); // stop index -> station id
    for (const [id, platforms] of g.stations) for (const i of platforms) stationOf.set(i, id);
    const byRoute = new Map(); // route -> trip indexes
    const perService = new Map(); // service -> number of trips
    g.trips.forEach((t, i) => {
      if (g.tripStart[i] < 0) return;
      if (!byRoute.has(t.route)) byRoute.set(t.route, []);
      byRoute.get(t.route).push(i);
      perService.set(t.service, (perService.get(t.service) || 0) + 1);
    });
    derived.set(g, { stationOf, byRoute, perService });
  }
  return derived.get(g);
}

const canon = (g, i) => (g.canonical[i] >= 0 ? g.canonical[i] : i);

// The stop or, for a platform, its station: { id, name, lat, lon }.
function place(g, index) {
  const i = canon(g, index);
  const station = extras(g).stationOf.get(i);
  const s = g.stops[i];
  const name = (station && g.stationNames.get(station)) || s.name;
  return { id: station || s.id, name, lat: round(s.lat), lon: round(s.lon) };
}

function routeOut(g, id) {
  const r = g?.routes[id];
  return r ? { id, short: r.short, desc: r.desc, color: r.color, text: r.text, kind: r.kind, to: r.to } : { id, short: "", desc: "", color: null, text: null, kind: null, to: {} };
}

function routesOut(g, ids) {
  return Object.fromEntries([...new Set(ids)].filter(Boolean).map((id) => [id, routeOut(g, id)]));
}

const headsignOf = (g, trip) => tidyName(trip.headsign) || g.routes[trip.route]?.to?.[trip.dir] || "";

function scheduleDates(g) {
  const added = [...g.exceptions].filter(([, services]) => [...services.values()].includes(true)).map(([date]) => date);
  return {
    start: [...g.calendar.map((c) => c.start), ...added].sort()[0] || null,
    end: [...g.calendar.map((c) => c.end), ...added].sort().at(-1) || null
  };
}

// Yesterday, today and tomorrow: a trip running now can belong to any of them.
function nearbyDays(g, now) {
  const today = localDate(now);
  return [shiftDate(today, -1), today, shiftDate(today, 1)].map((date) => ({ date, base: serviceDayStart(date), services: servicesOn(g, date) }));
}

// =========================
// PREDICTIONS
// =========================

const canceled = (tu) => ["CANCELED", "DELETED"].includes(tu?.trip?.scheduleRelationship);

async function tripUpdates(agencyId) {
  const feed = await getFeed(agencyId, "trips").catch(() => null);
  const byTrip = new Map();
  for (const e of feed?.entity || []) if (e.tripUpdate?.trip?.tripId && !e.isDeleted) byTrip.set(e.tripUpdate.trip.tripId, e.tripUpdate);
  return { ok: Boolean(feed), byTrip };
}

// The service day a live trip runs on: the feed's, else the nearby day whose run is closest to now.
function liveDay(g, t, startDate, days, now) {
  if (/^\d{8}$/.test(startDate || "")) return days.find((d) => d.date === startDate) || { date: startDate, base: serviceDayStart(startDate) };
  const running = days.filter((d) => d.services.has(g.trips[t].service));
  const first = g.tTime[g.tripStart[t]];
  const last = g.tTime[g.tripEnd[t] - 1];
  const off = (d) => Math.max(0, d.base + first - now, now - (d.base + last));
  return (running.length ? running : [days[1]]).reduce((a, b) => (off(b) < off(a) ? b : a));
}

// Each of a trip's scheduled stops with its predicted time. A delay carries on to the stops
// after it until the feed says otherwise, as GTFS-realtime defines it.
function predict(g, t, base, tu) {
  const from = g.tripStart[t];
  const to = g.tripEnd[t];
  const bySeq = new Map();
  const byStop = new Map();
  for (const u of tu?.stopTimeUpdate || []) {
    if (u.stopSequence != null) bySeq.set(u.stopSequence, u);
    if (u.stopId) {
      for (const i of findStopIndexes(g, u.stopId)) {
        if (!byStop.has(i)) byStop.set(i, []);
        byStop.get(i).push(u);
      }
    }
  }
  const rows = [];
  let delay = Number.isFinite(tu?.delay) ? tu.delay : null;
  for (let i = from; i < to; i++) {
    const stop = canon(g, g.tStop[i]);
    const scheduled = g.tTime[i] >= 0 ? base + g.tTime[i] : null;
    let u = bySeq.get(g.tSeq[i]);
    if (u?.stopId && byStop.size && !byStop.get(stop)?.includes(u)) u = null; // numbered differently: go by the stop
    u ||= byStop.get(stop)?.shift();
    const skipped = u?.scheduleRelationship === "SKIPPED";
    let time = null;
    if (u?.scheduleRelationship === "NO_DATA") delay = null;
    else if (u && !skipped) {
      const event = [u.departure, u.arrival].find((e) => e && (e.time || e.delay != null));
      if (event?.time) {
        time = event.time;
        if (scheduled != null) delay = time - scheduled;
      } else if (event) delay = event.delay;
    }
    if (time == null && !skipped && delay != null && scheduled != null) time = scheduled + delay;
    const wrongDay = time != null && scheduled != null && Math.abs(time - scheduled) > MAX_DELAY;
    if (wrongDay) delay = time = null;
    rows.push({ index: i, stop, scheduled, time, delay: time != null && scheduled != null ? time - scheduled : null, skipped });
  }
  return rows;
}

// =========================
// PAGES
// =========================

export async function agencySummary(agencyId, { now = nowSeconds() } = {}) {
  const g = await getStatic(agencyId);
  const { perService, stationOf } = extras(g);
  const today = localDate(now);
  const days = [];
  for (let n = 0; n < DAYS_AHEAD; n++) {
    const date = shiftDate(today, n);
    let trips = 0;
    for (const s of servicesOn(g, date)) trips += perService.get(s) || 0;
    days.push({ date, trips });
  }
  const served = new Set();
  for (let i = 0; i < g.stops.length; i++) if (g.canonical[i] === i) served.add(stationOf.get(i) || i);
  return { today, ...scheduleDates(g), routes: extras(g).byRoute.size, stops: served.size, days };
}

export async function agencyRoutes(agencyId, { now = nowSeconds() } = {}) {
  const g = await getStatic(agencyId);
  const today = localDate(now);
  const services = servicesOn(g, today);
  const routes = Object.keys(g.routes)
    .sort(g.byRoute)
    .map((id) => {
      const trips = (extras(g).byRoute.get(id) || []).filter((t) => services.has(g.trips[t].service));
      let [first, last] = [null, null];
      for (const t of trips) {
        const time = g.tTime[g.tripStart[t]];
        if (time < 0) continue;
        if (first == null || time < first) first = time;
        if (last == null || time > last) last = time;
      }
      return { ...routeOut(g, id), trips: trips.length, first, last };
    });
  return { today, routes };
}

// The stops of a set of trips in one list, for a timetable. Starts from the commonest stop
// pattern and slots other patterns' extra stops in after the stop they follow.
// Returns { stops: [stop index], trips: [{ trip, times }] }.
function timetable(g, trips) {
  const patterns = new Map(); // "stop#visit|…" -> { keys, trips }
  for (const t of trips) {
    const visits = {};
    const keys = [];
    for (let i = g.tripStart[t]; i < g.tripEnd[t]; i++) {
      const stop = canon(g, g.tStop[i]);
      visits[stop] = (visits[stop] || 0) + 1;
      keys.push(`${stop}#${visits[stop]}`);
    }
    const k = keys.join("|");
    if (!patterns.has(k)) patterns.set(k, { keys, trips: [] });
    patterns.get(k).trips.push(t);
  }
  const ranked = [...patterns.values()].sort((a, b) => b.trips.length * b.keys.length - a.trips.length * a.keys.length);
  const order = [];
  for (const { keys } of ranked) {
    const known = new Set(order);
    keys.forEach((key, n) => {
      if (known.has(key)) return;
      const next = keys.slice(n + 1).find((k) => known.has(k));
      const at = n > 0 ? order.indexOf(keys[n - 1]) + 1 : next ? order.indexOf(next) : order.length;
      order.splice(at, 0, key);
      known.add(key);
    });
  }

  const column = new Map(order.map((key, i) => [key, i]));
  const rows = ranked.flatMap(({ keys, trips: own }) =>
    own.map((t) => {
      const times = new Array(order.length).fill(null);
      keys.forEach((key, n) => {
        const time = g.tTime[g.tripStart[t] + n];
        if (time >= 0) times[column.get(key)] = time;
      });
      return { trip: t, times };
    })
  );
  // Trips that start part way along sort by when they'd have left the first stop.
  const offset = new Array(order.length).fill(null);
  for (const { times } of rows) {
    const shared = times.findIndex((x, i) => x != null && offset[i] != null);
    if (shared < 0 && offset.some((x) => x != null)) continue;
    const zero = shared < 0 ? times.find((x) => x != null) : times[shared] - offset[shared];
    times.forEach((x, i) => {
      if (x != null) offset[i] ??= x - zero;
    });
  }
  for (const r of rows) {
    const i = r.times.findIndex((x) => x != null);
    r.sort = i < 0 ? Infinity : r.times[i] - (offset[i] ?? 0);
  }
  rows.sort((a, b) => a.sort - b.sort);
  return { stops: order.map((key) => Number(key.split("#")[0])), rows };
}

export async function routeTimetable(agencyId, routeId, { date = null, now = nowSeconds() } = {}) {
  const g = await getStatic(agencyId);
  if (!Object.hasOwn(g.routes, routeId)) throw new FeedError(`No route "${routeId}"`, 404);
  const today = localDate(now);
  const day = date || today;
  const services = servicesOn(g, day);
  const all = extras(g).byRoute.get(routeId) || [];
  const running = all.filter((t) => services.has(g.trips[t].service));
  const dirs = [...new Set(all.map((t) => g.trips[t].dir))].sort();
  const directions = dirs
    .map((dir) => {
      const own = (list) => list.filter((t) => g.trips[t].dir === dir);
      const today = own(running);
      // no service that day: still show where the route goes
      const { stops, rows } = timetable(g, today.length ? today : own(all));
      const counts = {};
      for (const t of own(all)) counts[headsignOf(g, g.trips[t])] = (counts[headsignOf(g, g.trips[t])] || 0) + 1;
      return {
        dir,
        headsign: Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "",
        stops: stops.map((i) => place(g, i)),
        trips: today.length ? rows.map(({ trip, times }) => ({ id: g.trips[trip].id, headsign: headsignOf(g, g.trips[trip]), times })) : []
      };
    })
    .filter((d) => d.stops.length);
  const line = g.lines.find((l) => l.route === routeId);
  return { date: day, today, dayStart: serviceDayStart(day), ...scheduleDates(g), route: routeOut(g, routeId), directions, paths: line ? line.paths.map((p) => p.points) : [] };
}

export async function agencyStops(agencyId) {
  const g = await getStatic(agencyId);
  const stops = new Map();
  for (let i = 0; i < g.stops.length; i++) {
    if (g.canonical[i] !== i) continue;
    const p = place(g, i);
    const known = stops.get(p.id);
    if (known) for (const r of g.stopRoutes[i]) known.routes.add(r);
    else stops.set(p.id, { ...p, code: g.stops[i].code, routes: new Set(g.stopRoutes[i]) });
  }
  const list = [...stops.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  return {
    routes: routesOut(g, list.flatMap((s) => [...s.routes])),
    // arrays, because LA Metro has 12,000 of them: [id, name, lat, lon, routes, code]
    stops: list.map((s) => [s.id, s.name, s.lat, s.lon, [...s.routes].sort(g.byRoute), s.code && s.code !== s.id ? s.code : ""])
  };
}

export async function stopBoard(agencyId, stopId, { now = nowSeconds(), minutes = BOARD_MINUTES } = {}) {
  const g = await getStatic(agencyId);
  const here = findStopIndexes(g, stopId);
  if (!here.length) throw new FeedError(`No stop "${stopId}"`, 404);
  const { ok, byTrip } = await tripUpdates(agencyId);
  const until = now + minutes * 60;
  const days = nearbyDays(g, now);
  const live = new Map(); // trip index -> { date, rows by stop_times index }
  const scheduledTrips = new Set();
  for (const [id, tu] of byTrip) {
    const t = g.tripIndex.get(id);
    if (t == null || g.tripStart[t] < 0) continue;
    scheduledTrips.add(id);
    let calls = false;
    for (let i = g.tripStart[t]; i < g.tripEnd[t] && !calls; i++) calls = here.includes(canon(g, g.tStop[i]));
    if (!calls) continue;
    const day = liveDay(g, t, tu.trip.startDate, days, now);
    live.set(t, { tu, date: day.date, rows: new Map(predict(g, t, day.base, tu).map((r) => [r.index, r])) });
  }

  const departures = [];
  const add = (row) => {
    const at = row.time ?? row.scheduled;
    if (at >= now - DEPARTED_GRACE && at <= until) departures.push(row);
  };
  for (const { date, base, services } of days) {
    for (const s of here) {
      for (let k = g.stopOffsets[s]; k < g.stopOffsets[s + 1]; k++) {
        const i = g.stopRows[k];
        const t = g.tTrip[i];
        const scheduled = base + g.tTime[i];
        if (g.tTime[i] < 0 || scheduled < now - LATE_LOOKBACK || scheduled > until + LATE_LOOKBACK) continue;
        if (i + 1 >= g.tripEnd[t]) continue; // the last stop: nobody departs
        const trip = g.trips[t];
        const update = live.get(t)?.date === date ? live.get(t) : null;
        if (!update && !services.has(trip.service)) continue;
        const p = update?.rows.get(i);
        const off = canceled(update?.tu) || p?.skipped || false;
        add({ trip: trip.id, route: trip.route, headsign: headsignOf(g, trip), scheduled, time: off ? null : (p?.time ?? null), delay: off ? null : (p?.delay ?? null), canceled: off });
      }
    }
  }
  // Trips only the live feed knows about
  for (const [id, tu] of byTrip) {
    if (scheduledTrips.has(id) || canceled(tu)) continue;
    const updates = tu.stopTimeUpdate || [];
    updates.forEach((u, n) => {
      const time = u.departure?.time || u.arrival?.time;
      if (!time || n === updates.length - 1 || !u.stopId || !findStopIndexes(g, u.stopId).some((i) => here.includes(i))) return;
      const route = tu.trip.routeId || null;
      add({ trip: id, route, headsign: g.routes[route]?.to?.[tu.trip.directionId] || "", scheduled: null, time, delay: null, canceled: false });
    });
  }
  departures.sort((a, b) => (a.time ?? a.scheduled) - (b.time ?? b.scheduled));
  const shown = departures.slice(0, BOARD_ROWS);
  const routes = [...new Set(here.flatMap((i) => g.stopRoutes[i]))].sort(g.byRoute);
  return {
    now,
    live: ok,
    minutes,
    stop: { ...place(g, here[0]), code: g.stops[here[0]].code },
    serving: routes,
    routes: routesOut(g, [...routes, ...shown.map((d) => d.route)]),
    departures: shown
  };
}

export async function agencyVehicles(agencyId, { now = nowSeconds() } = {}) {
  findAgency(agencyId);
  const [feed, updates, g] = await Promise.all([getFeed(agencyId, "vehicles"), tripUpdates(agencyId), getStatic(agencyId).catch(() => null)]);
  const days = g ? nearbyDays(g, now) : [];
  const vehicles = [];
  for (const e of feed.entity || []) {
    const v = e.vehicle;
    if (!v?.position || e.isDeleted) continue;
    const trip = v.trip?.tripId || null;
    const t = trip ? g?.tripIndex.get(trip) : null;
    const scheduled = t != null && g.tripStart[t] >= 0 ? g.trips[t] : null;
    const route = v.trip?.routeId || scheduled?.route || null;
    let next = null;
    let delay = null;
    if (scheduled && updates.byTrip.has(trip)) {
      const tu = updates.byTrip.get(trip);
      const row = predict(g, t, liveDay(g, t, tu.trip.startDate || v.trip.startDate, days, now).base, tu).find((r) => r.time != null && r.time >= now - DEPARTED_GRACE);
      if (row) [next, delay] = [row.stop, row.delay];
    }
    const at = g && v.stopId ? findStopIndexes(g, v.stopId)[0] : null;
    const stop = at ?? next;
    vehicles.push({
      id: v.vehicle?.id || e.id,
      label: v.vehicle?.label || v.vehicle?.id || e.id,
      trip,
      route,
      headsign: scheduled ? headsignOf(g, scheduled) : g?.routes[route]?.to?.[v.trip?.directionId] || "",
      stop: stop != null ? { id: place(g, stop).id, name: place(g, stop).name } : null,
      stopped: v.currentStatus === "STOPPED_AT" && !(v.position.speed > 2), // some feeds say stopped while moving
      delay,
      lat: round(v.position.latitude),
      lon: round(v.position.longitude),
      speed: v.position.speed ?? null,
      time: v.timestamp || feed.header?.timestamp || null
    });
  }
  return { now, routes: routesOut(g, vehicles.map((v) => v.route)), vehicles };
}

// date: the service day to show; without one, the day it's running (or runs nearest to now).
export async function tripDetail(agencyId, tripId, { date = null, now = nowSeconds() } = {}) {
  const g = await getStatic(agencyId);
  const [updates, positions] = await Promise.all([tripUpdates(agencyId), getFeed(agencyId, "vehicles").catch(() => null)]);
  const t = g.tripIndex.get(tripId);
  const known = t != null && g.tripStart[t] >= 0;
  // The live feeds can leave out a suffix of the schedule's trip id (see agencies.js)
  const normal = AGENCIES[agencyId].tripId;
  const liveId = [tripId, normal?.(tripId)].find((id) => id && (updates.byTrip.has(id) || positions?.entity?.some((e) => e.vehicle?.trip?.tripId === id))) || tripId;
  const tu = updates.byTrip.get(liveId);
  const v = positions?.entity?.find((e) => e.vehicle?.trip?.tripId === liveId && e.vehicle.position && !e.isDeleted)?.vehicle;
  if (!known && !tu) throw new FeedError(`No trip "${tripId}"`, 404);

  const vehicle = v
    ? { id: v.vehicle?.id || "", label: v.vehicle?.label || v.vehicle?.id || "", lat: round(v.position.latitude), lon: round(v.position.longitude), speed: v.position.speed ?? null, time: v.timestamp || null }
    : null;
  const common = { now, live: Boolean(tu), canceled: canceled(tu), vehicle };
  if (!known) {
    const route = tu.trip.routeId || null;
    const stops = (tu.stopTimeUpdate || []).map((u) => {
      const i = u.stopId ? findStopIndexes(g, u.stopId)[0] : null;
      const stop = i != null ? place(g, i) : { id: null, name: u.stopId ? `Stop ${u.stopId}` : "Unknown stop", lat: null, lon: null };
      return { ...stop, scheduled: null, time: u.departure?.time || u.arrival?.time || null, delay: null, skipped: u.scheduleRelationship === "SKIPPED" };
    });
    return { ...common, id: tripId, route: routeOut(g, route), headsign: g.routes[route]?.to?.[tu.trip.directionId] || "", date: tu.trip.startDate || localDate(now), stops };
  }
  const trip = g.trips[t];
  const nearest = liveDay(g, t, tu?.trip.startDate || v?.trip?.startDate, nearbyDays(g, now), now);
  const other = date && date !== nearest.date; // another day's run: today's predictions aren't about it
  const day = other ? { date, base: serviceDayStart(date) } : nearest;
  if (other) Object.assign(common, { live: false, canceled: false, vehicle: null });
  const stops = predict(g, t, day.base, other || common.canceled ? null : tu).map(({ stop, scheduled, time, delay, skipped }) => ({ ...place(g, stop), scheduled, time, delay, skipped }));
  return { ...common, id: trip.id, route: routeOut(g, trip.route), headsign: headsignOf(g, trip), date: day.date, stops };
}

function text(t) {
  const list = t?.translation || [];
  return (list.find((x) => /^en/i.test(x.language || "")) || list.find((x) => !x.language) || list[0])?.text?.trim() || "";
}

export async function agencyAlerts(agencyId, { now = nowSeconds() } = {}) {
  const agency = findAgency(agencyId);
  const [feed, g] = await Promise.all([getFeed(agencyId, "alerts"), getStatic(agencyId).catch(() => null)]);
  const alerts = [];
  for (const e of feed.entity || []) {
    const a = e.alert;
    if (!a || e.isDeleted) continue;
    const periods = (a.activePeriod || []).map((p) => ({ start: p.start || null, end: p.end || null })).filter((p) => !p.end || p.end >= now);
    if (a.activePeriod?.length && !periods.length) continue; // over
    const routes = [...new Set((a.informedEntity || []).map((x) => x.routeId || x.trip?.routeId).filter(Boolean))].map((id) => (agency.routeId ? agency.routeId(id) : id));
    const stops = [...new Set((a.informedEntity || []).map((x) => x.stopId).filter(Boolean))].flatMap((id) => {
      const i = g ? findStopIndexes(g, id)[0] : null;
      return i == null ? [] : [{ id: place(g, i).id, name: place(g, i).name }];
    });
    const url = text(a.url);
    alerts.push({
      title: text(a.headerText),
      body: text(a.descriptionText),
      url: /^https?:\/\//i.test(url) ? url : "",
      effect: a.effect || null,
      // the period in force, else the next one
      period: periods.sort((x, y) => (x.start || 0) - (y.start || 0))[0] || null,
      routes,
      stops
    });
  }
  const upcoming = (a) => (a.period?.start || 0) > now;
  alerts.sort((a, b) => upcoming(a) - upcoming(b) || (b.period?.start || 0) - (a.period?.start || 0));
  return { now, routes: routesOut(g, alerts.flatMap((a) => a.routes)), alerts };
}
