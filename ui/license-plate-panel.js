"use strict";
/* Shared transient object confirmation. Never owns stored data or Leaflet. */
(function(root){
 class LicensePlatePanel{
  constructor({document:doc,getElement,icons,mapPort,getLayers,privateId,getLayerOrder,onVisibility,onAccept,onQuickRoute}){
   if(!doc||!icons||typeof icons.svg!=="function"||!mapPort||typeof getElement!=="function"||typeof onAccept!=="function")
     throw new TypeError("License plate prompt ports required");
   this.doc=doc;this.el=getElement;this.icons=icons;this.mapPort=mapPort;this.onAccept=onAccept;
   Object.assign(this,{getLayers,privateId,getLayerOrder,onVisibility,onQuickRoute});
   this.box=getElement("plateAreaConfirm");this.entry=null;
  }
  bind(){
   if(this.bound)return;
   this.box.replaceChildren();
   const wiki=this.doc.createElement("a");
   this.wiki=wiki;
   wiki.className="temporary-object-title";
   wiki.target="_blank";wiki.rel="noopener noreferrer";
   const logo=this.doc.createElement("img");
   logo.src="./assets/wikipedia-social.svg";logo.alt="";logo.className="pin-wikipedia-logo";
   this.title=this.doc.createElement("strong");
   wiki.append(logo,this.title);
   const heading=this.doc.createElement("span");
   heading.textContent="Übernehmen in Ebene:";
   const search=this.doc.createElement("label");
   search.className="temporary-layer-search";
   this.input=this.doc.createElement("input");
   this.input.type="search";this.input.placeholder="Ebene suchen";
   this.input.setAttribute("aria-label","Ebene suchen");
   this.input.addEventListener("input",()=>{this.renderLayers();this.position();});
   search.append(this.icons.svg("layers",this.doc),this.input);
   this.list=this.doc.createElement("div");
   this.list.className="temporary-layer-list";
   this.quickRoute=this.doc.createElement("button");
   this.quickRoute.type="button";
   this.quickRoute.className="dialog-button dialog-dismiss";
   this.quickRoute.textContent="Sofortnavigation";
   this.quickRoute.addEventListener("click",()=>{
     const point=this.entry?.point;
     if(!point)return;
     this.close();
     this.onQuickRoute?.(point);
   });
   this.box.append(wiki,heading,search,this.list,this.quickRoute);
   this.doc.addEventListener("keydown",event=>{
     if(event.key==="Escape"&&!this.box.classList.contains("hidden")){
       event.preventDefault();this.close();
     }
   });
   this.doc.addEventListener("pointerdown",event=>{
     if(!this.box.classList.contains("hidden")&&!this.box.contains(event.target))
       this.close();
   });
   this.mapPort.on("moveend zoomend resize",()=>this.position());
   this.bound=true;
  }
  renderLayers(){
   const filter=this.input.value.trim().toLocaleLowerCase("de");
   const layers=this.getLayers().slice();
   const ranks=new Map(this.getLayerOrder().map((id,index)=>[id,index]));
   const rank=id=>id===this.privateId?-1:ranks.get(id)??Infinity;
   layers.sort((a,b)=>rank(a.id)-rank(b.id));
   this.list.replaceChildren();
   for(const layer of layers){
     if(!layer.name.toLocaleLowerCase("de").includes(filter))continue;
     const row=this.doc.createElement("div");
     row.className="temporary-layer-row";
     const eye=this.doc.createElement("button");
     eye.type="button";eye.className="temporary-layer-eye";
     eye.style.setProperty("--temporary-layer-color",layer.color);
     let visible=layer.visible;
     const updateEye=()=>{
       eye.replaceChildren(this.icons.svg(visible?"eye":"eye-off",this.doc));
       eye.setAttribute("aria-pressed",String(visible));
       eye.setAttribute("aria-label",layer.name+(visible?" ausblenden":" einblenden"));
     };
     updateEye();
     eye.addEventListener("click",()=>{
       visible=!visible;this.onVisibility(layer.id,visible);updateEye();
     });
     const name=this.doc.createElement("button");
     name.type="button";name.className="temporary-layer-name";
     if(layer.id===this.privateId)name.classList.add("plate-area-yes");
     name.textContent=layer.name;
     name.addEventListener("click",()=>{
       const entry=this.entry;
       this.close();
       if(entry)this.onAccept(entry,layer.id);
     });
     row.append(eye,name);this.list.append(row);
   }
  }
  show(entry,position){
   const plateTitle=entry.code&&String(entry.label).match(/\((.*)\)\s*$/u)?.[1];
   const title=plateTitle||entry.label;
   this.title.textContent=title;
   this.wiki.href="https://de.wikipedia.org/w/index.php?search="+encodeURIComponent(title);
   this.input.value="";
   this.renderLayers();
   this.entry=entry;this.positionOnMap=position;
   this.quickRoute.hidden=entry.kind!=="point"||entry.source!=="gps"||!this.onQuickRoute;
   this.box.classList.remove("hidden");this.position();
  }
  position(){
   if(!this.positionOnMap||this.box.classList.contains("hidden"))return;
   const map=this.mapPort.getContainer().getBoundingClientRect();
   const app=this.el("app").getBoundingClientRect();
   const screen=this.mapPort.project(this.positionOnMap);
   const w=this.box.offsetWidth,h=this.box.offsetHeight;
   const x=map.left-app.left+screen.x-w/2;
   const y=map.top-app.top+screen.y-h-17;
   this.box.style.left=Math.max(8,Math.min(x,app.width-w-8))+"px";
   this.box.style.top=Math.max(8,Math.min(y,app.height-h-8))+"px";
  }
  close(){this.box.classList.add("hidden");this.entry=null;this.positionOnMap=null;}
 }
 root.Pin2MapLicensePlatePanel=LicensePlatePanel;
 if(typeof module!=="undefined"&&module.exports)module.exports=LicensePlatePanel;
})(typeof window!=="undefined"?window:globalThis);
