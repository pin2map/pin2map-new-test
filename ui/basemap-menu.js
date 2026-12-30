"use strict";
/* Presentation-only basemap menu; no Leaflet, persistence or project ownership. */
(function(root){
  const basemaps=root.Pin2MapBasemaps||(typeof require==="function"?require("../domain/basemaps.js"):null);
  class BasemapMenu {
    constructor({getElement,document:doc,onSelect,onReliefChange=()=>{},onSatelliteAdjust=()=>{},onSatelliteReset=()=>{},onRoadsChange=()=>{},onOpening=()=>{}}){
      if(typeof getElement!=="function"||!doc||typeof doc.querySelectorAll!=="function")
        throw new TypeError("Basemap menu requires DOM access");
      if(typeof onSelect!=="function"||typeof onOpening!=="function")
        throw new TypeError("Basemap callbacks required");
      this.getElement=getElement;
      this.document=doc;
      this.onSelect=onSelect;
      this.onReliefChange=onReliefChange;
      this.onSatelliteAdjust=onSatelliteAdjust;
      this.onSatelliteReset=onSatelliteReset;
      this.onRoadsChange=onRoadsChange;
      this.onOpening=onOpening;
      this.listeners=[];
    }
    get button(){return this.getElement("basemapButton");}
    get menu(){return this.getElement("basemapMenu");}
    options(){return this.document.querySelectorAll("#basemapMenu [data-basemap]");}
    render(selected,esriRelief=false,{brightness=120,roads=false}={}){
      const relief=this.getElement("esriReliefToggle");
      if(relief){
        relief.checked=!!esriRelief;relief.disabled=selected==="satellite";

      }
      const roadsInput=this.getElement("satelliteRoads");
      if(roadsInput){roadsInput.checked=!!roads;roadsInput.disabled=selected!=="satellite";}
      const inspect=this.getElement("satelliteInspect");
      if(inspect)inspect.disabled=selected!=="satellite";
      const satelliteSelected=selected==="satellite";
      const controls=this.getElement("satelliteBrightness")?.closest?.(".basemap-satellite-controls");
      controls?.classList.toggle("hidden",!satelliteSelected);
      this.getElement("basemapReliefControls")?.classList.toggle("hidden",satelliteSelected);
      const reset=this.getElement("satelliteReset");
      if(reset)reset.disabled=!satelliteSelected||Number(brightness)===120&&!roads;
      const input=this.getElement("satelliteBrightness");
      if(input){input.value=String(brightness);input.disabled=!satelliteSelected;}
      const output=this.getElement("satelliteBrightnessValue");
      if(output)output.textContent=brightness+" %";
      this.options().forEach(button=>{
        const active=button.dataset.basemap===selected;
        button.setAttribute("aria-pressed",String(active));
        button.classList.toggle("is-selected",active);
      });
    }
    isOpen(){return !this.menu.classList.contains("hidden");}
    close(){
      this.menu.classList.add("hidden");
      this.button.setAttribute("aria-expanded","false");
    }
    open(){
      if(this.isOpen())return;
      this.onOpening();
      this.menu.classList.remove("hidden");
      this.button.setAttribute("aria-expanded","true");
      const selected=this.menu.querySelector?.('[aria-pressed="true"]');
      if(selected?.offsetTop+selected?.offsetHeight>this.menu.scrollTop+this.menu.clientHeight)
        this.menu.scrollTop=selected.offsetTop+selected.offsetHeight-this.menu.clientHeight;
    }
    toggle(){if(this.isOpen())this.close();else this.open();}
    listen(target,type,handler){
      target.addEventListener(type,handler);
      this.listeners.push({target,type,handler});
    }
    bind(){
      if(this.listeners.length)return;
      this.listen(this.button,"click",()=>this.toggle());
      this.options().forEach(button=>this.listen(button,"click",()=>{
        const value=button.dataset.basemap;
        if(!basemaps.ids.includes(value))return;
        this.onSelect(value);
        this.close();
        this.button.focus();
      }));
      const relief=this.getElement("esriReliefToggle");
      if(relief)this.listen(relief,"change",()=>{if(!relief.disabled)this.onReliefChange(!!relief.checked);});
      const roads=this.getElement("satelliteRoads");
      if(roads)this.listen(roads,"change",()=>{if(!roads.disabled)this.onRoadsChange(!!roads.checked);});
      const reset=this.getElement("satelliteReset");
      if(reset)this.listen(reset,"click",()=>{
        if(reset.disabled)return;
        this.onSatelliteReset();
        this.render("satellite",!!relief?.checked,{brightness:120});
      });
      const brightnessInput=this.getElement("satelliteBrightness");
      if(brightnessInput){
        const emit=commit=>{
          const value=Number(brightnessInput.value);
          if(!Number.isFinite(value))return;
          const output=this.getElement("satelliteBrightnessValue");
          if(output)output.textContent=value+" %";
          this.onSatelliteAdjust("brightness",value,commit);
          const reset=this.getElement("satelliteReset");
          if(reset)reset.disabled=value===120&&!roads?.checked;
        };
        this.listen(brightnessInput,"input",()=>emit(false));
        this.listen(brightnessInput,"change",()=>emit(true));
      }
      this.listen(this.document,"keydown",event=>{
        if(event.key==="Escape"&&this.isOpen()){
          this.close();
          this.button.focus();
        }
      });
      this.listen(this.document,"pointerdown",event=>{
        if(this.isOpen()&&!event.target.closest("#basemapMenu, #basemapButton"))
          this.close();
      });
    }
    dispose(){
      this.listeners.forEach(({target,type,handler})=>target.removeEventListener(type,handler));
      this.listeners=[];
    }
  }
  root.Pin2MapBasemapMenu=BasemapMenu;
  if(typeof module!=="undefined"&&module.exports)module.exports=BasemapMenu;
})(typeof window!=="undefined"?window:globalThis);
