// =========================
// BIKE SHARE
// Each system in data/bikeshare.json is its own layer, "gbfs-{id}". The server reads its
// GBFS feed (server/gbfs.js); stations and live counts are polled while the layer is on.
// =========================

const BIKE_LAYERS = Object.keys(BIKE_SYSTEMS).map((id) => `gbfs-${id}`);
const isBike = (layer) => BIKE_LAYERS.includes(layer);
const bikeSystem = (layer) => BIKE_SYSTEMS[layer.slice("gbfs-".length)];

const bikeStations = Object.fromEntries(BIKE_LAYERS.map((layer) => [layer, {}])); // layer -> station id -> { info, marker, label }
const bikeTimers = {}; // layer -> interval while it's on

function startBikes(layer) {
  if (bikeTimers[layer]) return;
  refreshBikes(layer);
  bikeTimers[layer] = setInterval(() => refreshBikes(layer), BIKE_REFRESH_MS);
}

function stopBikes(layer) {
  clearInterval(bikeTimers[layer]);
  delete bikeTimers[layer];
}

async function refreshBikes(layer) {
  try {
    const res = await fetch(`/api/bikeshare/${encodeURIComponent(layer.slice("gbfs-".length))}/stations`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { stations } = await res.json();
    const known = bikeStations[layer];
    for (const info of stations) known[info.id] = { ...known[info.id], info };
    if (bikeTimers[layer]) renderBikeStations(layer); // may have been switched off mid-fetch
  } catch (err) {
    console.error(`${bikeSystem(layer).name} feed failed:`, err);
    if (bikeTimers[layer]) setLayerCount(layer, "Unavailable");
  }
}

// =========================
// MARKERS
// =========================

const bikeLevel = (s) => (!s.open ? "closed" : s.bikes === 0 ? "empty" : s.bikes <= 2 ? "low" : "ok");

function bikeIcon(s) {
  return L.divIcon({
    className: "vm-anchor",
    iconSize: [0, 0],
    html: `<span class="bike-pin ${bikeLevel(s)}">${s.open ? s.bikes : "×"}</span>`
  });
}

function renderBikeStations(layer) {
  let bikes = 0;
  for (const [id, station] of Object.entries(bikeStations[layer])) {
    const s = station.info;
    const label = `${bikeLevel(s)}:${s.bikes}`;
    bikes += s.bikes;
    if (!station.marker) {
      station.marker = L.marker([s.lat, s.lon], { icon: bikeIcon(s), keyboard: false, zIndexOffset: -500 })
        .bindPopup(() => bikePopup(layer, id), { className: "app-popup", maxWidth: 260 })
        .addTo(layers[layer]);
    } else {
      station.marker.setLatLng([s.lat, s.lon]);
      if (station.label !== label) station.marker.setIcon(bikeIcon(s));
      if (station.marker.isPopupOpen()) station.marker.setPopupContent(bikePopup(layer, id));
    }
    station.label = label;
  }
  setLayerCount(layer, `${formatCount(bikes)} bikes`);
}

function bikePopup(layer, id) {
  const s = bikeStations[layer][id].info;
  const breakdown = Object.entries(s.types)
    .filter(([, n]) => Number(n) > 0)
    .map(([type, n]) => `${Number(n)} ${esc(type)}`)
    .join(" · ");
  const statusBadge = s.open ? `<span class="badge text-bg-success">Open</span>` : `<span class="badge text-bg-secondary">Closed</span>`;

  return `
    <div class="bp">
      <div class="d-flex align-items-start justify-content-between gap-2">
        <div class="min-w-0">
          <div class="bp-kicker">${esc(bikeSystem(layer).name)}</div>
          <div class="bp-title">${esc(s.name)}</div>
          ${s.address ? `<div class="bp-sub">${esc(s.address)}</div>` : ""}
        </div>
        ${statusBadge}
      </div>
      <div class="row g-2 mt-1 text-center">
        <div class="col"><div class="bp-stat"><strong>${s.bikes}</strong><span>Bikes</span></div></div>
        <div class="col"><div class="bp-stat"><strong>${s.docks}</strong><span>Docks</span></div></div>
      </div>
      ${breakdown ? `<div class="bp-sub mt-2">${breakdown}</div>` : ""}
      <div class="bp-foot">Updated ${s.reported ? formatClock(s.reported) : "—"}</div>
    </div>`;
}
