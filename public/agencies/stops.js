// /agencies/{id}/stops: every stop, to search or filter by route. /agencies/{id}/stops/{stop}:
// one stop's next departures.

function stopList({ routes, stops }) {
  const word = PAGE.stopsWord.toLowerCase().replace(/s$/, "");
  const list = stops.map(([id, name, lat, lon, served, code]) => ({ id, name, lat, lon, routes: served, code }));
  const byName = new Intl.Collator("en", { numeric: true });
  const sorted = Object.values(routes).sort((a, b) => byName.compare(routeLook(a).name, routeLook(b).name));
  CONTENT.innerHTML = `
    <div class="filters">
      <input type="search" class="form-control" id="q" placeholder="Find a ${word} by name or number" aria-label="Find a ${word}" value="${esc(params.get("q") || "")}" autocomplete="off" />
      <select class="form-select" id="route" aria-label="Route">${routeOptions(sorted, params.get("route"), "All routes")}</select>
    </div>
    <div class="small-map" id="map-stops" aria-label="Map of ${word}s"></div>
    <p class="count" role="status"></p>
    <div id="list"></div>`;
  const q = document.getElementById("q");
  const route = document.getElementById("route");
  const map = smallMap(document.getElementById("map-stops"));
  const draw = () => {
    setParam("q", q.value.trim());
    setParam("route", route.value);
    const words = q.value.toLowerCase().split(/[\s/&-]+/).filter(Boolean);
    const found = list.filter((s) => {
      const text = `${s.name} ${s.code || s.id}`.toLowerCase();
      return (!route.value || s.routes.includes(route.value)) && words.every((w) => text.includes(w));
    });
    CONTENT.querySelector(".count").textContent = plural(found.length, word);
    map.draw(found.map(stopItem), { key: `${q.value}|${route.value}` });
    pagedList(
      document.getElementById("list"),
      found,
      (s) => `
        <li><div class="row-link">
          <a class="row-main" href="${esc(link("stops", s.id))}"><strong>${esc(s.name)}</strong></a>
          <span class="row-side badges">${s.routes.map((r) => badge(routes[r])).join("")}</span>
        </div></li>`,
      `No ${word} matches that.`
    );
  };
  let typing;
  q.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(draw, 150);
  });
  route.addEventListener("change", draw);
  draw();
}

let stopMap = null;
function stopPage({ now, live, minutes, stop, serving, routes, departures }) {
  if (!stopMap) {
    document.title = `${stop.name} · ${AGENCY.name}`;
    CONTENT.innerHTML = `
      <header class="item-head"><div><h2>${esc(stop.name)}</h2>${stop.code ? `<p>Stop ${esc(stop.code)}</p>` : ""}</div></header>
      <p class="badges">${serving.map((r) => badge(routes[r])).join("")}</p>
      <div class="small-map short" id="map-stop" aria-label="Map of ${esc(stop.name)}"></div>
      <h3>Next departures</h3>
      <p class="count" data-updated></p>
      <div id="list"></div>`;
    stopMap = smallMap(document.getElementById("map-stop"));
    stopMap.draw([{ ...stopItem(stop), label: esc(stop.name), big: true }], { key: "stop" });
  }
  CONTENT.querySelector("[data-updated]").textContent = `Updated ${clock(now)}${live ? "" : ". Live times aren’t available, so these are scheduled."}`;
  pagedList(
    document.getElementById("list"),
    departures,
    (d) => {
      const at = d.time ?? d.scheduled;
      const moved = d.time != null && d.scheduled != null && Math.abs(d.time - d.scheduled) >= 60;
      return `
        <li><a class="row-link${d.canceled ? " off" : ""}" href="${esc(link("trips", d.trip))}">
          <span class="row-badge">${badge(routes[d.route], { linked: false })}</span>
          <span class="row-main"><strong>${esc(d.headsign || "Destination not given")}</strong><span>${clock(at)}${moved ? `, scheduled ${clock(d.scheduled)}` : ""}</span></span>
          <span class="row-side">${d.canceled ? "" : `<strong class="due">${formatMinutes(at, now)}</strong>`}${delayBadge({ ...d, live: d.time != null })}</span>
        </a></li>`;
    },
    `No departures in the next ${Math.round(minutes / 60)} hours.`
  );
}

if (PAGE.item == null) load(() => api("stops"), stopList);
else load(() => api(`stops/${encodeURIComponent(PAGE.item)}`), stopPage, { every: LIVE_REFRESH_MS });
