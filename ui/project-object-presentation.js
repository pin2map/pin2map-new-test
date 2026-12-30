"use strict";
/* UI-owned presentation selection for persisted objects and transient pin
 * information. Map engine, search state, project state and rendering are ports.
 * No project mutations, storage calls or map-engine dependencies. */
(function(root){
  const filter=root.Pin2MapPinFilter||(typeof require==="function"?require("../domain/pin-filter.js"):null);
  class ProjectObjectPresentation{
    constructor({getProject,getSearchView,getPinFilter,getSelectedPinId,
      getTemporaryInfoPin,getFlashIds,mapPort,getMarkerView,pinInfoService,
      getPinInfoMarkup,onAreaLabel,onRiverLine,getAreaOverlapHandler,getNoteMapView=()=>null,getMapObjectMode=()=>"all",getRevealedIds=()=>new Set(),getRoutingPinIds=()=>null}){
      const callbacks=[getProject,getSearchView,getPinFilter,getSelectedPinId,
        getTemporaryInfoPin,getFlashIds,getMarkerView,getPinInfoMarkup,
        onAreaLabel,onRiverLine,getAreaOverlapHandler];
      if(callbacks.some(fn=>typeof fn!=="function")||
        !mapPort||!pinInfoService||typeof pinInfoService.setVisiblePins!=="function")
        throw new TypeError("Project object presentation ports required");
      Object.assign(this,{getProject,getSearchView,getPinFilter,getSelectedPinId,
        getTemporaryInfoPin,getFlashIds,mapPort,getMarkerView,pinInfoService,
        getPinInfoMarkup,onAreaLabel,onRiverLine,getAreaOverlapHandler,getNoteMapView,getMapObjectMode,getRevealedIds,getRoutingPinIds});
      this.routingCandidates=[];
    }
    renderGeometry(){
      if(typeof this.mapPort.renderProjectGeometry!=="function")return;
      const project=this.getProject(),view=this.getSearchView(),mode=this.getMapObjectMode();
      const visit=view?.guided&&view.onlyHits?null:this.getNoteMapView();
      const layers=new Map(project.layers.map(layer=>[layer.id,layer]));
      const revealed=this.getRevealedIds();
      const isMatch=(type,id,layerId)=>{
        const layer=layers.get(layerId);
        if(view?.guided&&view.ids.has((type==="tracks"?"rivers":type)+":"+id))return true;
        if(view?.guided&&view.onlyHits)return false;
        if(layer&&revealed.has(type+":"+id))return true;
        if(mode!=="all"&&(mode!==type||!layer?.visible))return false;
        if(!filter.showsObject(layer,filter.objectKind(type)))return false;
        return view?.onlyHits?view.ids.has((type==="tracks"?"rivers":type)+":"+id):
          layer?.visible||!!view?.ids.has((type==="tracks"?"rivers":type)+":"+id);
      };
      const layerColors=Object.fromEntries(project.layers.map(l=>[l.id,l.color]));
      this.mapPort.renderProjectGeometry({
        areas:(project.areas||[]).filter(a=>
          visit?.type==="area"&&a.id===visit.id ||
          visit?.type!=="pin"&&!visit?.hiddenAreas?.has(a.id)&&isMatch(a.kind==="lake"?"lakes":"areas",a.id,a.layerId)),
        rivers:(project.rivers||[]).filter(r=>visit?.type==="river"&&r.id===visit.id||isMatch(r.kind==="track"?"tracks":"rivers",r.id,r.layerId)),
        layerColors,labelTypes:project.labelsVisible===false?{}:project.labelTypes,highlightIds:view?.onlyHits?null:view?.ids,
        flashIds:this.getFlashIds(),
        onAreaLabel:(area,point)=>{
          const hitType=area.kind==="lake"?"lakes":"areas";
          if(!this.getSearchView()?.ids.has(hitType+":"+area.id)&&
            this.getAreaOverlapHandler()?.("area",area.id))return;
          this.onAreaLabel(area,point);
        },
        onRiverLine:(river,point)=>this.onRiverLine(river,point)
      });
    }
    renderMarkers(){
      const markerView=this.getMarkerView();
      if(!markerView)return;
      const project=this.getProject(),view=this.getSearchView(),mode=this.getMapObjectMode();
      const regular=mode==="all"||mode==="pins"?this.getPinFilter(project):[];
      const onlyHits=!!view?.onlyHits;
      const visible=onlyHits?[]:[...regular],seen=new Set(visible.map(p=>p.id));
      if(view){
        const layers=new Map(project.layers.map(layer=>[layer.id,layer]));
        // Canonical search IDs win; no older duplicate or unmatched hidden pin.
        for(const match of view.matches){
          const layer=layers.get(match.object.layerId);
          if(match.type!=="pins"||seen.has(match.id)||!view.guided&&
            (!filter.showsObject(layer,"pins")||mode!=="all"&&(mode!=="pins"||!layer?.visible)))continue;
          visible.push(match.object);seen.add(match.id);
        }
      }
      const revealed=this.getRevealedIds();
      if(revealed.size&&!(view?.guided&&onlyHits)){
        const layers=new Set(project.layers.map(layer=>layer.id));
        for(const pin of project.pins){
          if(!seen.has(pin.id)&&layers.has(pin.layerId)&&revealed.has("pins:"+pin.id)){
            visible.push(pin);
            seen.add(pin.id);
          }
        }
      }
      const visit=view?.guided&&onlyHits?null:this.getNoteMapView();
      let displayed=visible;
      if(visit?.type==="pin"){
        displayed=visible.filter(pin=>!visit.hiddenPins.has(pin.id));
        const pin=project.pins.find(pin=>pin.id===visit.id);
        if(pin&&!seen.has(pin.id))displayed.push(pin);
      }
      this.routingCandidates=displayed;
      const routingIds=this.getRoutingPinIds();
      if(routingIds&&!(view?.guided&&onlyHits)){
        const routePins=project.pins.filter(pin=>routingIds.has(pin.id));
        displayed=view?.guided?routePins.concat(displayed.filter(pin=>
          !routingIds.has(pin.id)&&view.ids.has("pins:"+pin.id))):routePins;
      }
      const temporary=this.getTemporaryInfoPin();
      this.pinInfoService.setVisiblePins(temporary?[...displayed,temporary.point]:displayed);
      markerView.render({
        pins:displayed,layers:project.layers,
        selectedPinId:this.getSelectedPinId(),labelsVisible:project.labelsVisible!==false&&project.labelTypes?.pins!==false,
        flashIds:new Set([...this.getFlashIds()].filter(id=>id.startsWith("pins:")).map(id=>id.slice(5))),
        highlightIds:visit?.type==="pin"?new Set([visit.id]):onlyHits?null:
          new Set([...(view?.ids||[])].filter(id=>id.startsWith("pins:")).map(id=>id.slice(5)))
      });
      this.renderTemporaryPinInfo();
    }
    renderTemporaryPinInfo(){
      const temporary=this.getTemporaryInfoPin();
      if(!temporary)return;
      const info=this.pinInfoService.label(temporary.point);
      this.mapPort.setTemporaryPinInfo?.(info?this.getPinInfoMarkup(info):"");
    }
  }
  root.Pin2MapProjectObjectPresentation=ProjectObjectPresentation;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectObjectPresentation;
})(typeof window!=="undefined"?window:globalThis);
