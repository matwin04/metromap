// =========================
// APP
// Map setup, layer toggles and the header. Loaded last.
// =========================

const map = L.map("map", {
  center: [34.05, -118.25],
  zoom: 11,
  minZoom: 8,
  zoomControl: false
});

L.control.zoom({ position: "bottomright" }).addTo(map);

// OpenStreetMap's own tiles: open data, no API key. main.css tones them down so
// the coloured markers stand out.
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  className: "basemap",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

// Stops sit under bike stations, which sit under buses, which sit under trains.
// Each vehicle mode (Metro rail, Metro bus, every GTFS-realtime agency) has its own layer.
const layers = {
  stops: L.layerGroup(),
  bike: L.layerGroup(),
  ...Object.fromEntries([...RT_MODES, "bus", "rail"].map((mode) => [mode, L.layerGroup()]))
};

const LAYERS = {
  ...Object.fromEntries(MODES.map((mode) => [mode, { start: () => startVehicles(mode), stop: () => stopVehicles(mode) }])),
  bike: { start: startBikes, stop: stopBikes },
  stops: { start: startStops, stop: stopStops }
};

// =========================
// LAYER TOGGLES
// =========================

// Every layer is on unless it was switched off.
function loadLayerPrefs() {
  try {
    return JSON.parse(localStorage.getItem(LAYERS_STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveLayerPrefs() {
  const prefs = {};
  document.querySelectorAll("[data-layer-toggle]").forEach((el) => (prefs[el.dataset.layerToggle] = el.checked));
  localStorage.setItem(LAYERS_STORAGE_KEY, JSON.stringify(prefs));
}

function setLayer(name, on) {
  const row = document.querySelector(`[data-layer-row="${name}"]`);
  row?.classList.toggle("is-off", !on);

  if (on) {
    layers[name].addTo(map);
    LAYERS[name].start();
  } else {
    layers[name].remove();
    LAYERS[name].stop();
    setLayerCount(name, "Hidden");
  }
  if (isRtMode(name)) renderStops(); // an agency's stops follow its buses
}

function setLayerCount(name, text) {
  const el = document.querySelector(`[data-layer-count="${name}"]`);
  if (el) el.textContent = text;
}

function markLive() {
  document.getElementById("update-time").textContent = `Live · ${new Date().toLocaleTimeString()}`;
}

// =========================
// LEGEND
// =========================

// One toggle row per GTFS-realtime agency, after Metro's bus row.
function renderAgencyRows() {
  const rows = RT_MODES.map((mode) => {
    const a = GTFS_RT_AGENCIES[mode];
    return `
      <li class="list-group-item" data-layer-row="${esc(mode)}">
        <div class="form-check form-switch m-0">
          <input class="form-check-input" type="checkbox" role="switch" id="layer-${esc(mode)}" data-layer-toggle="${esc(mode)}" checked />
          <label class="form-check-label" for="layer-${esc(mode)}">${esc(a.name)}</label>
        </div>
        <span class="layer-count" data-layer-count="${esc(mode)}">Loading…</span>
        <ul class="legend" aria-label="${esc(a.name)}">
          <li><span class="legend-dot" style="--route:${esc(a.color)}"></span>Buses in route colours</li>
        </ul>
      </li>`;
  });
  document.querySelector('[data-layer-row="bus"]').insertAdjacentHTML("afterend", rows.join(""));
}

function renderLegend() {
  document.getElementById("rail-legend").innerHTML = Object.values(RAIL_ROUTES)
    .map((r) => `<li>${routeBadge(r)}${esc(r.name)}</li>`)
    .join("");

  document.getElementById("bus-legend").innerHTML = Object.values(BUS_TYPES)
    .map((t) => `<li><span class="legend-dot" style="--route:${esc(t.color)}"></span>${esc(t.label)}</li>`)
    .join("");
}

// =========================
// START
// =========================

function syncZoomClass() {
  const zoom = map.getZoom();
  map.getContainer().classList.toggle("is-labeled", zoom >= LABEL_ZOOM);
  map.getContainer().classList.toggle("is-detail", zoom >= DETAIL_ZOOM);
}

map.on("zoomend", syncZoomClass);
map.on("moveend", () => {
  syncAllBuses();
  renderStops();
});

map.on("click", closePanel);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePanel();
});

renderAgencyRows();
renderLegend();
loadStops(); // stop names for the side panel, even with the Stops layer off
syncZoomClass();

const prefs = loadLayerPrefs();
document.querySelectorAll("[data-layer-toggle]").forEach((el) => {
  const name = el.dataset.layerToggle;
  el.checked = prefs[name] !== false;
  el.addEventListener("change", () => {
    setLayer(name, el.checked);
    saveLayerPrefs();
  });
  setLayer(name, el.checked);
});

setInterval(prune, PRUNE_MS);
