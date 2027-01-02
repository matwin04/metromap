// The agency pages' API (server/explore.js) and bike share (server/gbfs.js), offline: a small
// OCTA timetable, its realtime feeds, and GBFS in its different versions.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { strToU8, zipSync } from "fflate";
import { localDate, serviceDayStart } from "../server/gtfs-static.js";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;
const now = Math.floor(Date.now() / 1000);
const today = localDate(now);
const dayStart = serviceDayStart(today);
const into = Math.floor((now - dayStart) / 60) * 60; // this minute, in seconds into the service day

const hms = (s) => [s / 3600, (s / 60) % 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":");
// Trips of route 43: A late, B short turn, C canceled, E the other way.
const at = (min) => hms(into + min * 60);
const stopTimes = [
  ["A", [[10, "1"], [20, "2"], [30, "P1"], [40, "4"]]],
  ["B", [[30, "2"], [40, "P1"]]],
  ["C", [[15, "1"], [25, "2"]]],
  ["E", [[12, "4"], [22, "P2"], [32, "1"]]]
].flatMap(([trip, calls]) => calls.map(([min, stop], i) => `${trip},${at(min)},${at(min)},${stop},${i + 1}`));
const zip = zipSync({
  "routes.txt": strToU8("route_id,route_short_name,route_long_name,route_color,route_type\n43,43,Harbor,E31837,3\n99,99,Unused,,3\n"),
  "trips.txt": strToU8("route_id,service_id,trip_id,trip_headsign,direction_id\n43,ALL,A,South,0\n43,ALL,B,South,0\n43,ALL,C,South,0\n43,ALL,E,North,1\n"),
  "stops.txt": strToU8(
    "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n1,First,33.81,-117.9,0,\n2,Second,33.82,-117.9,0,\nP1,Hub Bay 1,33.83,-117.9,0,HUB\nP2,Hub Bay 2,33.831,-117.9,0,HUB\nHUB,Transit Hub,33.83,-117.9,1,\n4,Fourth,33.84,-117.9,0,\n"
  ),
  "stop_times.txt": strToU8(`trip_id,arrival_time,departure_time,stop_id,stop_sequence\n${stopTimes.join("\n")}\n`),
  "calendar.txt": strToU8("service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20200101,20991231\n")
});

const encode = (entity) => FeedMessage.encode(FeedMessage.fromObject({ header: { gtfsRealtimeVersion: "2.0", timestamp: now }, entity })).finish();
const unix = (min) => dayStart + into + min * 60;
const english = (text) => ({ translation: [{ text: "No", language: "es" }, { text, language: "en" }] });
const feeds = {
  VehiclePositions: encode([
    { id: "v1", vehicle: { trip: { tripId: "A", routeId: "43", startDate: today }, vehicle: { id: "1206" }, position: { latitude: 33.8, longitude: -117.9, speed: 9 }, timestamp: now } },
    { id: "v2", vehicle: { vehicle: { id: "1300" }, position: { latitude: 33.9, longitude: -117.9 }, timestamp: now } }
  ]),
  TripUpdates: encode([
    // five minutes late at the second stop, which carries on down the line
    { id: "t1", tripUpdate: { trip: { tripId: "A", startDate: today }, stopTimeUpdate: [{ stopSequence: 2, stopId: "2", departure: { time: unix(25) } }] } },
    { id: "t2", tripUpdate: { trip: { tripId: "C", startDate: today, scheduleRelationship: "CANCELED" } } },
    { id: "t3", tripUpdate: { trip: { tripId: "EXTRA", routeId: "43", scheduleRelationship: "ADDED" }, stopTimeUpdate: [{ stopId: "2", departure: { time: unix(5) } }, { stopId: "4", arrival: { time: unix(9) } }] } }
  ]),
  ServiceAlerts: encode([
    { id: "a1", alert: { headerText: english("Detour"), url: english("javascript:alert(1)"), informedEntity: [{ agencyId: "1", routeId: "43", stopId: "P1" }], activePeriod: [{ start: now - 60 }] } },
    { id: "a2", alert: { headerText: english("Over"), activePeriod: [{ start: 1, end: now - 60 }] } }
  ])
};

const VEO = "https://cluster-prod.veoride.com/api/shares/name/xla/gbfs";
const gbfs = {
  "https://v2.test/gbfs.json": { data: { en: { feeds: [{ name: "station_information", url: "https://v2.test/info" }, { name: "station_status", url: "https://v2.test/status" }] } } },
  "https://v2.test/info": { data: { stations: [{ station_id: 7, name: "Pier", lat: 34, lon: -118 }, { station_id: 8, name: "No place" }] } },
  "https://v2.test/status": { data: { stations: [{ station_id: "7", num_bikes_available: 4, num_docks_available: 6, is_renting: 1, last_reported: 1700000000 }] } },
  "https://v3.test/gbfs.json": { data: { feeds: [{ name: "station_information", url: "https://v3.test/info" }, { name: "station_status", url: "https://v3.test/status" }] } },
  "https://v3.test/info": { data: { stations: [{ station_id: "a", name: [{ text: "Muelle", language: "es" }, { text: "Pier", language: "en" }], lat: 34, lon: -118 }] } },
  "https://v3.test/status": { data: { stations: [{ station_id: "a", num_vehicles_available: 3, num_docks_available: 1, is_renting: false, last_reported: "2023-11-14T22:13:20Z" }] } },
  "https://gbfs.bcycle.com/bcycle_lametro/station_information.json": { data: { stations: [{ station_id: "bcycle_1", name: "7th & Flower", address: "700 Flower", lat: 34.05, lon: -118.26 }] } },
  "https://gbfs.bcycle.com/bcycle_lametro/station_status.json": { data: { stations: [{ station_id: "bcycle_1", num_bikes_available: 9, num_bikes_available_types: { electric: 2, classic: 7 }, num_docks_available: 11 }] } },
  // Veo's feed has no stations, and its bikes' types are in their own file
  [VEO]: { version: "2.2", data: { en: { feeds: ["free_bike_status", "vehicle_types"].map((name) => ({ name, url: `${VEO}/${name}` })) } } },
  [`${VEO}/vehicle_types`]: {
    data: { vehicle_types: [{ vehicle_type_id: "1", form_factor: "scooter", propulsion_type: "electric", max_range_meters: 52800 }, { vehicle_type_id: "3", form_factor: "bicycle", propulsion_type: "electric", max_range_meters: 67000 }, { vehicle_type_id: "9", form_factor: "car" }] }
  },
  [`${VEO}/free_bike_status`]: {
    last_updated: 1798872325,
    data: {
      bikes: [
        { bike_id: "a", lat: 34.06, lon: -118.44, is_reserved: false, is_disabled: false, vehicle_type_id: "3", current_range_meters: 32775, rental_uris: { android: "https://veo.test/?n=1", ios: "https://veo.test/?n=1" } },
        { bike_id: "b", lat: 34.01, lon: -118.47, is_reserved: false, is_disabled: false, vehicle_type_id: "1", rental_uris: { android: "javascript:1", ios: "javascript:1" } },
        { bike_id: "b2", lat: 34.02, lon: -118.48, vehicle_type_id: "1" },
        { bike_id: "shenzhen", lat: 22.8, lon: 113.93, is_reserved: false, is_disabled: false, vehicle_type_id: "1" },
        { bike_id: "reserved", lat: 34.01, lon: -118.47, is_reserved: true, is_disabled: false, vehicle_type_id: "1" },
        { bike_id: "broken", lat: 34.01, lon: -118.47, is_reserved: false, is_disabled: true, vehicle_type_id: "1" },
        { bike_id: "docked", lat: 34.01, lon: -118.47, station_id: "7", vehicle_type_id: "3" },
        { bike_id: "car", lat: 34.01, lon: -118.47, vehicle_type_id: "9" },
        { bike_id: "nowhere", vehicle_type_id: "1" }
      ]
    }
  },
  "https://loose3.test/gbfs.json": { data: { feeds: [{ name: "vehicle_status", url: "https://loose3.test/vehicles" }] } },
  "https://loose3.test/vehicles": { last_updated: "2023-11-14T22:13:20Z", data: { vehicles: [{ vehicle_id: "x", lat: 34, lon: -118 }] } },
  "https://empty.test/gbfs.json": { data: { feeds: [] } }
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
  if (url.includes("octa.net/current/google_transit.zip")) return new Response(zip);
  if (gbfs[url]) return Response.json(gbfs[url]);
  const feed = Object.keys(feeds).find((name) => url.includes(`octa.net/GTFSRealTime/protoBuf/${name}`));
  return feed ? new Response(feeds[feed]) : new Response("not found", { status: 404 });
};

const { default: app } = await import("../main.js");
const { clearCache } = await import("../server/gtfsrt.js");
const { BIKE_SYSTEMS, clearBikeCache } = await import("../server/gbfs.js");

let server;
let base;
before(async () => {
  await new Promise((resolve) => (server = app.listen(0, "127.0.0.1", resolve)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  clearCache();
  clearBikeCache();
});
const get = (path) => realFetch(base + path);
const explore = async (path) => (await get(`/api/explore/octa/${path}`)).json();

test("summary counts routes, stops and trips, a station counting once", async () => {
  const s = await explore("summary");
  assert.deepEqual([s.today, s.start, s.end, s.routes, s.stops], [today, "20200101", "20991231", 1, 4]);
  assert.equal(s.days.length, 14);
  assert.deepEqual(s.days[0], { date: today, trips: 4 });
});

test("routes list today's trips, and platforms fold into their station", async () => {
  const { routes } = await explore("routes");
  assert.deepEqual(routes.map((r) => [r.id, r.trips]), [["43", 4], ["99", 0]]);
  assert.equal(routes[0].first, into + 600);
  const { stops } = await explore("stops");
  assert.deepEqual(stops.map((s) => [s[0], s[1], s[4]]), [["1", "First", ["43"]], ["4", "Fourth", ["43"]], ["2", "Second", ["43"]], ["HUB", "Transit Hub", ["43"]]]);
});

test("a timetable lines up short turns with full trips", async () => {
  const t = await explore("routes/43");
  const south = t.directions[0];
  assert.equal(south.headsign, "South");
  assert.deepEqual(south.stops.map((s) => s.id), ["1", "2", "HUB", "4"]);
  assert.deepEqual(south.trips.map((x) => x.id), ["A", "C", "B"]);
  assert.deepEqual(south.trips[2].times, [null, into + 1800, into + 2400, null]);
  assert.deepEqual(t.directions[1].stops.map((s) => s.id), ["4", "HUB", "1"]);
  const before = await explore("routes/43?date=20190101");
  assert.equal(before.directions[0].trips.length, 0);
  assert.equal(before.directions[0].stops.length, 4); // still shows where it goes
  assert.equal((await get("/api/explore/octa/routes/nope")).status, 404);
});

test("a stop's board has late, canceled and added trips", async () => {
  const b = await explore("stops/2");
  assert.equal(b.live, true);
  const rows = b.departures.map((d) => [d.trip, d.time, d.delay, d.canceled]);
  assert.deepEqual(rows, [["EXTRA", unix(5), null, false], ["A", unix(25), 300, false], ["B", null, null, false]]); // C ends here, so it isn't a departure
  const first = await explore("stops/1");
  assert.deepEqual(first.departures.map((d) => [d.trip, d.canceled]), [["A", false], ["C", true]]);
  const hub = await explore("stops/HUB");
  assert.deepEqual([hub.stop.name, hub.departures.map((d) => [d.trip, d.delay])], ["Transit Hub", [["E", null], ["A", 300]]]);
  assert.equal((await get("/api/explore/octa/stops/nope")).status, 404);
});

test("vehicles say where they're going and how late they are", async () => {
  const { vehicles } = await explore("vehicles");
  assert.equal(vehicles.length, 2);
  const [v, idle] = vehicles;
  assert.deepEqual([v.label, v.route, v.headsign, v.stop.name, v.delay], ["1206", "43", "South", "Second", 300]);
  assert.deepEqual([idle.trip, idle.route, idle.delay], [null, null, null]);
});

test("a trip's delay carries on to later stops, but not to another day's run", async () => {
  const t = await explore("trips/A");
  assert.deepEqual(t.stops.map((s) => s.delay), [null, 300, 300, 300]);
  assert.equal(t.vehicle.label, "1206");
  assert.equal(t.stops[2].id, "HUB");
  const other = await explore("trips/A?date=20300105");
  assert.deepEqual([other.date, other.live, other.vehicle, other.stops[1].time], ["20300105", false, null, null]);
  assert.equal((await explore("trips/C")).canceled, true);
  assert.equal((await explore("trips/EXTRA")).stops[0].name, "Second");
  assert.equal((await get("/api/explore/octa/trips/nope")).status, 404);
});

test("alerts are in English, current, and only link to web pages", async () => {
  const { alerts } = await explore("alerts");
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].title, alerts[0].url, alerts[0].routes, alerts[0].stops], ["Detour", "", ["43"], [{ id: "HUB", name: "Transit Hub" }]]);
});

test("bike share reads any GBFS version, by folder or gbfs.json", async () => {
  const metro = await (await get("/api/bikeshare/metro")).json();
  assert.deepEqual([metro.stations[0].bikes, metro.stations[0].docks, metro.stations[0].open, metro.stations[0].types.electric], [9, 11, true, 2]);
  BIKE_SYSTEMS.v2 = { name: "Two", gbfs: "https://v2.test/gbfs.json" };
  BIKE_SYSTEMS.v3 = { name: "Three", gbfs: "https://v3.test/gbfs.json" };
  const v2 = (await (await get("/api/bikeshare/v2")).json()).stations;
  const v3 = (await (await get("/api/bikeshare/v3")).json()).stations;
  delete BIKE_SYSTEMS.v2;
  delete BIKE_SYSTEMS.v3;
  assert.deepEqual(v2.map((s) => [s.id, s.name, s.bikes, s.open, s.reported]), [["7", "Pier", 4, true, 1700000000]]);
  assert.deepEqual(v3.map((s) => [s.id, s.name, s.bikes, s.open, s.reported]), [["a", "Pier", 3, false, 1700000000]]);
  assert.equal((await get("/api/bikeshare/nope")).status, 404);
});

test("bikes and scooters without stations: only the ones free to rent", async () => {
  const veo = await (await get("/api/bikeshare/veo")).json();
  assert.deepEqual(veo.stations, []);
  assert.equal(veo.updated, 1798872325);
  assert.deepEqual(veo.vehicles, [
    { id: "a", kind: "bike", electric: true, lat: 34.06, lon: -118.44, range: 32775, rent: "https://veo.test/?n=1" },
    { id: "b", kind: "scooter", electric: true, lat: 34.01, lon: -118.47, range: null, rent: null },
    { id: "b2", kind: "scooter", electric: true, lat: 34.02, lon: -118.48, range: null, rent: null }
  ]);
  BIKE_SYSTEMS.v3 = { name: "Three", gbfs: "https://loose3.test/gbfs.json" };
  BIKE_SYSTEMS.empty = { name: "Empty", gbfs: "https://empty.test/gbfs.json" };
  const v3 = await (await get("/api/bikeshare/v3")).json();
  const empty = (await get("/api/bikeshare/empty")).status;
  delete BIKE_SYSTEMS.v3;
  delete BIKE_SYSTEMS.empty;
  assert.deepEqual([v3.vehicles.map((v) => [v.id, v.kind]), v3.updated], [[["x", "bike"]], 1700000000]);
  assert.equal(empty, 502);
});

test("agency pages have the right tabs, and every address that isn't one is a 404", async () => {
  const names = async (path) => [...(await (await get(path)).text()).matchAll(/class="nav-link[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(await names("/agencies/octa"), ["Overview", "Routes", "Stops", "Schedules", "Vehicles", "Alerts"]);
  assert.deepEqual(await names("/agencies/rail/routes/801"), ["Overview", "Routes", "Stations", "Schedules", "Vehicles"]);
  for (const path of ["/agencies", "/agencies/octa/stops/1", "/agencies/octa/trips/A", "/agencies/octa/schedules", "/bikeshare", "/bikeshare/metro", "/bikeshare/veo"]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.doesNotMatch(html, /\{\{/);
    for (const [, file] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.equal((await get(file)).status, 200, `${path} -> ${file}`);
  }
  assert.doesNotMatch(await (await get("/agencies")).text(), /Metro Bike Share/);
  for (const path of ["/agencies/nope", "/agencies/toString", "/agencies/octa/nope", "/agencies/rail/alerts", "/agencies/octa/vehicles/1", "/bikeshare/nope"]) assert.equal((await get(path)).status, 404, path);
  const html = await (await get(`/agencies/octa/stops/${encodeURIComponent("</script><b>")}`)).text();
  assert.ok(!html.includes("</script><b>"));
});
