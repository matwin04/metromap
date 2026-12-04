// =========================
// LIVE VEHICLES (rail + bus)
// Both modes share one store, keyed "rail:<id>" / "bus:<id>" so ids never collide.
// =========================

const vehicles = {}; // key -> { key, mode, id, route, marker, timestamp, lastSeen, data, anim }
const tripUpdates = {}; // key -> { tripId, routeId, directionId, startTime, relationship, stops, lastSeen }
const feeds = { rail: [], bus: [] }; // open WebSocket feeds per mode
let selectedKey = null;
let busTripFeed = null; // { code, feed } for the selected bus's route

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

const vehicleLabel = (v) => `${v.mode === "rail" ? "Car" : "Bus"} ${v.id}`;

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
    html: `<span class="bus-pin${selected ? " is-selected" : ""}" style="--route:${esc(route.color)}">${esc(route.badge)}</span>`
  });
}

function styleVehicle(v) {
  const selected = v.key === selectedKey;
  v.marker.setIcon(v.mode === "rail" ? railIcon(v.route, selected) : busIcon(v.route, selected));
  v.marker.setZIndexOffset((v.mode === "rail" ? 500 : 0) + (selected ? 1000 : 0));
}

// Only buses near the viewport are kept on the map, so zoomed-in views stay light
// even with every bus in the county streaming in.
function syncBusVisibility(v, bounds = map.getBounds().pad(0.25)) {
  const show = v.key === selectedKey || bounds.contains(v.marker.getLatLng());
  if (show && !layers.bus.hasLayer(v.marker)) layers.bus.addLayer(v.marker);
  else if (!show && layers.bus.hasLayer(v.marker)) layers.bus.removeLayer(v.marker);
}

function syncAllBuses() {
  const bounds = map.getBounds().pad(0.25);
  for (const key in vehicles) {
    if (vehicles[key].mode === "bus") syncBusVisibility(vehicles[key], bounds);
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
  if (selectedKey) renderTripPanel();
}

// =========================
// FEEDS ON / OFF
// =========================

function startVehicles(mode) {
  if (feeds[mode].length) return;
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

function openBusTripFeed(route) {
  if (busTripFeed?.code === route.code) return;
  closeBusTripFeed();
  const url = `${FEEDS.bus.tripUpdates}/${encodeURIComponent(route.code)}`;
  busTripFeed = { code: route.code, feed: connectFeed(url, (d) => handleTripUpdate("bus", d)) };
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

  const route = mode === "rail" ? railRoute(data.route_code) : busRoute(data.route_code || v.trip.routeId);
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
    if (mode === "bus") syncBusVisibility(existing);
  }

  if (key === selectedKey) renderTripPanel();
  markLive();
}

// =========================
// DATA: TRIP UPDATES
// =========================

function handleTripUpdate(mode, data) {
  const tu = data.tripUpdate;
  const vehicleId = tu?.vehicle?.id;
  if (!vehicleId) return;

  // route_code comes through empty on the rail feed, so fall back to trip.routeId.
  const routeId = tu.trip?.routeId || data.route_code;
  if (mode === "rail" && !RAIL_ROUTES[routeId]) return;

  const stops = (tu.stopTimeUpdate || [])
    .map((s) => {
      const rawDelay = s.arrival?.delay ?? s.departure?.delay;
      const delay = rawDelay != null ? parseInt(rawDelay, 10) : null;
      return {
        stopId: s.stopId,
        stopSequence: s.stopSequence,
        time: parseInt(s.arrival?.time || s.departure?.time, 10),
        delay: Number.isFinite(delay) ? delay : null, // seconds, + late / - early
        relationship: s.scheduleRelationship || "SCHEDULED"
      };
    })
    .filter((s) => Number.isFinite(s.time))
    .sort((a, b) => a.stopSequence - b.stopSequence);

  const key = `${mode}:${vehicleId}`;
  tripUpdates[key] = {
    tripId: tu.trip?.tripId,
    routeId,
    directionId: tu.trip?.directionId,
    startTime: tu.trip?.startTime,
    relationship: tu.trip?.scheduleRelationship || "SCHEDULED",
    stops,
    lastSeen: Date.now()
  };

  if (key === selectedKey) renderTripPanel();
}

// =========================
// TRIP PANEL
// =========================

function selectVehicle(key) {
  const previous = vehicles[selectedKey];
  selectedKey = key;
  if (previous) styleVehicle(previous);

  const v = vehicles[key];
  if (!v) return;
  styleVehicle(v);
  if (v.mode === "bus") openBusTripFeed(v.route);
  else closeBusTripFeed();

  renderTripPanel(true);
}

function closeTripPanel() {
  const previous = vehicles[selectedKey];
  selectedKey = null;
  if (previous) {
    styleVehicle(previous);
    if (previous.mode === "bus") syncBusVisibility(previous);
  }
  closeBusTripFeed();

  const panel = document.getElementById("trip-panel");
  panel.hidden = true;
  panel.innerHTML = "";
}

// Overall delay = delay at the next upcoming stop that reports one.
function delayStatus(trip, stops) {
  if (trip?.relationship === "CANCELED") return { cls: "canceled", label: "Canceled", detail: "" };

  const withDelay = stops.find((s) => s.delay != null);
  if (!withDelay) return { cls: "unknown", label: "Delay unknown", detail: "Feed has predicted times only" };

  const d = withDelay.delay;
  const mins = Math.round(Math.abs(d) / 60);
  if (Math.abs(d) < 60) return { cls: "on-time", label: "On time", detail: "" };
  if (d > 0) return { cls: mins >= 5 ? "very-late" : "late", label: `${mins} min late`, detail: `at ${withDelay.stopId}` };
  return { cls: "early", label: `${mins} min early`, detail: `at ${withDelay.stopId}` };
}

function stopRow(s, i, now) {
  const skipped = s.relationship === "SKIPPED";
  let delay = "";
  if (s.delay != null && Math.abs(s.delay) >= 60) {
    const m = Math.round(Math.abs(s.delay) / 60);
    delay = `<span class="tp-stop-delay ${s.delay > 0 ? "late" : "early"}">${s.delay > 0 ? "+" : "−"}${m} min</span>`;
  }
  return `
    <li class="tp-stop${i === 0 ? " is-next" : ""}${skipped ? " is-skipped" : ""}">
      <span class="tp-dot"></span>
      <span class="tp-stop-id">${esc(s.stopId)}</span>
      <span class="tp-stop-time">
        <strong>${skipped ? "Skipped" : formatMinutes(s.time, now)}</strong>
        <small>${formatClock(s.time)}</small>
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

  const { route } = vehicle;
  const v = vehicle.data.vehicle;
  const tripId = v.trip?.tripId;
  const tu = tripUpdates[selectedKey];
  const hasTrip = tu && (!tripId || tu.tripId === tripId);

  const now = Date.now() / 1000;
  const stops = hasTrip ? tu.stops.filter((s) => s.time >= now - 30) : [];
  const status = delayStatus(hasTrip ? tu : null, stops);
  const updated = vehicle.timestamp ? formatClock(vehicle.timestamp) : "—";

  const list = stops.length
    ? `<ol class="tp-stops">${stops.map((s, i) => stopRow(s, i, now)).join("")}</ol>`
    : `<p class="tp-empty">${hasTrip ? "No upcoming stops reported." : "Waiting for trip updates…"}</p>`;

  // keep the list's scroll position across live re-renders
  const prevScroll = resetScroll ? 0 : panel.querySelector(".tp-stops")?.scrollTop || 0;

  panel.style.setProperty("--route", route.color);
  panel.innerHTML = `
    <div class="tp-head">
      ${routeBadge(route, "tp-icon")}
      <div class="min-w-0">
        <div class="tp-title">${esc(route.name)}</div>
        <div class="tp-sub text-truncate">${esc(route.type)} · ${esc(vehicleLabel(vehicle))}${tripId ? ` · Trip ${esc(tripId)}` : ""}</div>
      </div>
      <button class="btn-close tp-close" type="button" aria-label="Close trip panel"></button>
    </div>

    <div class="tp-status ${status.cls}">
      <span class="tp-status-label">${esc(status.label)}</span>
      <span class="tp-status-detail">${esc(status.detail)}</span>
    </div>

    <dl class="tp-meta">
      <div><dt>Speed</dt><dd>${formatSpeed(v.position?.speed)}</dd></div>
      <div><dt>Direction</dt><dd>${hasTrip && tu.directionId != null ? esc(tu.directionId) : "—"}</dd></div>
      <div><dt>Updated</dt><dd>${updated}</dd></div>
    </dl>

    ${list}`;

  panel.hidden = false;
  panel.querySelector(".tp-close").addEventListener("click", closeTripPanel);

  const listEl = panel.querySelector(".tp-stops");
  if (listEl) listEl.scrollTop = prevScroll;
}

// =========================
// HEADER STATS
// =========================

function updateVehicleCounts() {
  const counts = { rail: 0, bus: 0 };
  for (const key in vehicles) counts[vehicles[key].mode]++;
  setLayerCount("rail", `${formatCount(counts.rail)} trains`);
  setLayerCount("bus", `${formatCount(counts.bus)} buses`);
}
