"use strict";
/*
 * Pin editor presentation only. No pin mutations, geometry calculations,
 * Leaflet primitives or database calls.
 */
(function(root){
 class PinEditorView{
  constructor({getElement,document:doc,scheduleFrame}){
   if(typeof getElement!=="function"||!doc||typeof scheduleFrame!=="function")
     throw new TypeError("Pin editor dependencies required");
   this.element=getElement;this.document=doc;this.scheduleFrame=scheduleFrame;
   const surface=this.element("pinPanel");
   let touch=null;
   surface.addEventListener?.("touchstart",event=>{
    const button=event.target.closest?.("button:not(:disabled)");
    const point=event.touches[0];
    touch=button&&event.touches.length===1?{button,id:point.identifier,x:point.clientX,y:point.clientY}:null;
   },{passive:true});
   surface.addEventListener?.("touchcancel",()=>{touch=null;});
   surface.addEventListener?.("touchend",event=>{
    const start=touch;
    touch=null;
    if(!start||event.touches.length||!event.cancelable||start.button.disabled||!surface.contains(start.button))return;
    const point=Array.from(event.changedTouches).find(item=>item.identifier===start.id);
    if(!point||Math.hypot(point.clientX-start.x,point.clientY-start.y)>10||
      !start.button.contains(doc.elementFromPoint(point.clientX,point.clientY)))return;
    // Use the real touch release before mobile focus/hover can swallow the click.
    event.preventDefault();
    start.button.click();
   },{passive:false});
   const core=root.Pin2MapObjectDialogCore;
   if(core){
    core.configureSurface(this.element("pinPanel"),
      this.element("pinPanel").querySelector?.(".pin-editor-head"),
      this.element("pinPanel").querySelector?.(".pin-detail-region"),
      this.element("pinPanel").querySelector?.(".pin-actions"));
    core.configureOk(this.element("closePin"));
    const panel=this.element("pinPanel");
    core.configureName({
     legend:panel.querySelector?.(".pin-name-field legend"),
     input:this.element("pinName"),type:"pin"
    });
    core.configureNotes({
     legend:this.element("pinDetailTitle"),
     input:this.element("pinNotes"),type:"pin"
    });
    core.arrangeFooter(panel.querySelector?.(".pin-actions"),{
     remove:this.element("deletePin"),layer:this.element("pinLayerPicker"),
     wiki:this.element("pinWikipedia"),
     routing:this.element("pinRoutingToolsButton"),meteo:this.element("pinWeather"),ok:this.element("closePin")
    });
    core.mountDeleteSymbol(this.element("deletePin"),"pin",doc,root.Pin2MapIcons);
   }
  }
  render({pin,moving=false,layerVisible=true,onLayout}){
   const panel=this.element("pinPanel");
   const shown=!!pin&&!moving;
   panel.classList.toggle("hidden",!shown);
   this.document.body.classList.toggle("pin-open",shown);
   this.element("pinDialogTip").classList.toggle("hidden",!shown);
   if(!pin)return;
   const name=this.element("pinName");
   const core=root.Pin2MapObjectDialogCore;
   if(core&&this.categoryId!==pin.categoryId){
    this.categoryId=pin.categoryId;
    core.configureName({legend:panel.querySelector?.(".pin-name-field legend"),input:name,
     type:"pin",categoryId:pin.categoryId});
    core.mountDeleteSymbol(this.element("deletePin"),"pin",this.document,root.Pin2MapIcons,pin.categoryId);
   }
   if(this.document.activeElement!==name)name.value=pin.name||"";
   this.element("pinLayer").value=pin.layerId;
   this.element("pinCoords").textContent="Koordinaten: "+pin.lat.toFixed(6)+", "+pin.lng.toFixed(6);
   this.element("pinHiddenInfo").classList.toggle("hidden",Boolean(layerVisible));
   // Preserve the SVG child: assigning textContent would remove the icon.
   const moveButton=this.element("movePin");
   const moveLabel=moving?"Verschieben abbrechen":"Pin verschieben";
   moveButton.title=moveLabel;
   moveButton.setAttribute("aria-label",moveLabel);
   this.scheduleFrame(onLayout);
  }
 }
 root.Pin2MapPinEditorView=PinEditorView;
 if(typeof module!=="undefined"&&module.exports)module.exports=PinEditorView;
})(typeof window!=="undefined"?window:globalThis);
