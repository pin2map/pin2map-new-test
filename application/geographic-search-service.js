"use strict";
/* Combine explicit place, postcode and catalogue searches without new provider calls
 * for catalogue recognition. All presentation and project mutations are ports. */
(function(root){
  const domain=root.Pin2MapPlaceSearch||
    (typeof module!=="undefined"?require("../domain/place-search.js"):null);
  function createGeographicSearch({places,lookupPlate,getCenter,getCountry=()=>"",findWatercourses}){
    const riverCache=new Map();
    let pending=null;
    function cancel(){
      pending?.abort();
      pending=null;
      places.cancel();
    }
    const riverKey=item=>item.osm_type+":"+item.osm_id;
    function mergeRivers(rows,additional){
      const combined=new Map();
      const confirmedWays=new Set((additional?.candidates||[])
        .filter(candidate=>candidate.osmType==="way").map(candidate=>String(candidate.id)));
      for(const row of rows){
        if(!domain.isWatercourse(row)){combined.set(Symbol(),row);continue;}
        if(row.osm_type==="way"&&additional?.coveredWays.has(String(row.osm_id)))continue;
        combined.set(riverKey(row),{...row,riverIdentity:row.osm_type==="relation"||confirmedWays.has(String(row.osm_id)),
          riverGroup:row.osm_type==="way"&&!confirmedWays.has(String(row.osm_id))});
      }
      for(const match of additional?.candidates||[]){
        const key=match.osmType+":"+match.id;
        const previous=combined.get(key);
        combined.set(key,{...previous,osm_type:match.osmType,osm_id:match.id,
          name:domain.title(previous)||domain.localizedName(match.tags),
          lat:previous?.lat??match.lat,lon:previous?.lon??match.lon,
          type:match.tags.waterway||"river",category:"waterway",address:previous?.address||match.address,
          length:match.length,riverIdentity:true,riverCandidate:match});
      }
      return [...combined.values()];
    }
    async function supplement(query,results,signal){
      const knownWays=results.filter(row=>row.osm_type==="way"&&domain.isWatercourse(row)).map(row=>row.osm_id);
      const key=domain.cacheKey(query)+"|"+knownWays.sort().join(",");
      const cached=riverCache.get(key);
      if(cached&&Date.now()-cached.time<20*60000)return cached.value;
      const value=await findWatercourses(query,{knownWays,signal});
      if(!signal.aborted){
        riverCache.delete(key);
        riverCache.set(key,{time:Date.now(),value});
        if(riverCache.size>24)riverCache.delete(riverCache.keys().next().value);
      }
      return value;
    }
    function classify(input){
      const query=String(input??"").trim();
      const coordinate=domain.parseCoordinates(query);
      if(coordinate)return {query,coordinate,postal:null,plates:[],label:"Koordinate"};
      const postal=domain.postalQuery(query);
      const plates=lookupPlate(query).map(entry=>({...entry,__plateEntry:entry}));
      const numeric=/^\d+$/.test(query);
      const label=postal?(plates.length?"Postleitzahl oder Kennzeichen":"Postleitzahl"):
        plates.length?(numeric?"Kennzeichen":"Kennzeichen oder geografischer Name"):
        numeric?"Keine erkannte Postleitzahl oder Kennzeichen":query?"Geografischer Name oder Adresse":"";
      return {query,coordinate,postal,plates,numeric,label};
    }
    async function search(input,{onPartial=()=>{},intent,...options}){
      cancel();
      const current=new AbortController();
      pending=current;
      const {query,coordinate,postal:recognizedPostal,plates,numeric}=classify(input);
      const postal=intent==="geographic"?null:recognizedPostal;
      if(coordinate)return {kind:"results",results:[{lat:coordinate.lat,lon:coordinate.lng,name:query}]};
      if(plates.length&&!intent)return {kind:"results",results:plates,
        alternatives:recognizedPostal?["geographic","postal"]:["geographic"]};
      if(numeric&&!postal&&!intent)return {kind:"results",results:[]};
      const result=await places.search(query,{...options,postal,sessionOnly:Boolean(postal||plates.length)});
      if(current.signal.aborted||result.kind==="stale")return {kind:"stale"};
      const found=result.kind==="results"?result.results:[];
      const shouldSupplement=findWatercourses&&options.allowed&&!postal&&
        /^[\p{L}][\p{L}\p{M}'’ ,.-]{2,48}$/u.test(query)&&
        !/(?:^rue |straße$|strasse$|\b(?:street|avenue|road|rue|str\.)$)/iu.test(query);
      if(shouldSupplement){
        const initial=mergeRivers(found.filter(row=>row.osm_type!=="way"||!domain.isWatercourse(row)));
        if(initial.length)onPartial(initial);
        try{
          const metadata=await supplement(query,found,current.signal);
          if(current.signal.aborted)return {kind:"stale"};
          const candidates=mergeRivers(found,metadata);
          if(candidates.length)return {kind:"results",results:candidates};
        }catch(error){
          if(current.signal.aborted)return {kind:"stale"};
        }
        if(found.length)return {kind:"results",results:mergeRivers(found)};
      }
      if(result.kind!=="results")return result;
      const rows=postal?domain.postalResults(found,postal,getCenter(),getCountry()):mergeRivers(found);
      return {...result,results:rows};
    }
    return Object.freeze({search,cancel,classify});
  }
  root.Pin2MapGeographicSearch=createGeographicSearch;
  if(typeof module!=="undefined"&&module.exports)module.exports=createGeographicSearch;
})(typeof window!=="undefined"?window:globalThis);
