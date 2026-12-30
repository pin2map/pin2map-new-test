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
   this.externalActions=this.element("div","guided-external");
   panel.replaceChildren(this.externalActions,this.head,this.body);
   form.addEventListener("submit",()=>this.end(true,{retainInput:true}),true);
   this.criteriaLabel=this.element("span","guided-criteria");
   this.criteriaLabel.id="guidedSearchCriteria";
   this.criteriaLabel.hidden=true;
   form.append(this.criteriaLabel);
   this.clearLabel=this.clearButton.getAttribute("aria-label");
   this.clearTitle=this.clearButton.title;
   this.clearButton.addEventListener("click",event=>{
    if(!this.origin)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.end(false);
   },true);
   this.keepObjects.checked=this.initiallyKeepObjects;
   this.keepObjects.addEventListener("change",()=>this.onKeepObjects(this.keepObjects.checked));
   this.actions=this.element("div","guided-map-actions hidden");
   this.moveButton=this.iconButton("Treffer verschieben","layers-arrow-down",()=>this.onMoveMatches?.());
   this.moveButton.classList.add("guided-move-matches");
   this.moveButton.hidden=true;
   this.actions.append(this.iconButton("Suchansicht verwerfen","x",()=>this.end(false)),
    this.moveButton,this.iconButton("Kartenansicht behalten","check",()=>this.end(true)));
   this.app.append(panel,this.actions);
   panel.setAttribute("role","region");
   panel.setAttribute("aria-label","Geführte Suche");
   input.setAttribute("aria-controls",panel.id);
   input.setAttribute("aria-expanded","false");
   input.addEventListener("click",()=>this.show());
   input.addEventListener("focus",()=>this.show());
   input.addEventListener("input",()=>this.update());
   panel.addEventListener("pointerdown",event=>{
    if(event.pointerType==="mouse"&&doc.activeElement===input)event.preventDefault();
   });
   doc.addEventListener("pointerdown",event=>{
    if(this.open&&!panel.contains(event.target)&&!form.contains(event.target)&&!event.target.closest?.("#map"))this.close();
   });
   doc.addEventListener("keydown",event=>this.key(event),true);
   this.viewport=root.Pin2MapDialogViewport?.for(doc);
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
   this.beforeOpen(this.input);
   this.origin??=this.capture();
   if(this.criteria){
    this.ids=[...this.criteria.tagIds];
    this.input.value=this.criteria.query;
    this.scopeOverride=this.criteria.scopeOverride;
   }
   this.open=true;
   this.updateCriteria();
   this.finishViewport=this.viewport?.watch(bounds=>this.position(bounds));
   this.clearButton.setAttribute("aria-label","Suche abbrechen");
   this.clearButton.title="Suche abbrechen";
   this.panel.classList.remove("hidden");
   this.input.setAttribute("aria-expanded","true");
   this.render(this.scroll);
  }
  close(){
   if(this.open)this.scroll=this.body.scrollTop;
   this.open=false;
   this.finishViewport?.();this.finishViewport=null;
   this.panel.classList.add("hidden");
   this.input.setAttribute("aria-expanded","false");
   this.updateCriteria();
   this.input.blur();
  }
  showTag(id){
   this.end(false);
   this.beforeOpen(this.input);
   const find=()=>this.search(this.getProject(),{tagIds:[id],includeHidden:true}).all;
   const matches=find();
   if(!matches.length)return;
   this.origin=this.capture();
   this.ids=[id];
   this.scopeOverride=true;
   this.preview(matches,find);
  }
  exitSearchMode(){this.end(true);}
  update(){
   this.level=null;this.scroll=0;
   if(this.open)this.render();else this.show();
  }
  position(bounds=this.viewport?.bounds()){
   if(!this.open||!bounds)return;
   const box=this.form.getBoundingClientRect();
   const {width,left,top:visibleTop,bottom}=bounds;
   const top=Math.max(box.bottom+6,visibleTop+4);
   const compact=width<=480;
   this.panel.dataset.compact=String(compact);
   this.panel.style.left=(compact?left+4:box.left)+"px";
   this.panel.style.top=top+"px";
   this.panel.style.width=(compact?width-8:box.width)+"px";
   const space=Math.max(0,bottom-top-6);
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
    const first=this.panel.querySelector("button,input");
    if(first){event.preventDefault();first.focus();}
   }
   if(!inside&&event.target!==this.clearButton)return;
   if(key==="arrowdown"||key==="arrowup"){
    const buttons=[...this.panel.querySelectorAll("button,input")];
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
   this.criteria=null;
   this.close();this.origin=null;this.previewing=false;
   this.ids=[];this.level=null;this.scroll=0;this.scopeOverride=undefined;
   this.actions?.classList.add("hidden");
   this.clearButton.setAttribute("aria-label",this.clearLabel);
   this.clearButton.title=this.clearTitle;
   if(!keep)this.cancelPending();
   if(!retainInput)this.input.value="";
   if(previewing||origin&&!keep)this.finish(origin,keep);
  }
  preview(matches,refresh){
   if(!matches.length)return;
   this.criteria={query:this.input.value.trim(),tagIds:[...this.ids],scopeOverride:this.scopeOverride};
   this.close();this.previewing=true;
   this.actions.classList.remove("hidden");
   this.moveButton.hidden=!this.onMoveMatches;
   this.onPreview(matches,refresh);
  }
  updateCriteria(){
   const selected=this.criteria?.tagIds;
   const names=selected?.length?(this.getProject().tags||[])
    .filter(tag=>selected.includes(tag.id)).map(tag=>tag.name):[];
   const visible=!this.open&&names.length>0;
   this.criteriaLabel.hidden=!visible;
   this.form.classList.toggle("has-guided-criteria",visible);
   this.criteriaLabel.textContent=visible?
    [this.criteria.query,"Tags: "+names.join(", ")].filter(Boolean).join(" · "):"";
   this.criteriaLabel.title=this.criteriaLabel.textContent;
   if(visible)this.input.setAttribute("aria-describedby",this.criteriaLabel.id);
   else this.input.removeAttribute("aria-describedby");
  }
  go(level,{restoreFocus=true}={}){
   const previous=this.level;
   if(level)this.rootScroll=this.body.scrollTop;
   this.level=level;this.render(level?0:this.rootScroll||0);
   const next=level?this.head.querySelector(".guided-category-close"):
    [...this.body.querySelectorAll(".guided-category")].find(button=>button.dataset.category===previous);
   if(restoreFocus&&next){
    // WebKit can focus the replacement button without showing :focus-visible.
    next.classList.add("guided-keyboard-focus");
    const clearFocus=()=>next.classList.remove("guided-keyboard-focus");
    next.addEventListener("blur",clearFocus,{once:true});
    next.addEventListener("pointerdown",clearFocus,{once:true});
    next.focus({preventScroll:true});
   }
  }
  render(scroll=0){
   if(!this.open)return;
   const query=this.input.value.trim(),project=this.getProject();
   const selected=this.ids;
   const center=this.origin?.viewport.center;
   const includeHidden=this.scopeOverride??this.includeHidden;
   const options={query,tagIds:selected,includeHidden,
    distance:hit=>this.distance(hit,center)};
   const find=()=>this.search(this.getProject(),options);
   const result=find();
   this.head.replaceChildren();this.body.replaceChildren();this.externalActions.replaceChildren();
   const scope=this.element("div","guided-scope");
   scope.append(this.element("strong","","Vorhandene Objekte"));
   if(project.layers.some(layer=>!layer.visible)){
    const label=this.element("label","","inkl. unsichtbare");
    const checkbox=this.element("input");
    checkbox.type="checkbox";checkbox.checked=includeHidden;
    checkbox.addEventListener("change",()=>{
     if(this.scopeOverride!==undefined)this.scopeOverride=checkbox.checked;
     else {this.includeHidden=checkbox.checked;this.persistScope(this.includeHidden);}
     const focused=this.doc.activeElement===checkbox;
     this.render(this.body.scrollTop);
     if(focused)this.head.querySelector(".guided-scope input")?.focus({preventScroll:true});
    });
    label.append(checkbox);scope.append(label);
   }
   this.head.append(scope);
   if(selected.length){
    const row=this.element("div","guided-selected");
    for(const tag of project.tags||[])if(selected.includes(tag.id)){
     const chip=this.button(tag.name+" ×",()=>{
      this.ids=selected.filter(id=>id!==tag.id);this.go(null);
     },"project-tag-chip");
     chip.setAttribute("aria-pressed","true");
     chip.setAttribute("aria-label",tag.name+" entfernen");row.append(chip);
    }
    this.head.append(row);
   }
   const tagLabel=selected.length?"Weitere Tags":"Tags";
   if(this.level){
    const title=this.element("div","guided-title");
    const group=this.level;
    if(group==="tags")title.append(this.element("strong","",tagLabel));
    else{
     const [label]=groups[group],matches=result.groups[group];
     title.append(this.element("strong","",label+" ("+matches.length+")"));
     if(matches.length)title.append(this.iconButton(label+" auf Karte zeigen","map",
      ()=>this.preview(matches,()=>find().groups[group])));
    }
    const close=this.iconButton("Kategorie schließen","x",event=>this.go(null,{restoreFocus:event.detail===0}));
    close.classList.add("guided-category-close");
    title.append(close);
    this.head.append(title);
   }
   if(this.level==="tags"||!query&&!selected.length){
    const cloud=this.element("div","guided-cloud");
    for(const tag of result.tags)cloud.append(this.button(tag.name,()=>{
     this.ids=[...selected,tag.id];this.input.value="";this.input.blur();this.go(null);
    },"project-tag-chip used"));
    this.body.append(cloud);
    if(!result.tags.length)this.message(project.tags?.length?"Keine passenden Tags":"Bisher keine Tags");
   }else if(this.level){
    const group=this.level;
    for(const match of result.groups[group])this.objectRow(match,query,
     ()=>find().groups[group].filter(hit=>hit.id===match.id&&hit.type===match.type));
    if(!result.groups[this.level].length)this.message("Keine eigenen Treffer");
   }else{
    if(result.tags.length)this.category(tagLabel,null,event=>this.go("tags",{restoreFocus:event.detail===0}),"tag",null,"tags");
    for(const [id,[label,symbol]] of Object.entries(groups)){
     const matches=result.groups[id];
     if(matches.length)this.category(label,matches,event=>this.go(id,{restoreFocus:event.detail===0}),symbol,()=>find().groups[id],id);
    }
    if(result.all.length)this.category("Alle Treffer",result.all,null,"layers",()=>find().all);
    else if(!result.tags.length)this.message("Keine eigenen Treffer");
   }
   if(query){
    for(const [label,symbols,mode] of [["Neu suchen",["pin","area","plate"],"pin"],["Fluss",["river"],"river"]]){
     if(mode==="river"&&!this.canRiver(query))continue;
     const button=this.button("",()=>this.launch(mode));
     button.dataset.searchType=mode;
     button.append(...symbols.map(symbol=>this.symbol(symbol)),this.doc.createTextNode(label));
     this.externalActions.append(button);
    }
   }
   this.position();this.body.scrollTop=scroll;
  }
  message(content){this.body.append(this.element("p","guided-message",content));}
  category(label,matches,next,type,refresh,group){
   const row=this.element("div","guided-row");
   const button=this.button("",next||(()=>this.preview(matches,refresh)),"guided-category");
   if(group)button.dataset.category=group;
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
    const value=String(match==="note"?hit.noteText??object.note:match==="address"?object.address:object.createdAt);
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
