"use strict";
/*
 * First migration seam: renderer-independent viewport and event operations.
 * This file is deliberately separate from app.js. In this incremental phase,
 * Leaflet renderer, tile layers, controls and map event translation remain
 * private implementation details. The existing user experience must not change.
 *
 * Public coordinates: {lat, lng}; screen points: {x, y}.
 * Routing geometry (future): GeoJSON coordinates [lng, lat].
 */
(function (root) {
  const scriptSource=root.document?.currentScript?.src;
  const AREA_OVERLAP_WORKER_POINTS=32000;
  function latLng(position) {
    if (Array.isArray(position)) return {lat: Number(position[0]), lng: Number(position[1])};
    return {lat: Number(position.lat), lng: Number(position.lng)};
  }
  function xy(point) {
    if (Array.isArray(point)) return {x: Number(point[0]), y: Number(point[1])};
    return {x: Number(point.x), y: Number(point.y)};
  }
  function riverLengthLabel(map,chains){
    const length=chains.reduce((sum,chain)=>sum+
      chain.slice(1).reduce((distance,point,index)=>distance+map.distance(chain[index],point),0),0);
    const label=document.createElement("small");
    label.textContent=new Intl.NumberFormat("de-DE",{maximumFractionDigits:0}).format(length/1000)+" km";
    return label;
  }
  function topographicLayer(L,url,options){
    const tiles=L.gridLayer(options);
    const cancelByTile=new WeakMap();
    const sampleSize=16,voidSize=6;
    let sample;
    function hasBlankPatch(image,scale,column,row){
      if(!sample){
        const canvas=document.createElement("canvas");
        canvas.width=canvas.height=sampleSize;
        sample=canvas.getContext("2d",{willReadFrequently:true});
      }
      if(!sample)return false;
      const width=image.naturalWidth/scale,height=image.naturalHeight/scale;
      sample.clearRect(0,0,sampleSize,sampleSize);
      sample.drawImage(image,column*width,row*height,width,height,0,0,sampleSize,sampleSize);
      const {data}=sample.getImageData(0,0,sampleSize,sampleSize);
      // A substantial solid black or transparent block is missing terrain.
      // Checking the displayed crop preserves colored sea, snow and shadows.
      const heights=new Uint8Array(sampleSize);
      for(let y=0;y<sampleSize;y++){
        let run=0;
        for(let x=0;x<sampleSize;x++){
          const i=4*(y*sampleSize+x);
          const blank=data[i+3]<8||(data[i]<3&&data[i+1]<3&&data[i+2]<3);
          heights[x]=blank?heights[x]+1:0;
          run=heights[x]>=voidSize?run+1:0;
          if(run>=voidSize)return true;
        }
      }
      return false;
    }
    tiles.on("tileunload",({tile})=>cancelByTile.get(tile)?.());
    tiles.createTile=function(coords,done){
      const tile=document.createElement("div");
      tile.style.overflow="hidden";
      function load(offset){
        const scale=2**offset;
        const x=Math.floor(coords.x/scale),y=Math.floor(coords.y/scale);
        const image=document.createElement("img");
        image.alt="";
        image.crossOrigin="anonymous";
        image.style.position="absolute";
        tile.replaceChildren(image);
        function cancel(){
          clearTimeout(timer);
          image.onload=image.onerror=null;
          image.removeAttribute("src");
        }
        cancelByTile.set(tile,cancel);
        image.style.width=image.style.height=(100*scale)+"%";
        image.style.left=(-100*(coords.x-x*scale))+"%";
        image.style.top=(-100*(coords.y-y*scale))+"%";
        image.onload=()=>{
          if(hasBlankPatch(image,scale,coords.x-x*scale,coords.y-y*scale)){
            fallback();
            return;
          }
          clearTimeout(timer);
          cancelByTile.delete(tile);
          done(null,tile);
        };
        function fallback(){
          cancel();
          // Only request ancestors of this visible tile, from the same
          // source. Leaflet can then retain a correctly positioned image.
          if(offset<3&&coords.z>offset)load(offset+1);
          else{
            cancelByTile.delete(tile);
            done(new Error("OpenTopoMap tile unavailable"),tile);
          }
        }
        image.onerror=fallback;
        const timer=setTimeout(fallback,4500);
        image.src=L.Util.template(url,{x,y,z:coords.z-offset});
      }
      load(0);
      return tile;
    };
    return tiles;
  }
  class LeafletMapAdapter {
    static mount(element,viewport) {
      const map=window.L.map(element,{zoomControl:false});
      map.setView([viewport.center.lat,viewport.center.lng],viewport.zoom);
      return new LeafletMapAdapter(map);
    }
    constructor(map) {
      if (!map || typeof map.getCenter !== "function") throw new TypeError("Leaflet map required");
      this.map = map;
      this.pinLabels=new Set();
      this.areaPinAnchors=new WeakMap();
      this.map.on?.("moveend zoomend resize",()=>this.schedulePinLabels());
      this.map.on?.("moveend",()=>{
        if(this.liveCameraChanging||!this.liveCameraPoint)return;
        const center=this.map.getCenter();
        if(Math.abs(center.lat-this.liveCameraPoint.lat)>1e-5||Math.abs(center.lng-this.liveCameraPoint.lng)>1e-5){
          this.liveCameraPoint=null;
          this.beforeLiveCamera=null;
        }
      });
    }
    containsPoint(point){
      const p=latLng(point);
      if(this.bearing?.angle){
        const at=this.project(p),size=this.getSize();
        return at.x>=0&&at.y>=0&&at.x<=size.x&&at.y<=size.y;
      }
      return Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&this.map.getBounds().contains([p.lat,p.lng]);
    }
    getMarkerViewport(){
      const bounds=this.map.getBounds().pad(0.25);
      return pin=>bounds.contains([pin.lat,pin.lng]);
    }
    getViewport() {
      const center=this.map.getCenter();
      return {center:{lat:center.lat,lng:center.lng},zoom:this.map.getZoom()};
    }
    markOfflineArea(part){
      this.offlineFootprint?.remove();
      if(!part)return;
      const n=2**part.max;
      const lat=y=>Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI;
      const center=this.map.getCenter().lng;
      this.offlineFootprint=window.L.layerGroup(part.detail.map(key=>{
        const [,x,y]=key.split("/").map(Number);
        const west=x/n*360-180;
        const left=west+360*Math.round((center-west)/360);
        return window.L.rectangle([[lat(y),left],[lat(y+1),left+360/n]],{
          interactive:false,weight:1,color:"#1764bf",fillOpacity:0.18
        });
      })).addTo(this.map);
    }
    attributionElement(){return this.map.attributionControl?.getContainer();}
    offlineCamera(){
      const {min}=this.map.getPixelBounds(),size=this.map.getSize();
      const attribution=this.attributionElement();
      const bottomInset=attribution?.getBoundingClientRect().height||0;
      return {zoom:this.map.getZoom(),left:min.x,top:min.y,width:size.x,height:size.y,bottomInset};
    }
    getImageryQueryViewport(){
      const bounds=this.map.getBounds(),size=this.map.getSize();
      return {zoom:this.map.getZoom(),bounds:[
        bounds.getWest(),bounds.getSouth(),bounds.getEast(),bounds.getNorth()
      ],width:size.x,height:size.y};
    }
    getContainer() { return this.map.getContainer(); }
    disableDoubleClickZoom(){
      // Touch double taps belong to the app's context chooser, not Leaflet's
      // built-in double-click zoom. Desktop double-click behavior is preserved.
      this.map.doubleClickZoom?.disable();
    }
    getSize() {
      const size=this.bearing?.viewport()||this.map.getSize();
      return {x:size.x,y:size.y};
    }
    metersForPixels(position,pixels){
      const start=latLng(position),screen=this.map.latLngToContainerPoint(start);
      const end=this.map.containerPointToLatLng([screen.x+pixels,screen.y]);
      return this.map.distance(start,end);
    }
    project(position) {
      const raw=this.map.latLngToContainerPoint(latLng(position));
      const p=this.bearing?.angle?this.bearing.screen(raw):raw;
      return {x:p.x,y:p.y};
    }
    unproject(position) {
      const p=this.map.containerPointToLatLng(this.bearing?.angle?this.bearing.world(xy(position)):xy(position));
      return {lat:p.lat,lng:p.lng};
    }
    projectAtZoom(position,zoom){
      const p=this.map.project(latLng(position),zoom);
      return {x:p.x,y:p.y};
    }
    stopPan(){this.map.stop();}
    panBy(position,options={}) {
      const p=xy(position);
      this.map.panBy(this.bearing?.angle?this.bearing.rotate(p,1):[p.x,p.y],options);
    }
    showLivePosition(point){
      if(!point){
        this.livePoint?.remove();this.liveAccuracy?.remove();
        this.livePoint=null;this.liveAccuracy=null;
        return;
      }
      const coordinates=[point.lat,point.lng];
      const options={pane:"overlayPane",interactive:false,color:"#1764bf"};
      if(point.accuracy){
        this.liveAccuracy??=window.L.circle(coordinates,{...options,weight:1,opacity:.35,fillOpacity:.14}).addTo(this.map);
        this.liveAccuracy.setLatLng(coordinates).setRadius(point.accuracy);
      }else if(this.liveAccuracy){this.liveAccuracy.remove();this.liveAccuracy=null;}
      this.livePoint??=window.L.circleMarker(coordinates,{...options,pane:"markerPane",radius:8,
        color:"#fff",weight:3,fillColor:"#1764bf",fillOpacity:1}).addTo(this.map);
      this.livePoint.setLatLng(coordinates);
    }
    navigationViewport(active){
      if(active){
        this.navigationOrigin=this.getPersistableViewport();
        this.restorePrecision=root.Pin2MapBearing.precision(this.map);
        this.priorSnap=this.map.options.zoomSnap;
        this.map.options.zoomSnap=0;
      }else{
        this.restorePrecision?.();this.restorePrecision=null;
        this.map.options.zoomSnap=this.priorSnap;
        this.navigationOrigin=null;
      }
    }
    getPersistableViewport(){return this.navigationOrigin||this.beforeLiveCamera||this.getViewport();}
    setNavigationBearing(angle){
      if(!angle&&!this.bearing)return;
      this.bearing??=new root.Pin2MapBearing(this.map);
      this.liveCameraChanging=true;
      try{this.bearing.set(angle);}
      finally{this.liveCameraChanging=false;}
    }
    followLivePosition(point,zoom,verticalAnchor=.5,marker=null){
      // Automatic GPS moves do not enter project storage or view history.
      this.beforeLiveCamera??=this.getViewport();
      this.liveCameraChanging=true;
      try{
        let center=[point.lat,point.lng];
        if(Number.isFinite(zoom))zoom=Math.min(this.map.getMaxZoom(),Math.max(this.map.getMinZoom(),zoom));
        if(verticalAnchor!==.5){
          const level=Number.isFinite(zoom)?zoom:this.map.getZoom();
          const pixel=this.map.project(center,level);
          const offset=window.L.point(0,(verticalAnchor-.5)*this.getSize().y);
          const delta=this.bearing?.angle?this.bearing.rotate(offset,1):offset;
          pixel.x-=delta.x;pixel.y-=delta.y;
          center=this.map.unproject(pixel,level);
        }
        if(this.navigationOrigin){
          root.Pin2MapBearing.frame(this.map,center,zoom??this.map.getZoom());
          root.Pin2MapBearing.alignLayers(this.map,marker);
        }else if(Number.isFinite(zoom))this.map.setView(center,zoom,{animate:false});
        else this.map.panTo(center,{animate:false});
        this.liveCameraPoint=this.getViewport().center;
      }finally{this.liveCameraChanging=false;}
    }
    setView(viewport,options={}) {
      const center=latLng(viewport.center);
      this.map.setView([center.lat,center.lng],viewport.zoom,options);
    }
    onViewportResize(callback){
      // A bearing surface resize is for Leaflet layers only. Even on
      // pilot teardown it must not schedule a route fit for the next frame.
      this.map.on("resize",event=>{if(!event.navigationSurface)callback(event);});
    }
    fitBounds(bounds,{fractionalZoom=false,...options}={}) {
      const pairs=bounds.map(pair=>[latLng(pair).lat,latLng(pair).lng]);
      const snap=this.map.options.zoomSnap;
      if(fractionalZoom)this.map.options.zoomSnap=0;
      try{this.map.fitBounds(pairs,options);}
      finally{this.map.options.zoomSnap=snap;}
    }
    // Provider catalog lives inside the renderer adapter: no Leaflet tile details
    // escape into application, UI, domain or project storage.
    setSatelliteAppearance({brightness=120}={}){
      // The filter belongs to the Esri satellite tile layer only.
      // Pins, tooltips, overlays and map controls remain untouched.
      const number=Number(brightness);
      const bounded=Number.isFinite(number)?Math.min(180,Math.max(70,number)):120;
      this.satelliteAppearance={brightness:bounded};
      if(this.activeBasemap!=="satellite"||!this.basemapLayer)return;
      const tiles=this.basemapLayer.getContainer();
      if(tiles)tiles.style.filter="brightness("+(bounded/100)+")";
    }
    refreshOfflineDisplay(){return this.openFreeMap?.refresh();}
    releaseOfflineDisplay(ids){
      return this.openFreeMap?.releaseForChange(ids);
    }
    setBasemap(id,{offlineCatalog,esriRelief=false,satelliteBrightness=120,satelliteRoads=false,onBasemapError=()=>{},local=null}={}) {
      const sources={
        street:{url:"https://tile.openstreetmap.org/{z}/{x}/{y}.png",maxZoom:19,
          attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'},
        "osm-de":{url:"https://tile.openstreetmap.de/{z}/{x}/{y}.png",maxZoom:19,crossOrigin:false,referrerPolicy:"strict-origin-when-cross-origin",
          attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> '+
            '(<a href="https://opendatacommons.org/licenses/odbl/index.html">ODbL</a>) · '+
            '<a href="https://openstreetmap.de/germanstyle/">OSM Deutsch</a> / <a href="https://fossgis.de/">FOSSGIS</a> '+
            '(<a href="https://creativecommons.org/licenses/by-sa/2.0/">CC BY-SA</a>) · '+
            '<a href="https://www.openstreetmap.org/fixthemap">Fehler melden</a>'},
        topo:{url:"https://a.tile.opentopomap.org/{z}/{x}/{y}.png",maxZoom:17,
          attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://opentopomap.org/">OpenTopoMap</a>'},
        international:{url:"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",maxZoom:19,attribution:"Tiles &copy; Esri"},
        satellite:{url:"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",maxZoom:19,attribution:"Tiles &copy; Esri"}
      };
      const basemaps=root.Pin2MapBasemaps || (typeof require==="function" ? require("./domain/basemaps.js") : null);
      id=basemaps.normalize(id);
      const vector=!!local||basemaps.vectorIds.includes(id);
      if(local)esriRelief=false;
      const source=sources[id];
      this.openFreeMap?.clear();
      // Remove previous overlay first; never let its pane obscure markers or controls.
      if(this.reliefOverlay){this.map.removeLayer(this.reliefOverlay);this.reliefOverlay=null;}
      if(this.satelliteReferenceOverlays){for(const layer of this.satelliteReferenceOverlays)this.map.removeLayer(layer);this.satelliteReferenceOverlays=null;}
      if(this.basemapLayer){this.map.removeLayer(this.basemapLayer);this.basemapLayer=null;}
      this.activeBasemap=local?"offline":id;
      this.map.getContainer?.()?.classList.toggle("p2m-openfreemap-active",vector);
      const tileOptions={maxZoom:source?.maxZoom??19,crossOrigin:source?.crossOrigin??true,attribution:source?.attribution};
      if(source?.referrerPolicy)tileOptions.referrerPolicy=source.referrerPolicy;
      if(esriRelief&&id!=="satellite"){
        const name="p2mEsriReliefPane";
        const pane=this.map.getPane(name)||this.map.createPane(name);
        pane.style.zIndex="200";
        pane.style.pointerEvents="none";
        pane.style.isolation="isolate";
        Object.assign(tileOptions,{pane:name,zIndex:2});
      }
      if(vector){
        this.openFreeMap??=new root.Pin2MapOpenFreeMapBasemap(this.map);
        this.openFreeMap.show(id,{pane:tileOptions.pane||"tilePane",relief:esriRelief,onError:onBasemapError,local,
          catalog:offlineCatalog,viewport:()=>this.getImageryQueryViewport()});
      }else{
        const layer=id==="topo"?topographicLayer(window.L,source.url,tileOptions):
          window.L.tileLayer(source.url,tileOptions);
        this.basemapLayer=layer.addTo(this.map);
      }
      this.setSatelliteAppearance({brightness:satelliteBrightness});
      // Historical relief composite still applies to non-satellite basemaps.
      // Do not override user brightness/contrast for satellite tiles.
      if(!local&&id==="satellite"&&satelliteRoads){
        let pane=this.map.getPane("p2mSatelliteReferencePane");
        if(!pane)pane=this.map.createPane("p2mSatelliteReferencePane");
        pane.style.zIndex="280";pane.style.pointerEvents="none";
        this.satelliteReferenceOverlays=[
          "World_Transportation","World_Boundaries_and_Places"
        ].map(service=>window.L.tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/"+service+"/MapServer/tile/{z}/{y}/{x}",
          {pane:"p2mSatelliteReferencePane",maxZoom:19,attribution:"Reference &copy; Esri und Datenanbieter"}
        ).addTo(this.map));
      }
      if(esriRelief&&id!=="satellite"){
        const container=this.basemapLayer?.getContainer();
        if(container){
          container.style.filter="saturate(0.68) contrast(0.94) brightness(1.04)";
          container.style.mixBlendMode="multiply";
        }
        this.reliefOverlay=window.L.tileLayer(
          "https://services.arcgisonline.com/arcgis/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}",{
          pane:"p2mEsriReliefPane",zIndex:1,minZoom:1,maxNativeZoom:15,maxZoom:19,opacity:.4,
          attribution:"Relief &copy; Esri und Datenanbieter"
        }).addTo(this.map);
      }
    }
    clearTemporaryPlateArea(){
      if(!this.temporaryPlateArea)return;
      const old=this.temporaryPlateArea;
      this.map.off("moveend zoomend resize",old.reposition);
      if(old.pinMarker)this.setMarkerInfo(old.pinMarker,"");
      this.map.removeLayer(old.group);
      this.temporaryPlateArea=null;
    }
    temporarySearchHandle(){
      const icon=window.Pin2MapIcons.svg("search",document);
      return '<span class="p2m-plate-area-handle" aria-hidden="true">'+icon.outerHTML+'</span>';
    }
    showTemporaryPlateArea(entry,onLabel){
      this.clearTemporaryPlateArea();
      if(!["Polygon","MultiPolygon"].includes(entry?.geojson?.type))
        throw new TypeError("Temporary area requires a polygon");
      const prepared=window.Pin2MapAreaGeometry.prepare(entry.geojson,{
        touchDevice:/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.maxTouchPoints>1
      });
      const group=window.L.layerGroup().addTo(this.map);
      const shape=window.L.geoJSON(prepared.geometry,{
        interactive:false,className:"p2m-temporary-geometry-visible",
        style:{color:"#FF40FF",weight:3,dashArray:"7 5",
          fillColor:"#FF40FF",fillOpacity:0.32,interactive:false}
      }).addTo(group);
      const bounds=shape.getBounds();
      if(!bounds.isValid()){this.map.removeLayer(group);throw new Error("Ungültige Gebietsgrenze");}
      const label=document.createElement("span");
      label.className="p2m-plate-label";label.textContent=entry.label;
      const marker=window.L.marker(bounds.getCenter(),{
        keyboard:true,interactive:true,zIndexOffset:420,
        icon:window.L.divIcon({html:this.temporarySearchHandle()+label.outerHTML,className:"p2m-plate-label-wrap p2m-plate-area-wrap",
          iconSize:[0,0],iconAnchor:[0,0]})
      }).addTo(group);
      marker.on("click",event=>{
        window.L.DomEvent.stop(event.originalEvent);
        const p=marker.getLatLng();
        onLabel?.({lat:p.lat,lng:p.lng});
      });
      const reposition=()=>{
        const size=this.getSize();
        const visible=window.Pin2MapAreaLabelAnchor.visibleAnchor(prepared.geometry,
          p=>this.project(p),size.x,size.y,{padding:85});
        // If the provider's geometry misses the clicked point, leave the map
        // untouched and keep the preview label at the original map tap.
        const fallback=entry.preserveViewport&&entry.anchorPoint?
          this.project(entry.anchorPoint):null;
        const point=visible||(fallback&&fallback.x>=0&&fallback.x<=size.x&&
          fallback.y>=0&&fallback.y<=size.y?fallback:null);
        if(point){
          marker.setLatLng(this.unproject([point.x,point.y]));
          marker.setOpacity(1);
        }else marker.setOpacity(0);
      };
      this.temporaryPlateArea={group,reposition,labelMarker:marker};
      this.map.on("moveend zoomend resize",reposition);
      if(!entry.preserveViewport)this.map.fitBounds(bounds,{padding:[40,40],maxZoom:11,animate:false});
      reposition();
    }
    setTemporaryPlateLabelsVisible(visible){
      this.temporaryPlateArea?.labelMarker?.getElement?.()?.classList.toggle("p2m-plate-hide-label",!visible);
    }
    // Shared transient object renderer: no project records or persistence.
    // Pin and reference-place previews have the same 52x56 pin geometry.
    showTemporaryPin(entry,onLabel){
      this.clearTemporaryPlateArea();
      const p=latLng(entry.point);
      if(!Number.isFinite(p.lat)||Math.abs(p.lat)>90||
         !Number.isFinite(p.lng)||Math.abs(p.lng)>180)
        throw new TypeError("Invalid temporary pin position");
      const group=window.L.layerGroup().addTo(this.map);
      const html='<div class="pin-marker" style="color:#FF40FF">'+
        '<svg class="pin-marker-shape" viewBox="0 0 30 40" aria-hidden="true">'+
        '<path d="M15 38C10 30 2 21 2 15a13 13 0 0 1 26 0c0 6-8 15-13 23Z" '+
        'fill="#ffddff" stroke="currentColor" stroke-width="2.4" stroke-dasharray="3 2" stroke-linejoin="round"/>'+
        '<circle cx="15" cy="14" r="8" fill="none" stroke="#741674"/>'+
        '<path d="M15 9v5l3 2" fill="none" stroke="#741674" stroke-linecap="round"/>'+
        '</svg></div>';
      const pin=window.L.marker([p.lat,p.lng],{
        keyboard:true,interactive:true,zIndexOffset:420,
        icon:window.L.divIcon({html,className:"pin-icon p2m-temporary-pin",
          iconSize:[52,56],iconAnchor:[26,39]})
      }).addTo(group);
      const label=document.createElement("span");
      label.className="p2m-plate-label p2m-temporary-pin-label";
      label.textContent=entry.referencePlace
        ?(entry.label+" – "+entry.referencePlace+" (Ersatzort)")
        :(entry.label||entry.name||"Pin");
      const tag=window.L.marker([p.lat,p.lng],{
        keyboard:true,interactive:true,zIndexOffset:421,
        icon:window.L.divIcon({html:label.outerHTML,
          className:"p2m-plate-label-wrap p2m-temporary-pin-wrap",
          iconSize:[0,0],iconAnchor:[-23,48]})
      }).addTo(group);
      const click=event=>{
        if(event.originalEvent)window.L.DomEvent.stop(event.originalEvent);
        // A held zoom may generate a synthetic Leaflet click. Never open
        // the save actions on that ghost click.
        if(this.temporaryPinTapSuppressed?.())return;
        onLabel?.({lat:p.lat,lng:p.lng});
      };
      pin.on("click",click);tag.on("click",click);
      if(this.temporaryPinGesture){
        const tap=()=>onLabel?.({lat:p.lat,lng:p.lng});
        this.temporaryPinGesture(pin,tap,pin);
        this.temporaryPinGesture(tag,tap,pin);
      }
      const updateLabel=()=>{
        label.textContent=entry.referencePlace
          ?(entry.label+" – "+entry.referencePlace+" (Ersatzort)")
          :(entry.label||entry.name||"Pin");
        tag.setIcon(window.L.divIcon({html:label.outerHTML,
          className:"p2m-plate-label-wrap p2m-temporary-pin-wrap",
          iconSize:[0,0],iconAnchor:[-23,48]}));
        // setIcon replaces its DOM node; restore touch/hold behavior.
        if(this.temporaryPinGesture){
          const tap=()=>onLabel?.({lat:p.lat,lng:p.lng});
          this.temporaryPinGesture(tag,tap,pin);
        }
      };
      this.temporaryPlateArea={group,entry,pinMarker:pin,labelMarker:tag,updateLabel,reposition:()=>{}};
      if(!entry.preserveViewport)
        this.map.setView([p.lat,p.lng],Math.max(this.map.getZoom(),12),{animate:false});
    }
    setTemporaryPinInfo(html){
      const preview=this.temporaryPlateArea;
      if(!preview?.pinMarker)return false;
      this.setMarkerInfo(preview.pinMarker,html);
      return true;
    }
    setTemporaryPinGestureHandler(handler,isSuppressed=()=>false){
      this.temporaryPinGesture=handler;
      this.temporaryPinTapSuppressed=isSuppressed;
    }
    updateTemporaryPinLabel(entry){
      const preview=this.temporaryPlateArea;
      if(preview?.entry!==entry)return false;
      preview.updateLabel();
      return true;
    }
    showTemporaryPlatePoint(entry,onLabel){
      this.showTemporaryPin(entry,onLabel);
    }
    showTemporaryRiver(entry,onLabel){
      this.clearTemporaryPlateArea();
      if(!Array.isArray(entry.chains)||!entry.chains.length)
        throw new TypeError("Temporary river requires line geometry");
      const group=window.L.layerGroup().addTo(this.map);
      const lines=entry.chains.filter(chain=>Array.isArray(chain)&&chain.length>=2)
        .map(chain=>chain.map(point=>[point[0],point[1]]));
      if(!lines.length){this.map.removeLayer(group);throw new TypeError("Empty river geometry");}
      const shape=window.L.polyline(lines,{
        color:"#FF40FF",weight:5,opacity:0.96,interactive:false,
        className:"p2m-temporary-geometry-visible"
      }).addTo(group);
      // The thin visible river line needs an iPhone-sized invisible tap
      // corridor, just like permanently saved river objects.
      const hit=window.L.polyline(lines,{
        color:"#FF40FF",weight:24,opacity:0.015,
        interactive:true,bubblingMouseEvents:false,
        className:"p2m-temporary-river-hit"
      }).addTo(group);
      const bounds=shape.getBounds();
      const label=document.createElement("span");
      label.className="p2m-plate-label";
      label.textContent=entry.label||entry.name||"Fluss";
      label.append(riverLengthLabel(this.map,lines));
      const marker=window.L.marker(bounds.getCenter(),{
        keyboard:true,interactive:true,zIndexOffset:420,
        icon:window.L.divIcon({html:this.temporarySearchHandle()+label.outerHTML,
          className:"p2m-plate-label-wrap p2m-plate-area-wrap",iconSize:[0,0],iconAnchor:[0,0]})
      }).addTo(group);
      const click=event=>{
        if(event.originalEvent)window.L.DomEvent.stop(event.originalEvent);
        const p=event.latlng||marker.getLatLng();
        onLabel?.({lat:p.lat,lng:p.lng});
      };
      marker.on("click",click);hit.on("click",click);
      const reposition=()=>{
        const {x:width,y:height}=this.getSize();
        const anchor=window.Pin2MapRiverLabelAnchor.findVisibleAnchor(
          entry.chains,p=>this.project(p),width,height,40);
        if(!anchor){marker.setOpacity(0);return;}
        marker.setLatLng(this.unproject([anchor.x,anchor.y]));
        marker.setOpacity(1);
      };
      this.temporaryPlateArea={group,reposition,labelMarker:marker};
      this.map.on("moveend zoomend resize",reposition);
      if(!entry.preserveViewport)this.map.fitBounds(bounds,{
        paddingTopLeft:[45,90],paddingBottomRight:[45,55],
        maxZoom:this.basemapLayer?.options.maxZoom,animate:false
      });
      reposition();
    }
    // Compatibility port: a GPS location is now ALWAYS a full pink
    // temporary pin, never the old gray circle marker.
    showTemporaryGpsPoint(position,onLabel){
      this.showTemporaryPin({kind:"point",point:position,label:"GPS-Location"},onLabel);
    }
    clearTemporaryGpsPoint(){
      this.clearTemporaryPlateArea();
    }
    showSatelliteSelection(position){
      this.clearSatelliteSelection();
      const p=latLng(position);
      this.satelliteSelectionRing=window.L.circleMarker([p.lat,p.lng],{
        radius:30,color:"#414141",weight:2,dashArray:"5 5",
        fillColor:"#ffde00",fillOpacity:0.46,interactive:false
      }).addTo(this.map);
      const icon=window.Pin2MapIcons.svg("satellite",document).outerHTML;
      this.satelliteSelectionSymbol=window.L.marker([p.lat,p.lng],{
        interactive:false,keyboard:false,zIndexOffset:550,
        icon:window.L.divIcon({html:icon,className:"p2m-satellite-selection-icon",
          iconSize:[24,24],iconAnchor:[12,12]})
      }).addTo(this.map);
    }
    setInspectionCursor(active){this.map.getContainer().classList.toggle("p2m-satellite-inspecting",!!active);}
    clearSatelliteSelection(){
      for(const key of ["satelliteSelectionRing","satelliteSelectionSymbol"]){
        if(this[key]){this.map.removeLayer(this[key]);this[key]=null;}
      }
    }
    // Exact predecessor control contract: Leaflet's native metric scale,
    // automatic scale changes on map zoom/move, no imperial line.
    addScaleControl(){
      if(this.scaleControl)return this.scaleControl;
      this.scaleControl=window.L.control.scale({
        position:"bottomleft",metric:true,imperial:false,maxWidth:160
      }).addTo(this.map);
      return this.scaleControl;
    }
    addZoomControls({onFitAll,onUndo,onRedo}) {
      const adapter=this;
      const control=window.L.control({position:"bottomleft"});
      let refreshZoom;
      control.onAdd=function(){
        const holder=window.L.DomUtil.create("div","pin-zoom-buttons leaflet-bar");
        const add=(symbol,title,action,icon,parent=holder)=>{
          const button=window.L.DomUtil.create("button","pin-zoom-button",parent);
          button.type="button";button.textContent=symbol;button.title=title;
          window.Pin2MapIcons?.mount(button,icon|| (symbol==="+"?"plus":symbol==="−"?"minus":"scan"));
          button.setAttribute("aria-label",title);
          window.L.DomEvent.on(button,"click",event=>{window.L.DomEvent.stop(event);if(!button.disabled)action();});
          return button;
        };
        adapter.zoomUndoButton=add("↶","Zurück zur letzten Ansicht",onUndo||(()=>{}),"undo-2");
        adapter.zoomUndoButton.disabled=true;
        adapter.zoomRedoButton=add("↷","Weiter zur nächsten Ansicht",onRedo||(()=>{}),"redo-2");
        adapter.zoomRedoButton.disabled=true;
        add("+","Vergrößern",()=>adapter.zoomIn());
        add("−","Verkleinern",()=>adapter.zoomOut());
        const fitRow=window.L.DomUtil.create("div","pin-autozoom-row",holder);
        add("◎","Alle sichtbaren Pins anzeigen",onFitAll,null,fitRow);
        const level=window.L.DomUtil.create("span","pin-zoom-level",fitRow);
        const format=new Intl.NumberFormat("de-DE",{maximumFractionDigits:2});
        refreshZoom=()=>{
          const zoom=adapter.map.getZoom();
          level.textContent=format.format(Math.floor(zoom*100)/100);
          level.setAttribute("aria-label","Zoomstufe "+level.textContent);
        };
        refreshZoom();
        adapter.map.on("zoom",refreshZoom);
        window.L.DomEvent.disableClickPropagation(holder);
        window.L.DomEvent.disableScrollPropagation(holder);
        return holder;
      };
      control.onRemove=()=>adapter.map.off("zoom",refreshZoom);
      control.addTo(this.map);
      return ()=>control.remove();
    }
    // Normalize map clicks to a plain coordinate instead of exposing Leaflet events.
    onMapClick(callback,{allowNonSurface=()=>false}={}) {
      const handler=event=>{
        // Ordinary background actions need a bare map target. The existing
        // pin relocation and satellite inspection modes are exceptions:
        // their own SVG preview target may cover the map click position.
        if(event.originalEvent&&!this.isMapSurface(event.originalEvent.target)&&
          (event.type==="contextmenu"||!allowNonSurface()))return;
        if(event.type==="contextmenu"){
          const original=event.originalEvent;
          if(original?._simulated||original?.pointerType==="touch"||original?.sourceCapabilities?.firesTouchEvents)return;
          original?.preventDefault();
        }
        callback({lat:event.latlng.lat,lng:event.latlng.lng});
      };
      this.map.on("click",handler);
      this.map.on("contextmenu",handler);
      return ()=>{this.map.off("click",handler);this.map.off("contextmenu",handler);};
    }
    updateZoomUndo(enabled){if(this.zoomUndoButton)this.zoomUndoButton.disabled=!enabled;}
    updateZoomRedo(enabled){if(this.zoomRedoButton)this.zoomRedoButton.disabled=!enabled;}
    updateZoomHistory({undo,redo}){this.updateZoomUndo(undo);this.updateZoomRedo(redo);}
    zoomIn() { this.map.zoomIn(); }
    zoomOut() { this.map.zoomOut(); }
    invalidateSize() { this.map.invalidateSize(); }
    on(event,callback) {
      const names=event.split(/\s+/).filter(Boolean);
      for(const name of names)this.map.on(name,callback);
      return ()=>{for(const name of names)this.map.off(name,callback);};
    }
    // Renderer-neutral pin and preview primitives. Handles remain opaque to app.js.
    createMarker(position,options={}) {
      const p=latLng(position);
      return window.L.marker([p.lat,p.lng],options).addTo(this.map);
    }
    setMarkerPriority(marker,priority=0){marker.setZIndexOffset(priority);}
    setMarkerPosition(marker,position) {
      const p=latLng(position); marker.setLatLng([p.lat,p.lng]);
    }
    getMarkerPosition(marker) {
      const p=marker.getLatLng(); return {lat:p.lat,lng:p.lng};
    }
    setMarkerAppearance(marker,{html,selected=false,label="",side="right",color="#d65a31",title="Pin"}={}) {
      const markup=html===undefined
        ? '<div class="pin-marker'+(selected?' selected':'')+'" style="background:'+color+'"></div>'+label
        : html;
      marker.setIcon(window.L.divIcon({html:markup,iconSize:[52,56],iconAnchor:[26,39],className:"pin-icon"}));
      marker.options.title=title;
    }
    // Presentational Leaflet tooltip port. Keep provider-specific anchoring
    // and safe DOM content creation out of the UI and application layers.
    setMarkerLabel(marker,text,onClick){
      const name=String(text||"");
      if(!name){
        this.pinLabels.delete(marker);
        if(marker.getTooltip())marker.unbindTooltip();
        this.schedulePinLabels();
        return;
      }
      const content=document.createElement("span");
      content.textContent=name;
      if(name.includes("\n"))content.className="multiline";
      if(marker.getTooltip())marker.setTooltipContent(content);
      else{
        marker.bindTooltip(content,{
          permanent:true,direction:"right",offset:[14,-18],
          className:"address-label",interactive:true,bubblingMouseEvents:false
        });
        marker.getTooltip()?.on?.("click",event=>{
          if(event.originalEvent)window.L.DomEvent.stop(event.originalEvent);
          onClick?.();
        });
      }
      this.pinLabels.add(marker);
      this.schedulePinLabels();
    }
    schedulePinLabels(){
      if(this.pinLabelFrame||typeof requestAnimationFrame!=="function")return;
      this.pinLabelFrame=requestAnimationFrame(()=>{
        this.pinLabelFrame=null;
        this.layoutPinLabels();
      });
    }
    layoutPinLabels(){
      if(!this.pinLabels.size)return;
      const bounds=this.map.getContainer().getBoundingClientRect();
      const buckets=new Map(),cellSize=64;
      function cells(rect){
        const keys=[];
        for(let x=Math.floor((rect.left-5)/cellSize);x<=Math.floor((rect.right+5)/cellSize);x++)
          for(let y=Math.floor((rect.top-5)/cellSize);y<=Math.floor((rect.bottom+5)/cellSize);y++)
            keys.push(x+","+y);
        return keys;
      }
      function occupy(rect){
        for(const key of cells(rect)){
          if(!buckets.has(key))buckets.set(key,[]);
          buckets.get(key).push(rect);
        }
      }
      const inView=rect=>rect.width&&rect.height&&rect.right>=bounds.left-5&&
        rect.left<=bounds.right+5&&rect.bottom>=bounds.top-5&&rect.top<=bounds.bottom+5;
      for(const pin of this.map.getContainer().querySelectorAll(".pin-marker-shape,.p2m-route-guide-pin")){
        const rect=pin.getBoundingClientRect();
        if(inView(rect))occupy(rect);
      }
      const fits=rect=>rect.left>=bounds.left+3&&rect.right<=bounds.right-3&&
        rect.top>=bounds.top+3&&rect.bottom<=bounds.bottom-3&&
        !cells(rect).some(key=>buckets.get(key)?.some(box=>rect.left-5<box.right&&rect.right+5>box.left&&
          rect.top-5<box.bottom&&rect.bottom+5>box.top));
      const labels=[];
      const view=this.map.getBounds().pad(0.2);
      for(const marker of this.pinLabels){
        const tooltip=marker.getTooltip(),element=tooltip?.getElement();
        if(!element)continue;
        if(!view.contains(marker.getLatLng())){
          element.style.visibility="hidden";
          continue;
        }
        const rect=element.getBoundingClientRect();
        const point=this.map.latLngToContainerPoint(marker.getLatLng());
        labels.push({tooltip,element,rect,x:bounds.left+point.x,y:bounds.top+point.y});
      }
      const offsets={right:[14,-18],left:[-14,-18],top:[0,-43],bottom:[0,5]};
      // Keep measurements apart from DOM writes. Accepted labels enter the
      // same collision index as pins so later labels can pick another side.
      for(const {tooltip,element,rect,x,y} of labels){
        const positions=[
          ["right",x+14,y-18-rect.height/2],
          ["left",x-14-rect.width,y-18-rect.height/2],
          ["top",x-rect.width/2,y-43-rect.height],
          ["bottom",x-rect.width/2,y+5]
        ];
        const chosen=positions.map(([direction,left,top])=>[
          direction,direction===tooltip.options.direction?rect:
            {left,top,right:left+rect.width,bottom:top+rect.height}
        ]).find(([,candidate])=>fits(candidate));
        element.style.visibility=chosen?"":"hidden";
        if(!chosen)continue;
        const [direction,area]=chosen;
        occupy(area);
        if(direction!==tooltip.options.direction){
          tooltip.options.direction=direction;
          tooltip.options.offset=offsets[direction];
          tooltip.update();
        }
      }
    }

    // Per-pin information lives in a separate map overlay ABOVE the name tooltip.
    // Handles and Leaflet divIcon details never escape this adapter.
    setMarkerInfo(marker,html,onClick){
      if(!this.pinInfoOverlays)this.pinInfoOverlays=new Map();
      let overlay=this.pinInfoOverlays.get(marker);
      if(!html){
        if(overlay){this.map.removeLayer(overlay);this.pinInfoOverlays.delete(marker);}
        return;
      }
      const ll=marker.getLatLng();
      const options={interactive:true,keyboard:false,zIndexOffset:450,
        icon:window.L.divIcon({className:"elevation-label-wrap",
          html,iconSize:[0,0],iconAnchor:[0,47]})};
      if(!overlay){
        overlay=window.L.marker(ll,options).addTo(this.map);
        overlay.on("click",event=>{
          window.L.DomEvent.stop(event.originalEvent);
          onClick?.();
        });
        this.pinInfoOverlays.set(marker,overlay);
      }else{
        overlay.setLatLng(ll);
        overlay.setIcon(options.icon);
      }
    }
    getPinDialogAnchors(marker){
      const shape=marker.getElement()?.querySelector(".pin-marker-shape");
      const info=this.pinInfoOverlays?.get(marker)?.getElement()?.querySelector(".elevation-label");
      if(!shape?.getClientRects().length)return null;
      return {markerTop:shape.getBoundingClientRect().top,
        infoTop:info?.getClientRects().length?info.getBoundingClientRect().top:null};
    }
    getMarkerElement(marker) { return marker.getElement(); }
    onMarker(marker,event,callback) {
      const handler=e=>{
        // Permanent tooltips propagate their own click through the marker.
        // Their label callback has already handled that gesture.
        if(event==="click"&&e.sourceTarget&&e.sourceTarget!==marker)return;
        callback(event==="drag"||event==="dragend"?this.getMarkerPosition(e.target):e);
      };
      marker.on(event,handler);
      return ()=>marker.off(event,handler);
    }
    removeOverlay(overlay) {
      if(!overlay)return;
      overlay.p2mRouteLabelCleanup?.();
      if(this.pinLabels.delete(overlay))this.schedulePinLabels();
      this.setMarkerInfo(overlay,"");
      this.map.removeLayer(overlay);
    }
    hasOverlay(overlay) { return this.map.hasLayer(overlay); }
    setMarkerZIndex(marker,value) { marker.setZIndexOffset(value); }
    createLine(positions,options={}) {
      return window.L.polyline(positions.map(p=>{const v=latLng(p);return [v.lat,v.lng];}),options).addTo(this.map);
    }
    clearRouteLineFlash(line){
      line.getElement()?.classList.remove("p2m-route-leg-flash");
    }
    styleRouteLine(line,style){line.setStyle(style);}
    onRouteMapInteraction(callback){
      this.map.on("dragstart",callback);
      this.map.getContainer().addEventListener("wheel",callback,{passive:true});
    }
    flashRouteLine(line){
      const element=line.getElement();
      if(!element)return;
      element.classList.remove("p2m-route-leg-flash");
      void element.getBoundingClientRect();
      element.classList.add("p2m-route-leg-flash");
    }
    createRouteLabel(coordinates,name,period,color,onClick,getLayout){
      const label=document.createElement("span");
      label.className="p2m-route-line-label";
      label.style.borderColor=color;
      const time=document.createElement("small");
      time.textContent=period;
      label.append(name,time);
      const marker=window.L.marker([0,0],{interactive:true,keyboard:false,zIndexOffset:270,
        icon:window.L.divIcon({html:label.outerHTML,className:"p2m-river-name-wrap",iconSize:[0,0]})}).addTo(this.map);
      marker.on("click",event=>{window.L.DomEvent.stop(event.originalEvent);onClick();});
      const chain=coordinates.map(([lng,lat])=>[lat,lng]);
      const update=()=>{
        const {x:width,y:height}=this.getSize();
        const project=([lat,lng])=>this.project({lat,lng});
        const anchor=window.Pin2MapRiverLabelAnchor;
        const layout=getLayout?.();
        const rects=layout?.obstacles||[];
        let point=anchor.findVisibleAnchor([chain],project,width,height,55);
        if(point&&layout){
          const margin=40,origin=layout.map;
          const blocker=rects.find(box=>point.x+origin.left>box.left-margin&&
            point.x+origin.left<box.right+margin&&point.y+origin.top>box.top-20&&point.y+origin.top<box.bottom+20);
          if(blocker){
            const edges=[{x:0,y:0,w:width,h:blocker.top-origin.top},
              {x:0,y:blocker.bottom-origin.top,w:width,h:origin.bottom-blocker.bottom},
              {x:0,y:0,w:blocker.left-origin.left,h:height},
              {x:blocker.right-origin.left,y:0,w:origin.right-blocker.right,h:height}];
            const choices=edges.flatMap(({x,y,w,h})=>{
              const candidate=anchor.findVisibleAnchor([chain],position=>{
                const pixel=project(position);return {x:pixel.x-x,y:pixel.y-y};
              },w,h,45);
              return candidate?[{x:candidate.x+x,y:candidate.y+y}]:[];
            });
            point=choices.sort((a,b)=>Math.hypot(a.x-width/2,a.y-height/2)-Math.hypot(b.x-width/2,b.y-height/2))[0];
          }
        }
        marker.setOpacity(point?1:0);
        const element=marker.getElement();
        if(element)element.style.pointerEvents=point?"":"none";
        if(point)marker.setLatLng(this.unproject([point.x,point.y]));
      };
      this.map.on("moveend zoomend resize",update);
      marker.p2mRouteLabelCleanup=()=>this.map.off("moveend zoomend resize",update);
      update();
      return marker;
    }
    createRouteTimeMarker({lat,lng,hour}){
      const size=hour?16:5;
      const icon=window.L.divIcon({className:"p2m-route-time",html:hour?String(hour):"",
        iconSize:[size,size],iconAnchor:[size/2,size/2]});
      return window.L.marker([lat,lng],{icon,interactive:false,keyboard:false,zIndexOffset:300}).addTo(this.map);
    }
    onRouteLine(line,callback){
      if(!line||typeof callback!=="function")throw new TypeError("Route line callback required");
      const handler=event=>{if(event.originalEvent)window.L.DomEvent.stop(event.originalEvent);
        callback({lat:event.latlng.lat,lng:event.latlng.lng});};
      line.on("click",handler);return ()=>line.off("click",handler);
    }
    showRouteGuides(guides,onClick){
      for(const marker of this.routeGuideLayers||[])this.map.removeLayer(marker);
      this.routeGuideLayers=[];
      for(const guide of guides||[]){
        const p=latLng(guide);
        if(!Number.isFinite(p.lat)||!Number.isFinite(p.lng)||Math.abs(p.lat)>90||Math.abs(p.lng)>180)continue;
        const symbol=window.Pin2MapPinMarkerView.guideAppearance(guide.precise===true);
        const marker=window.L.marker([p.lat,p.lng],{
          title:guide.precise?"Richtungsflagge · Zwischenziel":"Richtungsflagge · Empfehlung",
          alt:guide.precise?"Richtungsflagge · Zwischenziel":"Richtungsflagge · Empfehlung",
          icon:window.L.divIcon({className:"p2m-route-guide-holder",html:symbol,
            iconSize:[30,40],iconAnchor:[15,38]})}).addTo(this.map);
        marker.on("click",e=>{if(e.originalEvent)window.L.DomEvent.stop(e.originalEvent);onClick?.(guide.id);});
        this.routeGuideLayers.push(marker);
      }
    }
    setLinePositions(line,positions) {
      line.setLatLngs(positions.map(p=>{const v=latLng(p);return [v.lat,v.lng];}));
    }
    zoomAround(position,zoom,options={}) {
      const p=latLng(position);this.map.setZoomAround([p.lat,p.lng],zoom,options);
    }
    cancelPan() {
      if(!this.isPanEnabled())return;
      // Disabling Leaflet's drag handler finishes even a drag without a mouseup.
      this.setPanEnabled(false);
      this.setPanEnabled(true);
    }
    isPanEnabled() { return this.map.dragging.enabled(); }
    setPanEnabled(enabled) { if(enabled)this.map.dragging.enable();else this.map.dragging.disable(); }
    // Only the renderer knows which DOM descendants are map chrome,
    // marker elements or popups. This keeps gesture filtering out of app.js.
    isMapSurface(target) {
      if(!target || typeof target.closest!=="function")return false;
      return !target.closest(".leaflet-control, .leaflet-marker-icon, .leaflet-popup, .leaflet-tooltip, .leaflet-interactive, button, input, textarea, select");
    }
    stopMarkerEventPropagation(element) {
      // Touch starts must reach Leaflet's native two-contact zoom handler.
      window.L.DomEvent.on(element,"mousedown dblclick contextmenu click",window.L.DomEvent.stopPropagation);
    }
    updateRiverLabels(){
      if(!this.riverNameMarkers?.length)return;
      const {x:width,y:height}=this.getSize();
      const anchor=window.Pin2MapRiverLabelAnchor;
      for(const item of this.riverNameMarkers){
        const point=anchor.findVisibleAnchor(item.chains,
          latLng=>this.project(latLng),width,height,30);
        if(!point){
          item.marker.setOpacity(0);
          continue;
        }
        item.marker.setLatLng(this.unproject([point.x,point.y]));
        item.marker.setOpacity(1);
      }
    }
    getRiverLabelTargets(){
      return (this.riverNameMarkers||[]).flatMap(item=>{
        if(item.marker.options.opacity===0)return [];
        const element=item.marker.getElement()?.querySelector(".p2m-feature-marker,.p2m-area-pin");
        if(!element)return [];
        const r=element.getBoundingClientRect();
        if(r.width<=0||r.height<=0)return [];
        const ll=item.marker.getLatLng();
        return [{type:"river",id:item.id,name:item.name,position:{lat:ll.lat,lng:ll.lng},
          rects:[{left:r.left,right:r.right,top:r.top,bottom:r.bottom}]}];
      });
    }
    getAreaLabelTargets(){
      const rect=element=>{
        const r=element.getBoundingClientRect();
        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};
      };
      return (this.areaNameMarkers||[]).flatMap(item=>{
        const element=item.marker.getElement()?.querySelector(".p2m-feature-marker,.p2m-area-pin");
        if(!element||item.marker.getElement().style.visibility==="hidden")return [];
        const r=rect(element);
        if(r.right<=r.left||r.bottom<=r.top)return [];
        const ll=item.marker.getLatLng();
        return [{type:"area",id:item.id,name:item.name,kind:item.kind,
          position:{lat:ll.lat,lng:ll.lng},rects:[r]}];
      });
    }
    areaPinPosition(raw,prepared){
      const cache=this.areaPinAnchors;
      if(!cache.has(raw)){
        const getAnchor=window.Pin2MapAreaLabelAnchor.interiorAnchor;
        let point=getAnchor(prepared);
        if(prepared!==raw&&(!point||!window.Pin2MapAreaGeometry.containsPoint(raw,point.lng,point.lat)))
          point=getAnchor(raw);
        cache.set(raw,point);
      }
      return cache.get(raw);
    }
    updateAreaLabels(){
      if(!this.areaNameMarkers?.length)return;
      const {x:width,y:height}=this.getSize();
      const anchor=window.Pin2MapAreaLabelAnchor;
      const occupied=[];
      const gap=8;
      // Give highlighted and smaller areas first choice of space.
      const items=this.areaNameMarkers.filter(item=>item.label).sort((a,b)=>
        b.marker.options.zIndexOffset-a.marker.options.zIndexOffset||a.extent-b.extent);
      // Measure every label before moving any markers.
      const measurements=items.flatMap(item=>{
        const icon=item.marker.getElement();
        if(!icon)return [];
        const label=item.label;
        if(label.parentNode!==icon)icon.replaceChildren(label);
        const iconRect=icon.getBoundingClientRect();
        const rect=label.getBoundingClientRect();
        return [{item,icon,padding:Math.max(45,Math.min(185,rect.width/2+10)),
          offsets:{left:rect.left-iconRect.left,right:rect.right-iconRect.left,
            top:rect.top-iconRect.top,bottom:rect.bottom-iconRect.top}}];
      });
      for(const {item,icon,padding,offsets} of measurements){
        const boxAt=(x,y)=>({left:x+offsets.left,right:x+offsets.right,
          top:y+offsets.top,bottom:y+offsets.bottom});
        const accept=point=>{
          // Leaflet rounds the marker position to a whole pixel.
          const box=boxAt(Math.round(point.x),Math.round(point.y));
          return box.left>=0&&box.right<=width&&box.top>=0&&box.bottom<=height&&
            occupied.every(other=>box.right+gap<=other.left||box.left>=other.right+gap||
              box.bottom+gap<=other.top||box.top>=other.bottom+gap);
        };
        const point=anchor.visibleAnchor(item.geometry,
          latLng=>this.project(latLng),width,height,{padding,accept});
        if(!point){
          const position=item.bounds.intersects(this.map.getBounds())?
            this.areaPinPosition(item.raw,item.geometry):null;
          const visible=position&&this.containsPoint(position);
          icon.style.visibility=visible?"":"hidden";
          if(visible){
            item.symbol??=item.createSymbol();
            icon.replaceChildren(item.symbol);
            item.marker.setLatLng(position);
          }
          continue;
        }
        icon.style.visibility="";
        const x=Math.round(point.x),y=Math.round(point.y);
        occupied.push(boxAt(x,y));
        item.marker.setLatLng(this.unproject([x,y]));
      }
    }
    updateFeatureLabels(){
      this.updateRiverLabels();
      this.updateAreaLabels();
    }
    showAttachedGpx(id,chains){
      this.attachedGpxLayers??=new Map();
      const group=window.L.featureGroup().addTo(this.map);
      for(const chain of chains){
        window.L.polyline(chain,{color:"#ed4035",weight:5,opacity:.92,interactive:false}).addTo(group);
      }
      this.attachedGpxLayers.set(id,group);
      const bounds=window.L.latLngBounds([]);
      for(const layer of this.attachedGpxLayers.values())bounds.extend(layer.getBounds());
      if(bounds.isValid())this.map.fitBounds(bounds,{padding:[40,40],maxZoom:15});
    }
    clearAttachedGpx(id){
      for(const [key,group] of this.attachedGpxLayers||[]){
        if(id!==undefined&&key!==id)continue;
        this.map.removeLayer(group);
        this.attachedGpxLayers.delete(key);
      }
    }
    cancelAreaOverlap(){
      this.areaOverlapWorker?.terminate();
      this.areaOverlapWorker=null;
    }
    resolveAreaOverlaps(areas,apply){
      const geometry=root.Pin2MapAreaGeometry;
      const previous=this.areaOverlapResult;
      if(previous&&areas.length===previous.areas.length&&areas.every((area,i)=>
        area.id===previous.areas[i].id&&area.geometry===previous.areas[i].geometry)){
        apply(previous.ids);
        return;
      }
      const input=areas.map(({id,geometry})=>({id,geometry}));
      const complete=ids=>{
        this.areaOverlapResult={areas:input,ids};
        apply(ids);
      };
      const compute=()=>complete(geometry.overlappingAreaIds(areas));
      if(!root.Worker||areas.length<2||areas.reduce((sum,area)=>sum+geometry.pointCount(area.geometry),0)<AREA_OVERLAP_WORKER_POINTS){
        compute();
        return;
      }
      try{
        const workerUrl=new URL("./workers/area-overlap.js",document.baseURI);
        if(scriptSource)workerUrl.search=new URL(scriptSource).search;
        const worker=new root.Worker(workerUrl);
        this.areaOverlapWorker=worker;
        worker.onmessage=({data})=>{
          if(this.areaOverlapWorker!==worker)return;
          this.cancelAreaOverlap();
          complete(new Set(data));
        };
        worker.onerror=event=>{
          if(this.areaOverlapWorker!==worker)return;
          event.preventDefault();
          this.cancelAreaOverlap();
          compute();
        };
        worker.postMessage(input);
      }catch{
        this.cancelAreaOverlap();
        compute();
      }
    }
    drawProjectLine(group,item,color,onTap,flashing=false,showStart=false,onTrackPress=null,ignoreTrackClick=()=>false){
      const track=item.kind==="track";
      const gaps=new Set(item.trackGaps||[]);
      const add=(chain,options)=>window.L.polyline(chain,options).addTo(group);
      for(const [index,chain] of (item.chains||[]).entries()){
        if(chain.length<2)continue;
        const dashArray=track&&gaps.has(index)?"8 6":undefined;
        const path={dashArray,lineCap:dashArray?"butt":"round",lineJoin:"round"};
        if(track)add(chain,{...path,color:"#fff",weight:6,interactive:false});
        add(chain,{...path,color,weight:track?4:5,opacity:track?1:.9,interactive:false,
          className:[track?"project-track-path":"",flashing?"p2m-new-object-blink-geometry":""].filter(Boolean).join(" ")});
        const hit=add(chain,{color,weight:24,opacity:track?0.001:0.015,interactive:true,bubblingMouseEvents:false});
        if(track&&onTrackPress&&hit.getElement()){
          onTrackPress(hit.getElement(),item.id,event=>this.map.mouseEventToLatLng(event),point=>onTap(item,point),()=>this.updateProjectTrackMarks());
        }
        hit.on("click",event=>{
          window.L.DomEvent.stop(event.originalEvent);
          if(track&&onTrackPress&&ignoreTrackClick())return;
          onTap(item,{lat:event.latlng.lat,lng:event.latlng.lng});
        });
      }
      const start=item.start||item.chains?.[0]?.[0];
      if(showStart&&start)window.L.circleMarker(start,{radius:4,color,weight:2,fillColor:"#fff",
        fillOpacity:1,interactive:false}).addTo(group);
    }
    showLiveTrack(item,onTap){
      this.liveTrackGroup??=window.L.featureGroup().addTo(this.map);
      this.liveTrackGroup.clearLayers();
      this.drawProjectLine(this.liveTrackGroup,item,"#1764bf",onTap,false,true);
      for(const path of this.liveTrackGroup.getLayers().reverse())path.bringToBack();
    }
    showLiveTrackActions(point,{document,icons,onSave,onRemove}){
      this.closeLiveTrackActions();
      const panel=document.createElement("section");
      panel.className="live-track-actions";panel.setAttribute("role","dialog");
      panel.setAttribute("aria-label","Zurückgelegte Strecke");
      const title=document.createElement("strong");
      title.textContent="Zurückgelegte Strecke";panel.append(title);
      for(const [label,icon,action] of [["Speichern","save",onSave],["Entfernen","trash",onRemove]]){
        const button=document.createElement("button");
        button.type="button";button.append(icons.svg(icon,document),label);
        button.addEventListener("click",()=>{this.closeLiveTrackActions();action();});
        panel.append(button);
      }
      this.liveTrackPopup=window.L.popup({className:"live-track-popup",closeButton:false,
        autoPan:false}).setLatLng(point).setContent(panel).openOn(this.map);
      const popup=this.liveTrackPopup;
      const element=popup.getElement(),box=element.getBoundingClientRect();
      const bounds=this.map.getContainer().getBoundingClientRect();
      // Leave both map-control columns reachable without moving the GPS camera.
      const controlWidth=document.getElementById("liveGpsButton")?.getBoundingClientRect().width||40;
      const gutter=Math.min(controlWidth+16,Math.max(8,(bounds.width-box.width)/2));
      const left=Math.max(bounds.left+gutter,Math.min(box.left,bounds.right-gutter-box.width));
      const dx=left-box.left;
      const searchBottom=document.getElementById("searchForm")?.getBoundingClientRect().bottom||bounds.top;
      const scale=this.map.getContainer().querySelector(".leaflet-control-scale-line")?.getBoundingClientRect();
      const scaleBottom=scale&&left<scale.right&&left+box.width>scale.left?scale.bottom:bounds.top;
      const dy=Math.max(0,Math.max(searchBottom,scaleBottom)+8-box.top);
      if(dx||dy){
        popup.options.offset=[dx,7+dy];
        element.style.setProperty("--p2m-live-track-tip-shift",Math.max(12-box.width/2,Math.min(box.width/2-12,-dx))+"px");
        popup.update();
      }
    }
    closeLiveTrackActions(){
      const popup=this.liveTrackPopup,element=popup?.getElement();
      if(element)element.inert=true;
      popup?.remove();
      this.liveTrackPopup=null;
    }
    liveTrackActionsOpen(){return !!this.liveTrackPopup&&this.map.hasLayer(this.liveTrackPopup);}
    updateProjectTrackMarks(){
      this.projectTrackMarks?.clearLayers();
      if(!this.projectTrackEntries?.length)return;
      const L=window.L;
      this.projectTrackMarks??=L.layerGroup().addTo(this.map);
      const zoom=this.map.getZoom();
      const endpoints=[];
      for(const {item,onTap,onTrackPress,ignoreTrackClick,active} of this.projectTrackEntries){
        const gaps=new Set(item.trackGaps);
        const lines=item.chains.filter((_,index)=>!gaps.has(index));
        if(!lines.length)continue;
        if(active)this.drawActiveTrackDetails(item,lines);
        const start=L.latLng(lines[0][0]),end=L.latLng(lines.at(-1).at(-1));
        const first=this.map.project(start,zoom),last=this.map.project(end,zoom);
        const endpoint=(point,role,label)=>{
          // Use the shadow pane so regular pin and feature markers win overlaps.
          const marker=L.marker(point,{pane:"shadowPane",icon:L.divIcon({
            className:"project-track-endpoint is-"+role,iconSize:[26,26],iconAnchor:[13,13]
          })}).addTo(this.projectTrackMarks);
          marker.getElement().setAttribute("aria-label",item.name+" · "+label);
          const entry={point,item,onTap};
          endpoints.push(entry);
          const nearest=event=>{
            let selected=entry;
            if(Number.isFinite(event.clientX)&&(!("detail" in event)||event.detail>0||event.type==="pointerdown")){
              const click=this.map.mouseEventToLayerPoint(event);
              let closest=Infinity;
              for(const candidate of endpoints){
                const distance=this.map.latLngToLayerPoint(candidate.point).distanceTo(click);
                if(distance<closest){closest=distance;selected=candidate;}
              }
            }
            return selected;
          };
          let pressed;
          onTrackPress?.(marker.getElement(),item.id,event=>{
            pressed=nearest(event);
            return {lat:pressed.point.lat,lng:pressed.point.lng,trackId:pressed.item.id};
          },()=>pressed?.onTap(pressed.item,pressed.point),()=>this.updateProjectTrackMarks());
          marker.on("click",event=>{
            L.DomEvent.stop(event.originalEvent);
            if(ignoreTrackClick())return;
            const selected=nearest(event.originalEvent);
            selected.onTap(selected.item,selected.point);
          });
        };
        // Merge only where the two 10 px painted circles would touch.
        if(first.distanceTo(last)<=10){
          endpoint(this.map.unproject(first.add(last).divideBy(2),zoom),"both","Start und Ziel");
        }else{
          endpoint(start,"start","Start");
          endpoint(end,"target","Ziel");
        }
      }
    }
    drawActiveTrackDetails(item,lines){
      const L=window.L;
      for(const waypoint of item.waypoints||[]){
        L.circleMarker([waypoint.lat,waypoint.lng],{radius:4,color:"#fff",weight:2,
          fillColor:"#B91C1C",fillOpacity:1,interactive:false,className:"active-track-waypoint"}).addTo(this.projectTrackMarks);
      }
      const bounds=this.map.getPixelBounds(),origin=this.map.getPixelOrigin();
      const view=L.bounds(bounds.min.subtract(origin),bounds.max.subtract(origin));
      for(const chain of lines){
        let distance=38;
        for(let i=1;i<chain.length;i++){
          const start=this.map.latLngToLayerPoint(chain[i-1]),end=this.map.latLngToLayerPoint(chain[i]);
          const delta=end.subtract(start),length=Math.hypot(delta.x,delta.y);
          const clipped=length&&L.LineUtil.clipSegment(start,end,view);
          if(clipped){
            const entry=start.distanceTo(clipped[0]),exit=start.distanceTo(clipped[1]);
            const first=distance+Math.max(0,Math.ceil((entry-distance)/76))*76;
            for(let at=first;at<=exit&&at<length;at+=76){
              const point=start.add(delta.multiplyBy(at/length));
              const arrow=document.createElement("span");
              arrow.textContent="›";arrow.style.transform="rotate("+Math.atan2(delta.y,delta.x)+"rad)";
              L.marker(this.map.layerPointToLatLng(point),{interactive:false,keyboard:false,pane:"shadowPane",
                icon:L.divIcon({html:arrow.outerHTML,className:"active-track-arrow",iconSize:[16,16],iconAnchor:[8,8]})}).addTo(this.projectTrackMarks);
            }
          }
          distance=((distance-length)%76+76)%76;
        }
      }
    }
    makeTrackDialogRoom(item,tap,dialog){
      const rect=this.getContainer().getBoundingClientRect();
      const bounds=window.L.bounds(item.chains.flat().map(([lat,lng])=>{
        const {x,y}=this.project({lat,lng});return [x,y];
      }));
      const size=bounds.getSize();
      const minTop=82+dialog.height+34,maxBottom=rect.height-45;
      const full=size.x<=rect.width-96&&size.y<=maxBottom-minTop;
      let anchor=tap,center=null,dx=0,dy=0;
      const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
      if(full){
        const points=item.chains.flat().map(([lat,lng])=>({lat,lng}));
        center=this.unproject(bounds.getCenter());
        const middle=bounds.getCenter().x;
        anchor=points.reduce((best,p)=>{
          const a=this.project(p),b=this.project(best);
          return a.y<b.y||a.y===b.y&&Math.abs(a.x-middle)<Math.abs(b.x-middle)?p:best;
        },points[0]);
        dx=clamp(0,48-bounds.min.x,rect.width-48-bounds.max.x);
        dy=clamp(0,minTop-bounds.min.y,maxBottom-bounds.max.y);
      }else{
        const p=this.project(tap);
        dx=clamp(p.x,48,rect.width-48)-p.x;
        dy=clamp(p.y,Math.min(minTop,maxBottom),maxBottom)-p.y;
      }
      if(dx||dy)this.panBy({x:-dx,y:-dy},{animate:false});
      return {anchor,center};
    }
    renderProjectGeometry({areas=[],rivers=[],layerColors={},labelTypes,onAreaLabel=()=>{},activeTrackId,onTrackPress,isTrackPressActive=()=>false,ignoreTrackClick=()=>false,
      onRiverLine=()=>{},highlightIds=null,flashIds=null,flashElapsed=()=>0}={}){
      // Keep exactly one viewport listener across redraws; do not recreate
      // geometry layers on map pan/zoom, only reposition lightweight labels.
      if(!this.riverLabelMoveHandler){
        this.riverLabelMoveHandler=()=>this.updateFeatureLabels();
        this.trackZoomHandler=()=>{if(!isTrackPressActive())this.updateProjectTrackMarks();};
        this.map.on("zoomend moveend",this.trackZoomHandler);
        this.map.on("moveend zoomend resize",this.riverLabelMoveHandler);
      }
      this.cancelAreaOverlap();
      if(this.featureLayers){this.map.removeLayer(this.featureLayers);this.featureLayers=null;}
      this.riverNameMarkers=[];
      this.areaNameMarkers=[];
      const group=window.L.layerGroup().addTo(this.map);
      this.featureLayers=group;
      const touch=/iPad|iPhone|iPod/.test(navigator.userAgent)||
        /MacIntel|MacARM/.test(navigator.platform)&&navigator.maxTouchPoints>1;
      const areaPaths=[];
      const flashDelay=key=>flashIds?.has(key)?flashElapsed(key):null;
      const resumeFlash=(layer,elapsed)=>{
        const element=layer.getElement?.();
        if(element&&elapsed)element.style.animationDelay="-"+elapsed+"ms";
      };
      let pointTotal=0;
      for(const area of areas){
        if(!["Polygon","MultiPolygon"].includes(area.geometry?.type))continue;
        const prepared=window.Pin2MapAreaGeometry.prepare(area.geometry,{
          touchDevice:touch,existingPoints:pointTotal
        });
        pointTotal=prepared.totalPoints;
        const layerColor=layerColors[area.layerId]||"#326cc2";
        const color=/^#[0-9a-f]{6}$/i.test(area.color||"")?area.color:layerColor;
        const elapsed=flashDelay((area.kind==="lake"?"lakes":"areas")+":"+area.id);
        const geo=window.L.geoJSON(prepared.geometry,{
          interactive:false,
          className:elapsed!==null&&elapsed<3900?"p2m-new-object-blink-geometry":"",
          style:{color,weight:2,fillColor:color,fillOpacity:.24,interactive:false}
        }).addTo(group);
        if(elapsed!==null&&elapsed<3900)geo.eachLayer(layer=>resumeFlash(layer,elapsed));
        areaPaths.push({id:area.id,geo,geometry:prepared.geometry});
        const bounds=geo.getBounds();
        if(!bounds.isValid())continue;
        const kind=area.kind==="lake"?"lake":"area";
        const symbolOnly=!area.name||(labelTypes&&!labelTypes[kind==="lake"?"lakes":"areas"]);
        const position=symbolOnly?this.areaPinPosition(area.geometry,prepared.geometry):bounds.getCenter();
        if(!position)continue;
        const createSymbol=()=>window.Pin2MapFeatureLabel.create(kind,area,layerColor,document,{symbolOnly:true});
        const content=symbolOnly?createSymbol():window.Pin2MapFeatureLabel.create(
          kind,area,layerColor,document);
        if(kind==="lake"&&!symbolOnly){
          const size=document.createElement("small");
          size.textContent=new Intl.NumberFormat("de-DE",{maximumFractionDigits:0})
            .format(Math.ceil(window.Pin2MapAreaGeometry.areaSquareMeters(area.geometry)/1e6))+" km²";
          content.querySelector(".p2m-feature-label-name").append(size);
        }
        const marker=window.L.marker(position,{
          keyboard:true,interactive:true,zIndexOffset:highlightIds?.has("areas:"+area.id)||highlightIds?.has("lakes:"+area.id)?1800:350,
          icon:window.L.divIcon({html:content,className:"p2m-area-name-wrap",
            iconSize:[0,0],iconAnchor:[0,0]})
        }).addTo(group);
        marker.getElement()?.setAttribute("aria-label",area.name||(kind==="lake"?"See":"Fläche"));
        marker.on("click",e=>{
          window.L.DomEvent.stop(e.originalEvent);
          const ll=marker.getLatLng();
          onAreaLabel(area,{lat:ll.lat,lng:ll.lng});
        });
        this.areaNameMarkers.push({marker,id:area.id,kind:area.kind,
          geometry:prepared.geometry,raw:area.geometry,bounds,name:area.name,
          label:symbolOnly?null:content,createSymbol,
          extent:(bounds.getEast()-bounds.getWest())*(bounds.getNorth()-bounds.getSouth())});
      }
      // Keep outlines above all area fills, but below river paths, even
      // when the original geometries are checked in a background worker.
      const outlines=window.L.layerGroup().addTo(group);
      const riverPaths=window.L.layerGroup().addTo(group);
      this.projectTrackEntries=[];
      for(const river of rivers){
        const layerColor=layerColors[river.layerId]||"#1689e5";
        const color=river.kind!=="track"&&/^#[0-9a-f]{6}$/i.test(river.color||"")?river.color:layerColor;
        const active=river.kind==="track"&&river.id===activeTrackId;
        this.drawProjectLine(riverPaths,river,active?"#B91C1C":color,onRiverLine,flashIds?.has("rivers:"+river.id),false,onTrackPress,ignoreTrackClick);
        if(river.kind==="track"){
          this.projectTrackEntries.push({item:river,onTap:onRiverLine,onTrackPress,ignoreTrackClick,active});
          continue;
        }
        if((river.chains||[]).some(chain=>chain.length>=2)){
          const symbolOnly=!river.name||(labelTypes&&!labelTypes.rivers);
          const name=window.Pin2MapFeatureLabel.create(
            "river",river,layerColor,document,{symbolOnly});
          if(!symbolOnly)name.querySelector(".p2m-feature-label-name").append(riverLengthLabel(this.map,river.chains));
          // The initial coordinate is only a placeholder; updateRiverLabels
          // immediately moves it onto the currently visible section.
          const marker=window.L.marker([0,0],{
            interactive:true,keyboard:true,zIndexOffset:highlightIds?.has("rivers:"+river.id)?1800:300,
            icon:window.L.divIcon({html:name.outerHTML,className:"p2m-river-name-wrap",
              iconSize:[0,0],iconAnchor:[0,0]})
          }).addTo(group);
          // A river name is a real object entry point. The broad transparent
          // line hit target must not steal pointer events from the label.
          marker.on("click",event=>{
            window.L.DomEvent.stop(event.originalEvent);
            const point=marker.getLatLng();
            onRiverLine(river,{lat:point.lat,lng:point.lng});
          });
          marker.getElement()?.setAttribute("aria-label",river.name||(river.kind==="track"?"Track":"Fluss"));
          this.riverNameMarkers.push({marker,id:river.id,name:river.name,chains:river.chains});
        }
      }
      this.resolveAreaOverlaps(areas,ids=>{
        for(const {id,geo,geometry} of areaPaths){
          if(!ids.has(id))continue;
          geo.setStyle({stroke:false});
          window.L.geoJSON(geometry,{
            interactive:false,style:{color:"#fff",weight:2,fill:false,interactive:false}
          }).addTo(outlines);
        }
        // Leaflet adds new SVG paths last, even in an earlier layer group.
        riverPaths.eachLayer(path=>path.bringToFront());
      });
      this.updateFeatureLabels();
      this.updateProjectTrackMarks();
    }
    geometryBounds(item){
      if(item.geometry&&["Polygon","MultiPolygon"].includes(item.geometry.type))
        return window.L.geoJSON(item.geometry,{interactive:false}).getBounds();
      if(Array.isArray(item.chains)&&item.chains.length)return window.L.latLngBounds(item.chains.flat());
      return null;
    }
    overlappingAreas(item,areas){
      const bounds=this.geometryBounds(item);
      if(!bounds?.isValid())return new Set();
      return new Set(areas.filter(area=>{
        if(area.id===item.id)return false;
        const other=this.geometryBounds(area);
        return other?.isValid()&&bounds.intersects(other);
      }).map(area=>area.id));
    }
    fitGeometry(item,{maxZoom=11}={}){
      const bbox=this.geometryBounds(item);
      if(bbox?.isValid())this.map.fitBounds(bbox,{
        paddingTopLeft:[45,90],paddingBottomRight:[45,55],
        maxZoom:maxZoom??this.basemapLayer?.options.maxZoom,animate:false
      });
    }
    destroy() {
      this.cancelAreaOverlap();
      this.areaOverlapResult=null;
      if(this.riverLabelMoveHandler)
        this.map.off("moveend zoomend resize",this.riverLabelMoveHandler);
      if(this.trackZoomHandler)this.map.off("zoomend moveend",this.trackZoomHandler);
      this.riverNameMarkers=[];
      this.areaNameMarkers=[];
      this.map.remove();
    }
  }
  root.Pin2MapLeafletAdapter=LeafletMapAdapter;
})(window);
