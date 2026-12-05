// gtfsrt.js
// Live data from the bus agencies' official GTFS-realtime feeds, decoded on the
// server with gtfs-realtime-bindings and served to the map as JSON (the feeds
// are protobuf and don't allow browser requests from other sites).
//
// The ids here match GTFS_RT_AGENCIES in js/config.js, which holds how each
// agency looks on the map.
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// Official GTFS-realtime feeds that need no key, from each agency's developer page
// or the California Integrated Travel Project's feed list, and each agency's static
// GTFS (the agency's own download first, then the Mobility Database's copy).
// Foothill: the "foothill_3rdparty" host is the open one; foothilltransit.rideralerts.com
// only answers IP addresses Foothill has approved.
// Not here because they need a key: Torrance Transit, Culver CityBus.
const mdb = (name) => `https://storage.googleapis.com/storage/v1/b/mdb-latest/o/${name}.zip?alt=media`;
const infoPoint = (host, path = "InfoPoint") => ({
  vehicles: `https://${host}/${path}/GTFS-Realtime.ashx?Type=VehiclePosition`,
  trips: `https://${host}/${path}/GTFS-Realtime.ashx?Type=TripUpdate`,
  alerts: `https://${host}/${path}/GTFS-Realtime.ashx?Type=Alert`
});
const rtt = (host) => ({
  vehicles: `https://${host}/rtt/public/utility/gtfsrealtime.aspx/vehicleposition`,
  trips: `https://${host}/rtt/public/utility/gtfsrealtime.aspx/tripupdate`,
  alerts: `https://${host}/rtt/public/utility/gtfsrealtime.aspx/alert`
});
const gtfsRt = (host) => ({
  vehicles: `https://${host}/gtfs-rt/vehiclepositions`,
  trips: `https://${host}/gtfs-rt/tripupdates`,
  alerts: `https://${host}/gtfs-rt/alerts`
});

export const AGENCIES = {
  foothill: {
    name: "Foothill Transit",
    urls: {
      vehicles: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=VehiclePosition&serverid=0",
      trips: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=TripUpdate&serverid=0",
      alerts: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=Alert&serverid=0"
    },
    static: ["https://foothilltransit.rideralerts.com/myStop/GTFS-Zip.ashx", mdb("us-california-foothill-transit-gtfs-101")],
    // Vehicle positions name trips "t4BF-b2753-sl7-v50-a2", trip updates name the
    // same trip "t4BF-b2753-sl7": drop the suffix so the two can be matched.
    tripId: (id) => id.replace(/-v\d+-a\d+$/, "")
  },
  octa: {
    name: "OC Bus",
    urls: {
      vehicles: "https://api.octa.net/GTFSRealTime/protoBuf/VehiclePositions.aspx",
      trips: "https://api.octa.net/GTFSRealTime/protoBuf/TripUpdates.aspx",
      alerts: "https://api.octa.net/GTFSRealTime/protoBuf/ServiceAlerts.aspx"
    },
    static: ["https://www.octa.net/current/google_transit.zip", mdb("us-california-orange-county-transportation-authority-octa-gtfs-15")]
  },
  pasadena: {
    name: "Pasadena Transit",
    urls: rtt("rt.pasadenatransit.net"),
    static: ["https://rt.pasadenatransit.net/rtt/public/utility/gtfs.aspx", mdb("us-california-pasadena-transit-gtfs-41")]
  },
  ladot: {
    name: "LADOT",
    urls: gtfsRt("ladotbus.com"),
    static: ["https://ladotbus.com/gtfs", mdb("us-california-los-angeles-department-of-transportation-ladot-gtfs-1210")]
  },
  bigbluebus: {
    name: "Big Blue Bus",
    urls: {
      vehicles: "http://gtfs.bigbluebus.com/vehiclepositions.bin",
      trips: "http://gtfs.bigbluebus.com/tripupdates.bin",
      alerts: "http://gtfs.bigbluebus.com/alerts.bin"
    },
    static: ["http://gtfs.bigbluebus.com/current.zip", mdb("us-california-big-blue-bus-gtfs-37")]
  },
  longbeach: {
    name: "Long Beach Transit",
    urls: {
      vehicles: "https://lbtgtfs.lbtransit.com/TMGTFSRealTimeWebService/Vehicle/VehiclePositions.pb",
      trips: "https://lbtgtfs.lbtransit.com/TMGTFSRealTimeWebService/TripUpdate/TripUpdates.pb",
      alerts: "https://lbtgtfs.lbtransit.com/TMGTFSRealTimeWebService/Alert/Alerts.pb"
    },
    static: [mdb("us-california-long-beach-transit-lbt-gtfs-1198")]
  },
  santaclarita: {
    name: "Santa Clarita Transit",
    urls: rtt("apps.santaclaritatransit.com"),
    static: ["https://apps.santaclaritatransit.com/rtt/public/utility/gtfs.aspx", mdb("us-california-santa-clarita-transit-gtfs-812")]
  },
  avta: {
    name: "Antelope Valley Transit",
    urls: infoPoint("track-it.avta.com"),
    static: ["https://www.avta.com/userfiles/files/AVTA_GTFS.zip"]
  },
  burbank: {
    name: "BurbankBus",
    urls: gtfsRt("rideburbankbus.com"),
    static: ["https://rideburbankbus.com/gtfs", mdb("us-california-burbankbus-gtfs-2149")]
  },
  montebello: {
    name: "Montebello Bus Lines",
    urls: infoPoint("mbl.rideralerts.com"),
    static: ["https://mbl.rideralerts.com/InfoPoint/GTFS-Zip.ashx", mdb("us-california-montebello-bus-lines-gtfs-2201")]
  },
  norwalk: {
    name: "Norwalk Transit",
    urls: infoPoint("nts.rideralerts.com"),
    static: ["https://nts.rideralerts.com/InfoPoint/GTFS-Zip.ashx", mdb("us-california-norwalk-transit-system-nts-gtfs-2242")]
  },
  commerce: {
    name: "Commerce Bus",
    urls: gtfsRt("citycommbus.com"),
    static: ["https://citycommbus.com/gtfs", mdb("us-california-commerce-municipal-bus-lines-gtfs-994")]
  },
  beachcities: {
    name: "Beach Cities Transit",
    urls: gtfsRt("redondobeachbct.com"),
    static: ["https://redondobeachbct.com/gtfs", mdb("us-california-beach-cities-transit-gtfs-1999")]
  }
};

// Agencies whose static GTFS the server loads (see gtfs-static.js). LA Metro's
// stops are prebuilt in data/stops.json, and Swiftly covers its predictions.
export const SCHEDULES = AGENCIES;

export const FEED_TYPES = ["vehicles", "trips", "alerts"];

export class FeedError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// The feeds refresh every 15-30 s; caching for 10 s means many open maps cost the
// agency one request.
const CACHE_MS = 10_000;
const TIMEOUT_MS = 15_000;
const cache = new Map(); // "agency:type" -> { at, promise }

export function clearCache() {
  cache.clear();
}

export function decodeFeed(bytes) {
  const message = FeedMessage.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return FeedMessage.toObject(message, { longs: Number, enums: String });
}

// Same trip ids in vehicle positions and trip updates, per the agency's rule above.
function normalize(agency, feed) {
  if (!agency.tripId) return feed;
  for (const e of feed.entity || []) {
    const trip = e.vehicle?.trip || e.tripUpdate?.trip;
    if (trip?.tripId) trip.tripId = agency.tripId(trip.tripId);
  }
  return feed;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new FeedError(`Feed returned HTTP ${res.status}`, 502);
  return decodeFeed(new Uint8Array(await res.arrayBuffer()));
}

export async function getFeed(agencyId, type) {
  const agency = Object.hasOwn(AGENCIES, agencyId) ? AGENCIES[agencyId] : null;
  if (!agency) throw new FeedError(`Unknown agency "${agencyId}"`, 404);
  const url = Object.hasOwn(agency.urls, type) ? agency.urls[type] : null;
  if (!url) throw new FeedError(`Unknown feed "${type}"`, 404);

  const cacheKey = `${agencyId}:${type}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;

  const promise = download(url).then((feed) => normalize(agency, feed));
  cache.set(cacheKey, { at: Date.now(), promise });
  promise.catch(() => cache.delete(cacheKey));
  return promise;
}

// A feed limited to some routes, so the map only downloads the trip updates it
// shows (a whole agency's trip updates are a few MB).
export function filterRoutes(feed, routes) {
  if (!routes?.length) return feed;
  const wanted = new Set(routes.map(String));
  return {
    header: feed.header,
    entity: (feed.entity || []).filter((e) => wanted.has(String((e.vehicle || e.tripUpdate)?.trip?.routeId)))
  };
}
