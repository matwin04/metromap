// =========================
// HELPERS
// Small formatting helpers shared by every layer.
// =========================

// Escape feed data before it goes into an HTML string.
function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatClock(unixSeconds) {
  return new Date(unixSeconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// GTFS clock times ("17:05:00", or past midnight as "25:10:00") to "5:05 PM".
function formatGtfsTime(hms) {
  const [h, m] = String(hms).split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hms);
  const d = new Date();
  d.setHours(h % 24, m, 0, 0);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const MPS_TO_MPH = 2.23694;

function formatSpeed(metersPerSecond) {
  return metersPerSecond != null ? `${Math.round(metersPerSecond * MPS_TO_MPH)} mph` : "—";
}

function formatMinutes(unixSeconds, now = Date.now() / 1000) {
  const mins = Math.max(0, Math.round((unixSeconds - now) / 60));
  return mins <= 0 ? "Now" : `${mins} min`;
}

function formatCount(n) {
  return Number(n || 0).toLocaleString();
}

// What share systems park on the street (kinds from server/gbfs.js).
const RIDES = {
  bike: { one: "bike", many: "bikes", label: "Bikes", icon: "mdi-bike" },
  scooter: { one: "scooter", many: "scooters", label: "Scooters", icon: "mdi-scooter" }
};

const rideName = (r) => (r.kind === "scooter" ? "Scooter" : r.electric ? "E-bike" : "Bike");
const rideRange = (r) => (r.range == null ? "" : `${Math.round(r.range / 1609.34)} mi of battery left`);

// Inline style for a route's colours (CSS uses --route, and --route-text when the
// agency gives a text colour).
function routeStyle(route) {
  return `--route:${esc(route.color)}${route.text ? `;--route-text:${esc(route.text)}` : ""}`;
}

// Route badge: the official line icon when there is one, otherwise a coloured pill.
function routeBadge(route, cls = "") {
  return route.icon
    ? `<img class="route-icon ${cls}" src="${esc(route.icon)}" alt="${esc(route.name)}">`
    : `<span class="badge route-pill ${cls}" style="${routeStyle(route)}">${esc(route.badge)}</span>`;
}

// A Wikimedia Commons Special:FilePath logo URL, as a PNG thumbnail this many
// pixels wide (Commons renders SVGs to PNG on request).
function logoUrl(url, width) {
  return url.includes("Special:FilePath/") ? `${url}?width=${width}` : url;
}
