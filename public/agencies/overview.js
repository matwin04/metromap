// An agency's first page: what it runs, whether its feeds work, and where its vehicles are.

const LEVELS = { ok: ["Working", "mdi-check-circle"], warn: ["Warning", "mdi-alert"], down: ["Down", "mdi-close-circle"] };
const FEED_NAMES = { vehicles: "Vehicle positions", trips: "Trip updates", alerts: "Alerts" };

const TILES = [
  ["routes", "Routes"],
  ["stops", PAGE.stopsWord],
  ["schedules", "Trips today"],
  ["vehicles", "Vehicles on trips"],
  ...(PAGE.hasAlerts ? [["alerts", "Alerts"]] : [])
];

CONTENT.innerHTML = `
  <ul class="tiles">${TILES.map(([id, name]) => `<li><a href="${esc(link(id))}"><strong data-tile="${id}">…</strong>${esc(name)}</a></li>`).join("")}</ul>
  <div class="small-map" id="map-vehicles" aria-label="Map of live vehicles"></div>
  <section class="feed-card">
    <h2>Feeds</h2>
    <ul id="feeds"></ul>
  </section>`;

const tile = (id, value) => (CONTENT.querySelector(`[data-tile="${id}"]`).textContent = value == null ? "—" : formatCount(value));
const map = smallMap(document.getElementById("map-vehicles"));

const feedRows = {};
function feedRow(key, level, name, detail, href) {
  const [label, icon] = LEVELS[level];
  feedRows[key] = `<li><span class="feed-badge ${level}"><i class="mdi ${icon}" aria-hidden="true"></i>${label}</span><div><strong>${esc(name)}</strong> ${esc(detail)} <a href="${href}">Details</a></div></li>`;
  document.getElementById("feeds").innerHTML = ["schedule", "vehicles", "trips", "alerts"].map((k) => feedRows[k] || "").join("");
}

async function schedule() {
  try {
    const s = await api("summary");
    tile("routes", s.routes);
    tile("stops", s.stops);
    tile("schedules", s.days[0].trips);
    const dates = s.start && s.end ? `${fullDate(s.start)} to ${fullDate(s.end)}` : "No dates";
    if (!s.end || s.end < s.today) feedRow("schedule", "down", "Schedule", `Expired. Ran ${dates}.`, "/feeds/schedules");
    else if (!s.days[0].trips) feedRow("schedule", "warn", "Schedule", `No trips today. Runs ${dates}.`, "/feeds/schedules");
    else feedRow("schedule", "ok", "Schedule", `Runs ${dates}.`, "/feeds/schedules");
  } catch (err) {
    console.error(err);
    for (const id of ["routes", "stops", "schedules"]) tile(id, null);
    feedRow("schedule", "down", "Schedule", `${err.message}.`, "/feeds/schedules");
  }
}

async function vehicles() {
  try {
    const { now, routes, vehicles } = await api("vehicles");
    const running = vehicles.filter((v) => v.trip);
    tile("vehicles", running.length);
    map.draw(running.map((v) => vehicleItem(v, routes[v.route], now)), { key: running.length ? "vehicles" : "" });
  } catch (err) {
    console.error(err);
    tile("vehicles", null);
  }
}

async function realtime() {
  try {
    const { checks } = await api("realtime", `/api/status/${encodeURIComponent(PAGE.id)}`);
    for (const c of checks) feedRow(c.feed, c.level, FEED_NAMES[c.feed] || c.feed, `${c.detail}.`, "/feeds/realtime");
  } catch (err) {
    console.error(err);
  }
}

async function alerts() {
  if (PAGE.hasAlerts) tile("alerts", await api("alerts").then((a) => a.alerts.length, () => null));
}

const live = () => Promise.all([vehicles(), realtime(), alerts()]);
schedule();
live();
setInterval(() => document.hidden || live(), LIVE_REFRESH_MS);
