// server/agencies.js
// The agency list, from public/data/agencies.json: the one file that says which
// agencies the map shows, their colours, logos and feed URLs. The browser reads
// the same file (public/js/boot.js).
import { readFileSync } from "node:fs";

const FILE = new URL("../public/data/agencies.json", import.meta.url);

export const AGENCY_DATA = JSON.parse(readFileSync(FILE, "utf8")).agencies;

function stripper(pattern) {
  const re = pattern ? new RegExp(pattern) : null;
  return re ? (id) => id.replace(re, "") : undefined;
}

// Agencies with GTFS-realtime feeds the server decodes (/api/gtfsrt/:agency/:feed)
// and static GTFS it loads (/api/static/:agency/…), keyed by id.
export const AGENCIES = Object.fromEntries(
  Object.entries(AGENCY_DATA)
    .filter(([, a]) => a.type === "gtfs-rt")
    .map(([id, a]) => {
      // Vehicle positions can name a trip with a suffix the trip updates leave out
      // (Foothill: "t898-b162BC-sl2-v4B" or "t4BF-b2753-sl7-v50-a2" vs "t4BF-b2753-sl7"): drop it so they match.
      // Route ids can carry a schedule version (Metro bus: "720-13207"): dropped the same way.
      return [id, { ...a, urls: a.realtime, tripId: stripper(a.tripIdSuffix), routeId: stripper(a.routeIdSuffix) }];
    })
);
