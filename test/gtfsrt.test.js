// GTFS-realtime endpoints: upstream feeds are stubbed with real protobuf
// FeedMessages (built from a captured Foothill Transit sample in fixtures/), so the
// decode path runs end to end, offline.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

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
  "Type=VehiclePosition&serverid=0": encode(foothill.vehicles.map(fresh)),
  "Type=TripUpdate&serverid=0": encode(foothill.trips),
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
    }
  ])
};

const realFetch = globalThis.fetch;
const requests = [];
let failNext = false;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
  requests.push(url);
  if (failNext) {
    failNext = false;
    return new Response("busy", { status: 503 });
  }
  const key = Object.keys(feeds).find((k) => url.endsWith(k));
  if (!key) return new Response("not found", { status: 404 });
  return new Response(feeds[key], { status: 200 });
};

const { default: app } = await import("../main.js");
const { clearCache } = await import("../gtfsrt.js");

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
  requests.length = 0;
});

const get = (path) => realFetch(base + path);

test("lists the agencies", async () => {
  const res = await get("/api/gtfsrt");
  assert.equal(res.status, 200);
  const list = await res.json();
  assert.deepEqual(
    list.map((a) => a.id),
    ["foothill", "octa"]
  );
  assert.deepEqual(list[0].feeds, ["vehicles", "trips", "alerts"]);
});

test("decodes Foothill vehicles and matches their trip ids to trip updates", async () => {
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
  const tripIds = trips.entity.map((e) => e.tripUpdate.trip.tripId);
  for (const e of vehicles.entity) assert.ok(tripIds.includes(e.vehicle.trip.tripId), e.vehicle.trip.tripId);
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
  assert.equal((await get("/js/config.js")).status, 200);
  assert.equal((await get("/gtfsrt.js")).status, 404);
  assert.equal((await get("/package.json")).status, 404);
});

test("Swiftly proxy only allows Metro paths", async () => {
  assert.equal((await get("/api/swiftly?path=real-time/other/predictions")).status, 400);
});
