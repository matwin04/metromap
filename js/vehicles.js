// =========================
// LIVE VEHICLES
// Every mode (Metro rail, Metro bus, each GTFS-realtime agency) shares one store,
// keyed "<mode>:<id>" so ids never collide.
// =========================

const vehicles = {}; // key -> { key, mode, id, route, marker, timestamp, lastSeen, data, anim }
const tripUpdates = {}; // key -> { vehicleId, tripId, routeId, directionId, startTime, relationship, stops, lastSeen }
const feeds = Object.fromEntries(MODES.map((m) => [m, []])); // open feeds / pollers per mode
let selectedKey = null;
let busTripFeed = null; // { codes, feed } for the selected bus's route, or the routes at the selected stop

// =========================
// ROUTES
// =========================

function railRoute(code) {
  const route = RAIL_ROUTES[code];
  return route ? { ...route, code: String(code), type: "Metro Rail" } : null;
}

// Bus route codes can arrive as "720" or as a GTFS route id like "720-13184".
function busRoute(code) {
  const short = String(code ?? "").split("-")[0].trim();
  if (!/^\d+$/.test(short)) return null;

  const n = Number(short);
  const line = BUS_LINES[n];
  const type = line ? BUS_TYPES.brt : n >= 700 && n < 800 ? BUS_TYPES.rapid : BUS_TYPES.local;

  return {
    code: short,
    name: line ? line.name : `Line ${short}`,
    badge: line ? line.badge : short,
    color: type.color,
    type: line ? "Metro Busway" : `Metro ${type.label}`
  };
}

// GTFS-realtime agencies can have a fleet number label apart from the id ("1700" vs "1700-a2").
const vehicleLabel = (v) => `${v.mode === "rail" ? "Car" : "Bus"} ${(isRtMode(v.mode) && v.data.vehicle?.vehicle?.label) || v.id}`;

// =========================
// MARKERS
// =========================

function railIcon(route, selected) {
  return L.divIcon({
    className: "vm-anchor",
    iconSize: [0, 0],
    html: `<span class="vm${selected ? " is-selected" : ""}" style="background-image:url('${esc(route.icon)}')"></span>`
  });
}

// Bus pin with the route number (or G / J for the busway lines). Zoomed out, CSS shrinks it to a dot.
function busIcon(route, selected) {
  return L.divIcon({
    className: "vm-anchor",
    iconSize: [0, 0],
    html: `<span class="bus-pin${selected ? " is-selected" : ""}" style="${routeStyle(route)}">${esc(route.badge)}</span>`
  });
}

function styleVehicle(v) {
  const selected = v.key === selectedKey;
  v.marker.setIcon(v.mode === "rail" ? railIcon(v.route, selected) : busIcon(v.route, selected));
  v.marker.setZIndexOffset((v.mode === "rail" ? 500 : 0) + (selected ? 1000 : 0));
}

// Only buses near the viewport are kept on the map, so zoomed-in views stay light
// even with every bus in the region streaming in.
function syncBusVisibility(v, bounds = map.getBounds().pad(0.25)) {
  const layer = layers[v.mode];
  const show = v.key === selectedKey || bounds.contains(v.marker.getLatLng());
  if (show && !layer.hasLayer(v.marker)) layer.addLayer(v.marker);
  else if (!show && layer.hasLayer(v.marker)) layer.removeLayer(v.marker);
}

function syncAllBuses() {
  const bounds = map.getBounds().pad(0.25);
  for (const key in vehicles) {
    if (vehicles[key].mode !== "rail") syncBusVisibility(vehicles[key], bounds);
  }
}

// Route names and colours arrive with an agency's stop file, after its first buses.
function restyleRoutes(mode) {
  for (const key in vehicles) {
    const v = vehicles[key];
    if (v.mode !== mode) continue;
    v.route = routeFor(mode, v.route.code) || v.route;
    styleVehicle(v);
  }
}

function createVehicle(mode, id, route, data, latLng, ts) {
  const key = `${mode}:${id}`;

  const icon = mode === "rail" ? railIcon(route, false) : busIcon(route, false);
  const marker = L.marker(latLng, { icon, keyboard: false, zIndexOffset: mode === "rail" ? 500 : 0 });

  marker
    .bindTooltip(() => {
      const v = vehicles[key];
      return v ? `<strong>${esc(v.route.name)}</strong> · ${esc(vehicleLabel(v))}` : "";
    }, { direction: "top", offset: mode === "rail" ? [0, -12] : [0, -6] })
    .on("click", () => selectVehicle(key));

  const v = { key, mode, id, route, marker, timestamp: ts, lastSeen: Date.now(), data, anim: null };
  vehicles[key] = v;
  if (mode === "rail") marker.addTo(layers.rail);
  else syncBusVisibility(v);
}

// Glide to the new position, or jump when gliding would be wasted work.
function moveVehicle(v, target) {
  if (v.anim) cancelAnimationFrame(v.anim);
  v.anim = null;

  const start = v.marker.getLatLng();
  if (document.hidden || map.getZoom() < ANIMATE_MIN_ZOOM || !map.getBounds().contains(start)) {
    v.marker.setLatLng(target);
    return;
  }

  const dLat = target[0] - start.lat;
  const dLng = target[1] - start.lng;
  const t0 = performance.now();

  const step = (now) => {
    const p = Math.min((now - t0) / ANIMATION_MS, 1);
    const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    v.marker.setLatLng([start.lat + dLat * eased, start.lng + dLng * eased]);
    v.anim = p < 1 ? requestAnimationFrame(step) : null;
  };
  v.anim = requestAnimationFrame(step);
}

function removeVehicle(key) {
  const v = vehicles[key];
  if (!v) return;
  if (v.anim) cancelAnimationFrame(v.anim);
  v.marker.remove();
  delete vehicles[key];
  delete tripUpdates[key];
  if (selectedKey === key) closeTripPanel();
  else if (selectedStop) scheduleStopPanel();
}

function prune() {
  const now = Date.now();
  for (const key in vehicles) {
    if (now - vehicles[key].lastSeen > REMOVE_AFTER_MS) removeVehicle(key);
  }
  for (const key in tripUpdates) {
    if (now - tripUpdates[key].lastSeen > REMOVE_AFTER_MS) delete tripUpdates[key];
  }
  updateVehicleCounts();
  // keep "x min" countdowns fresh even if no new message arrived
  refreshPanel();
}

// =========================
// FEEDS ON / OFF
// =========================

function startVehicles(mode) {
  if (feeds[mode].length) return;
  if (isRtMode(mode)) {
    feeds[mode].push(startRtFeed(mode));
    return;
  }
  feeds[mode].push(connectFeed(FEEDS[mode].positions, (d) => handlePosition(mode, d)));
  // Rail trip updates are small, so stream them all. Bus ones are opened per selected route.
  if (mode === "rail") feeds.rail.push(connectFeed(FEEDS.rail.tripUpdates, (d) => handleTripUpdate("rail", d)));
}

function stopVehicles(mode) {
  feeds[mode].forEach((f) => f.close());
  feeds[mode] = [];
  if (mode === "bus") closeBusTripFeed();
  for (const key in vehicles) {
    if (vehicles[key].mode === mode) removeVehicle(key);
  }
  updateVehicleCounts();
}

// codes: route codes, e.g. ["720"] or every route serving a stop. The feed takes a comma-separated list.
function openBusTripFeed(codes) {
  const key = codes.join(",");
  if (!key) return closeBusTripFeed();
  if (busTripFeed?.codes === key) return;
  closeBusTripFeed();
  const url = `${FEEDS.bus.tripUpdates}/${codes.map(encodeURIComponent).join(",")}`;
  busTripFeed = { codes: key, feed: connectFeed(url, (d) => handleTripUpdate("bus", d)) };
}

function closeBusTripFeed() {
  busTripFeed?.feed.close();
  busTripFeed = null;
}

// =========================
// DATA: VEHICLE POSITIONS
// =========================

function handlePosition(mode, data) {
  const v = data.vehicle;
  if (!v?.position || !v.trip) return; // in-service vehicles only

  const route = routeFor(mode, data.route_code || v.trip.routeId);
  if (!route) return;

  const id = v.vehicle?.id || data.id;
  const lat = Number(v.position.latitude);
  const lng = Number(v.position.longitude);
  if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const ts = parseInt(v.timestamp, 10) || 0;
  if (ts && Date.now() / 1000 - ts > STALE_SECONDS) return;

  const key = `${mode}:${id}`;
  const existing = vehicles[key];

  if (!existing) {
    createVehicle(mode, id, route, data, [lat, lng], ts);
    updateVehicleCounts();
  } else {
    if (ts && existing.timestamp && ts <= existing.timestamp) return; // out-of-order / duplicate

    existing.timestamp = ts;
    existing.lastSeen = Date.now();
    existing.data = data;

    if (existing.route.code !== route.code) {
      existing.route = route;
      styleVehicle(existing);
    }

    moveVehicle(existing, [lat, lng]);
    if (mode !== "rail") syncBusVisibility(existing);
  }

  if (key === selectedKey) renderTripPanel();
  markLive();
}

// =========================
// DATA: TRIP UPDATES
// =========================

function handleTripUpdate(mode, data) {
  const tu = data.tripUpdate;
  const tripId = tu?.trip?.tripId != null ? String(tu.trip.tripId) : null;
  // Some feeds (Foothill) leave the vehicle out of trip updates: find it by trip.
  const vehicleKey = tu?.vehicle?.id ? `${mode}:${tu.vehicle.id}` : findVehicleByTrip(mode, tripId);
  if (!vehicleKey && !tripId) return;

  // route_code comes through empty on the rail feed, so fall back to trip.routeId.
  const routeId = tu.trip?.routeId || data.route_code || (vehicleKey && vehicles[vehicleKey]?.route.code);
  if (mode === "rail" && !RAIL_ROUTES[routeId]) return;

  const stops = (tu.stopTimeUpdate || [])
    .map((s) => {
      const rawDelay = s.arrival?.delay ?? s.departure?.delay;
      const delay = rawDelay != null ? parseInt(rawDelay, 10) : null;
      return {
        stopSequence: s.stopSequence,
        time: parseInt(s.arrival?.time || s.departure?.time, 10),
        // GTFS-realtime agencies can use another id for the same stop (see aliases in build_stops.py)
        stopId: (isRtMode(mode) && findStop(mode, s.stopId)?.id) || s.stopId,
        delay: Number.isFinite(delay) ? delay : null, // seconds, + late / - early
        relationship: s.scheduleRelationship || "SCHEDULED"
      };
    })
    // Agencies with a timetable can turn a delay into a time later (schedule.js).
    .filter((s) => Number.isFinite(s.time) || (isRtMode(mode) && s.delay != null))
    .sort((a, b) => a.stopSequence - b.stopSequence);

  // Trips with no vehicle on the map are still listed on stop boards.
  const key = vehicleKey || `${mode}:trip:${tripId}`;
  if (vehicleKey && tripId) delete tripUpdates[`${mode}:trip:${tripId}`];
  tripUpdates[key] = {
    vehicleId: vehicleKey ? vehicleKey.slice(mode.length + 1) : null,
    tripId,
    routeId,
    directionId: tu.trip?.directionId,
    startTime: tu.trip?.startTime,
    relationship: tu.trip?.scheduleRelationship || "SCHEDULED",
    stops,
    lastSeen: Date.now()
  };

  if (key === selectedKey) renderTripPanel();
  else if (selectedStop?.mode === mode) scheduleStopPanel();
}

// Rail trip updates stream in constantly; redraw an open arrivals board at most once a second.
let stopPanelTimer = null;
function scheduleStopPanel() {
  if (stopPanelTimer) return;
  stopPanelTimer = setTimeout(() => {
    stopPanelTimer = null;
    if (selectedStop && !selectedKey) renderStopPanel();
  }, 1000);
}

// Where the trip is headed: the usual destination for its route + direction from the
// static schedule, else the last stop the trip update lists.
function tripHeadsign(mode, tu, route) {
  const directionId = tu?.directionId;
  const fromSchedule = routeHeadsign(mode, route.code, directionId);
  if (fromSchedule) return fromSchedule;
  const last = tu?.stops?.[tu.stops.length - 1];
  return last && findStop(mode, last.stopId) ? findStop(mode, last.stopId).name : "";
}

// =========================
// TRIP PANEL
// =========================

function selectVehicle(key) {
  const v = vehicles[key];
  if (!v) return;
  if (selectedStop) closeStopPanel({ keepPanel: true });

  const previous = vehicles[selectedKey];
  selectedKey = key;
  if (previous) styleVehicle(previous);
  styleVehicle(v);
  if (v.mode === "bus") openBusTripFeed([v.route.code]);
  else closeBusTripFeed();

  renderTripPanel(true);
  startPredictions();
}

function closeTripPanel({ keepPanel = false } = {}) {
  const previous = vehicles[selectedKey];
  selectedKey = null;
  if (previous) {
    styleVehicle(previous);
    if (previous.mode !== "rail") syncBusVisibility(previous);
  }
  closeBusTripFeed();
  clearTripStops();
  stopPredictions();
  if (!keepPanel) hidePanel();
}

const STATUS_ICONS = {
  "on-time": "mdi-check-circle",
  late: "mdi-clock-alert-outline",
  "very-late": "mdi-clock-alert",
  early: "mdi-clock-fast",
  canceled: "mdi-cancel",
  unknown: "mdi-access-point"
};

// Overall delay = delay at the next upcoming stop that reports one.
function delayStatus(mode, trip, stops) {
  if (trip?.relationship === "CANCELED") return { cls: "canceled", label: "Canceled", detail: "" };

  const withDelay = stops.find((s) => s.delay != null);
  if (!withDelay) return { cls: "unknown", label: "Delay unknown", detail: "Feed has predicted times only" };

  const d = withDelay.delay;
  const mins = Math.round(Math.abs(d) / 60);
  const at = `at ${stopName(mode, withDelay.stopId)}`;
  if (Math.abs(d) < 60) return { cls: "on-time", label: "On time", detail: "" };
  if (d > 0) return { cls: mins >= 5 ? "very-late" : "late", label: `${mins} min late`, detail: at };
  return { cls: "early", label: `${mins} min early`, detail: at };
}

// One upcoming stop: predicted time (or estimated / scheduled), and the
// scheduled time beside it when they differ.
function stopRow(mode, s, i, now) {
  const skipped = s.relationship === "SKIPPED";
  const stop = placeFor(mode, s);
  const name = stop?.name || s.name;
  let delay = "";
  if (s.delay != null && Math.abs(s.delay) >= 60) {
    const m = Math.round(Math.abs(s.delay) / 60);
    delay = `<span class="tp-stop-delay ${s.delay > 0 ? "late" : "early"}">${s.delay > 0 ? "+" : "−"}${m} min</span>`;
  }
  const sched = s.scheduled != null && Math.abs(s.time - s.scheduled) >= 60 ? `<small class="tp-sched"><i class="mdi mdi-calendar-clock" aria-hidden="true"></i>${formatClock(s.scheduled)}</small>` : "";
  const kind = s.estimated
    ? `<i class="mdi mdi-calendar-clock tp-kind" title="${s.delay != null ? "Estimated from the timetable and the current delay" : "Scheduled"}" aria-hidden="true"></i>`
    : `<i class="mdi mdi-access-point tp-kind is-live" title="Live prediction" aria-hidden="true"></i>`;
  return `
    <li class="tp-stop${i === 0 ? " is-next" : ""}${skipped ? " is-skipped" : ""}${s.estimated ? " is-estimated" : ""}${stop ? ` is-link" data-lat="${stop.lat}" data-lon="${stop.lon}` : ""}">
      <span class="tp-dot"></span>
      <span class="tp-stop-name">${name ? esc(name) : `<span class="tp-stop-id">${esc(s.stopId)}</span>`}</span>
      <span class="tp-stop-time">
        <strong>${skipped ? "Skipped" : `${kind}${formatMinutes(s.time, now)}`}</strong>
        <small>${formatClock(s.time)}</small>
        ${sched}
        ${delay}
      </span>
    </li>`;
}

function renderTripPanel(resetScroll = false) {
  const panel = document.getElementById("trip-panel");
  const vehicle = vehicles[selectedKey];
  if (!vehicle) {
    closeTripPanel();
    return;
  }

  const { route, mode } = vehicle;
  const v = vehicle.data.vehicle;
  const tripId = v.trip?.tripId;
  const tu = tripUpdates[selectedKey];
  const hasTrip = tu && (!tripId || String(tu.tripId) === String(tripId));
  const pred = tripPrediction(vehicle);

  const now = Date.now() / 1000;
  const stops = pred.stops.filter((s) => s.time >= now - 30);
  // Swiftly predicts times but not delay; Metro's trip update has the delay.
  const delayTrip = pred.tu || (hasTrip ? tu : null);
  const delayStops = pred.source === "swiftly" && delayTrip ? delayTrip.stops.filter((s) => s.time >= now - 30) : stops;
  const status = delayStatus(mode, delayTrip, delayStops);
  if (status.cls === "unknown" && pred.source === "swiftly") Object.assign(status, { label: "Live predictions", detail: "" });
  if (status.cls === "unknown" && pred.source === "schedule") Object.assign(status, { label: "Scheduled times", detail: "No live prediction for this trip" });
  if (status.cls === "unknown" && pred.source === "feed") Object.assign(status, { label: "Live predictions", detail: "" });
  if (status.cls === "unknown" && (pred.source === "none" || pred.source === "loading")) Object.assign(status, { label: pred.source === "none" ? "No prediction yet" : "Loading…", detail: "" });
  const updated = vehicle.timestamp ? formatClock(vehicle.timestamp) : "—";

  // Current trip: where it's headed and when it started, from the trip update or the position report.
  const directionId = (hasTrip ? tu.directionId : null) ?? v.trip?.directionId;
  const headsign = pred.headsign || tripHeadsign(mode, { ...(hasTrip ? tu : {}), directionId, stops: pred.all || (hasTrip ? tu.stops : []) }, route);
  const startTime = (hasTrip && tu.startTime) || v.trip?.startTime;
  const desc = routeInfo(mode, route.code)?.desc;
  const nextStop = stops.find((s) => s.relationship !== "SKIPPED");

  const total = pred.all?.length;
  const passed = total ? total - stops.length : null;
  const tripRows = [
    ["Trip", tripId ? esc(tripId) : "—"],
    ...(total ? [["Progress", `${passed} of ${total} stops done`]] : []),
    ["Started", startTime ? esc(formatGtfsTime(startTime)) : pred.start ? esc(formatClock(pred.start)) : "—"],
    ["Next stop", nextStop ? `${esc(placeFor(mode, nextStop)?.name || stopName(mode, nextStop.stopId))} · ${formatMinutes(nextStop.time, now)}` : "—"]
  ];

  const list = stops.length
    ? `<ol class="tp-stops">${stops.map((s, i) => stopRow(mode, s, i, now)).join("")}</ol>`
    : `<p class="tp-empty">${pred.source === "loading" ? "Loading predictions…" : pred.source === "none" ? "No predictions for this trip yet." : "No upcoming stops reported."}</p>`;
  const sourceNote = {
    swiftly: "Predictions from Swiftly",
    metro: "Predictions from Metro's live feed",
    feed: `Live predictions from ${GTFS_RT_AGENCIES[mode]?.name}, timetable from its GTFS`,
    schedule: `Timetable from ${GTFS_RT_AGENCIES[mode]?.name}'s GTFS`
  }[pred.source];

  // keep the list's scroll position across live re-renders
  const prevScroll = resetScroll ? 0 : panel.querySelector(".tp-stops")?.scrollTop || 0;

  panel.style.setProperty("--route", route.color);
  panel.innerHTML = `
    <div class="tp-head">
      ${routeBadge(route, "tp-icon")}
      <div class="min-w-0">
        <div class="tp-title">${esc(route.name)}${headsign ? ` <span class="tp-to">to ${esc(headsign)}</span>` : ""}</div>
        <div class="tp-sub text-truncate">${esc(route.type)} · ${esc(vehicleLabel(vehicle))}</div>
      </div>
      <button class="btn-close tp-close" type="button" aria-label="Close trip panel"></button>
    </div>

    <div class="tp-status ${status.cls}">
      <span class="tp-status-label"><i class="mdi ${STATUS_ICONS[status.cls] || "mdi-help-circle-outline"}" aria-hidden="true"></i>${esc(status.label)}</span>
      <span class="tp-status-detail">${esc(status.detail)}</span>
    </div>

    <div class="tp-section-title"><i class="mdi mdi-routes" aria-hidden="true"></i>Current trip</div>
    ${desc ? `<p class="tp-desc">${esc(desc)}</p>` : ""}
    <dl class="tp-trip">
      ${tripRows.map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`).join("")}
    </dl>

    <dl class="tp-meta">
      <div><dt><i class="mdi mdi-speedometer" aria-hidden="true"></i>Speed</dt><dd>${formatSpeed(v.position?.speed)}</dd></div>
      <div><dt><i class="mdi mdi-map-marker-path" aria-hidden="true"></i>Stops left</dt><dd>${stops.length || "—"}</dd></div>
      <div><dt><i class="mdi mdi-update" aria-hidden="true"></i>Updated</dt><dd>${updated}</dd></div>
    </dl>

    <div class="tp-section-title"><i class="mdi mdi-clock-outline" aria-hidden="true"></i>Upcoming stops</div>
    ${list}
    ${sourceNote ? `<div class="tp-source">${esc(sourceNote)}</div>` : ""}`;

  panel.hidden = false;
  panel.querySelector(".tp-close").addEventListener("click", () => closeTripPanel());
  panel.querySelectorAll(".tp-stop.is-link").forEach((el) => el.addEventListener("click", () => panTo(Number(el.dataset.lat), Number(el.dataset.lon))));

  const listEl = panel.querySelector(".tp-stops");
  if (listEl) listEl.scrollTop = prevScroll;

  // Show the upcoming stops on the map too.
  drawTripStops(mode, stops.filter((s) => s.relationship !== "SKIPPED"), route.color);
}

// =========================
// HEADER STATS
// =========================

function updateVehicleCounts() {
  const counts = Object.fromEntries(MODES.map((m) => [m, 0]));
  for (const key in vehicles) counts[vehicles[key].mode]++;
  for (const mode of MODES) {
    if (!feeds[mode].length) continue; // layer is off and says "Hidden"
    if (!counts[mode] && rtFailed[mode]) setLayerCount(mode, "Unavailable");
    else setLayerCount(mode, `${formatCount(counts[mode])} ${mode === "rail" ? "trains" : "buses"}`);
  }
}
