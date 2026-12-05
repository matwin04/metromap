// main.js
// Express server for the map: serves the static site and the small API it needs.
// Runs locally with `npm start` and on Vercel (vercel.json routes everything here).
//
//   GET /api/gtfsrt                         agencies with GTFS-realtime feeds
//   GET /api/gtfsrt/:agency/:feed           decoded feed as JSON (vehicles | trips | alerts)
//                                           ?routes=20280,20281 keeps only those routes
//   GET /api/swiftly?path=real-time/...     Swiftly proxy, used if the browser can't call Swiftly (CORS)
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { AGENCIES, FEED_TYPES, FeedError, filterRoutes, getFeed } from "./gtfsrt.js";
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

app.get("/api/gtfsrt/:agency/:feed", async (req, res) => {
  try {
    const feed = await getFeed(req.params.agency, req.params.feed);
    const routes = String(req.query.routes || "").split(",").filter(Boolean);
    res.setHeader("Cache-Control", "public, s-maxage=10, max-age=5");
    res.json(filterRoutes(feed, routes));
  } catch (err) {
    sendFeedError(res, err);
  }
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
