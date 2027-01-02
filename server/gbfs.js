// server/gbfs.js
// Bike share systems, from their GBFS feeds (public/data/bikeshare.json lists them).
// Fetched here, not in the browser, because many systems don't allow browser requests
// from other sites, and so that every GBFS version comes out the same.
import { readFileSync } from "node:fs";
import { FeedError } from "./gtfsrt.js";

export const BIKE_SYSTEMS = JSON.parse(readFileSync(new URL("../public/data/bikeshare.json", import.meta.url), "utf8")).systems;

const TIMEOUT_MS = 15_000;
const STATUS_CACHE_MS = 30_000;
const INFO_CACHE_MS = 3600_000; // station names and places rarely change
const cache = new Map(); // key -> { at, promise }

export function clearBikeCache() {
  cache.clear();
}

function cached(key, ms, get) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.promise;
  const promise = get();
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new FeedError(`Feed returned HTTP ${res.status}`, 502);
  return res.json();
}

// Where a system's files are: named in gbfs.json (by language before version 3), or in one folder.
async function fileUrl(system, name) {
  if (system.gbfs.endsWith("/")) return `${system.gbfs}${name}.json`;
  const { data = {} } = await cached(system.gbfs, INFO_CACHE_MS, () => getJson(system.gbfs));
  const feeds = data.feeds || data.en?.feeds || Object.values(data)[0]?.feeds || [];
  const url = feeds.find((f) => f.name === name)?.url;
  if (!url) throw new FeedError(`The system has no ${name} feed`, 502);
  return url;
}

const stationsIn = async (system, file) => (await getJson(await fileUrl(system, file))).data?.stations || [];

// Version 3 gives text as [{ text, language }].
const text = (t) => (Array.isArray(t) ? (t.find((x) => /^en/i.test(x.language)) || t[0])?.text : t) || "";

// Every version's "yes" unless it says no: true, 1 or left out.
const yes = (v) => v !== false && v !== 0;

function station(info, s = {}) {
  const types = s.num_bikes_available_types; // not every system says (BCycle does)
  return {
    id: String(info.station_id),
    name: text(info.name) || `Station ${info.station_id}`,
    address: info.address || "",
    lat: info.lat,
    lon: info.lon,
    open: yes(s.is_installed) && yes(s.is_renting),
    bikes: Number(s.num_bikes_available ?? s.num_vehicles_available) || 0,
    docks: Number(s.num_docks_available) || 0,
    types: types && typeof types === "object" && !Array.isArray(types) ? types : {},
    // seconds, or a date in version 3
    reported: typeof s.last_reported === "string" ? Math.floor(Date.parse(s.last_reported) / 1000) || null : s.last_reported || null
  };
}

// A system's stations with live bike and dock counts.
export async function bikeStations(id) {
  if (!Object.hasOwn(BIKE_SYSTEMS, id)) throw new FeedError(`Unknown bike share system "${id}"`, 404);
  const system = BIKE_SYSTEMS[id];
  const [info, status] = await Promise.all([
    cached(`${id}:info`, INFO_CACHE_MS, () => stationsIn(system, "station_information")),
    cached(`${id}:status`, STATUS_CACHE_MS, () => stationsIn(system, "station_status"))
  ]);
  const byId = new Map(status.map((s) => [String(s.station_id), s]));
  return { stations: info.filter((i) => Number.isFinite(i.lat) && Number.isFinite(i.lon)).map((i) => station(i, byId.get(String(i.station_id)))) };
}
