"use strict";
/* Map controls bind UI events; domain state and project persistence are ports. */
(function(root){
  const HIDE_ROUTING_PINS_KEY="pin2map-hide-routing-pins-v1";
  const MAP_BUTTONS="#app > button, #map .leaflet-control button, #routeToggleHolder > button, .guided-map-actions > button";
  const pointDistance=(x,y,r)=>Math.hypot(
    Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));
  const edgeDistance=(a,b)=>Math.hypot(
    Math.max(a.left-b.right,0,b.left-a.right),Math.max(a.top-b.bottom,0,b.top-a.bottom));
  class MapViewControls{
    constructor({getElement,document:doc,onLabelCycle=null,labelMenus={},getLabelsVisible,setLabelsVisible,
      onSave,onRenderMarkers,onUpdateLabelButton,layerView,overlayCoordinator,
      onToggleSettings,onObjectMode=null,getLayers=()=>[],
      readLocalPreference,writeLocalPreference}){
      const callbacks=[getElement,getLabelsVisible,setLabelsVisible,onSave,
        onRenderMarkers,onUpdateLabelButton,onToggleSettings,readLocalPreference,writeLocalPreference];
      if(!doc||!doc.body||!layerView||!overlayCoordinator||
        callbacks.some(fn=>typeof fn!=="function"))
        throw new TypeError("Map view control ports required");
      Object.assign(this,{getElement,doc,getLabelsVisible,setLabelsVisible,onLabelCycle,
        onSave,onRenderMarkers,onUpdateLabelButton,layerView,overlayCoordinator,labelMenus,
        onToggleSettings,onObjectMode,getLayers,
        readLocalPreference,writeLocalPreference});
      this.listeners=[];this.mapBound=false;this.settingsBound=false;
      this.objectView=["all","Alle"];
    }
    listen(id,type,handler){this.track(this.getElement(id),type,handler);}
    track(node,type,handler,capture=false){
      node.addEventListener(type,handler,capture);
      this.listeners.push({node,type,handler,capture});
    }
    shieldTarget(event){
      if(this.doc.querySelector("dialog[open]")||this.overlayCoordinator.isAnyMapMenuOpen?.())return null;
      if(!event.target.closest?.("#map"))return null;
      const {clientX:x,clientY:y}=event;
      const win=this.doc.defaultView,vp=win.visualViewport;
      const left=vp?.offsetLeft||0,top=vp?.offsetTop||0;
      if(x<left||y<top||x>=left+(vp?.width||win.innerWidth)||y>=top+(vp?.height||win.innerHeight))return null;
      const controls=[...this.doc.querySelectorAll(MAP_BUTTONS)].flatMap(node=>{
        const rect=node.getBoundingClientRect();
        const style=win.getComputedStyle(node);
        return rect.width&&rect.height&&style.visibility==="visible"&&style.display!=="none"?[{node,rect}]:[];
      });
      for(const item of controls){
        const {rect:r}=item;
        const radius=Math.min(r.width,r.height)/2;
        // Preserve map gestures across large gaps between independent control groups.
        const extension=controls.length>1?Math.min(radius/2,
          ...controls.filter(o=>o!==item).map(o=>edgeDistance(r,o.rect)/2)):0;
        // A wide search action is a capsule. A round button has a single center.
        const axisX=Math.max(r.left+radius,Math.min(x,r.right-radius));
        const axisY=Math.max(r.top+radius,Math.min(y,r.bottom-radius));
        if(Math.hypot(x-axisX,y-axisY)<radius+extension&&pointDistance(x,y,r)<=extension)return item.node;
      }
      return null;
    }
    bindPointerControls(){
      if(typeof this.doc.querySelectorAll!=="function")return;
      let press=null,blockedClick=null;
      const consume=event=>{event.preventDefault();event.stopImmediatePropagation();};
      const actual=event=>event.target.closest?.(MAP_BUTTONS);
      const menuFor=button=>button&&this.labelMenus[button.id];
      const target=event=>actual(event)||this.shieldTarget(event);
      this.track(this.doc,"pointerdown",event=>{
        if(event.isPrimary===false){
          if(press){press.moved=true;clearTimeout(press.timer);consume(event);}
          return;
        }
        if(event.button!==0)return;
        blockedClick=null;
        const direct=actual(event),button=direct||this.shieldTarget(event);
        const menu=menuFor(button);
        if(!button||direct&&!menu)return;
        if(press)return consume(event);
        press={button,id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,held:false};
        try{event.target.setPointerCapture?.(event.pointerId);}catch(_){}
        if(menu&&!button.disabled){
          const current=press;
          current.timer=setTimeout(()=>{
            if(press===current&&!current.moved){
              current.held=true;menu();
            }
          },1000);
        }
        consume(event);
      },true);
      this.track(this.doc,"pointermove",event=>{
        if(press?.id!==event.pointerId)return;
        if(Math.hypot(event.clientX-press.x,event.clientY-press.y)>8){
          press.moved=true;clearTimeout(press.timer);
        }
        consume(event);
      },true);
      const finish=event=>{
        if(press?.id!==event.pointerId)return;
        const current=press;press=null;clearTimeout(current.timer);
        consume(event);
        blockedClick={x:event.clientX,y:event.clientY,until:Date.now()+500};
        if(event.type==="pointerup"&&!current.moved&&!current.held&&!current.button.disabled&&
          current.button.getClientRects().length&&Math.hypot(event.clientX-current.x,event.clientY-current.y)<=8)
          current.button.click();
      };
      this.track(this.doc,"pointerup",finish,true);
      this.track(this.doc,"pointercancel",finish,true);
      this.track(this.doc,"mousedown",event=>{if(press)consume(event);},true);
      this.track(this.doc,"touchstart",event=>{if(press)consume(event);},{capture:true,passive:false});
      this.track(this.doc,"click",event=>{
        if(event.isTrusted&&blockedClick&&Date.now()<blockedClick.until&&
          Math.hypot(event.clientX-blockedClick.x,event.clientY-blockedClick.y)<9){
          blockedClick=null;consume(event);
        }
      },true);
      this.track(this.doc,"dblclick",event=>{if(!actual(event)&&this.shieldTarget(event))consume(event);},true);
      this.track(this.doc,"contextmenu",event=>{
        const button=target(event);
        if(!button)return;
        const menu=menuFor(button);
        if(menu&&!button.disabled&&!press&&event.button===2)menu();
        consume(event);
      },true);
    }
    readHideRoutingPins(){
      try{return this.readLocalPreference(HIDE_ROUTING_PINS_KEY)==="true";}
      catch{return false;}
    }
    updateObjectWarning(){
      const button=this.getElement("mapObjectFilter");
      if(!button||!this.onObjectMode)return;
      const [mode,label]=this.objectView;
      const filter=root.Pin2MapPinFilter;
      const kinds=mode==="all"?filter.OBJECT_KINDS:[filter.objectKind(mode)];
      const restricted=this.getLayers().some(layer=>layer.visible===true&&
        kinds.some(kind=>!filter.showsObject(layer,kind)));
      const warning="Sichtbare Ebenen blenden Objektarten dieser Ansicht aus";
      button.toggleAttribute("data-layer-filter-warning",restricted);
      button.setAttribute("aria-label","Objektanzeige wechseln: "+label+(restricted?". "+warning:""));
      button.title=label+(restricted?" · "+warning:"");
    }
    bindMapButtons(){
      if(this.mapBound)return;
      this.mapBound=true;
      this.bindPointerControls();
      if(this.onObjectMode){
        const modes=[["all","Alle","map-pinned"],["pins","Nur Pins","map-pin"],
          ["areas","Nur Landflächen","layers"],["rivers","Nur Flüsse",null],["tracks","Nur Tracks","route"]];
        let index=0;
        this.listen("mapObjectFilter","click",event=>{
          index=(index+1)%modes.length;
          const [mode,label,icon]=modes[index],button=event.currentTarget;
          button.replaceChildren(icon?root.Pin2MapIcons.svg(icon,this.doc):
            root.Pin2MapObjectTypeIcons.element("river",this.doc));
          this.objectView=[mode,label];
          button.setAttribute("aria-pressed",String(index!==0));
          this.onObjectMode(mode);
          this.updateObjectWarning();
        });
      }
      this.listen("labelsToggle","click",()=>{
        if(this.onLabelCycle){this.onLabelCycle();return;}
        this.setLabelsVisible(!this.getLabelsVisible());
        this.onSave();this.onRenderMarkers();this.onUpdateLabelButton();
      });
      this.listen("layersButton","click",()=>{
        if(!this.getElement("layersPanel").classList.contains("hidden")){
          this.layerView.close();return;
        }
        this.overlayCoordinator.closeAll();this.layerView.show();
      });
      this.listen("settingsButton","click",()=>this.onToggleSettings());
    }
    bindSettingsAndLayerActions(){
      if(this.settingsBound)return;
      this.settingsBound=true;
      const hidePins=this.getElement("settingsHideRoutingPins");
      if(hidePins){
        hidePins.checked=this.readHideRoutingPins();
        this.listen("settingsHideRoutingPins","change",()=>{
          try{this.writeLocalPreference(HIDE_ROUTING_PINS_KEY,String(hidePins.checked));}
          catch{hidePins.checked=this.readHideRoutingPins();return;}
          this.onRenderMarkers();
        });
      }
      this.listen("addLayer","click",()=>this.layerView.footerAction());
      this.listen("layersClose","click",()=>this.layerView.close());
      this.listen("layersCloseBottom","click",()=>this.layerView.footerCancel());
      this.listen("layersUnite","click",()=>this.layerView.beginMerge());
    }
    dispose(){
      for(const {node,type,handler,capture} of this.listeners)node.removeEventListener(type,handler,typeof capture==="object"?capture.capture:capture);
      this.listeners=[];this.mapBound=false;this.settingsBound=false;
    }
  }
  root.Pin2MapMapViewControls=MapViewControls;
  if(typeof module!=="undefined"&&module.exports)module.exports=MapViewControls;
})(typeof window!=="undefined"?window:globalThis);
