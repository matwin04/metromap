// /agencies/{id}/vehicles: every live vehicle, to search or filter by route.

let latest = null;
let vehicleMap = null;

function drawVehicles() {
  const { now, routes, vehicles } = latest;
  const q = document.getElementById("q").value.trim();
  const route = document.getElementById("route").value;
  const idle = document.getElementById("idle").checked;
  setParam("q", q);
  setParam("route", route);
  const byName = new Intl.Collator("en", { numeric: true });
  const name = (v) => (v.route ? routeLook(routes[v.route]).name : "~");
  const found = vehicles
    .filter((v) => (v.trip || idle) && (!route || v.route === route))
    .filter((v) => !q || `${v.label} ${v.headsign} ${v.stop?.name || ""}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => !a.trip - !b.trip || byName.compare(name(a), name(b)) || byName.compare(a.label, b.label));
  CONTENT.querySelector("[data-updated]").textContent = `${plural(found.length, "vehicle")}, updated ${clock(now)}`;
  vehicleMap.draw(found.map((v) => vehicleItem(v, routes[v.route], now)), { key: `${q}|${route}|${found.length > 0}` });
  // keep a list they've opened further open
  const open = document.querySelectorAll("#list li").length;
  pagedList(document.getElementById("list"), found, (v) => vehicleRow(v, routes[v.route], now), "No vehicles right now.");
  while (document.querySelectorAll("#list li").length < open && document.querySelector("#list .more")) document.querySelector("#list .more").click();
}

function vehiclesPage(data) {
  latest = data;
  const byName = new Intl.Collator("en", { numeric: true });
  const sorted = Object.values(data.routes).sort((a, b) => byName.compare(routeLook(a).name, routeLook(b).name));
  if (!vehicleMap) {
    CONTENT.innerHTML = `
      <div class="filters">
        <input type="search" class="form-control" id="q" placeholder="Find a vehicle, destination or stop" aria-label="Find a vehicle" value="${esc(params.get("q") || "")}" autocomplete="off" />
        <select class="form-select" id="route" aria-label="Route"></select>
      </div>
      <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="idle" /><label class="form-check-label" for="idle">Include vehicles not on a trip</label></div>
      <div class="small-map" id="map-vehicles" aria-label="Map of live vehicles"></div>
      <p class="count" data-updated></p>
      <div id="list"></div>`;
    vehicleMap = smallMap(document.getElementById("map-vehicles"));
    for (const id of ["q", "route", "idle"]) document.getElementById(id).addEventListener("input", drawVehicles);
  }
  const select = document.getElementById("route");
  const chosen = select.options.length ? select.value : params.get("route") || "";
  select.innerHTML = routeOptions(sorted, chosen, "All routes");
  drawVehicles();
}

load(() => api("vehicles"), vehiclesPage, { every: LIVE_REFRESH_MS });
