"use strict";

const geometryModule=new URL("../domain/area-geometry.js",self.location.href);
geometryModule.search=self.location.search;
importScripts(geometryModule.href);

self.onmessage=({data})=>{
  self.postMessage([...self.Pin2MapAreaGeometry.overlappingAreaIds(data)]);
};
