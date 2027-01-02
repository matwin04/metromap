// server/gtfsrt.js
// Live data from every agency's GTFS-realtime feeds, LA Metro included, decoded on the
// server with gtfs-realtime-bindings and served to the map as JSON (the feeds
// are protobuf and don't allow browser requests from other sites).
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { AGENCIES } from "./agencies.js";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

// Agency feed URLs and colours live in public/data/agencies.json (see agencies.js).
// None of these feeds needs a key. Not included because they do: Torrance Transit,
// Culver CityBus.
export { AGENCIES };

// Agencies whose static GTFS the server loads (see gtfs-static.js).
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

// Same trip and route ids in the realtime and static data, per the agency's rules (agencies.js).
function normalize(agency, feed) {
  if (!agency.tripId && !agency.routeId) return feed;
  for (const e of feed.entity || []) {
    const trip = e.vehicle?.trip || e.tripUpdate?.trip;
    if (trip?.tripId && agency.tripId) trip.tripId = agency.tripId(trip.tripId);
    if (trip?.routeId && agency.routeId) trip.routeId = agency.routeId(trip.routeId);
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
