// server/pages.js
// The site's pages: what each one passes to its template in views/.
import { Router } from "express";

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
const FEED_TABS = { realtime: "Realtime (GTFS-RT)", schedules: "Schedules (GTFS)" };

const pages = Router();

pages.get("/", (req, res) => {
  res.render("index", { title: "LA Transit Live" });
});

for (const [page, context] of Object.entries(FEED_PAGES)) {
  const tabs = Object.entries(FEED_TABS).map(([id, name]) => ({ name, href: `/feeds/${id}`, active: id === page }));
  pages.get(`/feeds/${page}`, (req, res) => {
    res.render("feeds", { ...context, tabs });
  });
  // where these pages used to be
  pages.get(`/feeds/${page}.html`, (req, res) => res.redirect(301, `/feeds/${page}`));
}

export default pages;
