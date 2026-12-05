// =========================
// STOPS
// Metro rail stations and bus stops from data/stops.json (built from Metro's static
// GTFS by scripts/build_stops.py), and each GTFS-realtime agency's stops from the
// server's /api/static/{agency}/stops. Used for stop names in the side panel, the Stops map
// layer, and stop arrival boards.
// =========================

const stopIndex = {
  loaded: false, // Metro's file
  agencyLoaded: {}, // mode -> true once the agency's stops are in
  rail: {}, // station_id -> stop
  platforms: {}, // realtime platform stop_id -> station_id
  bus: {}, // stop_id -> stop
  aliases: {}, // mode -> { other stop id -> stop_id } for GTFS-realtime agencies
  routes: { rail: {}, bus: {} } // mode -> route code -> { desc, to: { direction_id: headsign }, short?, color?, text? }
};
for (const mode of RT_MODES) {
  stopIndex[mode] = {};
  stopIndex.aliases[mode] = {};
  stopIndex.routes[mode] = {};
}

// One canvas for every stop dot: thousands of DOM markers would be slow.
const stopRenderer = L.canvas({ padding: 0.25 });
const tripStopLayer = L.layerGroup(); // the selected vehicle's upcoming stops, shown even with Stops off
let selectedStop = null; // { mode, id }
let stopsOn = false;
let stopsRequest = null;

// =========================
// DATA
// =========================

const toStop = (mode) => ([id, name, lat, lon, routes]) => ({ mode, id: String(id), name, lat, lon, routes: routes.map(String), marker: null });

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

function stopsLoaded() {
  if (stopsOn) renderStops();
  updateStopCount();
  refreshPanel(); // swap stop ids for names in whatever is open
}

// Metro's stops, then each agency's file on its own, so one missing file doesn't
// hold up the rest.
function loadStops() {
  stopsRequest ??= Promise.allSettled([
    fetchJson(STOPS_URL).then((data) => {
      for (const s of data.rail.stations.map(toStop("rail"))) stopIndex.rail[s.id] = s;
      for (const s of data.bus.stops.map(toStop("bus"))) stopIndex.bus[s.id] = s;
      stopIndex.platforms = data.rail.platforms;
      Object.assign(stopIndex.routes, data.routes);
      stopIndex.loaded = true;
      stopsLoaded();
    }),
    ...RT_MODES.map((mode) =>
      fetchJson(`${STATIC_API}/${encodeURIComponent(mode)}/stops`).then((data) => {
        for (const s of data.stops.map(toStop(mode))) stopIndex[mode][s.id] = s;
        stopIndex.aliases[mode] = data.aliases || {};
        stopIndex.routes[mode] = data.routes || {};
        stopIndex.agencyLoaded[mode] = true;
        restyleRoutes(mode);
        stopsLoaded();
      })
    )
  ]).then((results) => {
    results.filter((r) => r.status === "rejected").forEach((r) => console.error("Stop list failed to load:", r.reason));
    if (!stopIndex.loaded) {
      stopsRequest = null; // try again next time
      setLayerCount("stops", "Unavailable");
    }
  });
  return stopsRequest;
}

// Look up a stop by the id a realtime feed uses. Rail feeds use platform ids, which
// resolve to their station.
function findStop(mode, stopId) {
  const id = String(stopId ?? "");
  if (mode === "rail") return stopIndex.rail[stopIndex.platforms[id] || id] || null;
  if (isRtMode(mode)) return stopIndex[mode][id] || stopIndex[mode][stopIndex.aliases[mode][id]] || null;
  return stopIndex.bus[id] || null;
}

function stopName(mode, stopId) {
  return findStop(mode, stopId)?.name || `Stop ${stopId}`;
}

function routeInfo(mode, code) {
  return stopIndex.routes[mode]?.[String(code)] || null;
}

function routeHeadsign(mode, code, directionId) {
  if (directionId == null || directionId === "") return "";
  return routeInfo(mode, code)?.to?.[String(directionId)] || "";
}

// Does a realtime stop id belong to this map stop?
function stopMatches(stop, stopId) {
  const id = String(stopId);
  if (stop.mode === "rail") return (stopIndex.platforms[id] || id) === stop.id;
  if (isRtMode(stop.mode)) return id === stop.id || stopIndex.aliases[stop.mode][id] === stop.id;
  return id === stop.id;
}

// =========================
// MAP LAYER
// =========================

function startStops() {
  stopsOn = true;
  loadStops();
  renderStops();
  updateStopCount();
}

function stopStops() {
  stopsOn = false;
  layers.stops.clearLayers();
  for (const mode of MODES) for (const id in stopIndex[mode]) stopIndex[mode][id].marker = null;
}

function stopStyle(stop) {
  const selected = selectedStop?.mode === stop.mode && selectedStop.id === stop.id;
  const zoom = map.getZoom();
  if (stop.mode === "rail") {
    return {
      radius: (zoom >= DETAIL_ZOOM ? 6 : zoom >= LABEL_ZOOM ? 4.5 : 3) + (selected ? 2 : 0),
      color: selected ? "#111827" : "#1f2937",
      weight: selected ? 3 : 2,
      fillColor: selected ? "#facc15" : "#ffffff",
      fillOpacity: 1
    };
  }
  return {
    radius: (zoom >= 17 ? 5 : 4) + (selected ? 2 : 0),
    color: selected ? "#111827" : GTFS_RT_AGENCIES[stop.mode]?.color || "#6b7280",
    weight: selected ? 2.5 : 1.5,
    fillColor: selected ? "#facc15" : "#ffffff",
    fillOpacity: 0.95
  };
}

function stopMarker(stop) {
  return L.circleMarker([stop.lat, stop.lon], {
    renderer: stopRenderer,
    bubblingMouseEvents: false, // a stop click shouldn't also count as a map click
    ...stopStyle(stop)
  })
    .bindTooltip(() => `<strong>${esc(stop.name)}</strong>${stop.routes.length ? `<br><small>${esc(routeList(stop))}</small>` : ""}`, {
      direction: "top",
      offset: [0, -4]
    })
    .on("click", () => selectStop(stop.mode, stop.id));
}

function routeList(stop) {
  if (stop.mode === "rail") return stop.routes.map((c) => RAIL_ROUTES[c]?.name || c).join(" · ");
  const agency = GTFS_RT_AGENCIES[stop.mode];
  const names = stop.routes.map((c) => (agency ? routeFor(stop.mode, c)?.name.replace(`${agency.routeWord} `, "") : c));
  return agency ? `${agency.name} ${agency.routeWord.toLowerCase()}s ${names.join(", ")}` : `Lines ${names.join(", ")}`;
}

// Rail stations are always drawn. Bus stops only once zoomed in, and only near the
// viewport, so there are a few hundred dots on the map rather than twelve thousand.
// Other agencies' stops show only while that agency's buses are on.
function renderStops() {
  if (!stopsOn) return;
  const zoom = map.getZoom();
  const bounds = map.getBounds().pad(0.2);
  const showBus = zoom >= STOP_ZOOM;

  for (const mode of MODES) {
    const modeOn = !isRtMode(mode) || map.hasLayer(layers[mode]);
    for (const id in stopIndex[mode]) {
      const stop = stopIndex[mode][id];
      const show = modeOn && (mode === "rail" || (showBus && bounds.contains([stop.lat, stop.lon])));
      if (show && !stop.marker) {
        stop.marker = stopMarker(stop).addTo(layers.stops);
      } else if (!show && stop.marker) {
        stop.marker.remove();
        stop.marker = null;
      } else if (stop.marker) {
        stop.marker.setStyle(stopStyle(stop));
        stop.marker.setRadius(stopStyle(stop).radius);
      }
    }
  }
}

function updateStopCount() {
  if (!stopsOn) return;
  if (!stopIndex.loaded) return setLayerCount("stops", "Loading…");
  const stations = Object.keys(stopIndex.rail).length;
  const bus = BUS_MODES.reduce((n, mode) => n + Object.keys(stopIndex[mode]).length, 0);
  setLayerCount("stops", `${formatCount(stations)} stations · ${formatCount(bus)} stops`);
}

function restyleStop(sel) {
  const stop = sel && findStop(sel.mode, sel.id);
  if (stop?.marker) {
    stop.marker.setStyle(stopStyle(stop));
    stop.marker.setRadius(stopStyle(stop).radius);
    if (sel === selectedStop) stop.marker.bringToFront();
  }
}

// =========================
// SELECTED VEHICLE'S UPCOMING STOPS
// =========================

let tripStopIds = "";

// Where a predicted stop is on our map. Swiftly's stop ids can differ from GTFS, so
// those carry their own location, which is matched to the nearest map stop.
const placeCache = new Map();
function placeFor(mode, s) {
  const stop = findStop(mode, s.stopId);
  if (stop) return stop;
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) return null;
  const cacheKey = `${mode}:${s.stopId}`;
  if (!placeCache.has(cacheKey)) {
    const here = L.latLng(s.lat, s.lon);
    let best = null;
    let bestDist = mode === "rail" ? 250 : 60;
    for (const id in stopIndex[mode]) {
      const c = stopIndex[mode][id];
      if (Math.abs(c.lat - s.lat) > 0.003 || Math.abs(c.lon - s.lon) > 0.003) continue;
      const d = here.distanceTo([c.lat, c.lon]);
      if (d < bestDist) [best, bestDist] = [c, d];
    }
    if (stopIndex.loaded) placeCache.set(cacheKey, best);
    if (!best) return { mode, id: null, name: s.name, lat: s.lat, lon: s.lon };
  }
  return placeCache.get(cacheKey) || { mode, id: null, name: s.name, lat: s.lat, lon: s.lon };
}

function drawTripStops(mode, stops, color) {
  const ids = stops.map((s) => s.stopId).join(",");
  if (ids === tripStopIds && tripStopLayer.getLayers().length) return;
  clearTripStops();
  tripStopIds = ids;

  stops.forEach((s, i) => {
    const stop = placeFor(mode, s);
    if (!stop) return;
    L.circleMarker([stop.lat, stop.lon], {
      renderer: stopRenderer,
      bubblingMouseEvents: false,
      radius: i === 0 ? 7 : 5,
      color,
      weight: 3,
      fillColor: i === 0 ? color : "#ffffff",
      fillOpacity: 1
    })
      .bindTooltip(`<strong>${esc(stop.name)}</strong><br><small>${esc(formatMinutes(s.time))} · ${esc(formatClock(s.time))}</small>`, {
        direction: "top",
        offset: [0, -6]
      })
      .on("click", () => stop.id && selectStop(stop.mode, stop.id))
      .addTo(tripStopLayer);
  });
  if (!map.hasLayer(tripStopLayer)) tripStopLayer.addTo(map);
}

function clearTripStops() {
  tripStopLayer.clearLayers();
  tripStopIds = "";
}

function panTo(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  map.flyTo([lat, lon], Math.max(map.getZoom(), 15), { duration: 0.6 });
}

// =========================
// STOP PANEL (arrivals board)
// =========================

function selectStop(mode, id) {
  const stop = findStop(mode, id);
  if (!stop) return;

  if (selectedKey) closeTripPanel({ keepPanel: true });
  const previous = selectedStop;
  selectedStop = { mode, id: stop.id };
  restyleStop(previous);
  restyleStop(selectedStop);

  // Metro bus trip updates are opened per route: listen to the routes that serve this
  // stop. GTFS-realtime agencies' are fetched with the predictions.
  if (mode === "bus") openBusTripFeed(stop.routes.slice(0, MAX_STOP_ROUTES));
  else closeBusTripFeed();

  renderStopPanel(true);
  startPredictions();
}

function closeStopPanel({ keepPanel = false } = {}) {
  const previous = selectedStop;
  selectedStop = null;
  restyleStop(previous);
  closeBusTripFeed();
  stopPredictions();
  if (!keepPanel) hidePanel();
}

function stopArrivals(stop, now) {
  const rows = [];
  for (const key in tripUpdates) {
    if (!key.startsWith(`${stop.mode}:`)) continue;
    const tu = tripUpdates[key];
    if (tu.relationship === "CANCELED") continue;
    const s = tu.stops.find((x) => stopMatches(stop, x.stopId) && x.time >= now - 30);
    if (!s) continue;
    const route = routeFor(stop.mode, tu.routeId);
    if (!route) continue;
    rows.push({ key, vehicleId: tu.vehicleId ?? key.slice(stop.mode.length + 1), route, stop: s, headsign: tripHeadsign(stop.mode, { ...tu, directionId: tu.directionId ?? vehicles[key]?.data.vehicle?.trip?.directionId }, route) });
  }
  return rows.sort((a, b) => a.stop.time - b.stop.time).slice(0, MAX_ARRIVALS);
}

function arrivalRow(a, now) {
  const skipped = a.stop.relationship === "SKIPPED";
  const onMap = a.key && vehicles[a.key];
  const vehicle = a.vehicleId ? ` · ${esc(onMap ? vehicleLabel(vehicles[a.key]) : `${a.route.type === "Metro Rail" ? "Car" : "Bus"} ${a.vehicleId}`)}` : "";
  const when = a.realtime === false ? " · Scheduled" : delayText(a.stop.delay);
  const kind =
    a.realtime === false
      ? `<i class="mdi mdi-calendar-clock tp-kind" title="Scheduled" aria-hidden="true"></i>`
      : `<i class="mdi mdi-access-point tp-kind is-live" title="Live prediction" aria-hidden="true"></i>`;
  const sched =
    a.realtime !== false && a.stop.scheduled != null && Math.abs(a.stop.time - a.stop.scheduled) >= 60
      ? `<small class="tp-sched"><i class="mdi mdi-calendar-clock" aria-hidden="true"></i>${formatClock(a.stop.scheduled)}</small>`
      : "";
  return `
    <li>
      <button type="button" class="sp-arrival" ${onMap ? `data-vehicle="${esc(a.key)}"` : "disabled"}>
        ${routeBadge(a.route, "sp-badge")}
        <span class="sp-arrival-main min-w-0">
          <span class="sp-arrival-to text-truncate">${esc(a.headsign ? `To ${a.headsign}` : a.route.name)}</span>
          <small>${esc(a.route.name)}${vehicle}${when}</small>
        </span>
        <span class="tp-stop-time${skipped ? " is-skipped" : ""}${a.realtime === false ? " is-scheduled" : ""}">
          <strong>${skipped ? "Skipped" : `${kind}${formatMinutes(a.stop.time, now)}`}</strong>
          <small>${formatClock(a.stop.time)}</small>
          ${sched}
        </span>
      </button>
    </li>`;
}

function delayText(delay) {
  if (delay == null || Math.abs(delay) < 60) return "";
  const m = Math.round(Math.abs(delay) / 60);
  return ` · ${m} min ${delay > 0 ? "late" : "early"}`;
}

function renderStopPanel(resetScroll = false) {
  const panel = document.getElementById("trip-panel");
  const stop = selectedStop && findStop(selectedStop.mode, selectedStop.id);
  if (!stop) return closeStopPanel();

  const now = Date.now() / 1000;
  const { source, rows: arrivals } = stopBoardRows(stop, now);
  const empty = arrivals.length
    ? ""
    : source === "loading"
      ? "Loading predictions…"
      : source === "swiftly"
        ? "No arrivals predicted right now."
        : source === "feed"
          ? `Nothing predicted or scheduled in the next ${SCHEDULE_MINUTES} minutes.`
          : "No arrivals reported yet. Predictions appear as vehicles report in.";
  const agency = GTFS_RT_AGENCIES[stop.mode];
  const sourceNote =
    { swiftly: "Predictions from Swiftly", metro: "Swiftly unavailable · Metro live feed", feed: `Live predictions and timetable from ${agency?.name}` }[source] || "";

  const badges =
    stop.mode === "rail"
      ? stop.routes.map((c) => (RAIL_ROUTES[c] ? routeBadge(railRoute(c), "sp-line") : "")).join("")
      : stop.routes
          .map((c) => {
            const route = routeFor(stop.mode, c);
            return route ? `<span class="badge route-pill sp-line" style="${routeStyle(route)}">${esc(route.badge)}</span>` : "";
          })
          .join("");
  const subtitle = stop.mode === "rail" ? "Metro Rail station" : agency ? `${agency.name} stop ${stop.id}` : `Bus stop ${stop.id}`;

  const prevScroll = resetScroll ? 0 : panel.querySelector(".sp-arrivals")?.scrollTop || 0;

  panel.style.setProperty("--route", stop.mode === "rail" ? "#1f2937" : agency?.color || "#6b7280");
  panel.innerHTML = `
    <div class="tp-head">
      <span class="sp-icon ${stop.mode === "rail" ? "rail" : "bus"}" aria-hidden="true"${agency ? ` style="background:${esc(agency.color)}"` : ""}><i class="mdi ${stop.mode === "rail" ? "mdi-train" : "mdi-bus-stop"}"></i></span>
      <div class="min-w-0">
        <div class="tp-title">${esc(stop.name)}</div>
        <div class="tp-sub text-truncate">${esc(subtitle)}</div>
      </div>
      <button class="btn-close tp-close" type="button" aria-label="Close stop panel"></button>
    </div>
    <div class="sp-lines">${badges}</div>
    <div class="tp-section-title"><i class="mdi mdi-clock-outline" aria-hidden="true"></i>Next arrivals</div>
    ${empty ? `<p class="tp-empty">${esc(empty)}</p>` : `<ol class="sp-arrivals">${arrivals.map((a) => arrivalRow(a, now)).join("")}</ol>`}
    ${sourceNote ? `<div class="tp-source">${esc(sourceNote)}</div>` : ""}`;

  panel.hidden = false;
  panel.querySelector(".tp-close").addEventListener("click", () => closeStopPanel());
  panel.querySelectorAll("[data-vehicle]").forEach((el) => el.addEventListener("click", () => selectVehicle(el.dataset.vehicle)));

  const listEl = panel.querySelector(".sp-arrivals");
  if (listEl) listEl.scrollTop = prevScroll;
}

// =========================
// PANEL HELPERS (shared with the vehicle panel)
// =========================

function hidePanel() {
  const panel = document.getElementById("trip-panel");
  panel.hidden = true;
  panel.innerHTML = "";
}

function refreshPanel() {
  if (selectedKey) renderTripPanel();
  else if (selectedStop) renderStopPanel();
}

function closePanel() {
  if (selectedKey) closeTripPanel();
  else if (selectedStop) closeStopPanel();
}
