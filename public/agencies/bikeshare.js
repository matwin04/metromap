// /bikeshare/{id}: a bike share system's stations, with live bike and dock counts.

const LEVEL = { ok: "#16A34A", low: "#F59E0B", empty: "#9CA3AF" };
let bikeMap = null;
let stations = [];

function drawStations() {
  const q = document.getElementById("q").value.trim();
  setParam("q", q);
  const found = stations.filter((s) => `${s.name} ${s.address}`.toLowerCase().includes(q.toLowerCase()));
  bikeMap.draw(
    found.map((s) => ({
      lat: s.lat,
      lon: s.lon,
      big: true,
      color: LEVEL[!s.open || !s.bikes ? "empty" : s.bikes <= 2 ? "low" : "ok"],
      label: `<strong>${esc(s.name)}</strong><br>${s.open ? `${plural(s.bikes, "bike")}, ${plural(s.docks, "open dock")}` : "Closed"}`
    })),
    { key: `bikes|${q}` }
  );
  CONTENT.querySelector("[data-updated]").textContent = `${plural(found.length, "station")}, updated ${clock(Date.now() / 1000)}`;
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
  const sum = (key) => formatCount(stations.reduce((n, s) => n + (s.open ? s[key] : 0), 0));
  if (!bikeMap) {
    CONTENT.innerHTML = `
      <ul class="tiles" id="tiles"></ul>
      <div class="small-map" id="map-bikes" aria-label="Map of bike share stations"></div>
      <div class="filters"><input type="search" class="form-control" id="q" placeholder="Find a station" aria-label="Find a station" value="${esc(params.get("q") || "")}" autocomplete="off" /></div>
      <p class="count" data-updated></p>
      <div id="list"></div>`;
    bikeMap = smallMap(document.getElementById("map-bikes"));
    document.getElementById("q").addEventListener("input", drawStations);
  }
  document.getElementById("tiles").innerHTML = [[formatCount(stations.length), "Stations"], [sum("bikes"), "Bikes available"], [sum("docks"), "Open docks"]]
    .map(([n, name]) => `<li><div><strong>${n}</strong>${name}</div></li>`)
    .join("");
  drawStations();
}

load(() => api(`${encodeURIComponent(PAGE.id)}/stations`, "/api/bikeshare"), bikePage, { every: 60000 });
