#!/usr/bin/env python3
"""Build the map's stop files from each agency's static GTFS.

The site has no build step: the files in data/ are committed. Re-run this when an
agency publishes a new schedule (stop names, new stops, new routes):

    python3 scripts/build_stops.py                  # every agency
    python3 scripts/build_stops.py foothill octa    # just these

The GitHub Action in .github/workflows/build-stops.yml runs it every week.

LA Metro ("metro") comes from Metro's GitLab and goes to data/stops.json:

  rail.stations  [station_id, name, lat, lon, [route codes]]
  rail.platforms {platform_stop_id: station_id}   (realtime stop ids are platforms)
  bus.stops      [stop_id, name, lat, lon, [route codes]]
  routes         {"rail"|"bus": {route_code: {"desc": str, "to": {direction_id: headsign}}}}

The headsign for a route + direction is the destination most trips in that
direction end at.

Every other agency (see AGENCIES) goes to data/<agency>.json:

  routes   {route_id: {"short": str, "desc": str, "color": "#rrggbb"|None,
                       "text": "#rrggbb"|None, "to": {direction_id: headsign}}}
  stops    [stop_id, name, lat, lon, [route_ids]]
  aliases  {other_id: stop_id}   ids a realtime feed may use for the same stop:
                                 its stop_code, and duplicates of the stop
                                 (Foothill lists most stops twice, "3719-a1"
                                 and "3719-a2", one per operating contract)
"""

import csv
import io
import json
import re
import math
import sys
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

FEEDS = {
    "bus": "https://gitlab.com/LACMTA/gtfs_bus/-/raw/master/gtfs_bus.zip",
    "rail": "https://gitlab.com/LACMTA/gtfs_rail/-/raw/master/gtfs_rail.zip",
}
DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "stops.json"

# Bus agencies with GTFS-realtime feeds (ids match js/config.js and gtfsrt.js).
# Each lists the agency's own download first, then the Mobility Database's copy.
AGENCIES = {
    "foothill": [
        "https://foothilltransit.rideralerts.com/myStop/GTFS-Zip.ashx",
        "https://files.mobilitydatabase.org/mdb-101/latest.zip",
    ],
    "octa": [
        "https://www.octa.net/current/google_transit.zip",
        "https://files.mobilitydatabase.org/mdb-15/latest.zip",
    ],
}


def rows(zf, name):
    with zf.open(name) as fh:
        yield from csv.DictReader(io.TextIOWrapper(fh, encoding="utf-8-sig"))


def route_code(route_id):
    # Bus route ids look like "720-13201"; the map uses the part before the dash.
    return route_id.split("-")[0].strip()


KEEP_UPPER = {"LA", "LAX", "USC", "UCLA", "CSUN", "CSULA", "CSULB", "LACMA", "VA", "TC", "UCLA/VA", "II", "JPL", "SFV"}


def tidy(desc):
    """Route descriptions are ALL CAPS: make them readable, keeping acronyms."""
    if len(desc) > 80:  # a paragraph, not a route description
        return ""
    if not desc.isupper():
        return desc

    def word(m):
        w = m.group(0)
        if w in KEEP_UPPER:
            return w
        if w in ("VIA", "TO", "AND", "OF"):
            return w.lower()
        if w[0].isdigit():
            return w.lower()  # 3RD -> 3rd
        return w[0] + w[1:].lower()

    return re.sub(r"[A-Z0-9]+(?:'[A-Z]+)?", word, desc)


def coord(value):
    return round(float(value), 6)


def download(urls):
    for url in urls:
        print(f"Downloading {url}…", file=sys.stderr)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "metromap-build-stops"})
            with urllib.request.urlopen(req, timeout=120) as res:
                return zipfile.ZipFile(io.BytesIO(res.read()))
        except Exception as err:  # try the next mirror
            print(f"  failed: {err}", file=sys.stderr)
    raise SystemExit(f"Could not download any of {urls}")


def load(mode):
    zf = download([FEEDS[mode]])

    routes = {}
    for r in rows(zf, "routes.txt"):
        code = route_code(r["route_id"])
        desc = (r.get("route_desc") or r.get("route_long_name") or "").strip()
        if mode == "rail":
            desc = ""  # rail long names are just "Metro A Line"
        routes[code] = {"desc": tidy(desc), "to": {}}

    trips = {}
    for t in rows(zf, "trips.txt"):
        trips[t["trip_id"]] = (route_code(t["route_id"]), t["direction_id"])

    stop_routes = defaultdict(set)
    destinations = defaultdict(Counter)
    seen_trip_dest = set()
    print(f"Reading {mode} stop_times…", file=sys.stderr)
    for st in rows(zf, "stop_times.txt"):
        trip = trips.get(st["trip_id"])
        if not trip:
            continue
        stop_routes[st["stop_id"]].add(trip[0])
        if st["trip_id"] not in seen_trip_dest and st.get("destination_code"):
            seen_trip_dest.add(st["trip_id"])
            destinations[trip][st["destination_code"].strip()] += 1

    for (code, direction), counts in destinations.items():
        if code in routes:
            routes[code]["to"][direction] = counts.most_common(1)[0][0]

    stops = list(rows(zf, "stops.txt"))
    return routes, stops, stop_routes


def sort_codes(codes):
    return sorted(codes, key=lambda c: (not c.isdigit(), int(c) if c.isdigit() else 0, c))


def build_metro():
    data = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "routes": {}}

    routes, stops, stop_routes = load("rail")
    data["routes"]["rail"] = routes
    station_routes = defaultdict(set)
    platforms = {}
    for s in stops:
        if s.get("location_type") in ("", "0") and s.get("parent_station"):
            platforms[s["stop_id"]] = s["parent_station"]
            station_routes[s["parent_station"]] |= stop_routes.get(s["stop_id"], set())
    data["rail"] = {
        "stations": [
            [s["stop_id"], s["stop_name"].strip(), coord(s["stop_lat"]), coord(s["stop_lon"]),
             sort_codes(station_routes[s["stop_id"]])]
            for s in stops
            if s.get("location_type") == "1" and station_routes[s["stop_id"]]
        ],
        "platforms": platforms,
    }

    routes, stops, stop_routes = load("bus")
    data["routes"]["bus"] = routes
    data["bus"] = {
        "stops": [
            [s["stop_id"], s["stop_name"].strip(), coord(s["stop_lat"]), coord(s["stop_lon"]),
             sort_codes(stop_routes[s["stop_id"]])]
            for s in stops
            if stop_routes.get(s["stop_id"])
        ]
    }

    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    print(
        f"Wrote {OUT} ({OUT.stat().st_size // 1024} KB): "
        f"{len(data['rail']['stations'])} stations, {len(data['bus']['stops'])} bus stops",
        file=sys.stderr,
    )


def colour(value):
    value = (value or "").strip().lstrip("#")
    return f"#{value.upper()}" if re.fullmatch(r"[0-9A-Fa-f]{6}", value) else None


def metres(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(lat))


def build_agency(agency):
    zf = download(AGENCIES[agency])

    routes = {}
    for r in rows(zf, "routes.txt"):
        routes[r["route_id"]] = {
            "short": (r.get("route_short_name") or "").strip(),
            "desc": tidy((r.get("route_long_name") or r.get("route_desc") or "").strip()),
            "color": colour(r.get("route_color")),
            "text": colour(r.get("route_text_color")),
            "to": {},
        }

    trips = {}
    headsigns = defaultdict(Counter)
    for t in rows(zf, "trips.txt"):
        direction = (t.get("direction_id") or "").strip()
        trips[t["trip_id"]] = t["route_id"]
        if t.get("trip_headsign"):
            headsigns[(t["route_id"], direction)][t["trip_headsign"].strip()] += 1
    for (route_id, direction), counts in headsigns.items():
        if route_id in routes and direction:
            routes[route_id]["to"][direction] = counts.most_common(1)[0][0]

    print(f"Reading {agency} stop_times…", file=sys.stderr)
    stop_routes = defaultdict(set)
    for st in rows(zf, "stop_times.txt"):
        route_id = trips.get(st["trip_id"])
        if route_id:
            stop_routes[st["stop_id"]].add(route_id)

    # Fold stops that share a stop_code and sit within 30 m into one map stop.
    stops, aliases, by_code = {}, {}, defaultdict(list)
    for s in rows(zf, "stops.txt"):
        sid = s["stop_id"]
        if s.get("location_type") not in (None, "", "0") or not stop_routes.get(sid):
            continue
        point = (coord(s["stop_lat"]), coord(s["stop_lon"]))
        code = (s.get("stop_code") or "").strip()
        twin = next((t for t in by_code[code] if metres(point, stops[t][1]) <= 30), None) if code else None
        if twin:
            stops[twin][2].update(stop_routes[sid])
            aliases[sid] = twin
            continue
        stops[sid] = [s["stop_name"].strip(), point, set(stop_routes[sid])]
        if code:
            by_code[code].append(sid)
            if code != sid and code not in stops:
                aliases.setdefault(code, sid)

    def route_key(route_id):
        short = routes.get(route_id, {}).get("short") or route_id
        return (not short.isdigit(), int(short) if short.isdigit() else 0, short)

    data = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "routes": {k: routes[k] for k in sorted(routes, key=route_key)},
        "stops": [[sid, name, lat, lon, sorted(rs, key=route_key)] for sid, (name, (lat, lon), rs) in stops.items()],
        "aliases": aliases,
    }
    out = DATA / f"{agency}.json"
    out.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    print(f"Wrote {out} ({out.stat().st_size // 1024} KB): {len(data['stops'])} stops, {len(routes)} routes", file=sys.stderr)


def main(names):
    unknown = [n for n in names if n != "metro" and n not in AGENCIES]
    if unknown:
        raise SystemExit(f"Unknown agency: {', '.join(unknown)} (choose from metro, {', '.join(AGENCIES)})")
    for name in names or ["metro", *AGENCIES]:
        build_metro() if name == "metro" else build_agency(name)


if __name__ == "__main__":
    main(sys.argv[1:])
