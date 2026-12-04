// =========================
// METRO BIKE SHARE (GBFS)
// Station locations come from station_information.json, live bike and dock
// counts from station_status.json, both polled while the layer is on.
// =========================

const bikeStations = {}; // station_id -> { info, status, marker, level, label }
let bikeTimer = null;
let bikeInfoLoadedAt = 0;

async function fetchGbfs(file) {
  const res = await fetch(GBFS_BASE + file, { cache: "no-store" });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const json = await res.json();
  return json.data?.stations || [];
}

function startBikes() {
  if (bikeTimer) return;
  refreshBikes();
  bikeTimer = setInterval(refreshBikes, BIKE_STATUS_REFRESH_MS);
}

function stopBikes() {
  clearInterval(bikeTimer);
  bikeTimer = null;
}

async function refreshBikes() {
  try {
    if (Date.now() - bikeInfoLoadedAt > BIKE_INFO_REFRESH_MS) {
      for (const info of await fetchGbfs("station_information.json")) {
        const id = String(info.station_id);
        bikeStations[id] = { ...bikeStations[id], info };
      }
      bikeInfoLoadedAt = Date.now();
    }

    for (const status of await fetchGbfs("station_status.json")) {
      const station = bikeStations[String(status.station_id)];
      if (station) station.status = status;
    }

    if (bikeTimer) renderBikeStations(); // layer may have been switched off mid-fetch
  } catch (err) {
    console.error("Metro Bike Share feed failed:", err);
    setLayerCount("bike", "Feed unavailable");
  }
}

// =========================
// MARKERS
// =========================

function bikeSummary(station) {
  const s = station.status || {};
  const open = s.is_installed !== 0 && s.is_installed !== false && s.is_renting !== 0 && s.is_renting !== false;
  const bikes = Number(s.num_bikes_available) || 0;
  const docks = Number(s.num_docks_available) || 0;
  const level = !open ? "closed" : bikes === 0 ? "empty" : bikes <= 2 ? "low" : "ok";
  return { open, bikes, docks, level };
}

function bikeIcon(summary) {
  return L.divIcon({
    className: "vm-anchor",
    iconSize: [0, 0],
    html: `<span class="bike-pin ${summary.level}">${summary.open ? summary.bikes : "×"}</span>`
  });
}

function renderBikeStations() {
  let stations = 0;
  let bikes = 0;

  for (const id in bikeStations) {
    const station = bikeStations[id];
    const { lat, lon } = station.info || {};
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const summary = bikeSummary(station);
    const label = `${summary.level}:${summary.bikes}`;
    stations++;
    bikes += summary.bikes;

    if (!station.marker) {
      station.marker = L.marker([lat, lon], { icon: bikeIcon(summary), keyboard: false, zIndexOffset: -500 })
        .bindPopup(() => bikePopup(id), { className: "app-popup", maxWidth: 260 })
        .addTo(layers.bike);
    } else {
      station.marker.setLatLng([lat, lon]);
      if (station.label !== label) station.marker.setIcon(bikeIcon(summary));
      if (station.marker.isPopupOpen()) station.marker.setPopupContent(bikePopup(id));
    }
    station.label = label;
  }

  setLayerCount("bike", `${formatCount(stations)} stations · ${formatCount(bikes)} bikes`);
}

function bikePopup(id) {
  const station = bikeStations[id];
  const { info = {}, status = {} } = station;
  const summary = bikeSummary(station);

  // BCycle reports e-bikes vs classic bikes here; other GBFS feeds may not.
  const types = status.num_bikes_available_types;
  const breakdown =
    types && typeof types === "object"
      ? Object.entries(types)
          .filter(([, n]) => Number(n) > 0)
          .map(([type, n]) => `${n} ${esc(type)}`)
          .join(" · ")
      : "";

  const updated = status.last_reported ? formatClock(status.last_reported) : "—";
  const statusBadge = summary.open
    ? `<span class="badge text-bg-success">Open</span>`
    : `<span class="badge text-bg-secondary">Closed</span>`;

  return `
    <div class="bp">
      <div class="d-flex align-items-start justify-content-between gap-2">
        <div class="min-w-0">
          <div class="bp-kicker">Metro Bike Share</div>
          <div class="bp-title">${esc(info.name || `Station ${id}`)}</div>
          ${info.address ? `<div class="bp-sub">${esc(info.address)}</div>` : ""}
        </div>
        ${statusBadge}
      </div>
      <div class="row g-2 mt-1 text-center">
        <div class="col"><div class="bp-stat"><strong>${summary.bikes}</strong><span>Bikes</span></div></div>
        <div class="col"><div class="bp-stat"><strong>${summary.docks}</strong><span>Docks</span></div></div>
      </div>
      ${breakdown ? `<div class="bp-sub mt-2">${breakdown}</div>` : ""}
      <div class="bp-foot">Updated ${updated}</div>
    </div>`;
}
