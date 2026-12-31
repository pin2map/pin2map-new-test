"use strict";

(function(root){
  const source=root.document?.currentScript?.src;
  const styles={
    "openfreemap-liberty":"https://tiles.openfreemap.org/styles/liberty",
    "openfreemap-bright":"https://tiles.openfreemap.org/styles/bright",
    "openfreemap-positron":"https://tiles.openfreemap.org/styles/positron"
  };
  const credits='<a href="https://openfreemap.org/">OpenFreeMap</a> · '+
    '© <a href="https://openmaptiles.org/">OpenMapTiles</a> · '+
    '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> '+
    '(<a href="https://opendatacommons.org/licenses/odbl/">ODbL</a>)';

  let dependencies,stylesheet;
  function asset(name){
    const base=new URL(source);
    const url=new URL("../../assets/maplibre/"+name,base);
    url.search=base.search;
    return url.href;
  }
  function loadElement(tag,name){
    return new Promise((resolve,reject)=>{
      const element=root.document.createElement(tag);
      const style=tag==="link";
      if(style){element.rel="stylesheet";element.href=asset(name);}
      else element.src=asset(name);
      element.onload=resolve;
      element.onerror=()=>{element.remove();reject(new Error("Cannot load "+name));};
      root.document.head.append(element);
    });
  }
  function load(){
    dependencies??=(async()=>{
      const libre=await import(asset("maplibre-gl.mjs"));
      root.maplibregl=libre;
      libre.setWorkerUrl(asset("maplibre-gl-worker.mjs"));
      stylesheet??=loadElement("link","maplibre-gl.css").catch(error=>{stylesheet=null;throw error;});
      await stylesheet;
      await loadElement("script","leaflet-maplibre-gl.js");
      return root.MaplibreGLLeaflet;
    })().catch(error=>{dependencies=null;throw error;});
    return dependencies;
  }
  function styleUrl(id){return Object.hasOwn(styles,id)?styles[id]:null;}

  class OpenFreeMapBasemap {
    constructor(map){this.map=map;this.current=null;}
    async releaseForChange(ids){
      if(![this.current,this.current?.previous].some(layer=>
        layer?.lease?.group?.packages.some(pkg=>ids.includes(pkg.id))))return false;
      await this.clear();return true;
    }
    refresh(){
      const active=this.current;
      if(!active||active.options.local)return false;
      void this.show(active.id,active.options,true);
      return true;
    }
    clear(){
      const active=this.current;
      this.current=null;
      return this.dispose(active);
    }
    dispose(active){
      if(!active)return;
      root.clearTimeout(active.swap);
      root.clearTimeout(active.timer);
      root.clearTimeout(active.reconnect);
      active.stop?.();
      active.gaps?.clear();
      if(active.layer)this.map.removeLayer(active.layer);
      if(active.attributed)this.map.attributionControl?.removeAttribution(credits);
      return Promise.all([active.release?.(),this.dispose(active.previous)]);
    }
    async show(id,options,keepVisible=false){
      const {pane,relief,onError,local,catalog,viewport}=options;
      // Preserve the visible layer while the first frame from the updated
      // catalog is being prepared. Keep at most one previous layer.
      let previous;
      if(keepVisible&&this.current){
        previous=this.current.previous||this.current;
        if(previous!==this.current){
          this.current.previous=null;
          this.clear();
        }
      }else this.clear();
      const active=this.current={id,options,previous,layer:null,attributed:false,reported:false};
      const present=()=>{
        if(this.current!==active||!active.previous)return;
        root.clearTimeout(active.swap);
        active.layer.getContainer().style.opacity="1";
        this.dispose(active.previous);
        active.previous=null;
      };
      const fail=()=>{
        if(this.current!==active||active.reported)return;
        active.reported=true;
        root.clearTimeout(active.timer);
        onError(id);
      };
      const missing=new Set();
      let attempts=0;
      if(!local&&root.Pin2MapOfflineMapGaps)active.gaps=new root.Pin2MapOfflineMapGaps(this.map,pane,missing);
      const retry=()=>{
        if(this.current!==active||root.navigator.onLine===false)return;
        if(!active.lease){
          if(active.reported&&attempts<2){attempts++;active.reported=false;
            // Keep the overview visible while the replacement style loads.
            active.layer?.getMaplibreMap()?.setStyle(styleUrl(id),{diff:false});}
          return;
        }
        if(!missing.size)return;
        if(!active.lease.retry()){
          root.clearTimeout(active.reconnect);active.reconnect=root.setTimeout(retry,15000);return;
        }
        const gl=active.layer.getMaplibreMap();
        const tiles=Array.from(missing).filter(k=>k.startsWith("tile/")).map(k=>{
          const [,z,x,y]=k.split("/").map(Number);
          return {z,x,y};
        });
        missing.clear();active.gaps?.redraw();active.reported=false;attempts++;
        if(tiles.length)gl.refreshTiles("openmaptiles",tiles);
        else if(gl.getSource("openmaptiles"))gl.refreshTiles("openmaptiles");
      };
      const gap=key=>{
        if(this.current!==active)return;
        if(missing.size>=1024)missing.clear();
        missing.add(key);active.gaps?.redraw();
        if(!active.reported){
          fail();
          root.clearTimeout(active.reconnect);
          if(attempts<2)active.reconnect=root.setTimeout(retry,15000);
        }
      };
      const online=()=>{attempts=0;retry();};
      const moved=()=>{
        if(this.current===active&&active.lease?.switchNeeded?.())this.refresh();
      };
      if(!local){
        root.addEventListener("online",online);
        this.map.on("moveend",moved);
        active.stop=()=>{root.removeEventListener("online",online);this.map.off("moveend",moved);};
      }
      // The timeout is feedback only. A successful delayed load can still render.
      active.timer=root.setTimeout(fail,15000);
      try{
        const binding=await load();
        if(this.current!==active)return;
        const lease=local?await root.Pin2MapOfflineMapProtocol.prepare(root.maplibregl,local.manifest,local.library):
          catalog&&root.Pin2MapOfflineMapHybrid&&await root.Pin2MapOfflineMapHybrid.prepare(root.maplibregl,{
            catalog,style:id.slice("openfreemap-".length),viewport,gap
          }).catch(()=>null);
        active.lease=lease;
        if(this.current!==active){lease?.release();return;}
        active.release=lease?.release;
        if(active.gaps){
          active.gaps.keys=lease?.group?.keys;
          if(!lease&&root.navigator.onLine===false)gap("style");
        }
        const layer=active.layer=binding.maplibreGL({
          style:lease?.style??styleUrl(id),pane,interactive:false,attributionControl:false,
          transformRequest:lease?url=>{
            if(!url.startsWith(lease.prefix))throw new Error("Externe Ressource im Offline-Kartenstil");
            return {url};
          }:undefined,
          pitch:0,bearing:0,maxZoom:19,fadeDuration:0
        });
        // The binding can append its container before MapLibre throws on unavailable WebGL.
        const remove=layer.onRemove;
        layer.onRemove=function(map){
          if(this.getMaplibreMap())remove.call(this,map);
          else this.getContainer()?.remove();
        };
        layer.addTo(this.map);
        const renderer=layer.getMaplibreMap();
        const container=layer.getContainer();
        container.style.pointerEvents="none";
        if(active.previous){
          container.style.opacity="0";
          renderer.once("load",present);
          active.swap=root.setTimeout(present,15000);
        }
        if(relief){
          container.style.zIndex="2";
          container.style.filter="saturate(0.68) contrast(0.94) brightness(1.04)";
          container.style.mixBlendMode="multiply";
        }
        if(!local||local.manifest.origin==="openfreemap-public"){
          active.attributed=true;
          this.map.attributionControl?.addAttribution(credits);
        }
        renderer.on("error",event=>{
          if(local){fail();return;}
          const coord=event.tile?.tileID?.canonical;
          gap(coord?"tile/"+coord.z+"/"+coord.x+"/"+coord.y:"style");
        });
        renderer.on("webglcontextlost",fail);
        if(!lease)renderer.on("sourcedata",event=>{
          if(this.current!==active||!event.tile||event.tile.state!=="loaded")return;
          const coord=event.tile.tileID?.canonical;
          if(coord)missing.delete("tile/"+coord.z+"/"+coord.x+"/"+coord.y);
          if(missing.delete("style")||active.gaps?.visible)active.gaps?.redraw();
        });
        renderer.once("idle",()=>{
          present();
          root.clearTimeout(active.timer);
        });
        // WebKit can leave a resized GL canvas blank even when features are
        // queryable. Coalesce resizes and repaint only once after settling.
        let repaint=!!relief;
        renderer.on("resize",()=>{repaint=true;});
        renderer.on("idle",()=>{
          if(!repaint||this.current!==active)return;
          repaint=false;
          renderer.triggerRepaint();
        });
      }catch(error){
        if(this.current!==active)return;
        fail();
        this.clear();
      }
    }
  }
  OpenFreeMapBasemap.styleUrl=styleUrl;
  root.Pin2MapOpenFreeMapBasemap=OpenFreeMapBasemap;
})(typeof window!=="undefined"?window:globalThis);
