// main.js
// Express server for the map: serves the static site and the small API it needs.
// Runs locally with `npm start` and on Vercel (vercel.json routes everything here).
//
//   GET /api/gtfsrt                         agencies with GTFS-realtime feeds
//   GET /api/gtfsrt/:agency/:feed           decoded feed as JSON (vehicles | trips | alerts)
//                                           ?routes=20280,20281 keeps only those routes
//   GET /api/static/:agency/stops           stops, routes and stop id aliases (from the static GTFS)
//   GET /api/static/:agency/trips/:trip     a trip's scheduled stop times
//   GET /api/static/:agency/stops/:stop/departures   scheduled departures around now (?minutes=90)
//   GET /api/swiftly?path=real-time/...     Swiftly proxy, used if the browser can't call Swiftly (CORS)
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { AGENCIES, FEED_TYPES, FeedError, filterRoutes, getFeed } from "./gtfsrt.js";
import { loadedStatic, stopDepartures, stopsFile, tripSchedule } from "./gtfs-static.js";
import { swiftlyProxy } from "./swiftly.js";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// =============================================
// STATIC SITE
// Only the site's own files, not the server code next to them.
// =============================================

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
for (const file of ["main.css", "rail.svg"]) {
  app.get(`/${file}`, (req, res) => res.sendFile(path.join(__dirname, file)));
}
app.use("/js", express.static(path.join(__dirname, "js")));
app.use("/data", express.static(path.join(__dirname, "data"), { maxAge: "1h" }));

// =============================================
// LIVE DATA: official GTFS-realtime feeds (see gtfsrt.js)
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

app.get("/api/static/:agency/trips/:trip", (req, res) =>
  sendStatic(res, 600, () => tripSchedule(req.params.agency, req.params.trip, { date: /^\d{8}$/.test(req.query.date || "") ? req.query.date : null }))
);

app.get("/api/static/:agency/stops/:stop/departures", (req, res) => {
  const minutes = Math.min(Math.max(Number(req.query.minutes) || 90, 10), 240);
  sendStatic(res, 60, () => stopDepartures(req.params.agency, req.params.stop, { minutes }));
});

// =============================================
// SWIFTLY (LA Metro predictions)
// =============================================

app.get("/api/swiftly", swiftlyProxy);

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain && !process.env.VERCEL && !process.env.NOW_REGION) {
  const PORT = process.env.PORT || 8088;
  app.listen(PORT, () => {
    console.log(`Server running: http://localhost:${PORT}`);
  });
}

export default app;
