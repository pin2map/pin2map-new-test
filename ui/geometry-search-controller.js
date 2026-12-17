"use strict";
/* Asynchronous geometry-search orchestration. No storage, Leaflet or direct
 * provider construction: each provider and UI operation is supplied as a port.
 * Request ownership, cancellation and hierarchy selection live here. */
(function(root){
  const placeNames=root.Pin2MapPlaceSearch||(typeof module!=="undefined"?require("../domain/place-search.js"):{});
  const hierarchy=root.Pin2MapAreaHierarchy||(typeof module!=="undefined"?require("../domain/area-hierarchy.js"):{});
  function createGeometrySearchController(ports){
    const $=ports.getElement;
    const state={get allowGeocode(){return ports.getState().allowGeocode;}};
    const mapAdapter={getViewport:()=>ports.getMap().getViewport()};
    const searchForm={cancel:()=>ports.cancelPlace()};
    const searchView={hide:()=>ports.hideResults(),
      show:(results,options)=>ports.showResults(results,options),
      message:message=>ports.message(message)};
    const areaFinder=ports.areaFinder,riverFinder=ports.riverFinder,
      riverGeometry=ports.riverGeometry,plateSearch=ports.plateSearch;
    const showObjectPreview=entry=>ports.showObjectPreview(entry);
    const clearObjectPreview=()=>ports.clearObjectPreview();
    const showNotice=message=>ports.showNotice(message);
    const recentRivers=new Map();
    let featureRun=0,featureController=null,platePending=false;
    let areaHierarchyPoint=null,areaHierarchyCountry="";
  function setGeometryBusy(message){
    const element=$("geometrySearchBusy");
    if(!element)return;
    element.textContent=message||"Suche läuft …";
    element.classList.toggle("hidden",!message);
    if(message){
      const outer=$("searchForm").getBoundingClientRect();
      const app=$("app").getBoundingClientRect();
      element.style.left=Math.max(8,outer.left-app.left)+"px";
      element.style.top=Math.max(8,outer.bottom-app.top+7)+"px";
    }
  }
  function cancelGeometrySearch(){
    ++featureRun;
    platePending=false;
    featureController?.abort();featureController=null;setGeometryBusy("");
  }
  async function findGeometry(kind,query,{confirmRiver=false,origin}={}){
    if(!query.trim()){ $("searchInput").focus();return;}
    cancelGeometrySearch();
    searchForm.cancel();
    if(!state.allowGeocode){
      searchView.message("Bitte zuerst in den Einstellungen die Nominatim-Suche aktivieren.");
      return;
    }
    const run=featureRun,controller=new AbortController();featureController=controller;
    searchView.hide();
    if(kind==="river")setGeometryBusy("Flusssuche läuft …");
    try{
      if(kind==="area"||kind==="lake"){
        const results=await areaFinder.find(query,{kind,signal:controller.signal});
        if(run!==featureRun)return;
        if(!results.length){
          searchView.message(kind==="lake"?"Kein passender kartierter See gefunden.":"Keine passende kartierte Fläche gefunden.");
          return;
        }
        searchView.show(results.map(x=>({...x,__featureType:placeNames.featureType(x)==="lake"?"lake":kind})));
      }else{
        const key=placeNames.cacheKey(query);
        const cached=recentRivers.get(key);
        const candidates=cached??await riverFinder.find(query,{
          center:mapAdapter.getViewport().center,signal:controller.signal,
          onProgress:p=>{
            if(run!==featureRun)return;
            const text=p.phase==="alternative"?"Alternative Flussnamen werden geprüft …":
              "Flusssuche läuft … "+(p.step||1)+"/"+(p.total||1);
            setGeometryBusy(text);
          }
        });
        if(run!==featureRun)return;
        recentRivers.delete(key);
        recentRivers.set(key,candidates);
        if(recentRivers.size>12)recentRivers.delete(recentRivers.keys().next().value);
        const relations=candidates.filter(candidate=>candidate.osmType==="relation");
        const choices=relations.length?relations:candidates;
        if(choices.length===1&&!confirmRiver)await chooseGeometryResult({
          __featureType:"river",candidate:choices[0],name:placeNames.localizedName(choices[0].tags)||query,
          query
        });
        else searchView.show(choices.map(c=>({
          __featureType:"river",candidate:c,name:placeNames.localizedName(c.tags)||query,query,
          location:placeNames.locationSummary({name:placeNames.localizedName(c.tags)||query,
            display_name:c.display,address:c.address})||
            (String(c.id)===String(origin?.osm_id)&&c.osmType===origin?.osm_type?origin.location:""),
          address:c.address,length:c.length
        })));
      }
    }catch(error){
      if(run!==featureRun||error?.name==="AbortError")return;
      searchView.message("Suche fehlgeschlagen: "+(error?.message||"Netzwerkfehler"));
    }finally{
      if(run===featureRun){featureController=null;setGeometryBusy("");}
    }
  }
  async function chooseGeometryResult(result,action){
    searchView.hide();
    const kind=result.__featureType;
    if(kind==="areaHierarchy"){
      if(!areaHierarchyPoint)return;
      if(action==="pin"){
        cancelGeometrySearch();
        const reference=result.referencePoint;
        // Address and is_in rows describe the clicked location. The click
        // itself is the reference when the provider supplies no object point.
        const point=reference&&Number.isFinite(reference.lat)&&Math.abs(reference.lat)<=90&&
          Number.isFinite(reference.lng)&&Math.abs(reference.lng)<=180?reference:areaHierarchyPoint;
        return ports.createCategoryPin(point,result.name,result.categoryId);
      }
      featureController?.abort(); // Stop delayed enrichment of the previous list.
      const run=++featureRun,controller=new AbortController();featureController=controller;
      try{
        const choice=await areaFinder.findContaining(result,areaHierarchyPoint,{
          countryCode:areaHierarchyCountry,signal:controller.signal
        });
        if(run!==featureRun)return;
        if(!choice){searchView.message("Keine eindeutige Gebietsgrenze am Klickpunkt gefunden.");return;}
        const featureKind=result.kind==="lake"||placeNames.featureType(choice)==="lake"?"lake":"area";
        previewAreaObject(choice,featureKind,result.name,true,result.categoryId);
      }catch(error){
        if(run===featureRun)searchView.message("Gebietssuche fehlgeschlagen: "+error.message);
      }finally{if(run===featureRun)featureController=null;}
      return;
    }
    if(kind==="pinSearch"){
      if(result.watercourse){
        const query=placeNames.title(result);
        const candidate=result.riverCandidate||(["relation","way"].includes(result.osm_type)&&result.osm_id?
          {id:result.osm_id,osmType:result.osm_type,tags:{name:query}}:null);
        return candidate?chooseGeometryResult({...result,__featureType:"river",candidate,query}):
          findGeometry("river",query,{confirmRiver:true,origin:result});
      }
      if(!result.canCreateArea)return;
      cancelGeometrySearch();
      const water=["lake","reservoir","pond"].includes(result.categoryId);
      const featureKind=water?"lake":"area";
      const name=placeNames.title(result);
      if(["Polygon","MultiPolygon"].includes(result.geojson?.type))
        return previewAreaObject(result,featureKind,name,false,result.categoryId);
      if(!state.allowGeocode){
        searchView.message("Zum Laden der Fläche bitte die Nominatim-Suche aktivieren.");
        return;
      }
      const run=featureRun,controller=new AbortController();featureController=controller;
      setGeometryBusy("Fläche wird gesucht …");
      try{
        const entry={osmType:result.osm_type,osmId:result.osm_id,name,
          kind:water?"lake":result.addresstype||result.type};
        const point={lat:Number(result.lat),lng:Number(result.lon)};
        const options={signal:controller.signal,countryCode:result.address?.country_code||""};
        const choice=result.resolveByName?
          await areaFinder.findContaining(entry,point,options):
          await areaFinder.lookupPolygon(entry.osmType,entry.osmId,options);
        if(run!==featureRun)return;
        if(!choice||placeNames.isWatercourse(choice)){
          searchView.message("Für diesen Treffer wurde keine Fläche gefunden.");
          return;
        }
        previewAreaObject(choice,water||placeNames.featureType(choice)==="lake"?"lake":"area",
          name,false,result.categoryId);
      }catch(error){
        if(run===featureRun)searchView.message("Gebietssuche fehlgeschlagen: "+error.message);
      }finally{if(run===featureRun){featureController=null;setGeometryBusy("");}}
      return;
    }
    if(kind==="area"||kind==="lake"){previewAreaObject(result,kind);return;}
    if(kind==="river"){
      if(!state.allowGeocode){
        searchView.message("Bitte zuerst in den Einstellungen die Nominatim-Suche aktivieren.");
        return;
      }
      featureController?.abort();
      const run=++featureRun,controller=new AbortController();featureController=controller;
      setGeometryBusy("Flussverlauf wird geladen …");
      try{
        const source=await riverFinder.resolve(result.candidate,{
          query:result.query||placeNames.title(result),signal:controller.signal,
          onProgress:p=>{if(run===featureRun)setGeometryBusy(
            p.phase==="parent"?"Übergeordnete Flussrelation wird geprüft …":"Flussverlauf wird geladen …");}
        });
        if(run!==featureRun)return;
        if(source.choices){
          searchView.show(source.choices.map(candidate=>({
            __featureType:"river",candidate,
            name:placeNames.localizedName(candidate.tags)||placeNames.title(result),
            location:candidate.tags.description||"OSM-Relation "+candidate.id,
            length:candidate.length
          })));
          return;
        }
        const resolved=riverGeometry.resolve(source.data,source.match);
        const name=resolved.name||placeNames.title(result);
        const qualifier=source.match.osmType==="way"?" (Abschnitt)":resolved.incomplete?" (unvollständig)":"";
        showObjectPreview({kind:"river",label:name+qualifier,chains:resolved.chains});
      }catch(error){
        if(run===featureRun)searchView.message("Fluss konnte nicht geladen werden: "+error.message);
      }finally{if(run===featureRun){featureController=null;setGeometryBusy("");}}
    }
  }
  function previewAreaObject(source,kind,nameOverride=null,preserveViewport=false,categoryId){
    const name=placeNames.localizedName(source.namedetails)||nameOverride||placeNames.title(source)||"Fläche";
    return showObjectPreview({kind:"area",featureKind:kind,
      label:name,geojson:source.geojson,preserveViewport,categoryId,
      anchorPoint:preserveViewport?areaHierarchyPoint:null});
  }
  async function findAreaAt(point){
    clearObjectPreview();
    cancelGeometrySearch();
    searchForm.cancel();searchView.hide();
    if(!state.allowGeocode){
      searchView.message("Bitte zuerst in den Einstellungen die Nominatim-Suche aktivieren.");
      return;
    }
    const run=featureRun,controller=new AbortController();featureController=controller;
    searchView.message("Gebiete für diesen Kartenpunkt werden gesucht …");
    try{
      const showHierarchy=(rows,loading=false)=>searchView.show(hierarchy.sort(rows,areaHierarchyCountry).map(row=>({
        ...row,__featureType:"areaHierarchy",categoryId:hierarchy.categoryId(row,areaHierarchyCountry)
      })),{loading});
      const result=await areaFinder.hierarchyAt(point,{
        signal:controller.signal,
        onPartial:partial=>{
          if(run!==featureRun)return;
          areaHierarchyPoint=point;areaHierarchyCountry=partial.countryCode;
          if(partial.rows.length)showHierarchy(partial.rows,true);
        }
      });
      if(run!==featureRun)return;
      areaHierarchyPoint=point;areaHierarchyCountry=result.countryCode;
      if(result.extraUnavailable)showNotice("Zusätzliche Schutz- und Sondergebiete derzeit nicht erreichbar.");
      if(!result.rows.length){
        searchView.message("Keine Gebietshierarchie für diesen Kartenpunkt gefunden.");
        return;
      }
      showHierarchy(result.rows);
    }catch(error){
      if(run===featureRun)searchView.message("Gebietssuche fehlgeschlagen: "+error.message);
    }finally{if(run===featureRun)featureController=null;}
  }
  function findPlateCode(code){
    const input=String(code||"").trim();
    cancelGeometrySearch();searchForm.cancel();searchView.hide();
    if(!input){$("searchInput").focus();return;}
    const matches=plateSearch.find(input);
    if(!matches.length){
      searchView.message("Für „"+input+"“ ist noch kein überprüfter Kennzeichencode im lokalen Katalog hinterlegt.");
      return;
    }
    searchView.show(matches.map(entry=>({...entry,__plateEntry:entry})));
  }
  function showPlateSelection(result){
    searchView.hide();
    ports.showPlatePreview(result);
  }
  async function choosePlateResult(entry){
    searchView.hide();cancelGeometrySearch();searchForm.cancel();
    if(!state.allowGeocode){
      searchView.message("Gebietsgrenzen benötigen die in Einstellungen aktivierte Nominatim-Suche.");
      return;
    }
    const run=featureRun,controller=new AbortController();
    featureController=controller;
    platePending=true;
    setGeometryBusy("Kennzeichengebiet wird gesucht …");
    try{
      const resolved=await plateSearch.resolve(entry,{signal:controller.signal});
      if(run!==featureRun)return;
      if(resolved.kind==="choices"){
        searchView.show(resolved.choices.map(choice=>({...choice,__plateChoice:choice})));
      }else showPlateSelection(resolved);
    }catch(error){
      if(run===featureRun&&error?.name!=="AbortError")
        searchView.message("Kennzeichengebiet: "+error.message);
    }finally{
      if(run===featureRun){platePending=false;featureController=null;setGeometryBusy("");}
    }
  }

    return Object.freeze({cancelGeometrySearch,findGeometry,chooseGeometryResult,
      cancelPlateSearch:()=>{if(platePending)cancelGeometrySearch();},
      previewAreaObject,findAreaAt,findPlateCode,showPlateSelection,choosePlateResult,
      getAreaHierarchyPoint:()=>areaHierarchyPoint,
      getAreaHierarchyCountry:()=>areaHierarchyCountry});
  }
  root.Pin2MapGeometrySearchController=createGeometrySearchController;
  if(typeof module!=="undefined"&&module.exports)module.exports=createGeometrySearchController;
})(typeof window!=="undefined"?window:globalThis);
