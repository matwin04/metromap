// main.js
// Express server for the map: renders the pages (views/), serves their files
// (public/) and the small API they need (modules in server/).
// Runs locally with `npm start` and on Vercel (vercel.json routes everything here).
//
//   GET /, /feeds/…, /agencies/…, /bikeshare/…   the pages
//   GET /public/…                           styles, scripts, images and data
//   GET /api/gtfsrt                         agencies with GTFS-realtime feeds
//   GET /api/gtfsrt/:agency/:feed           decoded feed as JSON (vehicles | trips | alerts)
//                                           ?routes=20280,20281 keeps only those routes
//   GET /api/static/:agency/stops           stops, routes and stop id aliases (from the static GTFS)
//   GET /api/static/:agency/lines           tracks of the agency's rail lines (from shapes.txt)
//   GET /api/static/:agency/trips/:trip     a trip's scheduled stop times
//   GET /api/static/:agency/stops/:stop/departures   scheduled departures around now (?minutes=90)
//   GET /api/status/:agency/realtime        is each GTFS-realtime feed up, fresh and usable? (/feeds/realtime)
//   GET /api/status/:agency/schedule        is each static GTFS download up and current? (/feeds/schedules)
//   GET /api/explore/:agency/…              what the agency pages show (server/explore.js): summary, routes,
//                                           routes/:route (?date=YYYYMMDD), stops, stops/:stop, vehicles, trips/:trip, alerts
//   GET /api/bikeshare/:system              a bike share system's stations with live counts, and the bikes and
//                                           scooters it has parked without stations (server/gbfs.js)
//   GET /public/data/agencies.json          every agency: names, colours, logos, feed URLs (static file)
import express from "express";
import { engine } from "express-handlebars";
import path from "path";
import { fileURLToPath } from "url";
import { AGENCY_DATA } from "./server/agencies.js";
import { AGENCIES, FEED_TYPES, FeedError, filterRoutes, getFeed } from "./server/gtfsrt.js";
import { agencyAlerts, agencyRoutes, agencyStops, agencySummary, agencyVehicles, routeTimetable, stopBoard, tripDetail, tripsWithRoutes } from "./server/explore.js";
import { BIKE_SYSTEMS, bikeShare } from "./server/gbfs.js";
import { realtimeStatus, scheduleStatus } from "./server/status.js";
import { linesFile, stopDepartures, stopsFile, tripSchedule } from "./server/gtfs-static.js";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// =============================================
// SETUP: template engine and static files
// Pages are templates in views/ (Handlebars, .html). On Vercel the CDN serves
// /public, see vercel.json.
// =============================================

const PUBLIC_DIR = path.join(__dirname, "public");
const VIEWS_DIR = path.join(__dirname, "views");
const PARTIALS_DIR = path.join(VIEWS_DIR, "partials");

app.engine("html", engine({ extname: ".html", defaultLayout: false, partialsDir: PARTIALS_DIR }));
app.set("view engine", "html");
app.set("views", VIEWS_DIR);

app.use("/public/data", express.static(path.join(PUBLIC_DIR, "data"), { maxAge: "1h" }));
app.use("/public", express.static(PUBLIC_DIR));

// =============================================
// PAGES: templates in views/
// =============================================

app.get("/", (req, res) => {
  res.render("index", { title: "LA Transit Live" });
});

app.get("/feeds/realtime", (req, res) => {
  res.render("feeds", { title: "Realtime feeds · LA Transit Live", kind: "realtime", realtime: true });
});
app.get("/feeds/schedules", (req, res) => {
  res.render("feeds", { title: "Schedule feeds · LA Transit Live", kind: "schedule", schedules: true });
});
// where these pages used to be
app.get("/feeds/realtime.html", (req, res) => res.redirect(301, "/feeds/realtime"));
app.get("/feeds/schedules.html", (req, res) => res.redirect(301, "/feeds/schedules"));

// Commons turns its SVG logos into PNGs at the width asked for
const logo = (url) => (url?.includes("Special:FilePath/") ? `${url}?width=320` : url);
const isRail = (a) => Boolean(a.lines) || a.kind === "rail";
const agencyCard = ([id, a]) => ({ name: a.name, website: a.website, color: a.color, logo: logo(a.logo), href: `/agencies/${id}`, icon: isRail(a) ? "mdi-train" : "mdi-bus" });
const bikeCard = ([id, s]) => ({ name: s.name, website: s.website, color: s.color, logo: logo(s.logo), href: `/bikeshare/${id}`, icon: s.kinds?.includes("scooter") ? "mdi-scooter" : "mdi-bike" });
// What a page's script needs to know, safe inside a <script>
const embed = (page) => JSON.stringify(page).replace(/</g, "\\u003c");

function agencyList(res, notice) {
  res.render("agencies", { title: "Agencies · LA Transit Live", agencies: true, cards: Object.entries(AGENCY_DATA).map(agencyCard), notice });
}
app.get("/agencies", (req, res) => agencyList(res));

// One agency. Each section is drawn by the script of the same name in public/agencies/.
app.get(["/agencies/:agency", "/agencies/:agency/:section", "/agencies/:agency/:section/:item"], (req, res) => {
  const { agency: id, section = "", item = null } = req.params;
  if (!Object.hasOwn(AGENCY_DATA, id)) return agencyList(res.status(404), "There’s no agency at that address. Pick one below.");

  const a = AGENCY_DATA[id];
  const stopsWord = isRail(a) ? "Stations" : "Stops";
  const hasAlerts = Boolean(a.realtime?.alerts);
  const tabs = { "": "Overview", routes: "Routes", stops: stopsWord, schedules: "Schedules", vehicles: "Vehicles", ...(hasAlerts && { alerts: "Alerts" }) };
  const exists = item === null ? Object.hasOwn(tabs, section) : ["routes", "stops", "trips"].includes(section);
  if (!exists) return agencyList(res.status(404), "That page doesn’t exist. Pick an agency below.");

  const tab = section === "trips" ? "vehicles" : section; // a trip is opened from a vehicle
  res.render("agency", {
    title: `${tab && `${tabs[tab]} · `}${a.name} · LA Transit Live`,
    agency: agencyCard([id, a]),
    back: { name: "All agencies", href: "/agencies" },
    tabs: Object.entries(tabs).map(([path, name]) => ({ name, href: `/agencies/${id}${path && `/${path}`}`, active: path === tab })),
    script: section || "overview",
    page: embed({ id, section, item, stopsWord, hasAlerts, agency: { name: a.name, color: a.color, routeWord: a.routeWord || "", lines: { ...a.lines, ...a.busLines } } })
  });
});

function bikeList(res, notice) {
  res.render("agencies", { title: "Bikes & scooters · LA Transit Live", bikeshare: true, cards: Object.entries(BIKE_SYSTEMS).map(bikeCard), notice });
}
app.get("/bikeshare", (req, res) => bikeList(res));

app.get("/bikeshare/:system", (req, res) => {
  const id = req.params.system;
  if (!Object.hasOwn(BIKE_SYSTEMS, id)) return bikeList(res.status(404), "There’s no bike share system at that address. Pick one below.");
  const system = BIKE_SYSTEMS[id];
  res.render("agency", {
    title: `${system.name} · LA Transit Live`,
    agency: bikeCard([id, system]),
    back: { name: "All bikes & scooters", href: "/bikeshare" },
    script: "bikeshare",
    page: embed({ id, agency: { name: system.name, color: system.color, lines: {} } })
  });
});

// =============================================
// LIVE DATA: GTFS-realtime feeds (see gtfsrt.js)
// =============================================

function sendFeedError(res, err) {
  console.error("GTFS-RT error:", err.message);
  const status = err instanceof FeedError ? err.status : 502;
  res.status(status).json({ error: err.message });
}

app.get("/api/gtfsrt", (req, res) => {
  res.json(
    Object.entries(AGENCIES).map(([id, a]) => ({
      id,
      name: a.name,
      feeds: FEED_TYPES.filter((t) => a.urls[t])
    }))
  );
});

app.get("/api/gtfsrt/:agency/:feed", async (req, res) => {
  try {
    const { agency, feed: type } = req.params;
    const feed = type === "trips" ? await tripsWithRoutes(agency) : await getFeed(agency, type);
    const routes = String(req.query.routes || "").split(",").filter(Boolean);
    res.setHeader("Cache-Control", "public, s-maxage=10, max-age=5");
    res.json(filterRoutes(feed, routes));
  } catch (err) {
    sendFeedError(res, err);
  }
});

// =============================================
// SCHEDULES: static GTFS (see gtfs-static.js)
// =============================================

async function sendStatic(res, maxAge, work) {
  try {
    const body = await work();
    res.setHeader("Cache-Control", `public, s-maxage=${maxAge}, max-age=${Math.min(maxAge, 300)}`);
    res.json(body);
  } catch (err) {
    sendFeedError(res, err);
  }
}

app.get("/api/static/:agency/stops", (req, res) => sendStatic(res, 6 * 3600, () => stopsFile(req.params.agency)));

app.get("/api/static/:agency/lines", (req, res) => sendStatic(res, 6 * 3600, () => linesFile(req.params.agency)));

app.get("/api/static/:agency/trips/:trip", (req, res) =>
  sendStatic(res, 600, () => tripSchedule(req.params.agency, req.params.trip, { date: /^\d{8}$/.test(req.query.date || "") ? req.query.date : null }))
);

app.get("/api/static/:agency/stops/:stop/departures", (req, res) => {
  const minutes = Math.min(Math.max(Number(req.query.minutes) || 90, 10), 240);
  sendStatic(res, 60, () => stopDepartures(req.params.agency, req.params.stop, { minutes }));
});

// =============================================
// FEED CHECKS (see status.js)
// =============================================

app.get("/api/status/:agency/realtime", (req, res) => sendStatic(res, 15, () => realtimeStatus(req.params.agency)));
app.get("/api/status/:agency/schedule", (req, res) => sendStatic(res, 300, () => scheduleStatus(req.params.agency)));

// =============================================
// AGENCY PAGES: schedule and live data joined (see explore.js)
// =============================================

const dateParam = (req) => (/^\d{8}$/.test(req.query.date || "") ? req.query.date : null);

app.get("/api/explore/:agency/summary", (req, res) => sendStatic(res, 600, () => agencySummary(req.params.agency)));
app.get("/api/explore/:agency/routes", (req, res) => sendStatic(res, 600, () => agencyRoutes(req.params.agency)));
app.get("/api/explore/:agency/routes/:route", (req, res) => sendStatic(res, 600, () => routeTimetable(req.params.agency, req.params.route, { date: dateParam(req) })));
app.get("/api/explore/:agency/stops", (req, res) => sendStatic(res, 6 * 3600, () => agencyStops(req.params.agency)));
app.get("/api/explore/:agency/stops/:stop", (req, res) => sendStatic(res, 10, () => stopBoard(req.params.agency, req.params.stop)));
app.get("/api/explore/:agency/vehicles", (req, res) => sendStatic(res, 10, () => agencyVehicles(req.params.agency)));
app.get("/api/explore/:agency/trips/:trip", (req, res) => sendStatic(res, 10, () => tripDetail(req.params.agency, req.params.trip, { date: dateParam(req) })));
app.get("/api/explore/:agency/alerts", (req, res) => sendStatic(res, 60, () => agencyAlerts(req.params.agency)));

// =============================================
// BIKE SHARE: GBFS feeds (see gbfs.js)
// =============================================

app.get("/api/bikeshare/:system", (req, res) => sendStatic(res, 30, () => bikeShare(req.params.system)));

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain && !process.env.VERCEL && !process.env.NOW_REGION) {
  const PORT = process.env.PORT || 8088;
  app.listen(PORT, () => {
    console.log(`Server running: http://localhost:${PORT}`);
  });
}

export default app;
