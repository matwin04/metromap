// server/pages.js
// The site's pages: what each one passes to its template in views/.
import { Router } from "express";
import { AGENCY_DATA } from "./agencies.js";
import { BIKE_SYSTEMS } from "./gbfs.js";

const FEED_PAGES = {
  realtime: {
    title: "Realtime feeds · LA Transit Live",
    kind: "realtime",
    intro: "Live vehicle positions, trip updates and alerts from each agency. Refreshes every minute.",
    key: [
      { level: "ok", label: "Working", meaning: "Up, with current data" },
      { level: "warn", label: "Warning", meaning: "Up, but old, empty or not matching" },
      { level: "down", label: "Down", meaning: "Can’t be downloaded or read" }
    ]
  },
  schedules: {
    title: "Schedule feeds · LA Transit Live",
    kind: "schedule",
    intro: "The timetable download for each agency. Where there are two, the second is the backup.",
    key: [
      { level: "ok", label: "Working", meaning: "Up, with service today" },
      { level: "warn", label: "Warning", meaning: "Ends within a week, or has no service today" },
      { level: "down", label: "Down", meaning: "Can’t be downloaded, is incomplete, or has expired" }
    ]
  }
};
const TABS = { "/agencies": "Agencies", "/bikeshare": "Bikes & scooters", "/feeds/realtime": "Realtime (GTFS-RT)", "/feeds/schedules": "Schedules (GTFS)" };
const tabsFor = (page) => Object.entries(TABS).map(([href, name]) => ({ name, href, active: href === page }));

const pages = Router();

pages.get("/", (req, res) => {
  res.render("index", { title: "LA Transit Live" });
});

for (const [page, context] of Object.entries(FEED_PAGES)) {
  const tabs = tabsFor(`/feeds/${page}`);
  pages.get(`/feeds/${page}`, (req, res) => {
    res.render("feeds", { ...context, tabs });
  });
  // where these pages used to be
  pages.get(`/feeds/${page}.html`, (req, res) => res.redirect(301, `/feeds/${page}`));
}

// =========================
// AGENCY PAGES
// /agencies lists them; /agencies/{id}/… explores one. The server renders the
// frame (logo, name, tabs); public/agencies/{script}.js fills in the data.
// =========================

// Commons turns its SVGs into PNGs at the width asked for
const logo = (url) => (url?.includes("Special:FilePath/") ? `${url}?width=320` : url);

function agencyCard(id) {
  const a = AGENCY_DATA[id];
  const rail = Boolean(a.lines) || a.kind === "rail";
  return {
    id,
    name: a.name,
    href: `/agencies/${id}`,
    website: a.website,
    color: a.color,
    logo: logo(a.logo),
    icon: rail ? "mdi-train" : "mdi-bus",
    stopsWord: rail ? "Stations" : "Stops",
    hasAlerts: Boolean(a.realtime?.alerts)
  };
}

// The tabs of an agency. script: the file in public/agencies/ that draws it.
function agencySections(card) {
  return [
    { path: "", name: "Overview", script: "overview" },
    { path: "routes", name: "Routes", script: "routes" },
    { path: "stops", name: card.stopsWord, script: "stops" },
    { path: "schedules", name: "Schedules", script: "schedules" },
    { path: "vehicles", name: "Vehicles", script: "vehicles" },
    ...(card.hasAlerts ? [{ path: "alerts", name: "Alerts", script: "alerts" }] : [])
  ];
}

// Pages for one route, stop or trip, and the tab each belongs to.
const DETAILS = { routes: { tab: "routes", script: "routes" }, stops: { tab: "stops", script: "stops" }, trips: { tab: "vehicles", script: "trips" } };

const embed = (page) => JSON.stringify(page).replace(/</g, "\\u003c"); // safe inside a <script>

function agencyList(res, status = 200, notice = null) {
  res.status(status).render("agencies", {
    title: "Agencies · LA Transit Live",
    heading: "Agencies",
    intro: "Pick an agency to explore its routes, stops, schedules and live vehicles.",
    tabs: tabsFor("/agencies"),
    cards: Object.keys(AGENCY_DATA).map(agencyCard),
    notice
  });
}

pages.get("/agencies", (req, res) => agencyList(res));

pages.get(["/agencies/:agency", "/agencies/:agency/:section", "/agencies/:agency/:section/:item"], (req, res) => {
  const { agency: id, section = "", item = null } = req.params;
  if (!Object.hasOwn(AGENCY_DATA, id)) return agencyList(res, 404, "There’s no agency at that address. Pick one below.");
  const agency = agencyCard(id);
  const sections = agencySections(agency);
  const detail = item != null && Object.hasOwn(DETAILS, section) ? DETAILS[section] : null;
  const tab = sections.find((s) => s.path === (detail ? detail.tab : section));
  if (!tab || (item != null && !detail)) return agencyList(res, 404, "That page doesn’t exist. Pick an agency below.");

  const { lines, busLines, routeWord = "", color, name } = AGENCY_DATA[id];
  const page = { id, section, item, stopsWord: agency.stopsWord, hasAlerts: agency.hasAlerts, agency: { name, color, routeWord, lines: { ...lines, ...busLines } } };
  res.render("agency", {
    title: `${tab.path ? `${tab.name} · ` : ""}${name} · LA Transit Live`,
    agency,
    back: { name: "All agencies", href: "/agencies" },
    tabs: sections.map((s) => ({ name: s.name, href: agency.href + (s.path && `/${s.path}`), active: s === tab })),
    script: detail?.script || tab.script,
    page: embed(page)
  });
});

// =========================
// BIKE SHARE PAGES
// The systems in public/data/bikeshare.json: /bikeshare lists them, /bikeshare/{id} shows one.
// =========================

const bikeCard = ([id, s]) => ({ name: s.name, href: `/bikeshare/${id}`, website: s.website, color: s.color, logo: logo(s.logo), icon: s.kinds?.includes("scooter") ? "mdi-scooter" : "mdi-bike" });

function bikeList(res, status = 200, notice = null) {
  res.status(status).render("agencies", {
    title: "Bikes & scooters · LA Transit Live",
    heading: "Bikes & scooters",
    intro: "Pick a system to see where its bikes and scooters are right now.",
    tabs: tabsFor("/bikeshare"),
    cards: Object.entries(BIKE_SYSTEMS).map(bikeCard),
    notice
  });
}

pages.get("/bikeshare", (req, res) => bikeList(res));

pages.get("/bikeshare/:system", (req, res) => {
  const id = req.params.system;
  if (!Object.hasOwn(BIKE_SYSTEMS, id)) return bikeList(res, 404, "There’s no bike share system at that address. Pick one below.");
  const system = BIKE_SYSTEMS[id];
  res.render("agency", {
    title: `${system.name} · LA Transit Live`,
    agency: bikeCard([id, system]),
    back: { name: "All bikes & scooters", href: "/bikeshare" },
    script: "bikeshare",
    page: embed({ id, agency: { name: system.name, color: system.color, lines: {} } })
  });
});

export default pages;
