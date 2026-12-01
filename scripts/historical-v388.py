#!/usr/bin/env python3
"""Package the immutable v388 app with Pages-only storage and worker isolation."""
import base64
import hashlib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

COMMIT = "09a8df3a1bd78104e8796fa8487003db2531409c"
NAMESPACE = "pin2map-historical-v388"


def replace(path, old, new, count=1):
    text = path.read_text(encoding="utf-8")
    if text.count(old) != count:
        raise ValueError(f"{path}: expected {count} occurrences of {old!r}")
    path.write_text(text.replace(old, new), encoding="utf-8")


def build(source, site):
    commit = subprocess.check_output(["git", "-C", source, "rev-parse", "HEAD"], text=True).strip()
    if commit != COMMIT:
        raise ValueError(f"Expected {COMMIT}, found {commit}")
    target = site / "historical/v388"
    subprocess.run([sys.executable, Path(__file__).with_name("preview-bundle.py"), source, target], check=True)

    worker = target / "sw.js"
    html = target / "index.html"
    replace(worker, "const CACHE='pin2map-new-v388'", f"const CACHE='{NAMESPACE}'")
    replace(worker, "name.startsWith('pin2map-new-')", f"name.startsWith('{NAMESPACE}-shell-')")
    replace(worker, "pin2map-viewed-osm-tiles-v1", f"{NAMESPACE}-viewed-osm-tiles-v1")
    replace(worker, "pin2map-viewed-osm-tile-metadata-v1", f"{NAMESPACE}-viewed-osm-tile-metadata-v1")
    replace(html, "pin2map-preview-start-recovered", f"{NAMESPACE}-start-recovered")
    store = target / "adapters/storage/indexeddb-project-store.js"
    replace(store, '"pin2map-new-v1"', f'"{NAMESPACE}-db-v1"')
    replace(store, 'DATABASE.includes("-preview-")?"pin2map-preview":"pin2map"', f'"{NAMESPACE}"')
    replace(target / "adapters/storage/app-storage.js",
            'scope==="pin2map-preview"?"pin2map-preview-v":"pin2map-new-v"',
            f'"{NAMESPACE}"')
    replace(target / "adapters/storage/app-storage.js",
            'name.startsWith(this.shellPrefix)&&/^\\d+$/.test(name.slice(this.shellPrefix.length))',
            'name===this.shellPrefix')

    vendor = site / "preview/vendor/leaflet"
    shutil.copytree(vendor, target / "vendor/leaflet")
    for filename in ("leaflet.js", "leaflet.css"):
        url = f"https://unpkg.com/leaflet@1.9.4/dist/{filename}"
        signature = re.search(re.escape(url) + r'[^>]*integrity="sha256-([^"]+)"',
                              html.read_text(encoding="utf-8"))
        digest = hashlib.sha256((vendor / filename).read_bytes()).digest()
        if not signature or base64.b64encode(digest).decode() != signature[1]:
            raise ValueError(f"Historical Leaflet integrity mismatch: {filename}")
        for path in (html, worker):
            replace(path, url, f"./vendor/leaflet/{filename}")

    manifest = target / "manifest.webmanifest"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data.update(name="pin2map NEW – Historisch v388", short_name="pin2map v388", id="./")
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    replace(html, "</head>", f'<meta name="pin2map-historical-commit" content="{COMMIT}">\n</head>')

    # The existing root scope can receive initial navigation and tile requests
    # until the narrower worker controls the newly opened historical tab.
    root_worker = site / "sw.js"
    replace(root_worker, "  const url=new URL(request.url);",
            """  const url=new URL(request.url);
  const historicalPath=new URL("./historical/v388/",self.registration.scope).pathname;
  if(url.origin===self.location.origin&&url.pathname.startsWith(historicalPath))return;""")
    replace(root_worker, "      const entry=await previouslyViewedTile(request);",
            """      const client=event.clientId&&await self.clients.get(event.clientId);
      if(client&&new URL(client.url).pathname.startsWith(historicalPath))return fetch(request);
      const entry=await previouslyViewedTile(request);""")


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
