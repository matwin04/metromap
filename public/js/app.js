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
// the coloured markers stand out, and inverts them for the dark theme (same
// tiles, so dark mode needs no key either).
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  className: "basemap",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

// Stops sit under bike stations, which sit under buses, which sit under trains.
// Each vehicle mode (Metro rail, Metro bus, every other agency) has its own layer.
const layers = {
  stops: L.layerGroup(),
  bike: L.layerGroup(),
  ...Object.fromEntries([...OTHER_MODES, "bus", "rail"].map((mode) => [mode, L.layerGroup()]))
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
  if (OTHER_MODES.includes(name)) renderStops(); // an agency's stops follow its buses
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

// The other agencies, in a collapsible group after Metro's bus row: one compact
// toggle each, with its bus count.

// The agency's Wikimedia Commons logo, or a bus icon in its colour. A logo that
// fails to load swaps itself for the icon.
function agencyIcon(a) {
  const fallback = `<i class="mdi mdi-bus layer-icon" style="color:${esc(a.color)}" aria-hidden="true"></i>`;
  if (!a.logo) return fallback;
  return `<img class="agency-logo" src="${esc(logoUrl(a.logo, 40))}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${esc(fallback)}" onerror="this.outerHTML=this.dataset.fallback">`;
}
function renderAgencyRows() {
  const rows = OTHER_MODES.map((mode) => {
    const a = GTFS_RT_AGENCIES[mode];
    return `
      <li class="agency-row" data-layer-row="${esc(mode)}">
        <div class="form-check form-switch m-0 min-w-0">
          <input class="form-check-input" type="checkbox" role="switch" id="layer-${esc(mode)}" data-layer-toggle="${esc(mode)}" checked />
          <label class="form-check-label text-truncate" for="layer-${esc(mode)}" title="${esc(a.name)}">
            ${agencyIcon(a)}${esc(a.short || a.name)}
          </label>
        </div>
        <span class="layer-count" data-layer-count="${esc(mode)}">Loading…</span>
      </li>`;
  });
  const open = localStorage.getItem(AGENCIES_OPEN_KEY) !== "false";
  document.querySelector('[data-layer-row="bus"]').insertAdjacentHTML(
    "afterend",
    `<li class="list-group-item agency-group">
      <details${open ? " open" : ""}>
        <summary>
          <span><i class="mdi mdi-bus-multiple layer-icon" aria-hidden="true"></i>Other agencies</span>
          <i class="mdi mdi-chevron-down agency-chevron" aria-hidden="true"></i>
        </summary>
        <ul class="agency-list">${rows.join("")}</ul>
      </details>
    </li>`
  );
  document.querySelector(".agency-group details").addEventListener("toggle", (e) => localStorage.setItem(AGENCIES_OPEN_KEY, e.target.open));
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
