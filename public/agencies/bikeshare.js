// /bikeshare/{id}: a share system's stations with live bike and dock counts, and a map of
// the bikes and scooters it has parked without a station.

const LEVEL = { ok: "#16A34A", low: "#F59E0B", empty: "#9CA3AF" };
let bikeMap = null;
let stations = [];
let rides = [];
let updated = null;

const stationItem = (s) => ({
  lat: s.lat,
  lon: s.lon,
  big: true,
  color: LEVEL[!s.open || !s.bikes ? "empty" : s.bikes <= 2 ? "low" : "ok"],
  label: `<strong>${esc(s.name)}</strong><br>${s.open ? `${plural(s.bikes, "bike")}, ${plural(s.docks, "open dock")}` : "Closed"}`
});

const rideItem = (r) => ({
  lat: r.lat,
  lon: r.lon,
  label: `<strong>${rideName(r)}</strong>${r.range == null ? "" : `<br>${rideRange(r)}`}${r.rent ? `<br><a href="${esc(r.rent)}" target="_blank" rel="noreferrer">Open in the ${esc(AGENCY.name)} app</a>` : ""}`
});

function drawBikes() {
  const q = document.getElementById("q").value.trim();
  const kind = document.getElementById("kind").value;
  setParam("q", q);
  setParam("kind", kind);
  const found = stations.filter((s) => kind !== "scooter" && `${s.name} ${s.address}`.toLowerCase().includes(q.toLowerCase()));
  const parked = rides.filter((r) => !kind || r.kind === kind);
  bikeMap.draw([...parked.map(rideItem), ...found.map(stationItem)], { key: `bikes|${q}|${kind}` });

  const counts = Object.entries(RIDES)
    .map(([k, { one, many }]) => [parked.filter((r) => r.kind === k).length, one, many])
    .filter(([n]) => n)
    .map(([n, one, many]) => plural(n, one, many));
  if (stations.length) counts.unshift(plural(found.length, "station"));
  CONTENT.querySelector("[data-updated]").textContent = `${counts.join(" and ") || "Nothing available"}, updated ${clock(updated || Date.now() / 1000)}`;
  if (!stations.length) return;
  pagedList(
    document.getElementById("list"),
    found,
    (s) => `
      <li><div class="row-link">
        <span class="row-main"><strong>${esc(s.name)}</strong><span>${esc(s.address)}</span></span>
        <span class="row-side">${s.open ? `<strong class="due">${plural(s.bikes, "bike")}</strong>${plural(s.docks, "open dock")}` : `<span class="feed-badge">Closed</span>`}</span>
      </div></li>`,
    "No station matches that."
  );
}

function bikePage(data) {
  stations = data.stations.sort((a, b) => a.name.localeCompare(b.name));
  rides = data.vehicles;
  updated = data.updated;
  const sum = (key) => formatCount(stations.reduce((n, s) => n + (s.open ? s[key] : 0), 0));
  if (!bikeMap) {
    CONTENT.innerHTML = `
      <ul class="tiles" id="tiles"></ul>
      <div class="small-map" id="map-bikes" aria-label="Map of ${esc(AGENCY.name)} bikes and scooters"></div>
      <div class="filters">
        <input type="search" class="form-control" id="q" placeholder="Find a station" aria-label="Find a station" value="${esc(params.get("q") || "")}" autocomplete="off" />
        <select class="form-select" id="kind" aria-label="Show">
          <option value="">Bikes and scooters</option>
          ${Object.entries(RIDES).map(([k, { label }]) => `<option value="${k}"${params.get("kind") === k ? " selected" : ""}>${label} only</option>`).join("")}
        </select>
      </div>
      <p class="count" data-updated></p>
      <div id="list"></div>`;
    bikeMap = smallMap(document.getElementById("map-bikes"));
    document.getElementById("q").addEventListener("input", drawBikes);
    document.getElementById("kind").addEventListener("change", drawBikes);
  }
  document.getElementById("q").hidden = !stations.length;
  document.getElementById("kind").hidden = !rides.length;
  const tiles = stations.length ? [[formatCount(stations.length), "Stations"], [sum("bikes"), "Bikes available"], [sum("docks"), "Open docks"]] : [];
  if (!stations.length || rides.length) {
    for (const [k, { label }] of Object.entries(RIDES)) tiles.push([formatCount(rides.filter((r) => r.kind === k).length), `${label} ${stations.length ? "on the street" : "available"}`]);
  }
  document.getElementById("tiles").innerHTML = tiles.map(([n, name]) => `<li><div><strong>${n}</strong>${name}</div></li>`).join("");
  drawBikes();
}

load(() => api(encodeURIComponent(PAGE.id), "/api/bikeshare"), bikePage, { every: 60000 });
