#!/usr/bin/env python3
"""Build and check provenance for this Pages workflow run."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.parse import urljoin
from urllib.request import Request, urlopen

HISTORICAL = "09a8df3a1bd78104e8796fa8487003db2531409c"
ROOT = "https://pin2map.github.io/pin2map-new-test/"
MARKER = "preview/release-evidence.json"
PAGES_BRANCH = "refs/heads/feature/leaflet-modular-core"
REQUIRED_JOBS = {"webkit-geometry-preflight", "build", "deploy", "chromium-postpublish",
                 "webkit-geometry-postpublish", "routing-postpublish"}
PREVIEW = (
    "index.html", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css",
    "styles.css", "app.js", "domain/license-plate-catalog.js", "ui/pin-layer-picker.js",
    "ui/search-results.js", "ui/pwa-refresh.js", "sw.js", "manifest.webmanifest",
    "adapters/storage/indexeddb-project-store.js",
    "ui/dialog-viewport.js", "ui/note-clipboard.js", "ui/note-rich-text.js", "ui/pin-note-editor.js",
    "assets/note-editor/editing.js", "domain/note-markdown.js",
    "ui/project-tag-picker.js", "ui/project-tag-settings.js", "ui/guided-search.js",
    "ui/object-search-controller.js", "domain/basemaps.js", "adapters/map/openfreemap-basemap.js",
    "assets/maplibre/maplibre-gl.mjs", "assets/maplibre/maplibre-gl-worker.mjs",
    "assets/maplibre/maplibre-gl.css", "assets/maplibre/leaflet-maplibre-gl.js",
)
ROUTING = (
    "domain/active-car-route.js", "domain/route-guide-corridor.js",
    "map-adapter-leaflet.js", "ui/pin-marker-view.js",
    "application/routing-service.js", "adapters/routing/car-routing-provider.js",
    "adapters/routing/bicycle-routing-provider.js", "application/car-route-session.js",
    "application/route-guide-session.js", "application/quick-map-route.js",
    "ui/quick-map-route-dialog.js", "ui/map-action-chooser.js", "ui/gps-location.js",
    "ui/lucide-icons.js", "ui/car-route-map-view.js", "ui/car-route-panel.js",
    "domain/transit-journey.js", "ui/live-gps.js", "ui/live-gps-track.js",
    "ui/transit-guidance-view.js", "domain/project-features.js", "domain/track-geometry.js",
    "application/project-transfer.js", "ui/geometry-editor.js", "ui/map-gesture-controller.js",
    "ui/pin-note-editor.js", "ui/guided-search.js", "domain/object-search.js",
    "application/gpx-attachment-export.js", "ui/map-view-controls.js",
    "ui/project-object-presentation.js", "ui/project-transfer-controller.js",
    "application/transit-route-search.js", "adapters/routing/transit-routing-provider.js",
    "ui/transit-route-panel.js",
)
MARKERS = {
    "preview/vendor/leaflet/leaflet.js": b"Leaflet",
    "preview/vendor/leaflet/leaflet.css": b".leaflet-container",
    "preview/styles.css": b".pin-panel",
    "preview/app.js": b"Pin2MapPwaRefresh.refresh",
    "preview/domain/license-plate-catalog.js": b"Pin2MapLicensePlateCatalog",
    "preview/ui/pin-layer-picker.js": b"class ObjectLayerPicker",
    "preview/ui/search-results.js": b"results-footer",
    "preview/ui/pwa-refresh.js": b"const api=Object.freeze",
}
ISOLATION = ("index.html", "sw.js", "historical/v388/index.html", "historical/v388/sw.js",
             "route-lab/index.html", "route-lab/routing-compare.js", "routing-ui-lab/index.html")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(body):
    return hashlib.sha256(body).hexdigest()


def git(*args, folder="."):
    return subprocess.check_output(["git", "-C", folder, *args], text=True).strip()


def checkout(expected, folder="."):
    actual = git("rev-parse", "HEAD", folder=folder)
    require(re.fullmatch(r"[a-f0-9]{40}", expected) and actual == expected,
            f"Checkout mismatch in {folder}: expected {expected!r}, got {actual}")
    print(f"Candidate checkout {actual} ({folder})")


def record_output(data):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
        for key, value in data.items():
            file.write(f"{key}={value}\n")


def make(root, candidate, stable, run, attempt):
    sw = (root / "preview/sw.js").read_text(encoding="utf-8")
    match = re.search(r"const CACHE='(pin2map-preview-v\d+)'", sw)
    require(match, "Missing isolated Preview worker version")
    release = match[1]
    require(f'content="{release}"' in (root / "preview/index.html").read_text(encoding="utf-8"),
            "Preview HTML and worker versions differ")
    paths = sorted(path for path in root.rglob("*") if path.is_file()
                   and not {".git", ".github"}.intersection(path.relative_to(root).parts))
    files = {path.relative_to(root).as_posix(): sha(path.read_bytes())
             for path in paths if path != root / MARKER}
    for path in [*ISOLATION, *(f"preview/{name}" for name in (*PREVIEW, *ROUTING))]:
        require(path in files, f"Required Pages asset missing: {path}")
    receipt = {"schema": 1, "candidate": candidate, "stable": stable, "historical": HISTORICAL,
               "run": run, "build_attempt": attempt, "worker": release, "files": files}
    data = (json.dumps(receipt, sort_keys=True, indent=2) + "\n").encode()
    (root / MARKER).write_bytes(data)
    return sha(data), release, len(files)


def parse_receipt(body, expected, candidate, run):
    require(bool(re.fullmatch(r"[a-f0-9]{64}", expected)), "Build evidence digest missing or malformed")
    require(sha(body) == expected, "Published release evidence digest differs from this build")
    result = json.loads(body)
    require(result["schema"] == 1 and result["candidate"] == candidate and result["run"] == run
            and result["historical"] == HISTORICAL
            and bool(re.fullmatch(r"[a-f0-9]{40}", result["stable"]))
            and bool(re.fullmatch(r"pin2map-preview-v\d+", result["worker"])),
            "Published release evidence identifies a different candidate, run or build input")
    return result


def fetch(url):
    request = Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "pin2map-preview-deploy-check"})
    with urlopen(request, timeout=15) as response:
        require(response.status == 200 and response.url == url, f"Unexpected response URL or status: {url}")
        return response.read(), response.headers["Content-Type"] or ""


def marker(base, expected, candidate, run, attempts, get=fetch, wait=time.sleep):
    require(bool(re.fullmatch(r"[a-f0-9]{64}", expected)), "Build evidence digest missing or malformed")
    for attempt in range(1, attempts + 1):
        try:
            return parse_receipt(get(urljoin(base, f"{MARKER}?run={run}"))[0], expected, candidate, run)
        except (ValueError, KeyError, OSError, URLError) as error:
            if attempt == attempts:
                raise
            print(f"Pages propagation {attempt}/{attempts}: {error}", flush=True)
            wait(5)


def check_jobs(jobs):
    require(REQUIRED_JOBS <= jobs.keys(), f"Missing required job results: {sorted(REQUIRED_JOBS - jobs.keys())}")
    incomplete = {name: job.get("result") for name, job in jobs.items()
                  if job.get("result") != "success"}
    require(not incomplete, f"Required Pages jobs failed or did not finish: {incomplete}")


def verify_assets(base, receipt, area, get=fetch):
    paths = [f"preview/{name}" for name in PREVIEW]
    if area == "routing":
        paths.extend(f"preview/{name}" for name in ROUTING)
    else:
        paths.extend(ISOLATION)
    worker = receipt["worker"]
    aliases = {
        "preview/": "preview/index.html",
        f"preview/?__p2m_release={worker}": "preview/index.html",
        f"preview/styles.css?__p2m_release={worker}": "preview/styles.css",
        f"preview/app.js?__p2m_release={worker}": "preview/app.js",
    }
    for path, key in [(p, p) for p in paths] + list(aliases.items()):
        body, mime = get(urljoin(base, path))
        require(sha(body) == receipt["files"][key], f"Published bytes differ: {path}")
        for suffix, content_type in ((".js", "javascript"), (".mjs", "javascript"), (".css", "text/css"), (".html", "text/html")):
            if key.endswith(suffix):
                require(content_type in mime.lower(), f"Unexpected MIME for {path}: {mime}")
        if key in MARKERS:
            require(MARKERS[key] in body, f"Published content marker missing: {path}")
        if key == "preview/index.html":
            require(worker.encode() in body, f"Published release marker missing: {path}")
        if key == "preview/sw.js":
            require(f"const CACHE='{worker}'".encode() in body and b"pin2map-new-v" not in body,
                    "Worker version or Preview cache prefix is wrong")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("checkout", "create", "before-deploy", "live", "check-jobs"))
    parser.add_argument("--candidate", default=os.environ.get("GITHUB_SHA", ""))
    parser.add_argument("--folder", default=".")
    parser.add_argument("--stable", default=os.environ.get("STABLE_SHA", ""))
    parser.add_argument("--digest", default=os.environ.get("PREVIEW_DIGEST", ""))
    parser.add_argument("--area", choices=("pages", "routing", "marker"), default="pages")
    parser.add_argument("--attempts", type=int, default=1)
    args = parser.parse_args()
    run = os.environ.get("GITHUB_RUN_ID", "")
    if args.command == "checkout":
        checkout(args.candidate, args.folder)
    elif args.command == "create":
        checkout(args.candidate, "preview-source")
        checkout(args.stable, "site-root")
        checkout(HISTORICAL, "historical-source")
        digest, worker, count = make(Path("site-root"), args.candidate, args.stable,
                                     run, os.environ["GITHUB_RUN_ATTEMPT"])
        record_output({"digest": digest, "worker": worker})
        print(f"Build manifest: {digest}, {count} files, worker {worker}")
    elif args.command == "before-deploy":
        require(os.environ["GITHUB_REF"] == PAGES_BRANCH, "Preview deploy requires the development branch")
        checkout(args.candidate)
        refs = {ref: commit for commit, ref in
                (line.split() for line in git("ls-remote", "--refs", "origin", PAGES_BRANCH,
                                              "refs/heads/main").splitlines())}
        require(refs.get(PAGES_BRANCH) == args.candidate, "Development branch advanced after this candidate")
        require(bool(args.stable) and refs.get("refs/heads/main") == args.stable,
                "Stable main advanced or the build input is missing")
        require(bool(re.fullmatch(r"[a-f0-9]{64}", args.digest)), "Missing build receipt")
    elif args.command == "check-jobs":
        jobs = json.loads(os.environ["REQUIRED_JOBS"])
        check_jobs(jobs)
        print("All required Pages jobs passed for " + args.candidate)
    else:
        checkout(args.candidate, args.folder)
        require(os.environ.get("PAGES_URL") == ROOT, "Pages deployment URL missing or unexpected")
        receipt = marker(ROOT, args.digest, args.candidate, run, args.attempts)
        if args.area != "marker":
            verify_assets(ROOT, receipt, args.area)
            marker(ROOT, args.digest, args.candidate, run, 1)
        print(f"HTTPS evidence matched {args.candidate} · {args.digest} · {receipt['worker']}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as exc:
        sys.exit(f"FAIL: {exc}")
