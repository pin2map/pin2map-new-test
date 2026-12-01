#!/usr/bin/env python3
"""Build a disposable, independently installable v403 comparison."""
import json
import runpy
import shutil
import sys
from pathlib import Path

replace = runpy.run_path(Path(__file__).with_name("historical-v388.py"))["replace"]
def build_v403_copy(site, path, title, short_name, version_suffix=""):
    preview = site / "preview"
    if "const CACHE='pin2map-preview-v403'" not in (preview / "sw.js").read_text(encoding="utf-8"):
        print("iPad comparison is only published alongside the v403 control")
        return

    scope = "pin2map-" + path
    version = scope + "-v403" + version_suffix
    target = site / path
    shutil.copytree(preview, target)
    html = target / "index.html"
    replace(html, "pin2map-preview-start-recovered", scope + "-start-recovered")
    text = html.read_text(encoding="utf-8")
    html.write_text(text.replace("pin2map-preview-v403", version), encoding="utf-8")
    worker = target / "sw.js"
    replace(worker, "const CACHE='pin2map-preview-v403'", f"const CACHE='{version}'")
    replace(worker, "name.startsWith('pin2map-preview-')", f"name.startsWith('{scope}-v')")
    replace(worker, "pin2map-preview-viewed-osm-tiles-v1", scope + "-viewed-osm-tiles-v1")
    replace(worker, "pin2map-preview-viewed-osm-tile-metadata-v1", scope + "-viewed-osm-tile-metadata-v1")

    store = target / "adapters/storage/indexeddb-project-store.js"
    replace(store, '"pin2map-new-preview-v1"', f'"{scope}-db-v1"')
    replace(store, 'DATABASE.includes("-preview-")?"pin2map-preview":"pin2map"', f'"{scope}"')
    replace(target / "adapters/storage/app-storage.js",
            'scope==="pin2map-preview"?"pin2map-preview-v":"pin2map-new-v"',
            f'"{scope}-v"')
    manifest = target / "manifest.webmanifest"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data.update(name=title, short_name=short_name)
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return target


def build_note_comparison(site):
    target = build_v403_copy(site, "ipad-note", "pin2map – iPad-Notizeditor-Vergleich v403", "pin2map Notiztest")
    if target is None:
        return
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


def build_map_comparison(site):
    target = build_v403_copy(site, "ipad-map", "pin2map – Kartenebenenvergleich v403", "pin2map Streifentest", version_suffix="-direct")
    if target is None:
        return
    probe = Path(__file__).resolve().parents[1] / "experiments" / "ipad-map" / "search-probe.js"
    shutil.copyfile(probe, target / probe.name)
    html = target / "index.html"
    replace(html, "</body>", """<div id="ipadSearchProbe" role="group" aria-label="Suchfeld-Vergleich">
  <button type="button" id="ipadProbeMenu">Nur Suchmenü</button>
  <button type="button" id="ipadProbeFocus">Nur Textfokus</button>
</div>
<script src="./search-probe.js" defer></script>
</body>""")
    worker = target / "sw.js"
    replace(worker, '  "./styles.css",', '  "./styles.css",\n  "./search-probe.js",')
    replace(target / "ui/object-dialog-core.js",
            '   textarea.addEventListener("focus",()=>{',
            """   if(textarea.id==="pinNotes"){
    textarea.addEventListener("touchstart",event=>{
     if(!event.cancelable||!matchMedia?.("(max-width: 700px), (pointer: coarse)")?.matches)return;
     // Open within the same touch gesture, before the inline field can focus.
     event.preventDefault();
     open(false);
    },{passive:false});
   }
   textarea.addEventListener("focus",()=>{""")
    css = target / "styles.css"
    with css.open("a", encoding="utf-8") as stylesheet:
        stylesheet.write("""
/* Test pattern in place of painted basemap tiles. Keep the map interactive. */
#map {
  background-image: repeating-linear-gradient(90deg, #162936 0 2px, #fff 2px 6px);
}
#map :is(.leaflet-tile-pane, .leaflet-p2mEsriReliefPane-pane, .leaflet-p2mSatelliteReferencePane-pane) {
  visibility: hidden;
}
#ipadSearchProbe {
  position: fixed;
  z-index: 2100;
  bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 8px;
  padding: 8px;
  border-radius: 12px;
  background: #fff;
}
body.pin-open #ipadSearchProbe,
body.pin-note-editor-open #ipadSearchProbe {
  display: none;
}

""")


def build_edge_comparison(site):
    source = Path(__file__).resolve().parents[1] / "experiments" / "ipad-edge"
    target = site / "ipad-edge"
    shutil.copytree(source, target)
    for size in (180, 192, 512):
        icon = f"pwa-icon-{size}.png"
        shutil.copyfile(site / "preview" / "assets" / icon, target / icon)
    stable = site / "sw.js"
    replace(stable, 'const historicalPath=new URL("./historical/v388/",self.registration.scope).pathname;',
            '''const isolatedPaths=["./historical/v388/","./ipad-note/","./ipad-status/","./ipad-edge/","./ipad-map/"].map(path=>new URL(path,self.registration.scope).pathname);
  const isIsolated=pathname=>isolatedPaths.some(path=>pathname.startsWith(path));''')
    replace(stable, "url.pathname.startsWith(historicalPath)", "isIsolated(url.pathname)")
    replace(stable, "new URL(client.url).pathname.startsWith(historicalPath)", "isIsolated(new URL(client.url).pathname)")


if __name__ == "__main__":
    build_note_comparison(Path(sys.argv[1]))
    build_map_comparison(Path(sys.argv[1]))
    build_edge_comparison(Path(sys.argv[1]))
