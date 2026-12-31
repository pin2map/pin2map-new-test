"""Build the bundled overview from public-domain Natural Earth GeoJSON.

Use the three files under geojson/ at the commit below as the input folder.
There is no network access at build time or provider access at runtime.
"""
import hashlib
import json
import math
from pathlib import Path
import sys

SOURCE = "https://github.com/nvkelso/natural-earth-vector/tree/ca96624a56bd078437bca8184e78163e5039ad19/geojson"
DIGESTS = {
    "ne_110m_admin_0_countries": "6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f",
    "ne_110m_lakes": "eb02ecc86c82004fccbf979058bfabbbd6c2d07968c7844d38eb1c9152d2ffc9",
    "ne_50m_populated_places_simple": "8e70756b39fae9bcdc1e332bfc510c024c5edd3a13203ffd20092ee37b61d978",
}


def features(name):
    data = (Path(sys.argv[1]) / (name + ".geojson")).read_bytes()
    if hashlib.sha256(data).hexdigest() != DIGESTS[name]:
        raise ValueError(f"Unexpected Natural Earth input: {name}")
    return json.loads(data)["features"]


def project(lon, lat):
    # Web Mercator, quantized to about one third of a CSS pixel at zoom 7.
    bounded = max(-85.05112878, min(85.05112878, lat))
    return [round(100000 * (lon + 180) / 360),
            round(50000 * (1 - math.asinh(math.tan(math.radians(bounded))) / math.pi))]


def polygons(feature):
    geometry = feature["geometry"]
    coords = geometry["coordinates"]
    for polygon in coords if geometry["type"] == "MultiPolygon" else [coords]:
        rings = []
        for ring in polygon:
            vertices = []
            for point in ring:
                xy = project(*point)
                if vertices[-2:] != xy:
                    vertices.extend(xy)
            if len(vertices) >= 8:
                rings.append(vertices)
        if rings:
            yield rings


land, lakes, countries, cities = [], [], [], []
for f in features("ne_110m_admin_0_countries"):
    land.extend(polygons(f))
    p = f["properties"]
    countries.append([p["LABELRANK"], p["NAME_DE"] or p["NAME"], *project(p["LABEL_X"], p["LABEL_Y"])])
for f in features("ne_110m_lakes"):
    lakes.extend(polygons(f))
for f in features("ne_50m_populated_places_simple"):
    p = f["properties"]
    cities.append([p["scalerank"], p["name"], *project(*f["geometry"]["coordinates"])])
result = dict(source=SOURCE, license="Natural Earth · Public Domain", land=land, lakes=lakes,
              countries=sorted(countries), cities=sorted(cities))
output = Path(__file__).resolve().parents[1] / "assets" / "offline-world.json"
output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
