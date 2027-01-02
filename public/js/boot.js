// =========================
// BOOT
// Loads data/agencies.json (every agency's name, colours, logo and feed URLs,
// shared with the server), then the app's scripts in order. Everything after
// this reads the agencies from AGENCY_DATA (see core/config.js).
// =========================

const SCRIPTS = [
  "js/core/config.js",
  "js/core/util.js",
  "js/core/theme.js",
  "js/sources/agencies.js",
  "js/sources/schedule.js",
  "js/layers/stops.js",
  "js/sources/predictions.js",
  "js/layers/lines.js",
  "js/layers/vehicles.js",
  "js/layers/bikeshare.js",
  "js/app.js"
];

let AGENCY_DATA = {};

(async () => {
  try {
    const res = await fetch("/public/data/agencies.json");
    if (!res.ok) throw new Error(`data/agencies.json: HTTP ${res.status}`);
    AGENCY_DATA = (await res.json()).agencies;
  } catch (err) {
    console.error(err);
    document.getElementById("update-time").textContent = "Couldn't load the agency list";
    return;
  }
  for (const src of SCRIPTS) {
    const script = document.createElement("script");
    script.src = `/public/${src}`;
    script.async = false; // run in list order
    document.body.append(script);
  }
})();
