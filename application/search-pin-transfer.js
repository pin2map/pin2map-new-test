"use strict";
/* Transfer a selected geocoder result to the application's Pin preview
 * port. Project creation and persistence remain outside this service.
 * Provider/network, UI rendering and project persistence remain elsewhere. */
(function(root){
  const domain=root.Pin2MapPlaceSearch||
    (typeof require==="function"?require("../domain/place-search.js"):null);
  const hierarchy=root.Pin2MapAreaHierarchy||
    (typeof require==="function"?require("../domain/area-hierarchy.js"):null);
  const countryNames=new Intl.DisplayNames(["de"],{type:"region"});
  const areaPlaceTypes=new Set(["country","state","region","state-district","county","municipal-district",
    "municipality","city","town","borough","village","suburb","quarter","neighbourhood","hamlet",
    "locality","island","lake","reservoir","pond"]);
  class SearchPinTransfer{
    constructor({searchView,titleOf,addPin,addressOf=null,mapPort,onLayout,isPrivateLayerVisible,onRenderMarkers}){
      if(!searchView||[titleOf,addPin,onLayout,isPrivateLayerVisible,onRenderMarkers].some(fn=>typeof fn!=="function")||
        !mapPort||typeof mapPort.getViewport!=="function"||typeof mapPort.setView!=="function")
        throw new TypeError("Search pin transfer ports required");
      this.addressOf=addressOf;this.searchView=searchView;this.titleOf=titleOf;this.addPin=addPin;this.mapPort=mapPort;
      this.onLayout=onLayout;this.isPrivateLayerVisible=isPrivateLayerVisible;
      this.onRenderMarkers=onRenderMarkers;
    }
    choose(result,query=result?.searchQuery){
      if(domain.isWatercourse(result))return null;
      const lat=Number(result?.lat),lng=Number(result?.lon);
      if(!Number.isFinite(lat)||!Number.isFinite(lng)){
        this.searchView.message("Ort konnte nicht übernommen werden");
        return null;
      }
      this.searchView.hide();
      const name=this.titleOf(result,query);
      const pin=this.addPin(lat,lng,name,this.addressOf?.(result),result.categoryId);
      if(pin){
        this.mapPort.setView({
          center:{lat,lng},
          zoom:Math.max(this.mapPort.getViewport().zoom,13)
        },{animate:false});
        this.onLayout();
        if(this.isPrivateLayerVisible())this.onRenderMarkers();
      }
      return pin||null;
    }
    present(results,query,options){
      const special=results.filter(result=>result.__plateEntry||result.postalCode);
      const choices=results.filter(result=>!special.includes(result)).map(result=>{
        const watercourse=domain.isWatercourse(result);
        const categoryId=hierarchy.fromPlaceResult(result);
        const exactGeometry=["way","relation"].includes(result.osm_type)&&Number(result.osm_id)>0;
        const namedArea=Boolean(domain.title(result))&&areaPlaceTypes.has(categoryId);
        return {...result,categoryId,watercourse,location:domain.locationSummary(result)||
          (watercourse&&Number.isFinite(result.lat)&&Number.isFinite(result.lon)?
            result.lat.toFixed(3)+"°, "+result.lon.toFixed(3)+"°":""),searchQuery:query,__featureType:"pinSearch",geographicResult:true,
          canCreateArea:exactGeometry||namedArea||["Polygon","MultiPolygon"].includes(result.geojson?.type),
          resolveByName:namedArea};
      });
      if(!choices.length&&!special.length){
        if(options?.actions?.length)this.searchView.show([],{...options,message:"Kein Ort gefunden"});
        else this.searchView.message("Kein Ort gefunden");
        return;
      }
      const {center}=this.mapPort.getViewport();
      const ordered=domain.sortPinResults(choices,center,point=>this.mapPort.containsPoint?.(point));
      const extra=special.map((result,index)=>result.__plateEntry?{
        ...result,geographicResult:true,hierarchyKey:"plate:"+result.country+":"+result.code+":"+index,
        location:[countryNames.of(result.country),result.registrationArea||result.areaName||result.query].filter(Boolean).join(" · ")
      }:{
        ...result,__featureType:"pinSearch",geographicResult:true,
        hierarchyKey:"postal:"+result.country+":"+result.postalCode+":"+result.lat+":"+result.lon,
        canCreateArea:["Polygon","MultiPolygon"].includes(result.geojson?.type)&&
          ["postcode","postal_code"].includes(result.type)
      });
      const catalogue=extra.filter(row=>row.__plateEntry);
      this.searchView.show([...catalogue,...ordered,...extra.filter(row=>!row.__plateEntry)],options);
    }
  }
  root.Pin2MapSearchPinTransfer=SearchPinTransfer;
  if(typeof module!=="undefined"&&module.exports)module.exports=SearchPinTransfer;
})(typeof window!=="undefined"?window:globalThis);
