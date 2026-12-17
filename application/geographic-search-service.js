"use strict";
/* Combine explicit place, postcode and catalogue searches without new provider calls
 * for catalogue recognition. All presentation and project mutations are ports. */
(function(root){
  const domain=root.Pin2MapPlaceSearch||
    (typeof module!=="undefined"?require("../domain/place-search.js"):null);
  function createGeographicSearch({places,lookupPlate,getCenter,getCountry=()=>""}){
    let pending=null;
    function cancel(){
      pending?.abort();
      pending=null;
      places.cancel();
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
    async function search(input,{intent,...options}){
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
      if(result.kind!=="results")return result;
      const found=result.results.filter(row=>!domain.isWatercourse(row));
      const rows=postal?domain.postalResults(found,postal,getCenter(),getCountry()):found;
      return {...result,results:rows};
    }
    return Object.freeze({search,cancel,classify});
  }
  root.Pin2MapGeographicSearch=createGeographicSearch;
  if(typeof module!=="undefined"&&module.exports)module.exports=createGeographicSearch;
})(typeof window!=="undefined"?window:globalThis);
