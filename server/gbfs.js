// server/gbfs.js
// Bike and scooter share systems, from their GBFS feeds (public/data/bikeshare.json lists them).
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

// Where a system's files are, by name: listed in gbfs.json (by language before version 3),
// or, for a folder, its two station files.
async function fileUrls(system) {
  if (system.gbfs.endsWith("/")) return Object.fromEntries(["station_information", "station_status"].map((name) => [name, `${system.gbfs}${name}.json`]));
  const { data = {} } = await cached(system.gbfs, INFO_CACHE_MS, () => getJson(system.gbfs));
  const feeds = data.feeds || data.en?.feeds || Object.values(data)[0]?.feeds || [];
  return Object.fromEntries(feeds.map((f) => [f.name, f.url]));
}

// Version 3 gives text as [{ text, language }].
const text = (t) => (Array.isArray(t) ? (t.find((x) => /^en/i.test(x.language)) || t[0])?.text : t) || "";

// Every version's "yes" unless it says no: true, 1 or left out.
const yes = (v) => v !== false && v !== 0;

// A time in seconds, or a date in version 3.
const seconds = (t) => (typeof t === "string" ? Math.floor(Date.parse(t) / 1000) : t) || null;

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
    reported: seconds(s.last_reported)
  };
}

// What a vehicle counts as on the map, from its type's form_factor. Version 1 has no types, only bikes.
function rideKind(type) {
  const form = type?.form_factor || "bicycle";
  if (form.startsWith("scooter") || form === "moped") return "scooter";
  return form.endsWith("bicycle") ? "bike" : null; // null: cars and the like, which aren't shown
}

const appLink = (url) => (/^https:\/\//i.test(url || "") ? url : null);

// A bike or scooter parked on the street.
function ride(v, type) {
  const uris = v.rental_uris || {};
  return {
    id: String(v.vehicle_id ?? v.bike_id),
    kind: rideKind(type),
    electric: /^electric/.test(type?.propulsion_type || ""),
    lat: v.lat,
    lon: v.lon,
    range: Number.isFinite(v.current_range_meters) ? v.current_range_meters : null,
    // a link that works on every phone, if there is one
    rent: appLink(uris.web) || (uris.ios === uris.android ? appLink(uris.ios) : null)
  };
}

const placed = (x) => Number.isFinite(x.lat) && Number.isFinite(x.lon);

// Without vehicles nowhere near the rest: Veo's Los Angeles feed has one in Shenzhen.
const NEARBY_DEGREES = 2; // about 200 km
function nearby(vehicles) {
  const middle = (key) => vehicles.map((v) => v[key]).sort((a, b) => a - b)[Math.floor(vehicles.length / 2)];
  const [lat, lon] = [middle("lat"), middle("lon")];
  return vehicles.filter((v) => Math.abs(v.lat - lat) < NEARBY_DEGREES && Math.abs(v.lon - lon) < NEARBY_DEGREES);
}

async function systemStations(id, urls) {
  if (!urls.station_information || !urls.station_status) return [];
  const list = async (url) => (await getJson(url)).data?.stations || [];
  const [info, status] = await Promise.all([
    cached(`${id}:info`, INFO_CACHE_MS, () => list(urls.station_information)),
    cached(`${id}:status`, STATUS_CACHE_MS, () => list(urls.station_status))
  ]);
  const byId = new Map(status.map((s) => [String(s.station_id), s]));
  return info.filter(placed).map((i) => station(i, byId.get(String(i.station_id))));
}

// Parked vehicles free to rent. Ones at a station are already in its count.
async function systemRides(id, urls) {
  const url = urls.vehicle_status || urls.free_bike_status; // renamed in version 3
  if (!url) return { vehicles: [], updated: null };
  const [types, status] = await Promise.all([
    urls.vehicle_types ? cached(`${id}:types`, INFO_CACHE_MS, async () => (await getJson(urls.vehicle_types)).data?.vehicle_types || []) : [],
    cached(`${id}:vehicles`, STATUS_CACHE_MS, () => getJson(url))
  ]);
  const byId = new Map(types.map((t) => [String(t.vehicle_type_id), t]));
  const vehicles = (status.data?.vehicles || status.data?.bikes || [])
    .filter((v) => placed(v) && !v.station_id && !v.is_reserved && !v.is_disabled)
    .map((v) => ride(v, byId.get(String(v.vehicle_type_id))))
    .filter((v) => v.kind);
  return { vehicles: nearby(vehicles), updated: seconds(status.last_updated) };
}

// A system's stations with live bike and dock counts, and its bikes and scooters parked
// without one. Most systems have only one of the two.
export async function bikeShare(id) {
  if (!Object.hasOwn(BIKE_SYSTEMS, id)) throw new FeedError(`Unknown bike share system "${id}"`, 404);
  const urls = await fileUrls(BIKE_SYSTEMS[id]);
  const has = (...names) => names.every((name) => urls[name]);
  if (!has("station_information", "station_status") && !has("vehicle_status") && !has("free_bike_status")) {
    throw new FeedError("The system has no station or vehicle feeds", 502);
  }
  const [stations, rides] = await Promise.all([systemStations(id, urls), systemRides(id, urls)]);
  return { stations, ...rides };
}
