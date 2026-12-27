"use strict";
/* Settings-only UI. Project palette is sync-ready; this view owns no persistence. */
(function(root){
 class ColorSettingsView{
  constructor({document:doc,getElement,palette,getProject,onChange}){
   if(!doc||!palette||typeof getProject!=="function"||typeof onChange!=="function")
    throw new TypeError("Color settings ports required");
   this.doc=doc;this.el=getElement;this.palette=palette;
   this.getProject=getProject;this.onChange=onChange;
  }
  bind(){
   this.el("resetStandardColors").addEventListener("click",()=>{
    this.palette.resetStandard(this.getProject());
    this.render();
    this.onChange();
   });
   this.render();
  }
  render(){
   const colors=this.palette.colors(this.getProject());
   this.draw("standardColorGrid",colors.standard.map((value,index)=>
    ({kind:"standard",key:index,value,label:"Standardfarbe "+(index+1)})));
   this.draw("signalColorGrid",Object.entries(colors.signals).map(([key,value])=>
    ({kind:"signals",key,value,label:{red:"Rot",yellow:"Gelb",green:"Grün"}[key]})));
  }
  draw(id,entries){
   const target=this.el(id);if(!target)return;
   target.replaceChildren();
   for(const entry of entries){
    const swatch=this.doc.createElement("button");
    swatch.type="button";swatch.className="settings-color-swatch";
    swatch.style.backgroundColor=entry.value;
    swatch.setAttribute("aria-label",entry.label+" auswählen");
    swatch.addEventListener("click",()=>this.edit(entry));
    target.append(swatch);
   }
  }
  edit(entry){
   const doc=this.doc,dialog=this.el("settingsColorEditor");
   const make=(tag,label)=>{const node=doc.createElement(tag);if(label)node.textContent=label;return node;};
   const title=make("h2",entry.label);title.tabIndex=-1;title.setAttribute("autofocus","");
   title.id="settingsColorEditorTitle";
   const square=make("div");square.className="settings-color-plane";
   const cursor=make("span");square.append(cursor);
   const hue=make("input");hue.type="range";hue.min=0;hue.max=359;
   hue.setAttribute("aria-label","Farbton");
   const hex=make("input");hex.maxLength=7;hex.className="settings-field";
   const hexLabel=make("label","HEX-Wert");hexLabel.append(hex);
   const before=make("span","Bisher"),after=make("span","Neu"),colors=make("div");
   colors.className="settings-color-preview";
   before.style.setProperty("--swatch",entry.value);
   colors.append(before,after,hexLabel);
   const actions=make("footer");
   const cancel=make("button"),confirm=make("button");
   cancel.type=confirm.type="button";
   cancel.setAttribute("aria-label","Abbrechen");confirm.setAttribute("aria-label","Farbe übernehmen");
   cancel.append(root.Pin2MapIcons.svg("x",doc));confirm.append(root.Pin2MapIcons.svg("check",doc));
   actions.append(cancel,confirm);
   let saturation=0,value=0;
   const updatePlane=()=>{
    square.style.setProperty("--hue",hue.value);
    cursor.style.left=saturation*100+"%";cursor.style.top=(1-value)*100+"%";
   };
   const showColor=()=>{
    const rgb=[5,3,1].map(n=>{
     const k=(n+Number(hue.value)/60)%6;
     return Math.round(255*value*(1-saturation*Math.max(0,Math.min(k,4-k,1))));
    });
    hex.value="#"+rgb.map(channel=>channel.toString(16).padStart(2,"0")).join("").toUpperCase();
    after.style.setProperty("--swatch",hex.value);confirm.disabled=false;updatePlane();
   };
   const readColor=()=>{
    const color=this.palette.hex(hex.value);
    confirm.disabled=!color;
    if(!color)return;
    const [r,g,b]=color.slice(1).match(/../g).map(channel=>parseInt(channel,16)/255);
    value=Math.max(r,g,b);
    const delta=value-Math.min(r,g,b);
    saturation=value?delta/value:0;
    const angle=!delta?0:value===r?(g-b)/delta:value===g?2+(b-r)/delta:4+(r-g)/delta;
    hue.value=String(Math.round((angle*60+360)%360)%360);
    after.style.setProperty("--swatch",color);updatePlane();
   };
   const pick=event=>{
    const rect=square.getBoundingClientRect();
    saturation=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
    value=1-Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height));
    showColor();
   };
   square.addEventListener("pointerdown",event=>{square.setPointerCapture(event.pointerId);pick(event);});
   square.addEventListener("pointermove",event=>{if(square.hasPointerCapture(event.pointerId))pick(event);});
   hue.addEventListener("input",showColor);hex.addEventListener("input",readColor);
   cancel.addEventListener("click",()=>dialog.close());
   confirm.addEventListener("click",()=>{
    if(!this.palette.hex(hex.value))return;
    this.palette.setColor(this.getProject(),entry.kind,entry.key,hex.value);
    dialog.close();this.render();this.onChange();
   });
   hex.value=entry.value;readColor();
   dialog.replaceChildren(title,square,hue,colors,actions);dialog.showModal();
  }
 }
 root.Pin2MapColorSettingsView=ColorSettingsView;
 if(typeof module!=="undefined"&&module.exports)module.exports=ColorSettingsView;
})(typeof window!=="undefined"?window:globalThis);
