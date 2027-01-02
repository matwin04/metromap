// =========================
// BOOT
// Loads data/agencies.json (every agency's name, colours, logo and feed URLs) and
// data/bikeshare.json (the same for bike share), both shared with the server, then the app's scripts in order. Everything after
// this reads them from AGENCY_DATA and BIKE_SYSTEMS (see core/config.js).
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
let BIKE_SYSTEMS = {};

async function loadData(file) {
  const res = await fetch(`/public/data/${file}`);
  if (!res.ok) throw new Error(`data/${file}: HTTP ${res.status}`);
  return res.json();
}

(async () => {
  try {
    const [agencies, bikeshare] = await Promise.all([loadData("agencies.json"), loadData("bikeshare.json")]);
    AGENCY_DATA = agencies.agencies;
    BIKE_SYSTEMS = bikeshare.systems;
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
