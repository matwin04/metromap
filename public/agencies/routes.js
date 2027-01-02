// /agencies/{id}/routes: every route. /agencies/{id}/routes/{route}: one route's
// stops each way, and the vehicles on it now.

function routeList({ routes }) {
  CONTENT.innerHTML = `
    <div class="filters">
      <input type="search" class="form-control" id="q" placeholder="Find a route" aria-label="Find a route" value="${esc(params.get("q") || "")}" autocomplete="off" />
    </div>
    <p class="count" role="status"></p>
    <div id="list"></div>`;
  const input = document.getElementById("q");
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    setParam("q", input.value.trim());
    const found = routes.filter((r) => {
      const look = routeLook(r);
      return !q || [look.name, look.desc, ...Object.values(r.to)].join(" ").toLowerCase().includes(q);
    });
    CONTENT.querySelector(".count").textContent = plural(found.length, "route");
    pagedList(
      document.getElementById("list"),
      found,
      (r) => {
        const look = routeLook(r);
        const ends = Object.values(r.to).filter(Boolean).join(" ↔ ");
        const service = r.trips ? `${plural(r.trips, "trip")} today, ${dayClock(r.first)} to ${dayClock(r.last)}` : "No trips today";
        return `
          <li><a class="row-link" href="${esc(link("routes", r.id))}">
            <span class="row-badge">${badge(r, { linked: false })}</span>
            <span class="row-main"><strong>${esc(look.icon ? look.name : ends || look.desc || look.name)}</strong><span>${esc(look.icon ? ends : ends ? look.desc : "")}</span></span>
            <span class="row-side">${esc(service)}</span>
          </a></li>`;
      },
      "No route matches that."
    );
  };
  input.addEventListener("input", draw);
  draw();
}

function routePage(data) {
  const { route, directions, paths } = data;
  const look = routeLook(route);
  document.title = `${look.name} · ${AGENCY.name}`;
  const way = (d) => (d.headsign ? `To ${d.headsign}` : "Stops");
  let current = Math.max(0, directions.findIndex((d) => d.dir === params.get("dir")));

  CONTENT.innerHTML = `
    <header class="item-head">${badge(route, { linked: false })}<div><h2>${esc(look.name)}</h2>${look.desc ? `<p>${esc(look.desc)}</p>` : ""}</div></header>
    <p><a class="btn btn-outline-secondary" href="${esc(`${link("schedules")}?route=${encodeURIComponent(route.id)}`)}"><i class="mdi mdi-timetable" aria-hidden="true"></i> Timetable</a></p>
    <div class="small-map" id="map-route" aria-label="Map of ${esc(look.name)}"></div>
    <h3>Vehicles now</h3>
    <div id="vehicles"><p class="loading">Loading…</p></div>
    <h3>${esc(PAGE.stopsWord)}</h3>
    <div class="btn-group ways" role="group" aria-label="Direction">${directions.map((d, i) => `<button type="button" class="btn btn-outline-secondary" data-way="${i}">${esc(way(d))}</button>`).join("")}</div>
    <div id="stops"></div>`;

  const map = smallMap(document.getElementById("map-route"));
  let vehicles = [];
  let now = 0;
  const drawMap = () => {
    const stops = directions[current]?.stops || [];
    map.draw([...stops.map(stopItem), ...vehicles.map((v) => vehicleItem(v, route, now))], { paths, color: look.color, key: "route" });
  };
  const drawStops = () => {
    CONTENT.querySelectorAll("[data-way]").forEach((b, i) => {
      b.classList.toggle("active", i === current);
      b.setAttribute("aria-pressed", i === current);
    });
    const d = directions[current];
    document.getElementById("stops").innerHTML = d
      ? `<p class="count">${d.trips.length ? `${plural(d.trips.length, "trip")} today` : "No trips today"}, ${plural(d.stops.length, "stop")}</p>
         <ol class="line-stops" style="--route:${esc(look.color)}">${d.stops.map((s) => `<li><a href="${esc(link("stops", s.id))}">${esc(s.name)}</a></li>`).join("")}</ol>`
      : `<p class="empty">The schedule has no stops for this route.</p>`;
    drawMap();
  };
  CONTENT.querySelectorAll("[data-way]").forEach((b) =>
    b.addEventListener("click", () => {
      current = Number(b.dataset.way);
      setParam("dir", directions[current].dir);
      drawStops();
    })
  );
  drawStops();

  const refresh = async () => {
    const node = document.getElementById("vehicles");
    try {
      const all = await api("vehicles");
      now = all.now;
      vehicles = all.vehicles.filter((v) => v.route === route.id && v.trip);
      pagedList(node, vehicles, (v) => vehicleRow(v, null, now), "No vehicles on this route right now.");
      drawMap();
    } catch (err) {
      console.error(err);
      if (!vehicles.length) node.innerHTML = `<p class="empty">Couldn’t load live vehicles: ${esc(err.message)}.</p>`;
    }
  };
  refresh();
  setInterval(() => document.hidden || refresh(), LIVE_REFRESH_MS);
}

if (PAGE.item == null) load(() => api("routes"), routeList);
else load(() => api(`routes/${encodeURIComponent(PAGE.item)}`), routePage);
