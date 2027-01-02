// =========================
// BIKE + SCOOTER SHARE
// Each system in data/bikeshare.json is its own layer, "gbfs-{id}". The server reads its
// GBFS feed (server/gbfs.js); stations with live counts, and bikes and scooters parked
// without a station, are polled while the layer is on.
// =========================

const BIKE_LAYERS = Object.keys(BIKE_SYSTEMS).map((id) => `gbfs-${id}`);
const isBike = (layer) => BIKE_LAYERS.includes(layer);
const bikeSystem = (layer) => BIKE_SYSTEMS[layer.slice("gbfs-".length)];

// layer -> { spots, updated, loaded }; spots: key -> { info, ride, marker, label }, ride false for a station.
const bikeData = Object.fromEntries(BIKE_LAYERS.map((layer) => [layer, { spots: {}, updated: null, loaded: false }]));
const bikeTimers = {}; // layer -> interval while it's on

const bikePlaces = (layer) => Object.values(bikeData[layer].spots).map((s) => s.info);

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
    const res = await fetch(`/api/bikeshare/${encodeURIComponent(layer.slice("gbfs-".length))}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { stations, vehicles, updated } = await res.json();
    const data = bikeData[layer];
    const old = data.spots;
    data.spots = {};
    for (const info of stations) data.spots[`station:${info.id}`] = { ...old[`station:${info.id}`], info, ride: false };
    for (const info of vehicles) data.spots[`ride:${info.id}`] = { ...old[`ride:${info.id}`], info, ride: true };
    for (const key in old) if (!data.spots[key]) hideBike(layer, old[key]); // rented, or gone
    data.updated = updated;
    data.loaded = true;
    if (bikeTimers[layer]) renderBikes(layer); // may have been switched off mid-fetch
  } catch (err) {
    console.error(`${bikeSystem(layer).name} feed failed:`, err);
    if (bikeTimers[layer]) setLayerCount(layer, "Unavailable");
  }
}

// =========================
// MARKERS
// =========================

const bikeLevel = (s) => (!s.open ? "closed" : s.bikes === 0 ? "empty" : s.bikes <= 2 ? "low" : "ok");

function bikeIcon(layer, { info, ride }) {
  const html = ride
    ? `<span class="bike-pin ride" style="--route:${esc(bikeSystem(layer).color)}"><i class="mdi ${RIDES[info.kind].icon}" aria-hidden="true"></i></span>`
    : `<span class="bike-pin ${bikeLevel(info)}">${info.open ? info.bikes : "×"}</span>`;
  return L.divIcon({ className: "vm-anchor", iconSize: [0, 0], html });
}

function hideBike(layer, spot) {
  if (spot.marker) layers[layer].removeLayer(spot.marker); // marker.remove() would leave it in the layer
  spot.marker = null;
}

// Draws what the mode filter includes. Stations count as bikes.
function renderBikes(layer) {
  const { spots, loaded } = bikeData[layer];
  if (!loaded) return;
  let bikes = 0;
  let rides = false;
  for (const [key, spot] of Object.entries(spots)) {
    const { info, ride } = spot;
    if (!kindOn(ride ? info.kind : "bike")) {
      hideBike(layer, spot);
      continue;
    }
    const label = ride ? info.kind : `${bikeLevel(info)}:${info.bikes}`;
    bikes += ride ? 1 : info.bikes;
    rides ||= ride;
    if (!spot.marker) {
      spot.marker = L.marker([info.lat, info.lon], { icon: bikeIcon(layer, spot), keyboard: false, zIndexOffset: -500 })
        .bindPopup(() => bikePopup(layer, key), { className: "app-popup", maxWidth: 260 })
        .addTo(layers[layer]);
    } else {
      spot.marker.setLatLng([info.lat, info.lon]);
      if (spot.label !== label) spot.marker.setIcon(bikeIcon(layer, spot));
      if (spot.marker.isPopupOpen()) spot.marker.setPopupContent(bikePopup(layer, key));
    }
    spot.label = label;
  }
  setLayerCount(layer, `${formatCount(bikes)} ${rides ? "available" : "bikes"}`);
}

function bikePopup(layer, key) {
  const { info, ride } = bikeData[layer].spots[key];
  return ride ? ridePopup(layer, info) : stationPopup(layer, info);
}

function ridePopup(layer, r) {
  const { name, color } = bikeSystem(layer);
  const { updated } = bikeData[layer];
  return `
    <div class="bp">
      <div class="bp-kicker" style="color:${esc(color)}">${esc(name)}</div>
      <div class="bp-title">${rideName(r)}</div>
      ${r.range == null ? "" : `<div class="bp-sub">${rideRange(r)}</div>`}
      ${r.rent ? `<div class="bp-sub mt-2"><a href="${esc(r.rent)}" target="_blank" rel="noreferrer">Open in the ${esc(name)} app</a></div>` : ""}
      <div class="bp-foot">Updated ${updated ? formatClock(updated) : "—"}</div>
    </div>`;
}

function stationPopup(layer, s) {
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
