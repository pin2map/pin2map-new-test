"use strict";
/* Small position-anchored action chooser for a single background map click.
 * Consumes a normalized WGS84 point. It never creates pins or queries OSM.
 */
(function(root){
  class MapActionChooser{
    constructor({document:doc,getElement,icons,onPin,onArea,getPrivateColor=()=>null,onGuide=null,onQuickRoute=null,isPreciseGuide=()=>false}){
      this.doc=doc;this.el=getElement;this.icons=icons;
      this.onPin=onPin;this.onArea=onArea;this.onGuide=onGuide;this.onQuickRoute=onQuickRoute;
      this.objectIcons=root.Pin2MapObjectTypeIcons||
       (typeof require==="function"?require("./object-type-icons.js"):null);
      this.box=this.el("mapActionChooser");
      this.point=null;this.isPreciseGuide=isPreciseGuide;this.getPrivateColor=getPrivateColor;
    }
    bind(){
      if(this.bound)return;
      const b=this.box;
      b.replaceChildren();
      const actions=[];
      if(this.onQuickRoute)actions.push(["route-arrow-right","Sofortrouting",()=>this.onQuickRoute(this.point)]);
      if(this.onGuide)actions.push(["flag-triangle-right","Richtungsflagge setzen",()=>this.onGuide(this.point)]);
      actions.push(["area","Gebiet suchen",()=>this.onArea(this.point)],
        ["map-pin-plus-inside","Pin setzen",()=>this.onPin(this.point)]);
      for(const [icon,label,action] of actions){
        const button=this.doc.createElement("button");
        if(icon==="flag-triangle-right"){
          this.guideButton=button;button.className="route-guide-option";
        }
        if(icon==="area")button.className="private-area-option";
        if(icon==="map-pin-plus-inside")button.className="private-pin-option";
        button.type="button";button.title=label;button.setAttribute("aria-label",label);
        // Icon-only, but retain accessible text via title and aria-label.
        button.append(this.objectIcons.descriptor(icon)?
         this.objectIcons.element(icon,this.doc,this.icons):this.icons.svg(icon,this.doc));
        button.addEventListener("click",e=>{e.stopPropagation();this.close();action();});
        b.append(button);
      }
      this.doc.addEventListener("keydown",e=>{
        if(e.key==="Escape"&&!b.classList.contains("hidden")){e.preventDefault();this.close();}
      });
      this.doc.addEventListener("pointerdown",e=>{
        if(!b.classList.contains("hidden")&&!b.contains(e.target))this.close();
      });
      this.bound=true;
    }
    updateGuide(){
      if(!this.guideButton)return;
      const precise=this.isPreciseGuide();
      this.guideButton.classList.toggle("precise-route-guide",precise);
      this.guideButton.title=precise?"Richtungsflagge setzen · verpflichtender Hilfspunkt":
        "Richtungsflagge setzen · weiche Empfehlung";
    }
    open(point,screen){
      this.updateGuide();
      this.point=point;
      this.box.style.setProperty("--p2m-private-action-color",this.getPrivateColor()||"");
      this.box.classList.remove("hidden");
      // Place beside the actual click, then clamp to the visible viewport.
      const width=this.box.offsetWidth,height=this.box.offsetHeight;
      const win=this.doc.defaultView;
      this.box.style.left=Math.max(8,Math.min(screen.x+12,win.innerWidth-width-8))+"px";
      this.box.style.top=Math.max(8,Math.min(screen.y-6,win.innerHeight-height-8))+"px";
    }
    close(){this.box.classList.add("hidden");}
  }
  root.Pin2MapMapActionChooser=MapActionChooser;
  if(typeof module!=="undefined"&&module.exports)module.exports=MapActionChooser;
})(typeof window!=="undefined"?window:globalThis);
