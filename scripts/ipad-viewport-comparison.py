#!/usr/bin/env python3
"""Build a disposable, independently installable v403 comparison."""
import json
import runpy
import shutil
import sys
from pathlib import Path

replace = runpy.run_path(Path(__file__).with_name("historical-v388.py"))["replace"]
SCOPE = "pin2map-ipad-note"
VERSION = SCOPE + "-v403"


def build(site):
    preview = site / "preview"
    if "const CACHE='pin2map-preview-v403'" not in (preview / "sw.js").read_text(encoding="utf-8"):
        print("iPad comparison is only published alongside the v403 control")
        return

    target = site / "ipad-note"
    shutil.copytree(preview, target)
    html = target / "index.html"
    replace(html, "pin2map-preview-start-recovered", SCOPE + "-start-recovered")
    text = html.read_text(encoding="utf-8")
    html.write_text(text.replace("pin2map-preview-v403", VERSION), encoding="utf-8")
    worker = target / "sw.js"
    replace(worker, "const CACHE='pin2map-preview-v403'", f"const CACHE='{VERSION}'")
    replace(worker, "name.startsWith('pin2map-preview-')", f"name.startsWith('{SCOPE}-v')")
    replace(worker, "pin2map-preview-viewed-osm-tiles-v1", SCOPE + "-viewed-osm-tiles-v1")
    replace(worker, "pin2map-preview-viewed-osm-tile-metadata-v1", SCOPE + "-viewed-osm-tile-metadata-v1")

    # Match the predecessor's editor attachment lifecycle without changing
    # focus, viewport layout, or the editor markup in the control build.
    editor = target / "ui/pin-note-editor.js"
    replace(editor, '      this.el=getElement;this.document=doc;this.onChange=onChange;this.onClose=onClose;', """      const node=getElement("pinMobileNoteEditor");
      const win=doc.defaultView;
      const nav=win.navigator;
      const detachedEditor=node?.id==="pinMobileNoteEditor"&&
        (/iPad/.test(nav.userAgent)||nav.platform==="MacIntel"&&nav.maxTouchPoints>1)&&
        (nav.standalone===true||win.matchMedia("(display-mode: standalone)").matches);
      this.detachedEditor=detachedEditor;
      this.el=detachedEditor
        ?id=>id===node.id?node:node.querySelector("#"+id)
        :getElement;
      if(detachedEditor)node.remove();
      this.document=doc;this.onChange=onChange;this.onClose=onClose;""")
    replace(editor, '      editor.classList.remove("hidden");',
            '      if(this.detachedEditor)this.document.body.append(editor);\n'
            '      editor.classList.remove("hidden");')
    replace(editor, '      node.classList.add("hidden");',
            '      if(this.detachedEditor)node.remove();\n'
            '      node.classList.add("hidden");')

    store = target / "adapters/storage/indexeddb-project-store.js"
    replace(store, '"pin2map-new-preview-v1"', f'"{SCOPE}-db-v1"')
    replace(store, 'DATABASE.includes("-preview-")?"pin2map-preview":"pin2map"', f'"{SCOPE}"')
    replace(target / "adapters/storage/app-storage.js",
            'scope==="pin2map-preview"?"pin2map-preview-v":"pin2map-new-v"',
            f'"{SCOPE}-v"')
    manifest = target / "manifest.webmanifest"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data.update(name="pin2map – iPad-Notizeditor-Vergleich v403", short_name="pin2map Notiztest")
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build_edge_comparison(site):
    source = Path(__file__).resolve().parents[1] / "experiments" / "ipad-edge"
    target = site / "ipad-edge"
    shutil.copytree(source, target)
    for size in (180, 192, 512):
        icon = f"pwa-icon-{size}.png"
        shutil.copyfile(site / "preview" / "assets" / icon, target / icon)
    stable = site / "sw.js"
    replace(stable, 'const historicalPath=new URL("./historical/v388/",self.registration.scope).pathname;',
            '''const isolatedPaths=["./historical/v388/","./ipad-note/","./ipad-status/","./ipad-edge/"].map(path=>new URL(path,self.registration.scope).pathname);
  const isIsolated=pathname=>isolatedPaths.some(path=>pathname.startsWith(path));''')
    replace(stable, "url.pathname.startsWith(historicalPath)", "isIsolated(url.pathname)")
    replace(stable, "new URL(client.url).pathname.startsWith(historicalPath)", "isIsolated(new URL(client.url).pathname)")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
    build_edge_comparison(Path(sys.argv[1]))
