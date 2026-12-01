#!/usr/bin/env python3
"""Build a disposable, independently installable v402 comparison."""
import json
import runpy
import shutil
import sys
from pathlib import Path

replace = runpy.run_path(Path(__file__).with_name("historical-v388.py"))["replace"]
SCOPE = "pin2map-ipad-contain"
VERSION = SCOPE + "-v402"


def build(site):
    preview = site / "preview"
    if "const CACHE='pin2map-preview-v402'" not in (preview / "sw.js").read_text(encoding="utf-8"):
        print("iPad comparison is only published alongside the v402 control")
        return

    target = site / "ipad-viewport"
    shutil.copytree(preview, target)
    html = target / "index.html"
    replace(html, "viewport-fit=cover", "viewport-fit=contain")
    replace(html, "pin2map-preview-start-recovered", SCOPE + "-start-recovered")
    text = html.read_text(encoding="utf-8")
    html.write_text(text.replace("pin2map-preview-v402", VERSION), encoding="utf-8")
    worker = target / "sw.js"
    replace(worker, "const CACHE='pin2map-preview-v402'", f"const CACHE='{VERSION}'")
    replace(worker, "name.startsWith('pin2map-preview-')", f"name.startsWith('{SCOPE}-v')")
    replace(worker, "pin2map-preview-viewed-osm-tiles-v1", SCOPE + "-viewed-osm-tiles-v1")
    replace(worker, "pin2map-preview-viewed-osm-tile-metadata-v1", SCOPE + "-viewed-osm-tile-metadata-v1")

    store = target / "adapters/storage/indexeddb-project-store.js"
    replace(store, '"pin2map-new-preview-v1"', f'"{SCOPE}-db-v1"')
    replace(store, 'DATABASE.includes("-preview-")?"pin2map-preview":"pin2map"', f'"{SCOPE}"')
    replace(target / "adapters/storage/app-storage.js",
            'scope==="pin2map-preview"?"pin2map-preview-v":"pin2map-new-v"',
            f'"{SCOPE}-v"')
    manifest = target / "manifest.webmanifest"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data.update(name="pin2map – iPad-Viewport-Vergleich v402", short_name="pin2map iPad")
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    stable = site / "sw.js"
    replace(stable, 'const historicalPath=new URL("./historical/v388/",self.registration.scope).pathname;',
            '''const isolatedPaths=["./historical/v388/","./ipad-viewport/"].map(path=>new URL(path,self.registration.scope).pathname);
  const isIsolated=pathname=>isolatedPaths.some(path=>pathname.startsWith(path));''')
    replace(stable, "url.pathname.startsWith(historicalPath)", "isIsolated(url.pathname)")
    replace(stable, "new URL(client.url).pathname.startsWith(historicalPath)", "isIsolated(new URL(client.url).pathname)")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
