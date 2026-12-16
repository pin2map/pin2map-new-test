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
      for(const row of rows){
        if(!domain.isWatercourse(row)){combined.set(Symbol(),row);continue;}
        if(row.osm_type==="way"&&additional?.coveredWays.has(String(row.osm_id)))continue;
        combined.set(riverKey(row),{...row,riverIdentity:true});
      }
      for(const match of additional?.candidates||[]){
        const key=match.osmType+":"+match.id;
        const previous=combined.get(key);
        combined.set(key,{...previous,osm_type:match.osmType,osm_id:match.id,
          name:domain.title(previous)||domain.localizedName(match.tags),
          lat:previous?.lat??match.lat,lon:previous?.lon??match.lon,
          type:match.tags.waterway||"river",category:"waterway",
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
    async function search(query,{onPartial=()=>{},...options}){
      cancel();
      const current=new AbortController();
      pending=current;
      const coordinate=domain.parseCoordinates(query);
      if(coordinate){
        return {kind:"results",results:[{lat:coordinate.lat,lon:coordinate.lng,name:query}]};
      }
      const postal=domain.postalQuery(query);
      const plates=lookupPlate(query).map(entry=>({...entry,__plateEntry:entry}));
      if(/^\d+$/.test(query)&&!postal)
        return {kind:"results",results:plates};
      if(plates.length)onPartial(plates);
      const result=await places.search(query,{...options,postal,sessionOnly:Boolean(postal||plates.length)});
      if(current.signal.aborted||result.kind==="stale")return {kind:"stale"};
      const found=result.kind==="results"?result.results:[];
      const shouldSupplement=findWatercourses&&options.allowed&&!postal&&!plates.length&&
        /^[\p{L}][\p{L}\p{M}'’ .-]{2,48}$/u.test(query)&&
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
      if(result.kind!=="results")return plates.length?{kind:"results",results:plates}:result;
      const rows=postal?domain.postalResults(found,postal,getCenter(),getCountry()):found;
      return {...result,results:[...rows,...plates]};
    }
    return Object.freeze({search,cancel});
  }
  root.Pin2MapGeographicSearch=createGeographicSearch;
  if(typeof module!=="undefined"&&module.exports)module.exports=createGeographicSearch;
})(typeof window!=="undefined"?window:globalThis);
