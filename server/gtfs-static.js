// gtfs-static.js
// Each agency's static GTFS (stops, routes, timetables), downloaded on demand and
// kept in memory, so the map can name stops, colour routes and show scheduled
// times next to the realtime predictions. Nothing has to be built or committed:
// the first request for an agency loads it (a few seconds), later ones are instant,
// and the API's responses are cached by the CDN.
//
//   stopsFile(agency)                 stops, routes and stop id aliases for the map
//   linesFile(agency)                 the agency's rail routes with their raw shapes.txt points, to draw on the map
//   tripSchedule(agency, tripId)      a trip's scheduled stop times
//   stopDepartures(agency, stopId)    scheduled departures from a stop around now
import { Unzip, UnzipInflate, unzipSync } from "fflate";
import { FeedError, SCHEDULES } from "./gtfsrt.js";

const TIME_ZONE = "America/Los_Angeles"; // every agency here runs on LA time
const LOAD_TTL_MS = 12 * 3600_000; // reload twice a day to pick up new schedules
const MAX_LOADED = 6; // agencies kept in memory at once (least recently used goes first)
const TIMEOUT_MS = 60_000;
const STREAM_BYTES = 64 << 20; // files bigger than this are read in pieces

const loaded = new Map(); // agency -> { at, promise, done }
const stopsFiles = new Map(); // agency -> { at, body }: small, so kept even after the timetable is dropped
const linesFiles = new Map(); // same, for the rail lines
let loadQueue = Promise.resolve(); // one agency parses at a time, to keep memory down

// =========================
// DOWNLOAD + PARSE
// =========================

// Downloads a GTFS zip. files: { name: read(onChunk) } for the wanted tables that are
// in it, for eachRow; names: every file in the zip.
export async function fetchZip(url, tables, timeout = TIMEOUT_MS) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const zip = new Uint8Array(await res.arrayBuffer());
  const files = {};
  const names = [];
  const big = [];
  const small = unzipSync(zip, {
    filter: (f) => {
      names.push(f.name);
      if (!tables.some((t) => f.name === `${t}.txt` || f.name.endsWith(`/${t}.txt`))) return false;
      // shapes are only read for agencies with trains, so don't unzip them up front
      if (f.originalSize <= STREAM_BYTES && !f.name.endsWith("shapes.txt")) return true;
      big.push(f.name);
      return false;
    }
  });
  for (const name in small) files[name] = (onChunk) => onChunk(small[name]);
  for (const name of big) files[name] = (onChunk) => streamFile(zip, name, onChunk);
  return { files, names, bytes: zip.length };
}

const TIMETABLE_FILES = ["routes", "trips", "stops", "stop_times", "calendar", "calendar_dates", "shapes"];

async function downloadZip(urls) {
  let lastErr;
  for (const url of urls) {
    try {
      return (await fetchZip(url, TIMETABLE_FILES)).files;
    } catch (err) {
      lastErr = new Error(`${url}: ${err.message}`);
    }
  }
  throw new FeedError(`Schedule download failed (${lastErr?.message})`, 502);
}

// Unzips one file piece by piece, so LA Metro bus's 300 MB stop_times.txt is never
// in memory whole.
function streamFile(zip, name, onChunk) {
  const unzip = new Unzip((file) => {
    if (file.name !== name) return;
    file.ondata = (err, chunk) => {
      if (err) throw err;
      if (chunk.length) onChunk(chunk);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  const step = 1 << 16;
  for (let i = 0; i < zip.length; i += step) unzip.push(zip.subarray(i, i + step), i + step >= zip.length);
}

// Calls fn(row) for each CSV row, row being { column: value }-like via get(name).
export function eachRow(files, name, fn) {
  const key = Object.keys(files).find((k) => k === name || k.endsWith(`/${name}`));
  if (!key) return;
  const read = files[key];
  delete files[key]; // free the bytes as we go
  const utf8 = new TextDecoder(); // drops a leading BOM
  let header = null;
  let cells;
  const col = {};
  const get = (name) => {
    const i = col[name];
    return i == null ? "" : (cells[i] ?? "").trim();
  };
  const onLine = (line) => {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) return;
    cells = line.includes('"') ? splitQuoted(line) : line.split(",");
    if (!header) {
      header = cells.map((c) => c.trim());
      header.forEach((h, i) => (col[h] = i));
      return;
    }
    fn(get);
  };

  let rest = ""; // a line cut off at the end of a chunk
  read((chunk) => {
    const text = rest + utf8.decode(chunk, { stream: true });
    let pos = 0;
    for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", pos)) {
      onLine(text.slice(pos, end));
      pos = end + 1;
    }
    rest = text.slice(pos);
  });
  onLine(rest + utf8.decode());
}

function splitQuoted(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

// "25:10:00" -> seconds after the service day starts
function seconds(hms) {
  const [h, m, s] = hms.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 3600 + m * 60 + (s || 0) : NaN;
}

const colour = (v) => (/^[0-9A-Fa-f]{6}$/.test(v.replace(/^#/, "")) ? `#${v.replace(/^#/, "").toUpperCase()}` : null);

function metres(a, b) {
  const lat = ((a[0] + b[0]) / 2) * (Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos(lat));
}

// What runs on a route, from GTFS route_type (and its extended types): the map's mode filter.
export function routeKind(type) {
  if (type === "") return "bus";
  const t = Number(type);
  if (t === 1 || (t >= 400 && t < 500)) return "subway";
  if (t === 0 || t === 5 || (t >= 900 && t < 1000)) return "lightrail";
  if (t === 2 || t === 12 || (t >= 100 && t < 200)) return "rail";
  return "bus";
}

// The route a shape belongs to when the trips don't say: the one with the largest share
// of its stations within 500 m of the shape, at least half. Only picks; never changes the shape.
function shapeRoute(points, stations) {
  let best = null;
  let most = 0;
  for (const [route, list] of Object.entries(stations)) {
    const near = list.filter((s) => points.some((p, i) => metresToSegment(s, p, points[i + 1] || p) <= 500)).length;
    const share = list.length ? near / list.length : 0;
    if (share >= 0.5 && share > most) [best, most] = [route, share];
  }
  return best;
}

function metresToSegment(p, a, b) {
  const k = Math.cos(p[0] * (Math.PI / 180));
  const [ax, ay, bx, by] = [(a[1] - p[1]) * k, a[0] - p[0], (b[1] - p[1]) * k, b[0] - p[0]];
  const [dx, dy] = [bx - ax, by - ay];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy) * 111320;
}

// ALL CAPS names ("HASTER-ORANGEWOOD") read better in title case.
export function tidyName(s) {
  if (!s || s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s\-/&(])([a-z])/g, (m, p, c) => p + c.toUpperCase())
    .replace(/ (And|Via|To|Of|At) /g, (w) => w.toLowerCase());
}

// The days each service runs.
export function readCalendar(files) {
  const calendar = [];
  eachRow(files, "calendar.txt", (get) => {
    calendar.push({
      id: get("service_id"),
      days: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => get(d) === "1"),
      start: get("start_date"),
      end: get("end_date")
    });
  });
  const exceptions = new Map(); // date -> Map(service -> add?)
  eachRow(files, "calendar_dates.txt", (get) => {
    const date = get("date");
    if (!exceptions.has(date)) exceptions.set(date, new Map());
    exceptions.get(date).set(get("service_id"), get("exception_type") === "1");
  });
  return { calendar, exceptions };
}

function parse(agencyId, files) {
  const agency = SCHEDULES[agencyId];
  const normTrip = agency.tripId || ((id) => id);
  const normRoute = agency.routeId || ((id) => id);

  // routes
  const routes = {};
  eachRow(files, "routes.txt", (get) => {
    routes[normRoute(get("route_id"))] = {
      short: get("route_short_name"),
      desc: tidyName(get("route_long_name") || get("route_desc")),
      color: colour(get("route_color")),
      text: colour(get("route_text_color")),
      kind: routeKind(get("route_type")),
      to: {}
    };
  });

  // trips
  const tripIndex = new Map(); // trip id (as given and normalized) -> index
  const trips = []; // { id, route, service, headsign, dir }
  const routeShapes = {}; // rail route -> Set of shape ids
  eachRow(files, "trips.txt", (get) => {
    const t = { id: get("trip_id"), route: normRoute(get("route_id")), service: get("service_id"), headsign: get("trip_headsign"), dir: get("direction_id") };
    if (routes[t.route] && routes[t.route].kind !== "bus") {
      routeShapes[t.route] ??= new Set();
      if (get("shape_id")) routeShapes[t.route].add(get("shape_id"));
    }
    tripIndex.set(t.id, trips.length);
    tripIndex.set(normTrip(t.id), trips.length);
    trips.push(t);
  });

  // stops (stations and entrances aren't served by trips; platforms and stops are)
  const stopIndex = new Map(); // stop id -> index
  const stops = []; // { id, code, name, lat, lon }
  const stations = new Map(); // station id -> [index of each platform]
  const stationNames = new Map(); // station id -> name
  eachRow(files, "stops.txt", (get) => {
    const type = get("location_type");
    if (type === "1") stationNames.set(get("stop_id"), tidyName(get("stop_name")));
    if (type && type !== "0") return;
    stopIndex.set(get("stop_id"), stops.length);
    const parent = get("parent_station");
    if (parent) stations.set(parent, [...(stations.get(parent) || []), stops.length]);
    stops.push({ id: get("stop_id"), code: get("stop_code"), name: tidyName(get("stop_name")), lat: Number(get("stop_lat")), lon: Number(get("stop_lon")) });
  });

  // stop_times, packed into typed arrays
  let n = 0;
  let cap = 1 << 16;
  let stTrip = new Int32Array(cap);
  let stStop = new Int32Array(cap);
  let stSeq = new Int32Array(cap);
  let stTime = new Int32Array(cap);
  const grow = () => {
    cap *= 2;
    for (const [name, arr] of [["stTrip", stTrip], ["stStop", stStop], ["stSeq", stSeq], ["stTime", stTime]]) {
      const next = new Int32Array(cap);
      next.set(arr);
      if (name === "stTrip") stTrip = next;
      else if (name === "stStop") stStop = next;
      else if (name === "stSeq") stSeq = next;
      else stTime = next;
    }
  };
  // One copy of each name: a string cut out of a chunk of the file would keep the
  // whole chunk in memory.
  const names = new Map();
  const shared = (name) => {
    if (!names.has(name)) {
      const copy = Buffer.from(name).toString();
      names.set(copy, copy);
    }
    return names.get(name);
  };
  eachRow(files, "stop_times.txt", (get) => {
    const trip = tripIndex.get(get("trip_id"));
    const stop = stopIndex.get(get("stop_id"));
    if (trip == null || stop == null) return;
    // LA Metro leaves trip_headsign empty and puts the destination here
    if (!trips[trip].headsign) trips[trip].headsign = shared(get("destination_code") || get("stop_headsign"));
    const time = seconds(get("departure_time") || get("arrival_time"));
    if (n === cap) grow();
    stTrip[n] = trip;
    stStop[n] = stop;
    stSeq[n] = Number(get("stop_sequence")) || 0;
    stTime[n] = Number.isFinite(time) ? time : -1;
    n++;
  });

  // where each route + direction usually ends up
  const headsigns = {}; // "route|dir" -> { headsign: count }
  for (const t of trips) {
    if (!t.headsign) continue;
    const k = `${t.route}|${t.dir}`;
    (headsigns[k] ??= {})[t.headsign] = (headsigns[k][t.headsign] || 0) + 1;
  }
  for (const [k, counts] of Object.entries(headsigns)) {
    const [route, dir] = k.split("|");
    if (routes[route] && dir !== "") routes[route].to[dir] = tidyName(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]);
  }

  // order by trip, then sequence
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => stTrip[a] - stTrip[b] || stSeq[a] - stSeq[b]);
  const tTrip = new Int32Array(n);
  const tStop = new Int32Array(n);
  const tSeq = new Int32Array(n);
  const tTime = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const j = order[i];
    tTrip[i] = stTrip[j];
    tStop[i] = stStop[j];
    tSeq[i] = stSeq[j];
    tTime[i] = stTime[j];
  }
  // fill untimed stops by interpolating between timed ones on the same trip
  for (let i = 0; i < n; i++) {
    if (tTime[i] >= 0) continue;
    let a = i - 1;
    let b = i + 1;
    while (b < n && tTrip[b] === tTrip[i] && tTime[b] < 0) b++;
    if (a >= 0 && tTrip[a] === tTrip[i] && b < n && tTrip[b] === tTrip[i]) {
      for (let k = i; k < b; k++) tTime[k] = Math.round(tTime[a] + ((tTime[b] - tTime[a]) * (k - a)) / (b - a));
    }
    i = b - 1;
  }
  const tripStart = new Int32Array(trips.length).fill(-1);
  const tripEnd = new Int32Array(trips.length).fill(-1);
  for (let i = 0; i < n; i++) {
    if (tripStart[tTrip[i]] < 0) tripStart[tTrip[i]] = i;
    tripEnd[tTrip[i]] = i + 1;
  }

  // routes per stop
  const stopRoutes = stops.map(() => new Set());
  for (let i = 0; i < n; i++) stopRoutes[tStop[i]].add(trips[tTrip[i]].route);

  // map stops: stops nobody serves are dropped; twins (same stop_code within
  // 30 m, e.g. Foothill's "3719-a1"/"3719-a2") are folded into one
  const canonical = new Int32Array(stops.length).fill(-1);
  const aliases = {};
  const byCode = new Map();
  for (let i = 0; i < stops.length; i++) {
    if (!stopRoutes[i].size) continue;
    const s = stops[i];
    const twins = s.code ? byCode.get(s.code) || [] : [];
    const twin = twins.find((j) => metres([s.lat, s.lon], [stops[j].lat, stops[j].lon]) <= 30);
    if (twin != null) {
      canonical[i] = twin;
      stopRoutes[i].forEach((r) => stopRoutes[twin].add(r));
      aliases[s.id] = stops[twin].id;
      continue;
    }
    canonical[i] = i;
    if (s.code) {
      twins.push(i);
      byCode.set(s.code, twins);
      if (s.code !== s.id && !stopIndex.has(s.code)) aliases[s.code] ??= s.id;
    }
  }

  // departures per map stop (CSR: stopOffsets[s]..stopOffsets[s+1] into stopRows)
  const stopOffsets = new Int32Array(stops.length + 1);
  for (let i = 0; i < n; i++) if (canonical[tStop[i]] >= 0) stopOffsets[canonical[tStop[i]] + 1]++;
  for (let i = 0; i < stops.length; i++) stopOffsets[i + 1] += stopOffsets[i];
  const fill = stopOffsets.slice(0, stops.length);
  const stopRows = new Int32Array(stopOffsets[stops.length]);
  for (let i = 0; i < n; i++) {
    const c = canonical[tStop[i]];
    if (c >= 0) stopRows[fill[c]++] = i;
  }

  const { calendar, exceptions } = readCalendar(files);

  const routeKey = (id) => {
    const s = routes[id]?.short || id;
    return [/^\d+$/.test(s) ? 0 : 1, /^\d+$/.test(s) ? Number(s) : 0, s];
  };
  const byRoute = (a, b) => {
    const [x, y] = [routeKey(a), routeKey(b)];
    return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2]));
  };

  // rail lines to draw
  const railIds = Object.keys(routeShapes).sort(byRoute);
  const shapes = new Map();
  if (railIds.length) {
    const points = new Map(); // shape id -> [[sequence, lat, lon], …]
    eachRow(files, "shapes.txt", (get) => {
      const id = get("shape_id");
      if (!points.has(id)) points.set(id, []);
      points.get(id).push([Number(get("shape_pt_sequence")), Number(get("shape_pt_lat")), Number(get("shape_pt_lon"))]);
    });
    for (const [id, pts] of points) shapes.set(id, pts.sort((a, b) => a[0] - b[0]).map(([, lat, lon]) => [lat, lon]));
  }
  // Each route gets every shape its trips name, points exactly as the file has them.
  // When no trip names one (Metrolink), stations say which line a shape belongs to.
  if (railIds.length && railIds.every((id) => !routeShapes[id].size)) {
    const stations = Object.fromEntries(railIds.map((id) => [id, stops.filter((_, i) => stopRoutes[i].has(id)).map((s) => [s.lat, s.lon])]));
    for (const [shape, points] of shapes) {
      const route = shapeRoute(points, stations);
      if (route) routeShapes[route].add(shape);
    }
  }
  const lines = railIds.map((id) => ({
    route: id,
    name: routes[id].short || routes[id].desc || id,
    color: routes[id].color,
    kind: routes[id].kind,
    shapes: [...routeShapes[id]].filter((s) => shapes.has(s)).map((s) => ({ id: s, points: shapes.get(s) }))
  }));

  return {
    agencyId,
    lines,
    routes,
    trips,
    tripIndex,
    stops,
    stopIndex,
    stations,
    stationNames,
    canonical,
    aliases,
    stopRoutes: stopRoutes.map((s) => [...s].sort(byRoute)),
    tTrip,
    tStop,
    tSeq,
    tTime,
    tripStart,
    tripEnd,
    stopOffsets,
    stopRows,
    calendar,
    exceptions,
    byRoute
  };
}

// =========================
// LOADING (cached)
// =========================

export function clearStaticCache() {
  loaded.clear();
  stopsFiles.clear();
  linesFiles.clear();
}

// An agency's schedule only if it's already in memory (never starts a download),
// with a trip -> route lookup.
export function loadedStatic(agencyId) {
  const g = loaded.get(agencyId)?.done;
  if (!g) return null;
  return { tripRoute: (tripId) => g.trips[g.tripIndex.get(String(tripId))]?.route || null };
}

export async function getStatic(agencyId) {
  const agency = Object.hasOwn(SCHEDULES, agencyId) ? SCHEDULES[agencyId] : null;
  if (!agency?.static?.length) throw new FeedError(`No schedule for "${agencyId}"`, 404);
  const hit = loaded.get(agencyId);
  if (hit && Date.now() - hit.at < LOAD_TTL_MS) {
    loaded.delete(agencyId); // most recently used goes last
    loaded.set(agencyId, hit);
    return hit.promise;
  }
  const entry = { at: Date.now(), promise: null, done: null };
  const promise = loadQueue.then(() => downloadZip(agency.static)).then((files) => (entry.done = parse(agencyId, files)));
  loadQueue = promise.catch(() => {});
  entry.promise = promise;
  loaded.set(agencyId, entry);
  promise.catch(() => loaded.delete(agencyId));
  while (loaded.size > MAX_LOADED) loaded.delete(loaded.keys().next().value);
  return promise;
}

// =========================
// DATES (service days in LA time)
// =========================

function zoneOffsetMs(unixMs) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(unixMs))
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(unixMs / 1000) * 1000;
}

// Unix seconds when the service day YYYYMMDD starts ("noon minus 12 hours").
export function serviceDayStart(date) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  const noonUtc = Date.UTC(y, m - 1, d, 12);
  return Math.round((noonUtc - zoneOffsetMs(noonUtc)) / 1000) - 12 * 3600;
}

export function localDate(unixSeconds) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(unixSeconds * 1000))
      .map((x) => [x.type, x.value])
  );
  return `${p.year}${p.month}${p.day}`;
}

export const shiftDate = (date, days) => localDate(serviceDayStart(date) + 12 * 3600 + days * 86400);

export function servicesOn(g, date) {
  const weekday = new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay();
  const on = new Set(g.calendar.filter((c) => c.days[weekday] && c.start <= date && date <= c.end).map((c) => c.id));
  for (const [service, add] of g.exceptions.get(date) || []) add ? on.add(service) : on.delete(service);
  return on;
}

// =========================
// QUERIES
// =========================

const routeOut = (g, id) => g.routes[id] || null;

export async function stopsFile(agencyId) {
  const hit = stopsFiles.get(agencyId);
  if (hit && Date.now() - hit.at < LOAD_TTL_MS) return hit.body;
  const g = await getStatic(agencyId);
  const stops = [];
  for (let i = 0; i < g.stops.length; i++) {
    if (g.canonical[i] !== i) continue;
    const s = g.stops[i];
    stops.push([s.id, s.name, Math.round(s.lat * 1e6) / 1e6, Math.round(s.lon * 1e6) / 1e6, g.stopRoutes[i]]);
  }
  const routes = {};
  for (const id of Object.keys(g.routes).sort(g.byRoute)) routes[id] = g.routes[id];
  const body = { generated: new Date().toISOString().slice(0, 10), routes, stops, aliases: g.aliases };
  stopsFiles.set(agencyId, { at: Date.now(), body });
  return body;
}

export async function linesFile(agencyId) {
  const hit = linesFiles.get(agencyId);
  if (hit && Date.now() - hit.at < LOAD_TTL_MS) return hit.body;
  const g = await getStatic(agencyId);
  const body = { lines: g.lines };
  linesFiles.set(agencyId, { at: Date.now(), body });
  return body;
}

// The stops a map stop stands for: itself, or every platform of a station.
export function findStopIndexes(g, stopId) {
  const id = String(stopId);
  if (g.stations.has(id)) return [...new Set(g.stations.get(id).map((i) => (g.canonical[i] >= 0 ? g.canonical[i] : i)))];
  let i = g.stopIndex.get(id);
  if (i == null && g.aliases[id] != null) i = g.stopIndex.get(g.aliases[id]);
  return i == null ? [] : [g.canonical[i] >= 0 ? g.canonical[i] : i];
}

// The service day a trip runs on: the one given, else the one (yesterday or today)
// whose run of this trip is closest to now.
function pickServiceDate(g, trip, firstTime, now, date) {
  if (date) return date;
  const today = localDate(now);
  const candidates = [shiftDate(today, -1), today, shiftDate(today, 1)];
  const running = candidates.filter((d) => servicesOn(g, d).has(trip.service));
  const pool = running.length ? running : [today];
  return pool.sort((a, b) => Math.abs(serviceDayStart(a) + firstTime - now) - Math.abs(serviceDayStart(b) + firstTime - now))[0];
}

export async function tripSchedule(agencyId, tripId, { date = null, now = Math.floor(Date.now() / 1000) } = {}) {
  const g = await getStatic(agencyId);
  const t = g.tripIndex.get(String(tripId));
  if (t == null || g.tripStart[t] < 0) throw new FeedError(`No scheduled trip "${tripId}"`, 404);
  const trip = g.trips[t];
  const from = g.tripStart[t];
  const to = g.tripEnd[t];
  const serviceDate = pickServiceDate(g, trip, g.tTime[from], now, date);
  const base = serviceDayStart(serviceDate);
  const stops = [];
  for (let i = from; i < to; i++) {
    const s = g.stops[g.canonical[g.tStop[i]] >= 0 ? g.canonical[g.tStop[i]] : g.tStop[i]];
    stops.push({ stopId: s.id, stopSequence: g.tSeq[i], time: g.tTime[i] >= 0 ? base + g.tTime[i] : null });
  }
  return {
    tripId: trip.id,
    routeId: trip.route,
    directionId: trip.dir === "" ? null : Number(trip.dir),
    headsign: tidyName(trip.headsign) || routeOut(g, trip.route)?.to?.[trip.dir] || "",
    serviceDate,
    stops
  };
}

// Scheduled departures from a stop between `from` and `from + minutes`.
export async function stopDepartures(agencyId, stopId, { from = Math.floor(Date.now() / 1000), minutes = 90, limit = 40 } = {}) {
  const g = await getStatic(agencyId);
  const at = findStopIndexes(g, stopId);
  if (!at.length) throw new FeedError(`No stop "${stopId}"`, 404);
  const until = from + minutes * 60;
  const today = localDate(from);
  const rows = [];
  for (const date of [shiftDate(today, -1), today, shiftDate(today, 1)]) {
    const base = serviceDayStart(date);
    if (base > until || base + 48 * 3600 < from) continue;
    const services = servicesOn(g, date);
    for (const i of at.flatMap((s) => [...g.stopRows.subarray(g.stopOffsets[s], g.stopOffsets[s + 1])])) {
      const time = base + g.tTime[i];
      if (g.tTime[i] < 0 || time < from || time > until) continue;
      if (i + 1 >= g.tTrip.length || g.tTrip[i + 1] !== g.tTrip[i]) continue; // last stop: arrivals only, nobody departs
      const trip = g.trips[g.tTrip[i]];
      if (!services.has(trip.service)) continue;
      rows.push({
        tripId: trip.id,
        routeId: trip.route,
        directionId: trip.dir === "" ? null : Number(trip.dir),
        headsign: tidyName(trip.headsign) || routeOut(g, trip.route)?.to?.[trip.dir] || "",
        stopSequence: g.tSeq[i],
        time
      });
    }
  }
  return { stopId: g.stations.has(String(stopId)) ? String(stopId) : g.stops[at[0]].id, departures: rows.sort((a, b) => a.time - b.time).slice(0, limit) };
}
