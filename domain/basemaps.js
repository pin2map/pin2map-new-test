"use strict";

(function(root){
  const vectorIds=Object.freeze(["openfreemap-liberty","openfreemap-bright","openfreemap-positron"]);
  const ids=Object.freeze(["street","osm-de","international","topo",...vectorIds,"satellite"]);
  function normalize(value,fallback="street"){
    if(value==="humanitarian")return "street";
    if(ids.includes(value))return value;
    return ids.includes(fallback)?fallback:"street";
  }
  function normalizeFavorites(favorites){
    if(!Array.isArray(favorites))return favorites;
    return favorites.map(favorite=>favorite?.basemap==="humanitarian"?{...favorite,basemap:"street"}:favorite);
  }
  const api=Object.freeze({ids,vectorIds,normalize,normalizeFavorites});
  root.Pin2MapBasemaps=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
