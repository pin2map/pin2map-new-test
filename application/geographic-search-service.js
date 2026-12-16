"use strict";
/* Combine explicit place, postcode and catalogue searches without new provider calls
 * for catalogue recognition. All presentation and project mutations are ports. */
(function(root){
  const domain=root.Pin2MapPlaceSearch||
    (typeof module!=="undefined"?require("../domain/place-search.js"):null);
  function createGeographicSearch({places,lookupPlate,getCenter,getCountry=()=>""}){
    async function search(query,{onPartial=()=>{},...options}){
      const coordinate=domain.parseCoordinates(query);
      if(coordinate){
        places.cancel();
        return {kind:"results",results:[{lat:coordinate.lat,lon:coordinate.lng,name:query}]};
      }
      const postal=domain.postalQuery(query);
      const plates=lookupPlate(query).map(entry=>({...entry,__plateEntry:entry}));
      if(/^\d+$/.test(query)&&!postal)
        return {kind:"results",results:plates};
      if(plates.length)onPartial(plates);
      const result=await places.search(query,{...options,postal});
      if(result.kind==="stale")return result;
      if(result.kind!=="results")return plates.length?{kind:"results",results:plates}:result;
      const found=postal?domain.postalResults(result.results,postal,getCenter(),getCountry()):result.results;
      return {...result,results:[...found,...plates]};
    }
    return Object.freeze({search});
  }
  root.Pin2MapGeographicSearch=createGeographicSearch;
  if(typeof module!=="undefined"&&module.exports)module.exports=createGeographicSearch;
})(typeof window!=="undefined"?window:globalThis);
