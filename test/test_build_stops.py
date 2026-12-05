"""scripts/build_stops.py on a small made-up GTFS feed, offline:
python3 -m unittest discover -s test"""

import importlib.util
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "build_stops.py"
spec = importlib.util.spec_from_file_location("build_stops", SCRIPT)
build_stops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_stops)

FILES = {
    "routes.txt": "route_id,route_short_name,route_long_name,route_color,route_text_color\n"
    "20280,280,AZUSA - PUENTE HILLS MALL,00843d,FFFFFF\n"
    "20707,Silver Streak,Montclair - Downtown LA,,\n",
    "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id\n"
    "20280,wk,t1,Azusa,0\n20280,wk,t2,Azusa,0\n20280,wk,t3,Puente Hills Mall,1\n20707,wk,t4,Downtown LA,0\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
    "t1,08:00:00,08:00:00,3719-a1,1\nt3,09:00:00,09:00:00,3719-a2,1\nt4,10:00:00,10:00:00,780-a2,1\n",
    "stops.txt": "stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type\n"
    "3719-a1,3719,Azusa Ave and Gladstone,34.1,-117.9,0\n"
    "3719-a2,3719,Azusa Ave and Gladstone,34.10005,-117.90005,0\n"
    "780-a2,780,Pomona TC,34.06,-117.75,0\n"
    "999,999,Unused stop,34.0,-117.0,0\n",
}


class BuildAgencyTest(unittest.TestCase):
    def test_build_agency(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            for name, text in FILES.items():
                zf.writestr(name, text)
        with tempfile.TemporaryDirectory() as tmp:
            build_stops.DATA = Path(tmp)
            build_stops.download = lambda urls: zipfile.ZipFile(io.BytesIO(buf.getvalue()))
            build_stops.build_agency("foothill")
            data = json.loads((Path(tmp) / "foothill.json").read_text())

        routes = data["routes"]
        self.assertEqual(list(routes), ["20280", "20707"])
        self.assertEqual(routes["20280"]["short"], "280")
        self.assertEqual(routes["20280"]["color"], "#00843D")
        self.assertEqual(routes["20280"]["desc"], "Azusa - Puente Hills Mall")
        self.assertEqual(routes["20280"]["to"], {"0": "Azusa", "1": "Puente Hills Mall"})
        self.assertIsNone(routes["20707"]["color"])

        stops = {s[0]: s for s in data["stops"]}
        self.assertEqual(sorted(stops), ["3719-a1", "780-a2"])  # twin folded, unused dropped
        self.assertEqual(stops["3719-a1"][4], ["20280"])
        self.assertEqual(data["aliases"], {"3719-a2": "3719-a1", "3719": "3719-a1", "780": "780-a2"})


if __name__ == "__main__":
    unittest.main()
