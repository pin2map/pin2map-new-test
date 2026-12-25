"use strict";
/* One semantic layout owner for Gebiet, See and Fluss name labels.
 * The left color strip denotes the assigned LAYER, never an optional
 * individual geometry paint override. Note/URL circles are independent. */
(function(root){
 function create(type,object,layerColor,doc,{symbolOnly=false}={}){
  if(type==="river"&&object?.kind==="track")type="track";
  if(!["area","lake","river","track"].includes(type))throw new RangeError("Unknown feature label type");
  const icons=root.Pin2MapObjectTypeIcons,status=root.Pin2MapObjectStatus;
  if(!icons||!status)throw new TypeError("Object label dependencies missing");
  const label=doc.createElement("span");
  label.className=symbolOnly?"p2m-area-pin":(type==="river"||type==="track")?"p2m-river-name-label":"p2m-area-name-label";
  const color=/^#[0-9a-f]{6}$/i.test(layerColor||"")?layerColor:"#a4b0bd";
  label.style.setProperty("--p2m-feature-layer-color",color);
  const path=(type==="river"||type==="track")?null:root.Pin2MapAreaHierarchy?.iconPath(object?.categoryId,"other-area");
  const symbol=type==="track"?root.Pin2MapIcons.svg("route",doc):path?doc.createElement("img"):icons.element(type,doc);
  if(path){symbol.src=path;symbol.alt="";}
  symbol.classList.add("p2m-feature-label-type");
  if(symbolOnly){
   label.append(status.halves(object,doc));
   return label;
  }
  const title=doc.createElement("span");
  title.className="p2m-feature-label-name";
  title.textContent=String(object?.name||"");
  label.append(symbol,title);
  const marker=doc.createElement("span");
  marker.className="p2m-feature-marker";
  const handleColor=/^#[0-9a-f]{6}$/i.test(object?.color||"")?object.color:layerColor;
  marker.append(create(type,object,handleColor,doc,{symbolOnly:true}),label);
  return marker;
 }
 const api=Object.freeze({create});
 root.Pin2MapFeatureLabel=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
