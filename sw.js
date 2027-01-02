/* pin2map NEW PWA: offline app shell and on-demand, previously viewed OSM tiles.
   Tile policy: no prefetch, bulk download or offline-area download. */
const CACHE='pin2map-new-v563';
importScripts('./domain/note-image-url.js','./workers/note-image-cache.js');
const TILE_CACHE='pin2map-viewed-osm-tiles-v1';
const TILE_META_CACHE='pin2map-viewed-osm-tile-metadata-v1';
const MAX_VIEWED_TILES=512;
const FALLBACK_TILE_TTL=7*24*60*60*1000; // Provider minimum when response headers are inaccessible.
const CORE=[
  "./",
  "./index.html",
  "./assets/wikipedia-social.svg",
  "./assets/region.svg",
  "./assets/lake.svg",
  "./assets/river.svg",
  "./assets/germany.svg",
  "./assets/pwa-icon-180.png",
  "./assets/pwa-icon-192.png",
  "./assets/pwa-icon-512.png",
  "./domain/project-model.js",
  "./domain/basemaps.js",
  "./domain/project-change-journal.js",
  "./domain/note-image-url.js",
  "./domain/note-image-slots.js",
  "./domain/project-file-sync.js",
  "./domain/note-links.js",
  "./assets/note-editor/syntax.js",
  "./domain/note-markdown.js",
  "./assets/note-editor/editing.js",
  "./assets/note-editor/LICENSES.txt",
  "./ui/note-clipboard.js",
  "./ui/note-image-viewer.js",
  "./ui/note-images.js",
  "./ui/note-rich-text.js",
  "./domain/track-geometry.js",
  "./workers/note-image-cache.js",
  "./domain/project-features.js",
  "./workers/area-overlap.js",
  "./domain/area-geometry.js",
  "./domain/area-label-anchor.js",
  "./domain/area-hierarchy.js",
  "./assets/area-categories/01-continent.svg",
  "./assets/area-categories/02-country.svg",
  "./assets/area-categories/03-state.svg",
  "./assets/area-categories/04-region.svg",
  "./assets/area-categories/05-state-district.svg",
  "./assets/area-categories/06-county.svg",
  "./assets/area-categories/07-municipal-district.svg",
  "./assets/area-categories/08-municipality.svg",
  "./assets/area-categories/09-city.svg",
  "./assets/area-categories/10-town.svg",
  "./assets/area-categories/11-borough.svg",
  "./assets/area-categories/12-village.svg",
  "./assets/area-categories/13-suburb.svg",
  "./assets/area-categories/14-quarter.svg",
  "./assets/area-categories/15-neighbourhood.svg",
  "./assets/area-categories/16-hamlet.svg",
  "./assets/area-categories/17-isolated-dwelling.svg",
  "./assets/area-categories/18-farm.svg",
  "./assets/area-categories/19-locality.svg",
  "./assets/area-categories/20-city-block.svg",
  "./assets/area-categories/21-square.svg",
  "./assets/area-categories/22-road.svg",
  "./assets/area-categories/23-building.svg",
  "./assets/area-categories/24-sea.svg",
  "./assets/area-categories/25-archipelago.svg",
  "./assets/area-categories/26-island.svg",
  "./assets/area-categories/27-peninsula.svg",
  "./assets/area-categories/28-islet.svg",
  "./assets/area-categories/29-mountain-range.svg",
  "./assets/area-categories/30-valley.svg",
  "./assets/area-categories/31-landscape-region.svg",
  "./assets/area-categories/32-national-park.svg",
  "./assets/area-categories/33-nature-park.svg",
  "./assets/area-categories/34-nature-reserve.svg",
  "./assets/area-categories/35-forest.svg",
  "./assets/area-categories/36-wetland.svg",
  "./assets/area-categories/37-glacier.svg",
  "./assets/area-categories/38-lake.svg",
  "./assets/area-categories/39-reservoir.svg",
  "./assets/area-categories/40-pond.svg",
  "./assets/area-categories/41-military.svg",
  "./assets/area-categories/42-aerodrome.svg",
  "./assets/area-categories/43-industrial.svg",
  "./assets/area-categories/44-commercial.svg",
  "./assets/area-categories/45-residential.svg",
  "./assets/area-categories/46-park.svg",
  "./assets/area-categories/47-garden.svg",
  "./assets/area-categories/48-cemetery.svg",
  "./assets/area-categories/49-sports-centre.svg",
  "./assets/area-categories/50-camp-site.svg",
  "./assets/area-categories/51-other-area.svg",
  "./assets/area-categories/52-other-object.svg",
  "./domain/river-geometry.js",
  "./domain/river-label-anchor.js",
  "./domain/pin-filter.js",
  "./domain/object-search.js",
  "./application/pin-operations.js",
  "./application/pin-session.js",
  "./application/filter-operations.js",
  "./application/fit-visible-pins.js",
  "./application/fit-visible-project.js",
  "./application/map-view-history.js",
  "./application/map-favorites.js",
  "./application/project-persistence.js",
  "./application/project-hydration.js",
  "./domain/project-tags.js",
  "./application/project-file-transfer.js",
  "./application/project-transfer.js",
  "./application/project-note-transfer.js",
  "./application/project-file-session.js",
  "./application/sync-pilot-gpx.js",
  "./application/project-sync-replay.js",
  "./adapters/sync/supabase-pilot.js",
  "./application/project-transfer-session.js",
  "./application/pin-entry-coordinator.js",
  "./application/geometry-mutation-session.js",
  "./domain/object-duplicates.js",
  "./application/object-creation-service.js",
  "./application/gpx-attachment-export.js",
  "./application/layer-palette.js",
  "./application/layer-operations.js",
  "./application/layer-deletion-session.js",
  "./application/layer-creation.js",
  "./application/pin-move-controller.js",
  "./application/map-click-coordinator.js",
  "./domain/place-search.js",
  "./domain/license-plate-data-dach.js",
  "./domain/license-plate-data-europe.js",
  "./domain/license-plate-data-central.js",
  "./domain/license-plate-data-east.js",
  "./domain/license-plate-data-verified-de.js",
  "./domain/license-plate-jurisdiction-kinds.js",
  "./domain/license-plate-geo-hints.js",
  "./domain/license-plate-jurisdictions-de-secondary.js",
  "./domain/license-plate-jurisdictions-official-regions.js",
  "./domain/license-plate-jurisdictions-at.js",
  "./domain/license-plate-jurisdictions.js",
  "./domain/license-plate-catalog.js",
  "./adapters/geocoding/nominatim-geocoder.js",
  "./adapters/geocoding/nominatim-area-finder.js",
  "./adapters/geocoding/osm-watercourse-finder.js",
  "./application/place-search-service.js",
  "./application/geographic-search-service.js",
  "./application/manual-pin-locality.js",
  "./application/license-plate-search.js",
  "./application/search-pin-transfer.js",
  "./adapters/weather/open-meteo-pin-info.js",
  "./adapters/weather/nasa-power-climatology.js",
  "./adapters/weather/nasa-power-precipitation.js",
  "./adapters/weather/monthly-sun-times.js",
  "./adapters/weather/pin-info-provider.js",
  "./application/pin-info-service.js",
  "./ui/pin-info-label.js",
  "./ui/pin-info-menu.js",
  "./ui/dialog-viewport.js",
  "./ui/list-dialog-core.js",
  "./ui/layer-view.js",
  "./ui/bulk-delete-dialog.js",
  "./ui/object-dialog-core.js",
  "./ui/object-delete-dialog.js",
  "./ui/pin-delete-dialog.js",
  "./ui/pin-layer-picker.js",
  "./adapters/storage/indexeddb-project-store.js",
  "./ui/project-sync-receive-dialog.js",
  "./adapters/storage/app-storage.js",
  "./ui/shell.js",
  "./ui/map-overlay-coordinator.js",
  "./ui/basemap-menu.js",
  "./adapters/esri-imagery-metadata.js",
  "./ui/satellite-inspector.js",
  "./ui/lucide-icons.js",
  "./ui/object-type-icons.js",
  "./ui/object-status.js",
  "./ui/feature-label.js",
  "./ui/map-control-feedback.js",
  "./ui/pwa-refresh.js",
  "./ui/search-results.js",
  "./ui/search-form.js",
  "./ui/guided-search.js",
  "./ui/license-plate-panel.js",
  "./ui/temporary-layer-picker.js",
  "./ui/gps-location.js",
  "./ui/live-gps-track.js",
  "./ui/live-gps.js",
  "./ui/quick-map-route-dialog.js",
  "./ui/map-action-chooser.js",
  "./ui/geometry-editor.js",
  "./ui/ui-state.js",
  "./ui/pin-editor.js",
  "./ui/pin-editor-actions.js",
  "./application/apple-maps-links.js",
  "./ui/pin-navigation.js",
  "./ui/pin-gpx-actions.js",
  "./ui/project-transfer-controller.js",
  "./ui/pin-notes-export.js",
  "./assets/obsidian.svg",
  "./ui/pin-details.js",
  "./ui/pin-note-editor.js",
  "./ui/map-gesture-controller.js",
  "./ui/pin-marker-view.js",
  "./ui/project-object-presentation.js",
  "./ui/recent-object-flash.js",
  "./ui/object-search-spotlight.js",
  "./ui/project-tag-picker.js",
  "./ui/project-tag-settings.js",
  "./ui/object-search-controller.js",
  "./ui/geometry-search-controller.js",
  "./ui/object-acceptance-controller.js",
  "./ui/object-duplicate-dialog.js",
  "./ui/pin-overlap-zoom.js",
  "./ui/feature-overlap-zoom.js",
   "./ui/color-settings-view.js",
  "./ui/settings-tabs-controller.js",
  "./ui/map-view-controls.js",
  "./ui/pin-selection-controller.js",
  "./ui/map-interaction-controller.js",
  "./ui/app-lifecycle-controller.js",
  "./ui/map-view-history-controller.js",
  "./ui/map-favorites-panel.js",
  "./ui/map-favorites-controller.js",
  "./ui/pin-move-preview.js",
  "./ui/pin-move-guide.js",
  "./ui/temporary-object-move-controller.js",
  "./ui/pin-panel-positioner.js",
  "./ui/map-overlay-layout.js",
  "./adapters/map/openfreemap-basemap.js",
  "./domain/offline-map-package.js",
  "./domain/offline-map-inventory.js",
  "./adapters/storage/offline-map-library.js",
  "./application/offline-map-archive.js",
  "./adapters/map/offline-map-protocol.js",
  "./domain/offline-map-coverage.js",
  "./domain/offline-map-plan.js",
  "./domain/offline-map-glyphs.js",
  "./domain/offline-map-licenses.js",
  "./application/offline-map-download.js",
  "./application/offline-map-service.js",
  "./domain/offline-map-grid.js",
  "./adapters/storage/offline-map-connection.js",
  "./assets/offline-world.json",
  "./adapters/map/offline-map-overview.js",
  "./adapters/map/offline-map-gaps.js",
  "./adapters/map/offline-map-hybrid.js",
  "./application/offline-map-queue.js",
  "./ui/offline-map-grid.js",
  "./ui/offline-map-manager.js",
  "./ui/offline-map-grid.css",
  "./ui/offline-map-preparation.js",
  "./ui/offline-map-library-view.js",
  "./ui/offline-map-library-controller.js",
  "./ui/offline-map-library.css",
  "./assets/maplibre/leaflet-maplibre-gl.js",
  "./assets/maplibre/maplibre-gl-LICENSE.txt",
  "./assets/maplibre/maplibre-gl-leaflet-LICENSE.txt",
  "./assets/maplibre/maplibre-gl-worker.mjs",
  "./assets/maplibre/maplibre-gl.css",
  "./assets/maplibre/maplibre-gl.mjs",
  "./map-adapter-leaflet.js",
  "./domain/active-car-route.js",
  "./domain/route-guide-corridor.js",
  "./application/routing-service.js",
  "./adapters/routing/car-routing-provider.js",
  "./adapters/routing/bicycle-routing-provider.js",
  "./domain/transit-journey.js",
  "./adapters/routing/transit-routing-provider.js",
  "./application/transit-journey-selection.js",
  "./application/transit-route-search.js",
  "./application/car-route-session.js",
  "./application/quick-map-route.js",
  "./application/route-guide-session.js",
  "./ui/car-route-map-view.js",
  "./ui/transit-guidance-view.js",
  "./ui/transit-route-panel.js",
  "./ui/car-route-panel.js",
  "./domain/navigation-geometry.js",
  "./domain/navigation-plan.js",
  "./domain/navigation-progress.js",
  "./adapters/storage/navigation-runtime.js",
  "./domain/navigation-guidance.js",
  "./application/navigation-reroute.js",
  "./application/navigation-revision.js",
  "./adapters/map/navigation-bearing.js",
  "./adapters/navigation-speech.js",
  "./application/navigation-session.js",
  "./ui/navigation-view.js",
  "./ui/navigation-camera.js",
  "./ui/navigation-pilot.js",
  "./ui/navigation-preparation.js",
  "./ui/navigation.css",
  "./app.js",
  "./styles.css",
  "./manifest.webmanifest"
];
const LEAFLET=[
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];
/* GitHub Pages and upstream caches may hold the unqualified /preview/
   URL longer than the new deployment. The release tag is an app-shell
   cache key, never appended to map tiles or third-party URLs. */
const releaseURL=input=>{
  const url=new URL(input,self.registration.scope);
  if(url.origin===self.location.origin)url.searchParams.set('__p2m_release',CACHE);
  return url.href;
};
const isOsmTile=url=>url.protocol==='https:' &&
  url.hostname==='tile.openstreetmap.org' &&
  /^\/\d+\/\d+\/\d+\.png$/.test(url.pathname);


/* Browser image tile requests normally produce opaque (no-cors) responses.
   Opaque headers cannot be read, so use OSM's >=7-day fallback. If response
   headers are readable, honour their actual freshness/expiry directives. */
function tileFreshUntil(response,now){
  if(response.type==='opaque')return now+FALLBACK_TILE_TTL;
  const headers=response.headers;
  const control=(headers.get('Cache-Control')||'').toLowerCase();
  if(/(?:^|,)\s*no-store(?:,|$)/.test(control))return null; // Do not store.
  if(/(?:^|,)\s*no-cache(?:,|$)/.test(control))return now;
  const maxAge=control.match(/(?:^|,)\s*max-age\s*=\s*(\d+)/);
  const dateMs=Date.parse(headers.get('Date')||'');
  const ageSeconds=Number(headers.get('Age')||0);
  const elapsed=Number.isFinite(dateMs)?Math.max(0,now-dateMs):0;
  const age=Number.isFinite(ageSeconds)?Math.max(0,ageSeconds*1000):0;
  if(maxAge){
    const freshness=Number(maxAge[1])*1000-Math.max(age,elapsed);
    return now+Math.max(0,freshness);
  }
  const expires=Date.parse(headers.get('Expires')||'');
  if(Number.isFinite(expires))return Math.max(now,expires);
  return now+FALLBACK_TILE_TTL;
}
function tileMetadataKey(request){
  // Separate same-origin metadata keys: no duplicate image bodies.
  const key=new URL('./__tile-cache-metadata',self.registration.scope);
  key.searchParams.set('tile',request.url);
  return key.href;
}
async function previouslyViewedTile(request){
  const tiles=await caches.open(TILE_CACHE);
  const cached=await tiles.match(request);
  if(!cached)return null;
  const meta=await caches.open(TILE_META_CACHE);
  const record=await meta.match(tileMetadataKey(request));
  if(!record)return {response:cached,fresh:false}; // V17 migration: revalidate online.
  try{
    const {freshUntil}=await record.json();
    return {response:cached,fresh:Number.isFinite(freshUntil)&&Date.now()<freshUntil};
  }catch(e){
    return {response:cached,fresh:false};
  }
}
async function rememberViewedTile(request,response){
  const until=tileFreshUntil(response,Date.now());
  if(until===null){
    const tiles=await caches.open(TILE_CACHE);
    const meta=await caches.open(TILE_META_CACHE);
    await Promise.all([tiles.delete(request),meta.delete(tileMetadataKey(request))]);
    return; // Honour Cache-Control: no-store, including previously cached tiles.
  }
  const tiles=await caches.open(TILE_CACHE);
  const meta=await caches.open(TILE_META_CACHE);
  // CacheStorage lists keys in insertion order. Remove the oldest entries
  // before reserving space for this tile, with matching metadata cleanup.
  const keys=(await tiles.keys()).filter(key=>key.url!==request.url);
  await Promise.all(keys.slice(0,Math.max(0,keys.length-MAX_VIEWED_TILES+1)).map(key=>
    Promise.all([tiles.delete(key),meta.delete(tileMetadataKey(key))])));
  // Store the response body first; an absent metadata entry is always stale.
  await tiles.put(request,response.clone());
  await meta.put(tileMetadataKey(request),
    new Response(JSON.stringify({freshUntil:until}),{
      headers:{'Content-Type':'application/json'}
    }));
}

let tileGeneration=0,tileReset=null;
const tileWrites=new Set();
let tileWriteTail=Promise.resolve();
function resetViewedTiles(){
  if(!tileReset){
    tileGeneration++;
    tileReset=Promise.allSettled(tileWrites)
      .then(()=>Promise.all([caches.delete(TILE_CACHE),caches.delete(TILE_META_CACHE)]))
      .finally(()=>{tileReset=null;});
  }
  return tileReset;
}

// The refresh button registers a versioned script. Normal startup can then
// install the same worker again at its plain URL, using the active cache.
// An interrupted replacement in Chromium can lose the previous entry.
async function sameShellAsset(cache,url,response){
  try{
    const old=await cache.match(url);
    if(!old||old.status!==response.status||old.type!==response.type||old.url!==response.url)return false;
    for(const key of ['content-type','content-security-policy','cross-origin-resource-policy','vary']){
      if(old.headers.get(key)!==response.headers.get(key))return false;
    }
    const a=new Uint8Array(await old.clone().arrayBuffer());
    const b=new Uint8Array(await response.clone().arrayBuffer());
    if(a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
    return true;
  }catch{return false;}
}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const reinstall=(await caches.keys()).includes(CACHE);
    const cache=await caches.open(CACHE);
    // An install either caches the complete offline shell (including Leaflet)
    // or fails, leaving the previous service worker available.
    // Use a small bounded parallel pool: serial downloads can exceed the
    // refresh activation timeout on mobile networks. The install still fails
    // atomically if any required asset cannot be cached.
    const assets=[
      ...CORE.map(path=>({url:path,leaflet:false})),
      ...LEAFLET.map(url=>({url,leaflet:true}))
    ];
    let next=0;
    await Promise.all(Array.from({length:Math.min(6,assets.length)},async()=>{
      while(next<assets.length){
        const {url,leaflet}=assets[next++];
        const request=leaflet
          ?new Request(url,{mode:'cors',cache:'reload'})
          :new Request(releaseURL(url),{cache:'no-store'});
        const response=await fetch(request);
        if(!response.ok)throw Error('Offline app asset failed: '+url);
        if(!reinstall||!await sameShellAsset(cache,url,response))await cache.put(url,response);
      }
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(name=>name.startsWith('pin2map-new-')&&name!==CACHE)
      .map(name=>caches.delete(name))
  )).then(()=>self.clients.claim()));
});
self.addEventListener('message',event=>{
  if(self.Pin2MapNoteImageCache.reply(event))return;
  if(event.data?.type==='GET_VERSION'){
    event.ports?.[0]?.postMessage({version:CACHE});
  }else if(event.data?.type==='CHECK_NAVIGATION_SHELL'){
    event.waitUntil((async()=>{
      const cache=await caches.open(CACHE);
      const urls=new Set((await cache.keys()).map(key=>key.url));
      return [...CORE,...LEAFLET].every(path=>urls.has(new URL(path,self.registration.scope).href));
    })().catch(()=>false).then(ok=>event.ports?.[0]?.postMessage({ok,version:CACHE})));
  }else if(event.data?.type==='RESET_VIEWED_TILES'){
    event.waitUntil(resetViewedTiles().then(
      ()=>event.ports?.[0]?.postMessage({ok:true}),
      ()=>event.ports?.[0]?.postMessage({ok:false})
    ));
  }else if(event.data?.type==='SKIP_WAITING'){
    self.skipWaiting();
  }
});
self.addEventListener('fetch',event=>{
  if(self.Pin2MapNoteImageCache.serve(event))return;
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);

  // Leaflet is served from the installation cache even when offline.
  if(LEAFLET.includes(url.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      const cached=await cache.match(url.href);
      if(cached)return cached;
      const response=await fetch(request);
      if(response.ok)await cache.put(url.href,response.clone());
      return response;
    })());
    return;
  }

  // Cache-first for *fresh* previously viewed tiles only. Expired tiles
  // use the browser's normal HTTP cache/revalidation (ETag/Last-Modified).
  // No cache-busting headers or proactive downloads are sent to OSM.
  if(isOsmTile(url)){
    const generation=tileGeneration;
    event.respondWith((async()=>{
      const entry=await previouslyViewedTile(request).catch(()=>null);
      if(entry?.fresh)return entry.response;
      try{
        const response=await fetch(request); // default HTTP cache and conditional validation.
        if((response.ok||response.type==='opaque')&&generation===tileGeneration&&!tileReset){
          const write=tileWriteTail.then(()=>rememberViewedTile(request,response));
          tileWriteTail=write.catch(()=>{});
          tileWrites.add(write);
          try{await write;}catch(e){
            // Quota errors must not block normal live map display.
          }finally{tileWrites.delete(write);}
        }
        return response;
      }catch(error){
        // Offline reuse remains available unless the provider requires validation.
        const cached=entry?.response;
        const control=cached?.headers.get('Cache-Control')||'';
        return cached&&!/(?:^|,)\s*(no-cache|must-revalidate|no-store)\b/i.test(control)
          ?cached:Response.error();
      }
    })());
    return;
  }

  if(url.origin!==self.location.origin)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const canonical=new URL(url.pathname,self.location.origin);
    if(canonical.href===new URL("./assets/offline-world.json",self.registration.scope).href){
      const world=await cache.match(canonical.href);
      if(world)return world;
    }
    try{
      // Force a fresh release-specific URL online, but retain the canonical
      // offline fallback for installed PWAs and plain /preview/ visits.
      const response=await fetch(new Request(releaseURL(request.url),request),{cache:'no-store'});
      if(!response.ok)throw Error('HTTP '+response.status);
      try{await cache.put(canonical.href,response.clone());}catch(e){}
      return response;
    }catch(error){
      const fallback=await cache.match(canonical.href) ||
        (request.mode==='navigate' ? await cache.match('./index.html'):null);
      if(fallback)return fallback;
      return Response.error();
    }
  })());
});
