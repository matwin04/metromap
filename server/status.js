// server/status.js
// Checks each agency's feeds for the pages in public/feeds/. Every feed gets a
// level the pages colour: ok (working), warn (up, but the map won't get much out of
// it) or down, with one line saying why.
import { AGENCIES, FEED_TYPES, FeedError, getFeed } from "./gtfsrt.js";
import { eachRow, fetchZip, localDate, readCalendar, servicesOn, shiftDate } from "./gtfs-static.js";

const STALE_SECONDS = 120; // the map ignores positions older than this (public/js/core/config.js)
const OLD_FEED_SECONDS = 300;
const EXPIRES_SOON_DAYS = 7;
const DOWNLOAD_TIMEOUT_MS = 25_000;
const SCHEDULE_CACHE_MS = 5 * 60_000; // the zips are big, and GitLab limits how often they can be fetched

const RANK = { ok: 0, warn: 1, down: 2 };
const worst = (checks) => checks.reduce((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), "ok");

function findAgency(id) {
  if (!Object.hasOwn(AGENCIES, id)) throw new FeedError(`Unknown agency "${id}"`, 404);
  return AGENCIES[id];
}

const reason = (err) => (err.name === "TimeoutError" ? "Timed out" : err.cause?.code ? `${err.message} (${err.cause.code})` : err.message);

// =========================
// GTFS-REALTIME
// =========================

const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function judgeRealtime(type, feed, now, tripIds) {
  const entities = (feed.entity || []).filter((e) => !e.isDeleted);
  const positions = entities.filter((e) => e.vehicle?.position);
  const newest = Math.max(0, ...positions.map((e) => e.vehicle.timestamp || 0));
  const made = feed.header?.timestamp || newest || null;
  const out = { count: entities.length, age: made ? Math.max(0, now - made) : null };
  const warn = (detail) => ({ ...out, level: "warn", detail });

  if (type === "alerts") return { ...out, level: "ok", detail: count(entities.length, "alert") };
  if (out.age > OLD_FEED_SECONDS) return warn("Feed has stopped updating");

  if (type === "trips") {
    const trips = entities.filter((e) => e.tripUpdate);
    return trips.length ? { ...out, level: "ok", detail: `Predictions for ${count(trips.length, "trip")}` } : warn("No trip updates right now");
  }

  if (!positions.length) return warn("No vehicles right now");
  const shown = positions.filter((e) => e.vehicle.trip && (!e.vehicle.timestamp || now - e.vehicle.timestamp <= STALE_SECONDS));
  if (!shown.length) return warn(`${count(positions.length, "vehicle")}, none on a trip with a position from the last 2 minutes`);
  // Vehicles find their predictions by trip id or vehicle id, so the two feeds have to agree.
  if (tripIds?.size && !shown.some((e) => tripIds.has(`t:${e.vehicle.trip.tripId}`) || tripIds.has(`v:${e.vehicle.vehicle?.id}`))) {
    return warn(`${count(shown.length, "vehicle")} on the map, but none match a trip update, so no predictions`);
  }
  return { ...out, level: "ok", detail: `${count(shown.length, "vehicle")} on the map, ${count(positions.length, "vehicle")} in the feed` };
}

export async function realtimeStatus(id) {
  const agency = findAgency(id);
  const types = FEED_TYPES.filter((t) => agency.urls[t]);
  const now = Math.floor(Date.now() / 1000);
  const results = await Promise.allSettled(types.map((t) => getFeed(id, t)));

  const tripIds = new Set();
  const trips = results[types.indexOf("trips")];
  for (const e of trips?.value?.entity || []) {
    if (e.tripUpdate?.trip?.tripId) tripIds.add(`t:${e.tripUpdate.trip.tripId}`);
    if (e.tripUpdate?.vehicle?.id) tripIds.add(`v:${e.tripUpdate.vehicle.id}`);
  }

  const checks = types.map((type, i) => {
    const r = results[i];
    const verdict = r.status === "fulfilled" ? judgeRealtime(type, r.value, now, tripIds) : { level: "down", detail: reason(r.reason) };
    return { feed: type, url: agency.urls[type], ...verdict };
  });
  // The map doesn't use alerts, so losing them is only a warning for the agency.
  const level = worst(checks.map((c) => (c.feed === "alerts" && c.level === "down" ? { level: "warn" } : c)));
  return { id, checkedAt: now, level, checks };
}

// =========================
// STATIC GTFS
// =========================

const REQUIRED = ["routes", "trips", "stops", "stop_times"];

async function checkZip(url) {
  const { files, names, bytes } = await fetchZip(url, ["routes", "stops", "calendar", "calendar_dates"], DOWNLOAD_TIMEOUT_MS);
  const has = (t) => names.some((n) => n === `${t}.txt` || n.endsWith(`/${t}.txt`));
  const missing = REQUIRED.filter((t) => !has(t));
  if (!has("calendar") && !has("calendar_dates")) missing.push("calendar");

  const tally = (file) => {
    let n = 0;
    eachRow(files, file, () => n++);
    return n;
  };
  const out = { bytes, routes: tally("routes.txt"), stops: tally("stops.txt") };
  if (missing.length) return { ...out, level: "down", detail: `Missing ${missing.map((t) => `${t}.txt`).join(", ")}` };

  const days = readCalendar(files);
  const added = [...days.exceptions].filter(([, services]) => [...services.values()].includes(true)).map(([date]) => date);
  const ends = [...days.calendar.map((c) => c.end), ...added].sort();
  const starts = [...days.calendar.map((c) => c.start), ...added].sort();
  Object.assign(out, { start: starts[0] || null, end: ends.at(-1) || null });

  const today = localDate(Date.now() / 1000);
  if (!out.end || out.end < today) return { ...out, level: "down", detail: "Schedule has expired" };
  if (!servicesOn(days, today).size) return { ...out, level: "warn", detail: "No service scheduled today" };
  if (out.end < shiftDate(today, EXPIRES_SOON_DAYS)) return { ...out, level: "warn", detail: "Schedule ends within a week" };
  return { ...out, level: "ok", detail: "Current schedule" };
}

const schedules = new Map(); // agency -> { at, promise }

export function clearStatusCache() {
  schedules.clear();
}

export async function scheduleStatus(id) {
  const agency = findAgency(id);
  const hit = schedules.get(id);
  if (hit && Date.now() - hit.at < SCHEDULE_CACHE_MS) return hit.promise;

  const promise = Promise.all(
    (agency.static || []).map(async (url, i) => {
      const verdict = await checkZip(url).catch((err) => ({ level: "down", detail: reason(err) }));
      return { feed: i ? "backup" : "main", url, ...verdict };
    })
  ).then((checks) => {
    // The server uses the first download that works, so a backup covers for the main one.
    const level = !checks.length ? "down" : checks[0].level !== "down" ? checks[0].level : checks.some((c) => c.level !== "down") ? "warn" : "down";
    return { id, checkedAt: Math.floor(Date.now() / 1000), level, checks };
  });
  schedules.set(id, { at: Date.now(), promise });
  return promise;
}
