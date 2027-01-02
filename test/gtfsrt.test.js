// GTFS-realtime endpoints: upstream feeds are stubbed with real protobuf
// FeedMessages (built from a captured Foothill Transit sample in fixtures/), so the
// decode path runs end to end, offline.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { strToU8, zipSync } from "fflate";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;
const now = Math.floor(Date.now() / 1000);
const foothill = JSON.parse(await readFile(new URL("./fixtures/foothill.json", import.meta.url)));

function encode(entity) {
  const msg = FeedMessage.fromObject({
    header: { gtfsRealtimeVersion: "2.0", incrementality: "FULL_DATASET", timestamp: now },
    entity
  });
  return FeedMessage.encode(msg).finish();
}

const fresh = (e) => ({ ...e, vehicle: { ...e.vehicle, timestamp: now } });

const feeds = {
  "foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?&Type=VehiclePosition": encode(foothill.vehicles.map(fresh)),
  "foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=TripUpdate": encode(foothill.trips),
  // LA Metro through Catenary's relay: bus route ids carry a schedule version
  "feed_id=f-metro~losangeles~bus~rt&feed_type=vehicle": encode([
    {
      id: "b1",
      vehicle: {
        trip: { tripId: "70720-DEC26", routeId: "720-13207", directionId: 1 },
        vehicle: { id: "9501" },
        position: { latitude: 34.06, longitude: -118.3 },
        timestamp: now
      }
    }
  ]),
  "feed_id=f-metro~losangeles~bus~rt&feed_type=trip": encode([
    { id: "b1", tripUpdate: { trip: { tripId: "70720-DEC26", routeId: "720-13207" }, stopTimeUpdate: [{ stopSequence: 1, stopId: "1", arrival: { time: now + 60 } }] } },
    { id: "b2", tripUpdate: { trip: { tripId: "70020-DEC26", routeId: "20-13207" }, stopTimeUpdate: [{ stopSequence: 1, stopId: "1", arrival: { time: now + 60 } }] } }
  ]),
  "protoBuf/VehiclePositions.aspx": encode([
    {
      id: "1206",
      vehicle: {
        trip: { tripId: "12717549", routeId: "553", directionId: 1 },
        vehicle: { id: "1206", label: "1206" },
        position: { latitude: 33.78, longitude: -117.867, bearing: 345, speed: 0 },
        timestamp: now
      }
    },
    {
      id: "1208",
      vehicle: {
        trip: { tripId: "13044241", routeId: "43" },
        vehicle: { id: "1208" },
        position: { latitude: 33.8, longitude: -117.9 },
        timestamp: now
      }
    }
  ]),
  "protoBuf/TripUpdates.aspx": encode([
    {
      id: "tu1",
      tripUpdate: {
        trip: { tripId: "12717549", routeId: "553" },
        vehicle: { id: "1206" },
        stopTimeUpdate: [{ stopSequence: 4, stopId: "1234", arrival: { delay: -90, time: now + 300 } }]
      }
    },
    {
      // no route and no vehicle, as some feeds send them
      id: "tu2",
      tripUpdate: {
        trip: { tripId: "13044241" },
        stopTimeUpdate: [{ stopSequence: 2, stopId: "5002", arrival: { time: now + 120 } }]
      }
    }
  ])
};

// A small OCTA timetable: route 43, one trip every day (another that never runs), stops with ALL CAPS names,
// a stop_code alias and a twin stop.
const serviceSeconds = (t) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(t * 1000))
      .map((x) => [x.type, x.value])
  );
  return Number(p.hour) * 3600 + Number(p.minute) * 60;
};
const hms = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:00`;
const start = Math.min(serviceSeconds(now) + 600, 23 * 3600); // ten minutes from now
const octaZip = zipSync({
  "routes.txt": strToU8("route_id,route_short_name,route_long_name,route_color,route_text_color\n43,43,FULLERTON - COSTA MESA,E31837,FFFFFF\n"),
  "trips.txt": strToU8("route_id,service_id,trip_id,trip_headsign,direction_id\n43,ALL,13044241,COSTA MESA VIA HARBOR,0\n43,NEVER,13044242,COSTA MESA VIA HARBOR,0\n"),
  "stops.txt": strToU8(
    "stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type\n5001,5001,HARBOR-COMMONWEALTH,33.87,-117.92,0\n5002,9002,HARBOR-ORANGETHORPE,33.86,-117.92,0\n5002b,9002,HARBOR-ORANGETHORPE,33.86001,-117.92001,0\n5003,5003,HARBOR-LINCOLN,33.83,-117.92,0\n"
  ),
  "stop_times.txt": strToU8(
    `trip_id,arrival_time,departure_time,stop_id,stop_sequence\n13044241,${hms(start)},${hms(start)},5001,1\n13044241,,,5002,2\n13044241,${hms(start + 600)},${hms(start + 600)},5003,3\n13044242,08:00:00,08:00:00,5002b,1\n13044242,08:10:00,08:10:00,5003,2\n`
  ),
  "calendar.txt": strToU8("service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20200101,20991231\n")
});

// LA Metro's shape: versioned route ids, platforms under a station, no trip_headsign.
const metroZip = (route, type) => zipSync({
  "routes.txt": strToU8(`route_id,route_short_name,route_color,route_type\n${route},,0072BC,${type}\n`),
  "trips.txt": strToU8(`route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n${route},ALL,m1,,0,s1\n`),
  "shapes.txt": strToU8("shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\ns1,34.05,-117.75,10\ns1,33.9000001,-118.0000001,3\ns1,33.9000001,-118,4\ns1,33.76,-118.19,2\n"),
  "stops.txt": strToU8("stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n80101,Long Beach,33.76,-118.19,0,80101S\n80101S,Long Beach,33.76,-118.19,1,\n80102,Pomona,34.05,-117.75,0,80102S\n80102S,Pomona,34.05,-117.75,1,\n"),
  "stop_times.txt": strToU8(
    `trip_id,arrival_time,departure_time,stop_id,stop_sequence,destination_code\nm1,${hms(start)},${hms(start)},80101,1,Pomona Station\nm1,${hms(start + 600)},${hms(start + 600)},80102,2,Pomona Station\n`
  ),
  "calendar.txt": strToU8("service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20200101,20991231\n")
});
const expiredZip = zipSync({
  ...Object.fromEntries(["routes", "trips", "stops", "stop_times"].map((t) => [`${t}.txt`, strToU8("id\n1\n")])),
  "calendar.txt": strToU8("service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20200101,20200601\n")
});

const realFetch = globalThis.fetch;
const requests = [];
let failNext = false;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
  requests.push(url);
  if (url.includes("octa.net/current/google_transit.zip")) return new Response(octaZip, { status: 200 });
  if (url.includes("gtfs_rail.zip")) return new Response(metroZip("801", 0), { status: 200 });
  if (url.includes("gtfs_bus.zip")) return new Response(metroZip("720-13207", 3), { status: 200 });
  if (url.includes("avta.com/userfiles")) return new Response(expiredZip, { status: 200 });
  if (failNext) {
    failNext = false;
    return new Response("busy", { status: 503 });
  }
  const key = Object.keys(feeds).find((k) => url.endsWith(k));
  if (!key) return new Response("not found", { status: 404 });
  return new Response(feeds[key], { status: 200 });
};

const { default: app } = await import("../main.js");
const { clearCache } = await import("../server/gtfsrt.js");
const { clearStatusCache } = await import("../server/status.js");
const { clearStaticCache } = await import("../server/gtfs-static.js");

let server;
let base;
before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  clearCache();
  clearStaticCache();
  clearStatusCache();
  requests.length = 0;
});

const get = (path) => realFetch(base + path);

test("lists the agencies", async () => {
  const res = await get("/api/gtfsrt");
  assert.equal(res.status, 200);
  const list = await res.json();
  const ids = list.map((a) => a.id);
  for (const id of ["foothill", "octa", "pasadena", "ladot", "bigbluebus", "longbeach"]) assert.ok(ids.includes(id), id);
  assert.deepEqual(list.find((a) => a.id === "octa").feeds, ["vehicles", "trips", "alerts"]);
});

test("decodes Foothill vehicles and trip updates", async () => {
  const vehicles = await (await get("/api/gtfsrt/foothill/vehicles")).json();
  assert.equal(vehicles.entity.length, 3);
  const v = vehicles.entity[0].vehicle;
  assert.equal(v.vehicle.id, "1700-a2");
  assert.equal(v.vehicle.label, "1700");
  assert.equal(v.trip.routeId, "20280");
  assert.equal(v.trip.tripId, "t4BF-b2753-sl7"); // "-v50-a2" dropped
  assert.equal(typeof v.timestamp, "number");
  assert.ok(Math.abs(v.position.latitude - 34.0055) < 0.001);

  const trips = await (await get("/api/gtfsrt/foothill/trips")).json();
  const stu = trips.entity[0].tripUpdate.stopTimeUpdate[0];
  assert.equal(typeof stu.arrival.time, "number");
  assert.equal(typeof stu.arrival.delay, "number");
});

test("decodes OCTA, negative delays included", async () => {
  const trips = await (await get("/api/gtfsrt/octa/trips")).json();
  const tu = trips.entity[0].tripUpdate;
  assert.equal(tu.vehicle.id, "1206");
  assert.equal(tu.stopTimeUpdate[0].arrival.delay, -90);
  assert.equal(tu.stopTimeUpdate[0].arrival.time, now + 300);
});

test("fills in the route and bus a trip update leaves out", async () => {
  const trips = await (await get("/api/gtfsrt/octa/trips?routes=43")).json();
  assert.equal(trips.entity.length, 1);
  const tu = trips.entity[0].tripUpdate;
  assert.equal(tu.trip.routeId, "43");
  assert.equal(tu.vehicle.id, "1208");
});

test("serves an agency's stops from its static GTFS", async () => {
  const body = await (await get("/api/static/octa/stops")).json();
  assert.deepEqual(body.routes["43"], { short: "43", desc: "Fullerton - Costa Mesa", color: "#E31837", text: "#FFFFFF", kind: "bus", to: { 0: "Costa Mesa via Harbor" } });
  assert.deepEqual(
    body.stops.map((s) => s[0]),
    ["5001", "5002", "5003"]
  ); // twin folded
  assert.equal(body.stops[0][1], "Harbor-Commonwealth");
  assert.deepEqual(body.stops[0][4], ["43"]);
  assert.equal(body.aliases["5002b"], "5002");
  assert.equal(body.aliases["9002"], "5002");
});

test("serves a trip's timetable, untimed stops interpolated", async () => {
  const trip = await (await get("/api/static/octa/trips/13044241")).json();
  assert.equal(trip.routeId, "43");
  assert.equal(trip.headsign, "Costa Mesa via Harbor");
  assert.equal(trip.stops.length, 3);
  const [a, b, c] = trip.stops.map((s) => s.time);
  assert.equal(c - a, 600);
  assert.equal(b - a, 300);
  assert.ok(Math.abs(a - (now + 600)) < 120 || start === 23 * 3600, "first stop about ten minutes from now");
  assert.equal((await get("/api/static/octa/trips/nope")).status, 404);
});

test("serves scheduled departures from a stop, by its id or an alias", async () => {
  if (start === 23 * 3600) return; // too close to midnight for this fixture
  const byId = await (await get("/api/static/octa/stops/5001/departures")).json();
  assert.equal(byId.departures.length, 1);
  assert.equal(byId.departures[0].tripId, "13044241");
  assert.equal(byId.departures[0].headsign, "Costa Mesa via Harbor");
  const byCode = await (await get("/api/static/octa/stops/9002/departures")).json();
  assert.equal(byCode.stopId, "5002");
  assert.equal(byCode.departures.length, 1);
  const last = await (await get("/api/static/octa/stops/5003/departures")).json();
  assert.equal(last.departures.length, 0); // the trip ends there
  assert.equal((await get("/api/static/nope/stops")).status, 404);
});

test("filters a feed to some routes", async () => {
  const one = await (await get("/api/gtfsrt/octa/vehicles?routes=43")).json();
  assert.deepEqual(
    one.entity.map((e) => e.vehicle.vehicle.id),
    ["1208"]
  );
  const none = await (await get("/api/gtfsrt/octa/vehicles?routes=999")).json();
  assert.equal(none.entity.length, 0);
});

test("caches each feed for a few seconds", async () => {
  await get("/api/gtfsrt/octa/vehicles");
  await get("/api/gtfsrt/octa/vehicles?routes=43");
  assert.equal(requests.length, 1);
  await get("/api/static/octa/stops");
  await get("/api/static/octa/trips/13044241");
  assert.equal(requests.length, 2);
});

test("unknown agencies and feeds are 404s, upstream failures 502s", async () => {
  assert.equal((await get("/api/gtfsrt/nope/vehicles")).status, 404);
  assert.equal((await get("/api/gtfsrt/octa/nope")).status, 404);
  assert.equal((await get("/api/gtfsrt/constructor/vehicles")).status, 404);
  failNext = true;
  const res = await get("/api/gtfsrt/octa/vehicles");
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /503/);
});

test("serves the site but not the server code", async () => {
  assert.equal((await get("/")).status, 200);
  for (const file of ["/public/js/boot.js", "/public/js/core/config.js", "/public/css/main.css", "/public/img/rail.svg", "/public/data/stops.json"]) {
    assert.equal((await get(file)).status, 200, file);
  }
  for (const file of ["/gtfsrt.js", "/server/gtfsrt.js", "/main.js", "/package.json", "/views/index.html", "/public/../main.js"]) {
    assert.equal((await get(file)).status, 404, file);
  }
});

test("the map's boot script loads every script in public/js", async () => {
  const { readdir } = await import("node:fs/promises");
  const boot = await (await get("/public/js/boot.js")).text();
  const files = (await readdir(new URL("../public/js", import.meta.url), { recursive: true })).filter((f) => f.endsWith(".js") && f !== "boot.js");
  for (const f of files) assert.ok(boot.includes(`"js/${f}"`), `boot.js doesn't load js/${f}`);
  for (const [, src] of boot.matchAll(/"(js\/[^"]+\.js)"/g)) assert.equal((await get(`/public/${src}`)).status, 200, src);
});

test("agencies.json is the one agency list, for the server and the browser", async () => {
  const res = await get("/public/data/agencies.json");
  assert.equal(res.status, 200);
  const { agencies } = await res.json();
  const { AGENCIES } = await import("../server/agencies.js");
  const rt = Object.keys(agencies).filter((id) => agencies[id].type === "gtfs-rt");
  assert.deepEqual(Object.keys(AGENCIES), rt);
  const listed = await (await get("/api/gtfsrt")).json();
  assert.deepEqual(listed.map((a) => a.id), rt);
  for (const [id, a] of Object.entries(agencies)) {
    assert.ok(a.name && /^#[0-9A-F]{6}$/i.test(a.color), `${id}: name and colour`);
    assert.ok(a.logo === null || a.logo.startsWith("https://commons.wikimedia.org/wiki/Special:FilePath/"), `${id}: logo`);
    if (a.type === "gtfs-rt") {
      assert.ok(a.realtime.vehicles && a.realtime.trips && a.static.length, `${id}: feed URLs`);
    }
  }
  for (const id of ["t898-b162BC-sl2-v4B", "t898-b162BC-sl2-v50-a2", "t898-b162BC-sl2"]) assert.equal(AGENCIES.foothill.tripId(id), "t898-b162BC-sl2");
  assert.equal(agencies.bikeshare, undefined); // bike share has its own list, bikeshare.json
  for (const line of Object.values(agencies.rail.lines)) assert.ok(line.name && line.icon, "rail lines");
});

test("nothing uses Swiftly or a WebSocket any more", async () => {
  assert.doesNotMatch(await (await get("/public/data/agencies.json")).text(), /wss:|swiftly/i);
  assert.equal((await get("/api/swiftly?path=real-time/lametro/predictions")).status, 404);
});

test("LA Metro bus route ids lose their schedule version, live and scheduled", async () => {
  const v = await (await get("/api/gtfsrt/bus/vehicles")).json();
  assert.equal(v.entity[0].vehicle.trip.routeId, "720");
  const trips = await (await get("/api/gtfsrt/bus/trips?routes=720")).json();
  assert.deepEqual(trips.entity.map((e) => e.tripUpdate.trip.tripId), ["70720-DEC26"]);
  const body = await (await get("/api/static/bus/stops")).json();
  assert.deepEqual(Object.keys(body.routes), ["720"]);
});

test("a rail station's departures are its platforms', with the destination", async () => {
  assert.equal((await (await get("/api/static/rail/trips/m1")).json()).headsign, "Pomona Station");
  if (start === 23 * 3600) return; // too close to midnight for this fixture
  const body = await (await get("/api/static/rail/stops/80101S/departures")).json();
  assert.equal(body.stopId, "80101S");
  assert.deepEqual(body.departures.map((d) => [d.routeId, d.headsign]), [["801", "Pomona Station"]]);
});

test("serves rail routes' shapes exactly as shapes.txt has them, and none for buses", async () => {
  const rail = await (await get("/api/static/rail/lines")).json();
  assert.deepEqual(rail.lines, [
    { route: "801", name: "801", color: "#0072BC", kind: "lightrail", shapes: [{ id: "s1", points: [[33.76, -118.19], [33.9000001, -118.0000001], [33.9000001, -118], [34.05, -117.75]] }] }
  ]);
  assert.deepEqual((await (await get("/api/static/bus/lines")).json()).lines, []);
});

test("timetables too big to unzip at once are read in pieces", async () => {
  const { eachRow, fetchZip } = await import("../server/gtfs-static.js");
  const rows = 700_000; // about 70 MB
  const line = "x".repeat(90);
  const zip = zipSync({ "stop_times.txt": strToU8("n,é\n" + Array.from({ length: rows }, (_, i) => `${i},${line}é\n`).join("")) });
  const stub = globalThis.fetch;
  globalThis.fetch = async () => new Response(zip, { status: 200 });
  try {
    const { files } = await fetchZip("https://example.test/big.zip", ["stop_times"]);
    let n = 0;
    eachRow(files, "stop_times.txt", (get) => {
      if (get("n") !== String(n) || get("é") !== `${line}é`) assert.fail(`row ${n}`);
      n++;
    });
    assert.equal(n, rows);
  } finally {
    globalThis.fetch = stub;
  }
});

test("feed checks say what's working, doubtful and down", async () => {
  const rt = await (await get("/api/status/octa/realtime")).json();
  assert.equal(rt.level, "warn"); // alerts aren't stubbed, and the map can do without them
  assert.deepEqual(rt.checks.map((c) => [c.feed, c.level]), [["vehicles", "ok"], ["trips", "ok"], ["alerts", "down"]]);
  assert.match(rt.checks[2].detail, /404/);

  assert.equal((await (await get("/api/status/foothill/realtime")).json()).checks[0].level, "ok");
  // vehicles whose trips aren't in the trip updates get no predictions
  const trips = feeds["protoBuf/TripUpdates.aspx"];
  feeds["protoBuf/TripUpdates.aspx"] = encode([{ id: "x", tripUpdate: { trip: { tripId: "other" } } }]);
  clearCache();
  const unmatched = await (await get("/api/status/octa/realtime")).json();
  feeds["protoBuf/TripUpdates.aspx"] = trips;
  assert.equal(unmatched.checks[0].level, "warn");
  assert.match(unmatched.checks[0].detail, /none match a trip update/);

  const ok = await (await get("/api/status/rail/schedule")).json();
  assert.equal(ok.level, "ok");
  assert.equal(ok.checks[0].end, "20991231");
  const old = await (await get("/api/status/avta/schedule")).json();
  assert.equal(old.level, "down");
  assert.match(old.checks[0].detail, /expired/);
  assert.equal((await get("/api/status/nope/realtime")).status, 404);
});

test("pages render from views, and every file they link to exists", async () => {
  const pages = { "/": "LA Transit Live", "/feeds/realtime": "Realtime feeds", "/feeds/schedules": "Schedule feeds" };
  for (const [url, title] of Object.entries(pages)) {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get("content-type"), /text\/html/);
    const html = await res.text();
    assert.ok(html.includes(`<title>${title}`), url);
    assert.doesNotMatch(html, /\{\{/);
    const files = [...html.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map((m) => m[1]);
    assert.ok(files.length > 3);
    for (const file of files) assert.equal((await get(file)).status, 200, `${url} -> ${file}`);
  }
  assert.match(await (await get("/feeds/schedules")).text(), /active" href="\/feeds\/schedules" aria-current="page"/);
  assert.ok((await get("/feeds/realtime.html")).url.endsWith("/feeds/realtime"));
});
