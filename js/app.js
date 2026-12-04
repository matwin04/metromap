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

L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
  maxZoom: 20,
  subdomains: "abcd",
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
}).addTo(map);

// Buses draw on one canvas: thousands of DOM markers would be slow.
const busRenderer = L.canvas({ padding: 0.5 });

// Bike stations sit under buses, which sit under trains.
const layers = {
  bike: L.layerGroup(),
  bus: L.layerGroup(),
  rail: L.layerGroup()
};

const LAYERS = {
  rail: { start: () => startVehicles("rail"), stop: () => stopVehicles("rail") },
  bus: { start: () => startVehicles("bus"), stop: () => stopVehicles("bus") },
  bike: { start: startBikes, stop: stopBikes }
};

// =========================
// LAYER TOGGLES
// =========================

function loadLayerPrefs() {
  try {
    return { rail: true, bus: true, bike: true, ...JSON.parse(localStorage.getItem(LAYERS_STORAGE_KEY)) };
  } catch {
    return { rail: true, bus: true, bike: true };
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
  map.getContainer().classList.toggle("is-detail", map.getZoom() >= DETAIL_ZOOM);
}

map.on("zoomend", () => {
  syncZoomClass();
  resizeBuses();
});

map.on("click", () => {
  if (selectedKey) closeTripPanel();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selectedKey) closeTripPanel();
});

renderLegend();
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
