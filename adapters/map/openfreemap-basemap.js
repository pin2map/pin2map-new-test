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
    clear(){
      const active=this.current;
      if(!active)return;
      this.current=null;
      root.clearTimeout(active.timer);
      if(active.layer)this.map.removeLayer(active.layer);
      active.release?.();
      if(active.attributed)this.map.attributionControl?.removeAttribution(credits);
    }
    async show(id,{pane,relief,onError,local}){
      this.clear();
      const active=this.current={layer:null,attributed:false,reported:false};
      const fail=()=>{
        if(this.current!==active||active.reported)return;
        active.reported=true;
        root.clearTimeout(active.timer);
        onError(id);
      };
      // The timeout is feedback only. A successful delayed load can still render.
      active.timer=root.setTimeout(fail,15000);
      try{
        const binding=await load();
        if(this.current!==active)return;
        const lease=local&&await root.Pin2MapOfflineMapProtocol.prepare(root.maplibregl,local.manifest,local.library);
        if(this.current!==active){lease?.release();return;}
        active.release=lease?.release;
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
        if(relief){
          container.style.zIndex="2";
          container.style.filter="saturate(0.68) contrast(0.94) brightness(1.04)";
          container.style.mixBlendMode="multiply";
        }
        if(!local||local.manifest.origin==="openfreemap-public"){
          active.attributed=true;
          this.map.attributionControl?.addAttribution(credits);
        }
        renderer.on("error",fail);
        renderer.on("webglcontextlost",fail);
        renderer.once("idle",()=>{
          root.clearTimeout(active.timer);
          // WebKit can leave the composited canvas on the previous frame until it repaints.
          if(relief&&this.current===active)renderer.triggerRepaint();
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
