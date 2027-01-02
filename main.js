// main.js
// Express server for the map: renders the pages (views/), serves their files
// (public/) and the small API they need (modules in server/).
// Runs locally with `npm start` and on Vercel (vercel.json routes everything here).
//
//   GET /, /feeds/…, /agencies/…, /bikeshare/…   the pages (server/pages.js)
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
import { AGENCIES, FEED_TYPES, FeedError, filterRoutes, getFeed } from "./server/gtfsrt.js";
import { agencyAlerts, agencyRoutes, agencyStops, agencySummary, agencyVehicles, routeTimetable, stopBoard, tripDetail } from "./server/explore.js";
import pages from "./server/pages.js";
import { bikeShare } from "./server/gbfs.js";
import { realtimeStatus, scheduleStatus } from "./server/status.js";
import { linesFile, loadedStatic, stopDepartures, stopsFile, tripSchedule } from "./server/gtfs-static.js";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// =============================================
// PAGES + STATIC FILES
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
app.use(pages);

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

// Trip updates don't always say which route or bus they're for (the route filter
// and the map both need that): fill it in from the vehicle positions, then from the
// schedule when it's already loaded.
async function tripsWithRoutes(agency) {
  const [trips, vehicles] = await Promise.all([getFeed(agency, "trips"), getFeed(agency, "vehicles").catch(() => ({ entity: [] }))]);
  const byTrip = new Map();
  for (const e of vehicles.entity || []) if (e.vehicle?.trip?.tripId) byTrip.set(e.vehicle.trip.tripId, e.vehicle);
  const g = loadedStatic(agency);
  for (const e of trips.entity || []) {
    const tu = e.tripUpdate;
    if (!tu?.trip?.tripId) continue;
    const v = byTrip.get(tu.trip.tripId);
    if (!tu.trip.routeId) tu.trip.routeId = v?.trip?.routeId || g?.tripRoute(tu.trip.tripId) || undefined;
    if (tu.trip.directionId == null && v?.trip?.directionId != null) tu.trip.directionId = v.trip.directionId;
    if (!tu.vehicle?.id && v?.vehicle?.id) tu.vehicle = { ...v.vehicle };
  }
  return trips;
}

app.get("/api/gtfsrt/:agency/:feed", async (req, res) => {
  try {
    const feed = req.params.feed === "trips" && Object.hasOwn(AGENCIES, req.params.agency) ? await tripsWithRoutes(req.params.agency) : await getFeed(req.params.agency, req.params.feed);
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
