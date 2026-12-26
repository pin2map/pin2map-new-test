"use strict";
(function(root){
 const groups={pins:["Pins","pin"],areas:["Flächen","area"],lakes:["Seen","lake"],
  rivers:["Flüsse","river"],tracks:["Tracks","track"],notes:["Notizen","note"]};
 class GuidedSearch{
  constructor(options){Object.assign(this,options);this.ids=[];this.level=null;this.scroll=0;}
  bind(){
   const {doc,input,form,panel}=this;
   this.body=this.element("div","guided-body");
   this.head=this.element("div","guided-head");
   this.foot=this.element("div","guided-foot");
   panel.replaceChildren(this.head,this.body,this.foot);
   form.addEventListener("submit",()=>this.end(true,{retainInput:true}),true);
   this.clearButton.addEventListener("click",()=>this.clear(),true);
   this.keepObjects.checked=this.initiallyKeepObjects;
   this.keepObjects.addEventListener("change",()=>this.onKeepObjects(this.keepObjects.checked));
   this.actions=this.element("div","guided-map-actions hidden");
   this.actions.append(this.iconButton("Suchansicht verwerfen","x",()=>this.end(false)),
    this.iconButton("Kartenansicht behalten","check",()=>this.end(true)));
   this.app.append(panel,this.actions);
   panel.setAttribute("role","region");
   panel.setAttribute("aria-label","Geführte Suche");
   input.setAttribute("aria-controls",panel.id);
   input.setAttribute("aria-expanded","false");
   input.addEventListener("pointerdown",event=>{
    if(this.open||event.button!==0)return;
    event.preventDefault();
    input.readOnly=true;
    this.show();
   });
   const releasePointer=()=>{
    if(!input.readOnly)return;
    input.blur();input.readOnly=false;
   };
   input.addEventListener("click",releasePointer);
   input.addEventListener("pointercancel",releasePointer);
   input.addEventListener("pointerup",()=>{
    if(input.readOnly)this.doc.defaultView.setTimeout(releasePointer,350);
   });
   input.addEventListener("focus",()=>{if(!this.open)this.show();});
   input.addEventListener("input",()=>this.update());
   panel.addEventListener("pointerdown",event=>{
    if(event.pointerType==="mouse"&&doc.activeElement===input)event.preventDefault();
   });
   doc.addEventListener("pointerdown",event=>{
    if(this.open&&!panel.contains(event.target)&&!form.contains(event.target)&&!event.target.closest?.("#map"))this.close();
   });
   doc.addEventListener("keydown",event=>this.key(event),true);
   for(const target of [doc.defaultView,doc.defaultView.visualViewport]){
    target?.addEventListener("resize",()=>this.position());
   }
   doc.defaultView.visualViewport?.addEventListener("scroll",()=>this.position());
  }
  element(tag,cls,label){
   const el=this.doc.createElement(tag);
   if(cls)el.className=cls;
   if(label)el.textContent=label;
   return el;
  }
  button(label,run,cls){
   const button=this.element("button",cls,label);button.type="button";
   button.addEventListener("click",run);return button;
  }
  icon(name){return this.icons.svg(name,this.doc);}
  symbol(type){
   const objectIcons=root.Pin2MapObjectTypeIcons;
   return objectIcons.descriptor(type)?objectIcons.element(type,this.doc,this.icons):
    this.icon(({track:"route",note:"file-text"})[type]||type);
  }
  iconButton(label,icon,run){
   const button=this.button("",run,"guided-icon-button");
   button.setAttribute("aria-label",label);button.title=label;button.append(this.icon(icon));
   return button;
  }
  show(){
   if(this.open)return;
   this.beforeOpen();
   this.origin??=this.capture();
   this.open=true;
   this.panel.classList.remove("hidden");
   this.input.setAttribute("aria-expanded","true");
   this.render(this.scroll);
  }
  close(){
   if(this.open)this.scroll=this.body.scrollTop;
   this.open=false;
   this.panel.classList.add("hidden");
   this.input.setAttribute("aria-expanded","false");
   this.input.blur();
  }
  exitSearchMode(){this.end(true);}
  clear(){
   this.ids=[];this.level=null;this.scroll=0;
   if(!this.input.value){if(this.open)this.end(false);else this.show();}
  }
  update(){
   this.level=null;this.scroll=0;
   if(this.open)this.render();else this.show();
  }
  position(){
   if(!this.open)return;
   const box=this.form.getBoundingClientRect(),win=this.doc.defaultView,vp=win.visualViewport;
   const width=vp?.width||win.innerWidth,left=vp?.offsetLeft||0;
   const top=Math.max(box.bottom+6,(vp?.offsetTop||0)+4);
   const compact=width<=480;
   this.panel.dataset.compact=String(compact);
   this.panel.style.left=(compact?left+4:box.left)+"px";
   this.panel.style.top=top+"px";
   this.panel.style.width=(compact?width-8:box.width)+"px";
   const space=Math.max(0,(vp?.offsetTop||0)+(vp?.height||win.innerHeight)-top-6);
   this.panel.style.maxHeight=Math.min(compact?space:410,space)+"px";
   this.panel.style.height=compact?space+"px":"";
  }
  key(event){
   if(event.isComposing)return;
   const key=event.key.toLowerCase(),inside=this.panel.contains(event.target);
   if((event.ctrlKey||event.metaKey)&&key==="f"&&!event.altKey){
    event.preventDefault();this.show();this.input.focus();this.input.select();return;
   }
   if((event.ctrlKey||event.metaKey||event.altKey)||!this.open&&!this.previewing)return;
   if(key==="escape"){
    if(this.externalOpen()||this.doc.querySelector('dialog[open], [aria-modal="true"]:not(.hidden)'))return;
    event.preventDefault();event.stopImmediatePropagation();this.end(false);return;
   }
   if(!this.open)return;
   if(event.target===this.input&&["arrowdown","arrowup","tab"].includes(key)&&!event.shiftKey){
    const first=this.panel.querySelector("button");
    if(first){event.preventDefault();first.focus();}
   }
   if(!inside&&event.target!==this.clearButton)return;
   if(key==="arrowdown"||key==="arrowup"){
    const buttons=[...this.panel.querySelectorAll("button")];
    const index=buttons.indexOf(event.target),delta=key==="arrowdown"?1:-1;
    event.preventDefault();buttons[(index+delta+buttons.length)%buttons.length]?.focus();return;
   }
   if(["s","p","g"].includes(key)||key==="f"&&this.canRiver(this.input.value.trim())||key==="l"||key==="m"){
    event.preventDefault();
    if(key==="m")this.go(null);else this.launch(key==="f"?"river":key==="l"?"gps":"pin");
   }
  }
  launch(mode){
   if(mode!=="gps"&&!this.input.value.trim())return;
   this.end(true,{retainInput:true});this.external(mode);
  }
  end(keep,{retainInput=false}={}){
   const {origin,previewing}=this;
   this.close();this.origin=null;this.previewing=false;
   this.ids=[];this.level=null;this.scroll=0;
   this.actions?.classList.add("hidden");
   this.form.classList.remove("guided-map-preview");
   if(!retainInput)this.input.value="";
   if(previewing)this.finish(origin,keep);
  }
  preview(matches,refresh){
   if(!matches.length)return;
   this.close();this.previewing=true;
   this.actions.classList.remove("hidden");
   this.form.classList.add("guided-map-preview");
   this.onPreview(matches,refresh);
  }
  go(level){
   if(level)this.rootScroll=this.body.scrollTop;
   this.level=level;this.render(level?0:this.rootScroll||0);
   this.head.querySelector(".guided-back")?.focus({preventScroll:true});
  }
  render(scroll=0){
   if(!this.open)return;
   const query=this.input.value.trim(),project=this.getProject();
   const selected=this.ids;
   const center=this.origin?.viewport.center;
   const options={query,tagIds:selected,includeHidden:this.includeHidden,
    distance:hit=>this.distance(hit,center)};
   const find=()=>this.search(this.getProject(),options);
   const result=find();
   this.head.replaceChildren();this.body.replaceChildren();this.foot.replaceChildren();
   if(project.layers.some(layer=>!layer.visible)){
    const row=this.element("div","guided-scope");
    for(const [value,name] of [[true,"Alle Ebenen"],[false,"Sichtbare Ebenen"]]){
     const button=this.button(name,()=>{
      this.includeHidden=value;this.persistScope(value);this.go(null);
     });
     button.setAttribute("aria-pressed",String(this.includeHidden===value));row.append(button);
    }
    this.head.append(row);
   }
   if(selected.length){
    const row=this.element("div","guided-selected");
    for(const tag of project.tags||[])if(selected.includes(tag.id)){
     const chip=this.button(tag.name+" ×",()=>{
      this.ids=selected.filter(id=>id!==tag.id);this.go(null);
     });
     chip.setAttribute("aria-label",tag.name+" entfernen");row.append(chip);
    }
    this.head.append(row);
   }
   const tagLabel=selected.length?"Weitere Tags":"Tags";
   if(this.level){
    const title=this.element("div","guided-title");
    const back=this.iconButton("Zurück","chevron-left",()=>this.go(null));
    back.classList.add("guided-back");
    title.append(back);
    const group=this.level;
    if(group==="tags")title.append(this.element("strong","",tagLabel));
    else{
     const [label]=groups[group],matches=result.groups[group];
     title.append(this.element("strong","",label+" ("+matches.length+")"));
     if(matches.length)title.append(this.iconButton(label+" auf Karte zeigen","map",
      ()=>this.preview(matches,()=>find().groups[group])));
    }
    this.head.append(title);
   }
   if(this.level==="tags"||!query&&!selected.length){
    const cloud=this.element("div","guided-cloud");
    for(const tag of result.tags)cloud.append(this.button(tag.name,()=>{
     this.ids=[...selected,tag.id];this.input.value="";this.input.blur();this.go(null);
    }));
    this.body.append(cloud);
    if(!result.tags.length)this.message(project.tags?.length?"Keine passenden Tags":"Bisher keine Tags");
   }else if(this.level){
    const group=this.level;
    for(const match of result.groups[group])this.objectRow(match,query,
     ()=>find().groups[group].filter(hit=>hit.id===match.id&&hit.type===match.type));
    if(!result.groups[this.level].length)this.message("Keine eigenen Treffer");
   }else{
    if(result.tags.length)this.category(tagLabel,null,()=>this.go("tags"),"tag");
    for(const [id,[label,symbol]] of Object.entries(groups)){
     const matches=result.groups[id];
     if(matches.length)this.category(label,matches,()=>this.go(id),symbol,()=>find().groups[id]);
    }
    if(result.all.length)this.category("Alle Treffer",result.all,null,"layers",()=>find().all);
    else if(!result.tags.length)this.message("Keine eigenen Treffer");
   }
   if(query){
    for(const [label,symbol,mode] of [["Geografische Suche","search","pin"],["Fluss","river","river"]]){
     if(mode==="river"&&!this.canRiver(query))continue;
     const button=this.button("",()=>this.launch(mode));
     button.dataset.searchType=mode;
     button.append(this.symbol(symbol),this.doc.createTextNode(label));this.foot.append(button);
    }
   }
   this.position();this.body.scrollTop=scroll;
  }
  message(content){this.body.append(this.element("p","guided-message",content));}
  category(label,matches,next,type,refresh){
   const row=this.element("div","guided-row");
   const button=this.button("",next||(()=>this.preview(matches,refresh)),"guided-category");
   if(type)button.append(this.symbol(type));else button.append(this.element("span"));
   button.append(this.element(next?"span":"strong","",label));
   button.append(this.element("span","guided-count",matches?String(matches.length):""));
   button.append(next?this.icon("chevron-right"):this.element("span"));
   row.append(button);
   if(matches)row.append(this.iconButton(label+" auf Karte zeigen","map",()=>this.preview(matches,refresh)));
   this.body.append(row);
  }
  objectRow(hit,query,refresh){
   const button=this.button("",()=>this.preview([hit],refresh),"guided-object");
   const {object,type,match}=hit;
   button.append(this.symbol(groups[object.kind==="track"?"tracks":type][1]));
   const content=this.element("span");
   const name=object.name||"Ohne Namen";
   const nameText=this.element("span","guided-object-name");
   const index=match==="name"&&query?name.toLocaleLowerCase("de").indexOf(query.toLocaleLowerCase("de")):-1;
   if(index>=0)nameText.append(name.slice(0,index),this.element("mark","",name.slice(index,index+query.length)),
    name.slice(index+query.length));
   else nameText.textContent=name;
   content.append(nameText);
   button.title=name;
   if(match==="note"||match==="address"||match==="date"){
    const value=String(match==="note"?object.note:match==="address"?object.address:object.createdAt);
    const index=value.toLocaleLowerCase("de").indexOf(query.toLocaleLowerCase("de"));
    const start=Math.max(0,index-24),end=Math.min(value.length,Math.max(0,index)+query.length+55);
    const snippet=this.element("small","guided-snippet",match==="address"?"Adresse: ":match==="date"?"Erstellt: ":"");
    if(start)snippet.append("…");
    if(index>=0)snippet.append(value.slice(start,index),this.element("mark","",value.slice(index,index+query.length)),
     value.slice(index+query.length,end));
    else snippet.append(value.slice(start,end));
    if(end<value.length)snippet.append("…");
    content.append(snippet);
   }
   button.append(content);this.body.append(button);
  }
 }
 root.Pin2MapGuidedSearch=GuidedSearch;
})(typeof window!=="undefined"?window:globalThis);
