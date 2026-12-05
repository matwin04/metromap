// gtfsrt.js
// Live data from the bus agencies' official GTFS-realtime feeds, decoded on the
// server with gtfs-realtime-bindings and served to the map as JSON (the feeds
// are protobuf and don't allow browser requests from other sites).
//
// The ids here match GTFS_RT_AGENCIES in js/config.js, which holds how each
// agency looks on the map.
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// Official feed URLs, none of which need a key:
// Foothill Transit: https://www.foothilltransit.org/developer-resources
//   (the "foothill_3rdparty" host is the open one listed on the Mobility Database;
//   the plain foothilltransit host only answers IP addresses Foothill has approved)
// OCTA: https://www.octa.net/News-and-Resources/Open-Data/Overview/
export const AGENCIES = {
  foothill: {
    name: "Foothill Transit",
    urls: {
      vehicles: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=VehiclePosition&serverid=0",
      trips: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=TripUpdate&serverid=0",
      alerts: "https://foothill_3rdparty.rideralerts.com/myStop/GTFS-Realtime.ashx?Type=Alert&serverid=0"
    },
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
    }
  }
};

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
