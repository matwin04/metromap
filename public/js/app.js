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
  lines: L.layerGroup(),
  stops: L.layerGroup(),
  ...Object.fromEntries(BIKE_LAYERS.map((name) => [name, L.layerGroup()])),
  ...Object.fromEntries([...OTHER_MODES, "bus", "rail"].map((mode) => [mode, L.layerGroup()]))
};

const LAYERS = {
  ...Object.fromEntries(MODES.map((mode) => [mode, { start: () => startVehicles(mode), stop: () => stopVehicles(mode) }])),
  ...Object.fromEntries(BIKE_LAYERS.map((name) => [name, { start: () => startBikes(name), stop: () => stopBikes(name) }])),
  stops: { start: startStops, stop: stopStops },
  lines: { start: startLines, stop: stopLines }
};

// =========================
// LAYERS + MODE FILTER
// A feed is on the map while its own switch is on and the mode filter includes
// something it runs. Both choices are remembered.
// =========================

const shownLayers = {}; // layer -> true while it's on the map

function loadPrefs(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}

// Everything is on unless it was switched off.
const layerPrefs = loadPrefs(LAYERS_STORAGE_KEY);
const kindPrefs = loadPrefs(KINDS_STORAGE_KEY);
const kindOn = (kind) => kindPrefs[kind] !== false;

// What a layer's mode filter depends on; null for layers that aren't a feed.
function layerKinds(name) {
  if (isBike(name)) return bikeSystem(name).kinds || ["bike"];
  return MODES.includes(name) ? feedKinds(name) : null;
}

// Puts the map and the panel in line with the switches and the mode filter.
function syncLayers() {
  for (const name in LAYERS) {
    const picked = layerPrefs[name] !== false;
    const inFilter = layerKinds(name)?.some(kindOn) ?? true;
    const on = picked && inFilter;
    if (on !== shownLayers[name]) {
      shownLayers[name] = on;
      if (on) {
        layers[name].addTo(map);
        if (MODES.includes(name) || isBike(name)) setLayerCount(name, "Loading…");
        LAYERS[name].start();
      } else {
        layers[name].remove();
        LAYERS[name].stop();
      }
    }
    if (!on) setLayerCount(name, picked ? "Mode off" : "Hidden");
    document.querySelector(`[data-layer-row="${name}"]`)?.classList.toggle("is-off", !on);
    const toggle = document.querySelector(`[data-layer-toggle="${name}"]`);
    if (toggle) toggle.checked = picked;
  }
  document.querySelectorAll("[data-kind]").forEach((el) => el.setAttribute("aria-pressed", kindOn(el.dataset.kind)));

  const selected = vehicles[selectedKey];
  if (selected && !kindOn(selected.route.kind)) closeTripPanel();
  syncAllVehicles();
  updateVehicleCounts();
  for (const name of BIKE_LAYERS) if (shownLayers[name]) renderBikes(name);
  renderStops();
  renderLines();
  const on = FEED_LAYERS.filter((name) => layerPrefs[name] !== false).length;
  document.getElementById("feeds-on").textContent = `${on} of ${FEED_LAYERS.length} on`;
}

function savePrefs() {
  localStorage.setItem(LAYERS_STORAGE_KEY, JSON.stringify(layerPrefs));
  localStorage.setItem(KINDS_STORAGE_KEY, JSON.stringify(kindPrefs));
  syncLayers();
}

function setFeeds(names, on) {
  for (const name of names) layerPrefs[name] = on(name);
  savePrefs();
}

// Just this feed, moving the map to it if none of it is in view.
function showOnly(name) {
  const kinds = layerKinds(name);
  if (!kinds.some(kindOn)) kinds.forEach((k) => (kindPrefs[k] = true));
  setFeeds([...FEED_LAYERS, ...BIKE_LAYERS], (other) => other === name);
  const places = isBike(name) ? bikePlaces(name) : Object.values(stopIndex[name]);
  const points = places.filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)).map((p) => [p.lat, p.lon]);
  if (points.length && !points.some((p) => map.getBounds().contains(p))) map.fitBounds(points, { padding: [40, 40] });
}

function setLayerCount(name, text) {
  const el = document.querySelector(`[data-layer-count="${name}"]`);
  if (el) el.textContent = text;
}

function markLive() {
  document.getElementById("update-time").textContent = `Live · ${new Date().toLocaleTimeString()}`;
}

// =========================
// PANEL
// =========================

// Every agency, LA Metro's first, in one searchable list. Bike share systems have their own.
const FEED_LAYERS = ["rail", "bus", ...OTHER_MODES];
const FEED_ICONS = { rail: "mdi-train", bus: "mdi-bus" };

// The agency's Wikimedia Commons logo, or an icon in its colour. A logo that
// fails to load swaps itself for the icon.
function agencyIcon(name, a) {
  const icon = isBike(name) ? KINDS[layerKinds(name).at(-1)].icon : FEED_ICONS[name] || KINDS[a.kind || "bus"].icon;
  const fallback = `<i class="mdi ${icon} layer-icon" style="color:${name === "rail" ? "var(--strong)" : esc(a.color)}" aria-hidden="true"></i>`;
  if (!a.logo || FEED_ICONS[name]) return fallback; // Metro's feeds share a logo, so icons tell them apart
  return `<img class="agency-logo" src="${esc(logoUrl(a.logo, 40))}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="${esc(fallback)}" onerror="this.outerHTML=this.dataset.fallback">`;
}

function feedRow(name, a) {
  return `
      <li class="agency-row" data-layer-row="${esc(name)}" data-search="${esc(`${a.name} ${a.short || ""} ${name}`.toLowerCase())}">
        <div class="form-check form-switch m-0 min-w-0">
          <input class="form-check-input" type="checkbox" role="switch" id="layer-${esc(name)}" data-layer-toggle="${esc(name)}" checked />
          <label class="form-check-label text-truncate" for="layer-${esc(name)}" title="${esc(a.name)}">
            ${agencyIcon(name, a)}${esc(a.short || a.name)}
          </label>
        </div>
        <span class="layer-count" data-layer-count="${esc(name)}">Loading…</span>
        <button type="button" class="feed-only" data-only="${esc(name)}" aria-label="Show only ${esc(a.name)}">Only</button>
      </li>`;
}

function renderFeedRows() {
  document.getElementById("feed-list").innerHTML = FEED_LAYERS.map((name) => feedRow(name, GTFS_RT_AGENCIES[name])).join("");
  document.getElementById("bike-list").innerHTML = BIKE_LAYERS.map((name) => feedRow(name, bikeSystem(name))).join("");
  document.getElementById("bike-group").hidden = !BIKE_LAYERS.length;

  const details = document.getElementById("feeds");
  const saved = localStorage.getItem(AGENCIES_OPEN_KEY);
  details.open = saved ? saved !== "false" : !matchMedia("(max-width: 600px)").matches; // closed at first on phones, where it would cover the map
  details.addEventListener("toggle", () => localStorage.setItem(AGENCIES_OPEN_KEY, details.open));

  document.querySelectorAll("[data-only]").forEach((el) => el.addEventListener("click", () => showOnly(el.dataset.only)));
  document.getElementById("feeds-all").addEventListener("click", () => setFeeds(FEED_LAYERS, () => true));
  document.getElementById("feeds-none").addEventListener("click", () => setFeeds(FEED_LAYERS, () => false));
  document.getElementById("feed-search").addEventListener("input", (e) => {
    const query = e.target.value.trim().toLowerCase();
    let found = 0;
    document.querySelectorAll("#feed-list .agency-row").forEach((row) => {
      row.hidden = !row.dataset.search.includes(query);
      if (!row.hidden) found++;
    });
    document.getElementById("feed-empty").hidden = found > 0;
  });
}

function renderModeFilter() {
  const box = document.getElementById("mode-filter");
  box.innerHTML = Object.entries(KINDS)
    .map(([kind, k]) => `<button type="button" class="mode-chip" data-kind="${kind}" aria-pressed="true"><i class="mdi ${k.icon}" aria-hidden="true"></i>${k.label}</button>`)
    .join("");
  box.querySelectorAll("[data-kind]").forEach((el) =>
    el.addEventListener("click", () => {
      kindPrefs[el.dataset.kind] = !kindOn(el.dataset.kind);
      savePrefs();
    })
  );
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

map.on("zoomend", () => {
  syncZoomClass();
  restyleLines();
});
map.on("moveend", () => {
  syncAllVehicles();
  renderStops();
});

map.on("click", closePanel);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePanel();
});

renderFeedRows();
renderModeFilter();
renderLegend();
loadStops(); // stop names for the side panel, even with the Stops layer off
syncZoomClass();

document.querySelectorAll("[data-layer-toggle]").forEach((el) =>
  el.addEventListener("change", () => {
    layerPrefs[el.dataset.layerToggle] = el.checked;
    savePrefs();
  })
);
syncLayers();

setInterval(prune, PRUNE_MS);
