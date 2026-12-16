#!/usr/bin/env python3
"""One-off sequential river search comparison. Python 3 standard library only."""
import argparse
import collections
import datetime
import json
import pathlib
import re
import statistics
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

TERMS = ["Neckar", "Main", "Nil", "Saale", "Avon", "Po", "Rio Tinto", "Dordogne",
         "Moldau", "Ribe", "Youkon", "Yukon", "Matanuska", "Aldan"]
COMPONENTS = {"Main": ["Weißer Main", "Roter Main"],
              "Nil": ["Weißer Nil", "Blauer Nil", "Victoria-Nil", "Rosetta-Arm"],
              "Saale": ["Fränkische Saale"]}
ENDPOINTS = {"Nominatim": "https://nominatim.openstreetmap.org/search",
             "Photon": "https://photon.komoot.io/api/"}
POLICIES = {
    "Nominatim": "https://operations.osmfoundation.org/policies/nominatim/",
    "Photon": "https://github.com/komoot/photon#demo-server",
    "PhotonFilter": "https://github.com/komoot/photon/blob/master/docs/api-v1.md",
    "execution": "One-time hand-picked sample, one thread, one request every 2 seconds, identifying UA, saved responses, stop provider on error. Use --plan-only when endpoint or operator permission is unavailable."
}


def normalize(value):
    text = unicodedata.normalize("NFKD", str(value or "").casefold())
    return re.sub(r"[^\w]+", " ", "".join(c for c in text if not unicodedata.combining(c))).strip()


def plan():
    for method in "ABCD":
        provider = "Nominatim" if method in "AB" else "Photon"
        for term in TERMS:
            params = {"q": term + (" Fluss" if method == "B" else ""), "limit": 20}
            if provider == "Nominatim":
                params.update(format="jsonv2", addressdetails=1, extratags=1,
                              namedetails=1, **{"accept-language": "de"})
            else:
                params["lang"] = "de"
                if method == "C":
                    params["osm_tag"] = "waterway:river"
            yield {"method": method, "term": term, "provider": provider,
                   "params": params, "url": ENDPOINTS[provider] + "?" + urllib.parse.urlencode(params)}


def hits(raw, term):
    photon = isinstance(raw, dict)
    rows = raw["features"] if photon else raw
    for rank, row in enumerate(rows, 1):
        p = row["properties"] if photon else row
        address = p if photon else p.get("address", {})
        types = {"R": "relation", "W": "way", "N": "node"}
        osm_type = types.get(p.get("osm_type"), p.get("osm_type"))
        key = p.get("osm_key") if photon else p.get("category", p.get("class"))
        value = p.get("osm_value") if photon else p.get("type")
        name = p.get("name")
        aliases = p.get("namedetails") or {}
        coordinates = row.get("geometry", {}).get("coordinates") if photon else [p.get("lon"), p.get("lat")]
        watercourse = key == "waterway" and value in ("river", "stream", "canal", "waterway")
        yield {"rank": rank, "name": name, "aliases": aliases, "country": address.get("country"),
               "countryCode": address.get("countrycode", address.get("country_code")), "context": address,
               "osmType": osm_type, "osmId": p.get("osm_id"), "osmKey": key, "osmValue": value,
               "coordinatesLonLat": coordinates, "lengthAsReported": (p.get("extratags") or {}).get("length"),
               "watercourse": watercourse, "exactName": normalize(name) == normalize(term),
               "queryIsNameToken": f" {normalize(term)} " in f" {normalize(name)} ",
               "geometryIdentitySupported": watercourse and osm_type in ("way", "relation") and bool(p.get("osm_id"))}


def execute(case, user_agent):
    started = time.monotonic()
    try:
        try:
            response = urllib.request.urlopen(urllib.request.Request(case["url"], headers={
                "User-Agent": user_agent, "Accept": "application/json",
                "Accept-Language": "de"}), timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            case["httpStatus"] = response.code
            case["firstResponseMs"] = round((time.monotonic() - started) * 1000)
            body = response.read()
        case.update(rawBody=body.decode("utf-8", errors="replace"), responseBytes=len(body),
                    responseMs=round((time.monotonic() - started) * 1000))
        if case["httpStatus"] != 200:
            raise ValueError(f"HTTP {case['httpStatus']}")
        case["hits"] = list(hits(json.loads(case["rawBody"]), case["term"]))
        case["status"] = "ok"
    except (OSError, ValueError, KeyError, TypeError) as error:
        case.update(status="error", error=str(error), responseMs=round((time.monotonic() - started) * 1000))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=pathlib.Path, default=pathlib.Path("pin2map-flussvergleich-ergebnisse.json"))
    parser.add_argument("--plan-only", metavar="REASON")
    args = parser.parse_args()
    cases = list(plan())
    cache = {}
    if args.output.exists() and not args.plan_only:
        cache = {case["url"]: case for case in json.loads(args.output.read_text())["cases"] if case["status"] == "ok"}
    report = {"startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
              "scriptVersion": "1.1", "policies": POLICIES, "endpoints": ENDPOINTS,
              "weighting": "No viewbox, location bias, bounding box or country filter sent. Provider defaults apply.",
              "cases": cases}
    blocked = {}
    for case in cases:
        provider = case["provider"]
        if args.plan_only or provider in blocked:
            case.update(status="skipped", reason=args.plan_only or blocked[provider])
        elif case["url"] in cache:
            case.update(cache[case["url"]], reused=True)
        else:
            execute(case, "pin2map-river-research/1.0 (https://github.com/pin2map/pin2map-new-test)")
            if case["status"] == "error":
                blocked[provider] = f"Stopped after {case['method']} / {case['term']}: {case['error']}"
            time.sleep(2)

    def evaluate(group):
        successful = [case for case in group if case["status"] == "ok"]
        durations = [case["responseMs"] for case in successful]
        return {"counts": dict(collections.Counter(case["status"] for case in group)),
                "requests": sum(case["status"] != "skipped" and not case.get("reused") for case in group),
                "medianResponseMs": statistics.median(durations) if durations else None,
                "resultCounts": [{"term": case["term"], "method": case["method"], "all": len(case["hits"]),
                                  "watercourses": sum(hit["watercourse"] for hit in case["hits"])}
                                 for case in successful]}

    report["byTerm"] = {term: evaluate([c for c in cases if c["term"] == term]) for term in TERMS}
    report["byMethod"] = {method: evaluate([c for c in cases if c["method"] == method]) for method in "ABCD"}
    report["compoundNames"] = {
        term: {c["method"]: {"status": c["status"], "expected": expected,
                             "namedMatches": [name for name in expected if any(
                                 hit["watercourse"] and normalize(name) in {normalize(candidate)
                                     for candidate in [hit["name"], *hit["aliases"].values()]}
                                 for hit in c.get("hits", []))]}
               for c in cases if c["term"] == term} for term, expected in COMPONENTS.items()}
    report["assessment"] = ("Watercourse tagging and exact names are indicative. Distinct ways and relations may "
                            "describe the same river. Missing names do not prove absence from the index. "
                            "Latency from this one sequential run is not a production benchmark.")
    report["recommendation"] = ("Keep the existing production river search pending review of this sample, "
                                "provider operating limits and selected-result geometry checks.")
    report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
