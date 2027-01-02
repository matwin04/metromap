// Feed check pages (views/feeds.html): /feeds/realtime and /feeds/schedules. Asks the server to check one
// agency at a time (/api/status/{agency}/{realtime|schedule}, server/status.js) and
// colours each feed by the level it gets back.

const KIND = document.body.dataset.check;
const REFRESH_MS = 60000;
const LABELS = { ok: "Working", warn: "Warning", down: "Down", checking: "Checking…" };
const ICONS = { ok: "mdi-check-circle", warn: "mdi-alert", down: "mdi-close-circle", checking: "mdi-dots-horizontal" };
const FEEDS = { vehicles: "Vehicle positions", trips: "Trip updates", alerts: "Alerts", main: "Main download", backup: "Backup download" };
const ORDER = ["down", "warn", "ok"];

const results = {}; // agency id -> { level, checks }
let agencies = [];
let running = false;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

function badge(level) {
  return el("span", { className: `feed-badge ${level}` }, el("i", { className: `mdi ${ICONS[level]}`, ariaHidden: "true" }), LABELS[level]);
}

// Gone if Commons can't serve it: the name is next to it anyway.
function logo(agency) {
  return el("img", { className: "feed-logo", src: logoUrl(agency.logo, 120), alt: "", onerror: (e) => e.target.remove() });
}

function age(seconds) {
  if (seconds == null) return null;
  if (seconds < 90) return `${seconds} sec old`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min old`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} hours old`;
  return `${Math.round(seconds / 86400)} days old`;
}

// "20270625" -> "Jun 25, 2027"
function day(yyyymmdd) {
  const d = new Date(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function facts(c) {
  if (KIND === "realtime") return [age(c.age)];
  return [
    c.start && c.end ? `${day(c.start)} to ${day(c.end)}` : null,
    c.routes ? `${c.routes.toLocaleString()} routes` : null,
    c.stops ? `${c.stops.toLocaleString()} stops` : null,
    c.bytes ? `${(c.bytes / 1e6).toFixed(1)} MB` : null
  ];
}

function feedRow(c) {
  return el(
    "li",
    {},
    badge(c.level),
    el(
      "div",
      { className: "min-w-0" },
      el("div", {}, el("strong", {}, FEEDS[c.feed] || c.feed), ` ${c.detail}`),
      el("div", { className: "feed-facts" }, facts(c).filter(Boolean).join(" · ")),
      el("a", { className: "feed-url", href: c.url, target: "_blank", rel: "noreferrer" }, c.url)
    )
  );
}

function agencyCard([id, agency]) {
  const r = results[id];
  const level = r?.level || "checking";
  return el(
    "section",
    { className: `feed-card ${level}` },
    el(
      "h2",
      {},
      el("a", { className: "feed-agency", href: `/agencies/${encodeURIComponent(id)}` }, agency.logo ? logo(agency) : null, agency.name),
      badge(level)
    ),
    r ? el("ul", {}, ...r.checks.map(feedRow)) : null
  );
}

function render() {
  // Problems first, then the order of agencies.json.
  const rank = ([id]) => (results[id] ? ORDER.indexOf(results[id].level) : ORDER.length);
  document.getElementById("agencies").replaceChildren(...[...agencies].sort((a, b) => rank(a) - rank(b)).map(agencyCard));

  const done = Object.values(results);
  const tally = (level) => done.filter((r) => r.level === level).length;
  const parts = [`${tally("ok")} working`, `${tally("warn")} with warnings`, `${tally("down")} down`];
  document.getElementById("summary").textContent = running
    ? `Checking… ${done.length} of ${agencies.length} agencies`
    : `${parts.join(" · ")} · checked ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

async function check(id) {
  try {
    const res = await fetch(`/api/status/${encodeURIComponent(id)}/${KIND}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    results[id] = body;
  } catch (err) {
    results[id] = { level: "down", checks: [{ feed: "Check failed", level: "down", detail: err.message, url: location.href }] };
  }
}

async function checkAll() {
  if (running) return;
  running = true;
  document.getElementById("recheck").disabled = true;
  render();
  // A few at a time: some schedule downloads are tens of MB.
  const queue = agencies.map(([id]) => id);
  const worker = async () => {
    while (queue.length) {
      await check(queue.shift());
      render();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  running = false;
  document.getElementById("recheck").disabled = false;
  render();
}

(async () => {
  try {
    const res = await fetch("/public/data/agencies.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    agencies = Object.entries((await res.json()).agencies).filter(([, a]) => a.type === "gtfs-rt");
  } catch (err) {
    document.getElementById("summary").textContent = `Couldn't load the agency list: ${err.message}`;
    return;
  }
  document.getElementById("recheck").addEventListener("click", checkAll);
  checkAll();
  if (KIND === "realtime") setInterval(() => document.hidden || checkAll(), REFRESH_MS);
})();
