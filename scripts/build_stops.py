#!/usr/bin/env python3
"""Build public/data/stops.json from LA Metro's static GTFS feeds.

The site has no build step: public/data/stops.json is committed. Re-run this when Metro
publishes a new schedule (stop names, new stops, new routes):

    python3 scripts/build_stops.py

It downloads the bus and rail GTFS zips from Metro's GitLab (the URLs are
rail.static and bus.static in public/data/agencies.json), then writes:

  rail.stations  [station_id, name, lat, lon, [route codes]]
  rail.platforms {platform_stop_id: station_id}   (realtime stop ids are platforms)
  bus.stops      [stop_id, name, lat, lon, [route codes]]
  routes         {"rail"|"bus": {route_code: {"desc": str, "to": {direction_id: headsign}}}}

The headsign for a route + direction is the destination most trips in that
direction end at.
"""

import csv
import io
import json
import re
import sys
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "public" / "data"
FEEDS = json.loads((DATA / "agencies.json").read_text())["agencies"]
OUT = DATA / "stops.json"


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


def load(mode):
    print(f"Downloading {mode} GTFS…", file=sys.stderr)
    with urllib.request.urlopen(FEEDS[mode]["static"][0]) as res:
        zf = zipfile.ZipFile(io.BytesIO(res.read()))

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


def main():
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


if __name__ == "__main__":
    main()
