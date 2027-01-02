// What every agency page shares (views/agency.html): the page's details, the API,
// route badges, times, and the small maps. Each tab's own script runs after this one.

const PAGE = JSON.parse(document.getElementById("page").textContent); // { id, section, item, agency, … } from server/pages.js
const AGENCY = PAGE.agency;
const CONTENT = document.getElementById("content");
const ZONE = "America/Los_Angeles";
const LIVE_REFRESH_MS = 20000;
const PAGE_SIZE = 100; // rows a long list shows at a time

document.querySelector(".nav-link.active")?.scrollIntoView({ block: "nearest", inline: "center" }); // tabs scroll on phones

// =========================
// DATA
// =========================

async function api(path, base = `/api/explore/${encodeURIComponent(PAGE.id)}`) {
  const res = await fetch(`${base}/${path}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status });
  return body;
}

const link = (section, item) => `/agencies/${encodeURIComponent(PAGE.id)}/${section}${item == null ? "" : `/${encodeURIComponent(item)}`}`;

function showError(err, retry) {
  console.error(err);
  CONTENT.innerHTML = `
    <div class="notice" role="alert">
      <p>Couldn’t load this page: ${esc(err.message)}.</p>
      <button type="button" class="btn btn-sm btn-outline-secondary">Try again</button>
    </div>`;
  CONTENT.querySelector("button").addEventListener("click", () => {
    CONTENT.innerHTML = `<p class="loading" role="status">Loading…</p>`;
    retry();
  });
}

// Loads a page's data and draws it. every: then again this often, while the tab is in view.
// A failed refresh leaves the last data up and says so.
async function load(get, draw, { every = 0 } = {}) {
  const slow = setTimeout(() => {
    const p = CONTENT.querySelector(".loading");
    if (p) p.textContent = "Loading the agency’s schedule… the first time can take a few seconds.";
  }, 1500);
  try {
    draw(await get());
  } catch (err) {
    return showError(err, () => load(get, draw, { every }));
  } finally {
    clearTimeout(slow);
  }
  if (!every) return;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      draw(await get());
    } catch (err) {
      console.error(err);
      const note = CONTENT.querySelector("[data-updated]");
      if (note) note.textContent = "Couldn’t refresh. Trying again soon.";
    }
  }, every);
}

// The page's filters live in the address, so a filtered page can be shared.
const params = new URLSearchParams(location.search);
function setParam(name, value) {
  if (value) params.set(name, value);
  else params.delete(name);
  history.replaceState(null, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
}

// =========================
// TIMES (always LA time)
// =========================

const clock = (unix) => new Date(unix * 1000).toLocaleTimeString("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });

// Seconds into the service day, which can run past midnight: 90600 -> "1:10 AM"
function dayClock(seconds) {
  const m = Math.floor(seconds / 60) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// "20270625" -> "Fri, Jun 25"
function dayName(date, options = { weekday: "short", month: "short", day: "numeric" }) {
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
}
const fullDate = (date) => dayName(date, { month: "short", day: "numeric", year: "numeric" });

function ago(unix, now) {
  const s = Math.max(0, now - unix);
  if (s < 90) return `${s} sec ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  return s < 172800 ? `${Math.round(s / 3600)} hr ago` : `${Math.round(s / 86400)} days ago`;
}

const plural = (n, one, many = `${one}s`) => `${formatCount(n)} ${n === 1 ? one : many}`;

// How a vehicle or departure is doing, as a coloured badge.
function delayBadge({ delay, canceled, skipped, live = true }) {
  if (canceled) return `<span class="feed-badge down">Canceled</span>`;
  if (skipped) return `<span class="feed-badge down">Skipped</span>`;
  if (!live) return `<span class="feed-badge">Scheduled</span>`;
  if (delay == null) return `<span class="feed-badge">Live</span>`;
  const min = Math.round(delay / 60);
  if (min >= 2) return `<span class="feed-badge warn">${min} min late</span>`;
  if (min <= -2) return `<span class="feed-badge early">${-min} min early</span>`;
  return `<span class="feed-badge ok">On time</span>`;
}

// =========================
// ROUTES
// =========================

// Black or white, whichever reads better on a colour.
function textOn(color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111827" : "#FFFFFF";
}

// A route's name, badge text and colours: LA Metro's lines are named in agencies.json, the rest in the GTFS.
function routeLook(route) {
  const line = AGENCY.lines[route.id];
  const short = route.short || route.desc || route.id;
  const color = line?.color || route.color || AGENCY.color;
  const word = /\d/.test(short) && short.length <= 8 ? AGENCY.routeWord : "";
  return {
    icon: line?.icon,
    badge: line?.badge || short,
    name: line?.name || `${word} ${short}`.trim(),
    desc: route.desc && route.desc !== short ? route.desc : "",
    color,
    text: (!line?.color && route.color && route.text) || textOn(color)
  };
}

function badge(route, { linked = true } = {}) {
  if (!route) return "";
  const html = routeBadge(routeLook(route), "ex-badge");
  return linked ? `<a class="badge-link" href="${esc(link("routes", route.id))}" title="${esc(routeLook(route).name)}">${html}</a>` : html;
}

function routeOptions(routes, selected, all) {
  const options = routes.map((r) => `<option value="${esc(r.id)}"${r.id === selected ? " selected" : ""}>${esc(routeLook(r).name)}${routeLook(r).desc ? ` · ${esc(routeLook(r).desc)}` : ""}</option>`);
  return (all ? `<option value="">${esc(all)}</option>` : "") + options.join("");
}

// =========================
// LISTS
// =========================

// Draws rows a page at a time, with a button for more.
function pagedList(node, rows, row, empty) {
  let shown = 0;
  node.innerHTML = rows.length ? `<ul class="rows"></ul>` : `<p class="empty">${esc(empty)}</p>`;
  const list = node.querySelector("ul");
  const more = () => {
    list.insertAdjacentHTML("beforeend", rows.slice(shown, shown + PAGE_SIZE).map(row).join(""));
    shown += PAGE_SIZE;
    node.querySelector(".more")?.remove();
    if (shown >= rows.length) return;
    node.insertAdjacentHTML("beforeend", `<button type="button" class="btn btn-outline-secondary more">Show more (${formatCount(rows.length - shown)} left)</button>`);
    node.querySelector(".more").addEventListener("click", more);
  };
  if (list) more();
}

// =========================
// MAPS
// Same keyless OpenStreetMap tiles as the main map. Returns { draw(items, paths) };
// items: [{ lat, lon, color, label (html), big }]
// =========================

function smallMap(node) {
  const map = L.map(node, { scrollWheelZoom: false, preferCanvas: true }).setView([34.05, -118.25], 10);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    className: "basemap",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let fitted = null;
  return {
    // key: move the view only when this changes, so a refresh doesn't undo the person's panning
    draw(items, { paths = [], color = AGENCY.color, key = "" } = {}) {
      if (map.getContainer().querySelector(".leaflet-popup") && fitted === key) return; // they're reading one
      layer.clearLayers();
      for (const points of paths) L.polyline(points, { color, weight: 5, opacity: 0.8, interactive: false }).addTo(layer);
      const placed = items.filter((i) => Number.isFinite(i.lat) && Number.isFinite(i.lon) && (i.lat || i.lon));
      for (const i of placed) {
        L.circleMarker([i.lat, i.lon], { radius: i.big ? 8 : 5, color: i.big ? "#fff" : i.color || color, weight: 2, fillColor: i.big ? i.color || color : "#fff", fillOpacity: 1 })
          .bindPopup(i.label)
          .addTo(layer);
      }
      const all = [...placed.map((i) => [i.lat, i.lon]), ...paths.flat()];
      if (fitted !== key && all.length) {
        fitted = key;
        map.fitBounds(all, { padding: [24, 24], maxZoom: 15 });
      }
    }
  };
}

function vehicleItem(v, route, now) {
  const look = route ? routeLook(route) : null;
  return {
    lat: v.lat,
    lon: v.lon,
    big: true,
    color: look?.color,
    label: `<strong>${esc(look?.name || "Not in service")}</strong>${v.headsign ? `<br>to ${esc(v.headsign)}` : ""}<br>Vehicle ${esc(v.label)}${v.time ? `, ${esc(ago(v.time, now))}` : ""}${v.trip ? `<br><a href="${esc(link("trips", v.trip))}">See trip</a>` : ""}`
  };
}

const stopItem = (s) => ({ lat: s.lat, lon: s.lon, label: `<a href="${esc(link("stops", s.id))}">${esc(s.name)}</a>` });

// One vehicle in a list. route: null on a route's own page, where the badge would repeat.
function vehicleRow(v, route, now) {
  const where = v.stop ? `${v.stopped ? "At" : "Next stop"} ${v.stop.name}` : "";
  const facts = [`Vehicle ${v.label}`, v.speed != null ? formatSpeed(v.speed) : "", v.time ? ago(v.time, now) : ""].filter(Boolean).join(" · ");
  const body = `
    ${route ? `<span class="row-badge">${badge(route, { linked: false })}</span>` : ""}
    <span class="row-main"><strong>${esc(v.headsign ? `To ${v.headsign}` : v.trip ? "On a trip" : "Not on a trip")}</strong><span>${esc(where)}</span><span>${esc(facts)}</span></span>
    ${v.trip ? `<span class="row-side">${delayBadge({ delay: v.delay })}</span>` : ""}`;
  return v.trip ? `<li><a class="row-link" href="${esc(link("trips", v.trip))}">${body}</a></li>` : `<li><div class="row-link">${body}</div></li>`;
}
