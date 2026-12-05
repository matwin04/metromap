// server/agencies.js
// The agency list, from public/data/agencies.json: the one file that says which
// agencies the map shows, their colours, logos and feed URLs. The browser reads
// the same file (public/js/boot.js).
import { readFileSync } from "node:fs";

const FILE = new URL("../public/data/agencies.json", import.meta.url);

export const AGENCY_DATA = JSON.parse(readFileSync(FILE, "utf8")).agencies;

// Agencies with GTFS-realtime feeds the server decodes (/api/gtfsrt/:agency/:feed)
// and static GTFS it loads (/api/static/:agency/…), keyed by id.
export const AGENCIES = Object.fromEntries(
  Object.entries(AGENCY_DATA)
    .filter(([, a]) => a.type === "gtfs-rt")
    .map(([id, a]) => {
      // Vehicle positions can name a trip with a suffix the trip updates leave out
      // (Foothill: "t4BF-b2753-sl7-v50-a2" vs "t4BF-b2753-sl7"): drop it so they match.
      const suffix = a.tripIdSuffix ? new RegExp(a.tripIdSuffix) : null;
      return [id, { ...a, urls: a.realtime, tripId: suffix ? (tripId) => tripId.replace(suffix, "") : undefined }];
    })
);
