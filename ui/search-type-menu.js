"use strict";
/* Search chooser: one compact creation chooser and an independent persisted-in-memory
 * object-search mode. No project data, persistence or Leaflet APIs here. */
(function(root){
 const TYPES=root.Pin2MapObjectTypeIcons||
  (typeof require==="function"?require("./object-type-icons.js"):null);
 const CHOICES=Object.freeze([
  {id:"pin",label:"Suche",shortcut:"s",...TYPES.descriptor("pin")},
  {id:"gps",label:"GPS-Location",shortcut:"l",...TYPES.descriptor("gps")},
  {id:"river",label:"Fluss",shortcut:"f",...TYPES.descriptor("river")},
  {id:"objects",label:"Markierungen Suchen",shortcut:"m",...TYPES.descriptor("objects")}
 ]);
 class SearchTypeMenu{
  constructor({document:doc,getElement,icons,onChoose,onSearch=()=>{},onExit=()=>{},onBeforeOpen=()=>{},onEdit=()=>{},
    onClearStart=()=>{},onClearFinish=()=>{},getQueryKind=()=>""}){
   this.doc=doc;this.el=getElement;this.icons=icons;
   this.onChoose=onChoose;this.onSearch=onSearch;this.onExit=onExit;this.onBeforeOpen=onBeforeOpen;this.onEdit=onEdit;
   this.getQueryKind=getQueryKind;
   this.onClearStart=onClearStart;this.onClearFinish=onClearFinish;
   this.menu=this.el("searchTypeMenu");this.clear=this.el("searchClear");
   this.input=this.el("searchInput");this.form=this.el("searchForm");
   this.app=this.el("app");
   if(!this.menu||!this.clear||!this.input||!this.form||!this.app)
    throw new TypeError("Search chooser elements required");
   this.app.append(this.menu);
   this.open=false;this.active=0;this.searchMode=false;

  }
  makeElement(tag,cls,text){
   const el=this.doc.createElement(tag);
   if(cls)el.className=cls;if(text)el.textContent=text;
   return el;
  }
  buildCreation(){
   const list=this.makeElement("div","search-creation-choices");
   CHOICES.forEach((choice,i)=>{
    if(choice.id==="objects")list.append(this.makeElement("hr","search-creation-divider"));
    const button=this.makeElement("button","search-type-choice");
    button.type="button";button.setAttribute("role","menuitem");
    button.dataset.searchType=choice.id;
    const symbol=TYPES.element(choice.id,this.doc,this.icons);
    if(choice.asset)symbol.classList.add("search-type-icon");
    button.append(symbol);
    const label=this.makeElement("span");
    const j=choice.label.toLowerCase().indexOf(choice.shortcut);
    if(j<0)throw Error("Search shortcut not in visible label: "+choice.id);
    label.append(this.doc.createTextNode(choice.label.slice(0,j)));
    const key=this.makeElement("strong",null,choice.label[j]);
    label.append(key,this.doc.createTextNode(choice.label.slice(j+1)));
    if(choice.id==="pin"){
     this.queryKind=this.makeElement("small","search-query-kind");
     this.queryKind.setAttribute("aria-live","polite");
     label.append(this.queryKind);
     const help=this.makeElement("small","search-geographic-help");
     help.textContent="Orte, Flächen, Meere, Gipfel\nKennzeichen, Postleitzahlen\nKoordinaten (n51 56 10.6 e8 52 44.95)";
     label.append(help);
    }
    button.append(label);
    button.addEventListener("click",()=>this.choose(i));
    list.append(button);
   });
   return list;
  }
  makeCheck(id,label,checked){
   const field=this.makeElement("label","object-search-check");
   const input=this.doc.createElement("input");
   input.type="checkbox";input.dataset.searchFlag=id;input.checked=checked;
   field.append(input,this.doc.createTextNode(label));
   return field;
  }
  buildSearch(){
   const panel=this.makeElement("section","object-search-options");
   const row=this.makeElement("div","object-search-toprow");
   const select=this.makeElement("select","object-search-kind");
   select.setAttribute("aria-label","Objektarten durchsuchen");
   for(const [value,label] of [["all","Alle Objekte (Name + Notiz)"],
      ["all-name","Alle Objekte (nur Name)"],["pins","Nur Pins"],
      ["areas","Flächen und Seen"],["lakes","Nur Seen"],["rivers","Nur Flüsse"],["tracks","Nur Tracks"]]){
    const opt=this.makeElement("option",null,label);opt.value=value;select.append(opt);
   }
   select.addEventListener("change",()=>this.execute());
   const hidden=this.makeCheck("hidden","Auch Ausgeblendete",false);
   hidden.querySelector("input").addEventListener("change",()=>this.execute());
   row.append(select,hidden);
   const flags=this.makeElement("div","object-search-flags");
   for(const [id,label] of [["link","Mit Link"],["note","Mit Notiz"],["onlyHits","Nur Treffer"]]){
    const field=this.makeCheck(id,label,false);
    field.querySelector("input").addEventListener("change",()=>this.execute());
    flags.append(field);
   }
   panel.append(row,flags);
   return panel;
  }
  bindClearButton(){
   if(this.clearBound)return;
   this.clearBound=true;
   this.clear.addEventListener("click",event=>{
    if(!this.searchMode)return;
    // Search mode owns this capture event; normal place clear remains untouched.
    event.preventDefault();event.stopImmediatePropagation();
    this.onClearStart();
    this.exitSearchMode();
    this.input.blur();
    this.onClearFinish();
   },true);
  }
  bind(){
   if(this.bound)return;
   this.bindClearButton();
   this.creation=this.buildCreation();this.searchPanel=this.buildSearch();
   this.menu.replaceChildren(this.creation,this.searchPanel);
   this.searchPanel.classList.add("hidden");
   this.input.setAttribute("aria-controls","searchTypeMenu");
   this.input.setAttribute("aria-haspopup","menu");
   this.input.setAttribute("aria-expanded","false");
   // Close competing panels BEFORE native pointer focus so iOS can type on the first tap.
   this.input.addEventListener("pointerdown",()=>{
    if(!this.open){this.onBeforeOpen();this.preparedOpen=true;}
   },{capture:true});
   this.input.addEventListener("focus",()=>{
    if(this.suppressOpenOnFocus){this.suppressOpenOnFocus=false;return;}
    this.show();
   });
   this.input.addEventListener("click",()=>this.show());
   this.input.addEventListener("input",()=>{
    if(!this.open)this.show();
    else this.updateQueryKind();
    // Re-run on each edit: typing, backspace, paste, and mobile input.
    if(this.searchMode)this.onSearch(this.searchOptions());
   });
   this.doc.addEventListener("keydown",event=>{
    if(event.isComposing||event.altKey||!(event.metaKey||event.ctrlKey)||String(event.key).toLowerCase()!=="f")return;
    event.preventDefault();event.stopPropagation();
    this.focusInput();
   },true);
   this.doc.addEventListener("pointerdown",e=>{
    if(this.open&&!this.menu.contains(e.target)&&!this.form.contains(e.target))this.close();
   });
   this.doc.addEventListener("keydown",e=>{
    if(!this.open||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    const inInput=e.target===this.input,inMenu=this.menu.contains(e.target);
    const key=String(e.key||"").toLowerCase();
    // Escape belongs to the visible chooser, even if focus fell back to <body>
    // after the trigger button blurred while closing another floating dialog.
    if(key==="escape"){
     // Visible place results own Escape until they have been dismissed.
     const placeResults=this.el("searchResults");
     if(!this.searchMode&&placeResults&&!placeResults.classList.contains("hidden"))return;
     e.preventDefault();e.stopPropagation();
     this.close();
     return;
    }
    if(!inInput&&!inMenu&&e.target!==this.clear)return;
    if(this.searchMode){
     if(key==="enter"&&inInput){e.preventDefault();this.input.blur();this.execute();}
     return;
    }
    if(key==="enter"&&inInput){this.close();return;}
    if(key==="tab"&&inInput&&!e.shiftKey){
     e.preventDefault();this.highlight(0);
     this.creation.querySelectorAll(".search-type-choice")[0].focus({preventScroll:true});
     return;
    }
    if(key==="arrowdown"||key==="arrowup"){
     e.preventDefault();this.highlight(inInput||!this.menu.querySelector(".is-selected")?
      (key==="arrowdown"?0:CHOICES.length-1):this.active+(key==="arrowdown"?1:-1));
     this.creation.querySelectorAll(".search-type-choice")[this.active].focus({preventScroll:true});
     return;
    }
    if(key==="enter"&&inMenu){e.preventDefault();this.choose(this.active);return;}
    if(inMenu){
     const i=CHOICES.findIndex(c=>c.shortcut===key||(c.id==="pin"&&(key==="p"||key==="g")));
     if(i>=0){e.preventDefault();this.choose(i);}
    }
   },true);
   const view=this.doc.defaultView;
   view?.addEventListener("resize",()=>{if(this.open)this.position();});
   view?.visualViewport?.addEventListener("resize",()=>{if(this.open)this.position();});
   view?.visualViewport?.addEventListener("scroll",()=>{if(this.open)this.position();});
   this.bound=true;
  }
  searchOptions(){
   const checked=id=>!!this.searchPanel.querySelector('[data-search-flag="'+id+'"]')?.checked;
   return {kind:this.searchPanel.querySelector(".object-search-kind").value,
      link:checked("link"),note:checked("note"),
      includeHidden:checked("hidden"),onlyHits:checked("onlyHits")};
  }
  setResults(matches=[]){
   const ids=new Set(),count={pins:0,areas:0,waters:0,tracks:0};
   for(const match of matches){
    const kind=match.type==="lakes"?"areas":match.type;
    const key=kind+":"+match.id;
    if(ids.has(key))continue;
    ids.add(key);
    if(kind==="pins")count.pins++;
    else if(kind==="areas"&&match.type!=="lakes")count.areas++;
    else if(kind==="rivers"&&match.object?.kind==="track")count.tracks++;
    else if(match.type==="lakes"||kind==="rivers")count.waters++;
   }
   const caption=this.el("objectSearchCount");
   if(caption)caption.textContent=count.pins+" "+(count.pins===1?"Pin":"Pins")+
    " · "+count.areas+" "+(count.areas===1?"Fläche":"Flächen")+
    " · "+count.waters+" Gewässer"+(count.tracks?" · "+count.tracks+(count.tracks===1?" Track":" Tracks"):"");
  }
  returnToCreation(){
   if(!this.searchMode)return;
   this.searchMode=false;
   this.clear.setAttribute("aria-label","Suchfeld leeren");
   this.clear.title="Suchfeld leeren";
   this.creation.classList.remove("hidden");this.searchPanel.classList.add("hidden");
   this.menu.classList.remove("object-search-mode");
   this.form.classList.remove("object-search-count-active");
   this.onEdit();
  }
  focusInput(){
   // Ctrl/Cmd+F focuses the shared field, but never exits an active search.
   if(!this.searchMode)this.returnToCreation();
   if(!this.open){this.onBeforeOpen();this.preparedOpen=true;}
   this.input.focus({preventScroll:true});
   this.input.select();
   this.show();
  }
  execute(){
   this.show();
   this.onSearch(this.searchOptions());
  }
  enterSearchMode(){
   this.searchMode=true;
   this.clear.setAttribute("aria-label","Markierungssuche verlassen");
   this.clear.title="Markierungssuche verlassen";
   
   this.input.blur();this.creation.classList.add("hidden");
   this.searchPanel.classList.remove("hidden");
   this.menu.classList.add("object-search-mode");
   this.form.classList.add("object-search-count-active");
   this.show();this.position();
  }
  finishAndFocus(){
   // The focus event must not reopen the creation choices after Escape.
   this.exitSearchMode();
   this.onExit();
   this.suppressOpenOnFocus=true;
   this.input.focus({preventScroll:true});
  }
  exitSearchMode(){
   this.searchMode=false;
   this.clear.setAttribute("aria-label","Suchfeld leeren");
   this.clear.title="Suchfeld leeren";
   this.creation.classList.remove("hidden");this.searchPanel.classList.add("hidden");
   this.menu.classList.remove("object-search-mode");
   this.form.classList.remove("object-search-count-active");this.close();
  }
  // One viewport coordinate system for every device and keyboard state.
  // The menu always uses position:fixed. No detection of a virtual keyboard
  // or switching between app-relative and screen-relative positioning.
  static chooserLayout({form,visualViewport,innerWidth,innerHeight,menuWidth}){
   const leftEdge=visualViewport?.offsetLeft||0;
   const topEdge=visualViewport?.offsetTop||0;
   const rightEdge=leftEdge+(visualViewport?.width||innerWidth);
   const bottomEdge=topEdge+(visualViewport?.height||innerHeight);
   const inset=8,gap=9;
   const centered=form.left+form.width/2-menuWidth/2;
   const left=Math.max(leftEdge+inset,Math.min(centered,rightEdge-inset-menuWidth));
   const top=Math.max(topEdge+inset,form.bottom+gap);
   // Maximum available space, NOT the current/collapsed menu height.
   // CSS flex:0 0 auto keeps the seven choices at their approved natural size.
   return {left,top,maxHeight:Math.max(0,bottomEdge-inset-top)};
  }
  position(){
   const form=this.form.getBoundingClientRect(),view=this.doc.defaultView;
   const layout=SearchTypeMenu.chooserLayout({form,visualViewport:view?.visualViewport,
    innerWidth:view?.innerWidth||this.app.clientWidth,
    innerHeight:view?.innerHeight||this.app.clientHeight,
    menuWidth:this.menu.offsetWidth||340});
   this.menu.style.left=layout.left+"px";
   this.menu.style.top=layout.top+"px";
   this.menu.style.maxHeight=layout.maxHeight+"px";
   this.menu.style.overflowY="auto";
   const scrollable=this.menu.scrollHeight>this.menu.clientHeight+1;
   this.menu.dataset.scrollable=String(scrollable);
   this.menu.setAttribute("aria-description",scrollable?
    "Liste scrollbar. Nach unten wischen für weitere Optionen.":"");
  }
  highlight(index){
   if(Number.isInteger(index))this.active=(index+CHOICES.length)%CHOICES.length;
   [...this.creation.querySelectorAll(".search-type-choice")].forEach((b,i)=>{
    const selected=Number.isInteger(index)&&i===this.active;
    b.classList.toggle("is-selected",selected);b.setAttribute("aria-current",String(selected));
   });
  }
  updateQueryKind(){
   if(this.queryKind){
    this.queryKind.textContent=this.getQueryKind(this.input.value);
    this.queryKind.hidden=!this.queryKind.textContent;
   }
  }
  show(){
   this.updateQueryKind();
   if(!this.open){
    const focused=this.doc.activeElement===this.input;
    if(!this.preparedOpen)this.onBeforeOpen();
    this.preparedOpen=false;
    // Closing competing dialogs may move focus. Preserve normal Enter-to-place-search.
    this.open=true;
    this.menu.classList.remove("hidden");
    if(focused&&this.doc.activeElement!==this.input)this.input.focus({preventScroll:true});
   }
   this.open=true;this.menu.classList.remove("hidden");
   this.input.setAttribute("aria-expanded","true");
   if(!this.searchMode){this.active=0;this.highlight(null);}
   this.position();
  }
  close(){
   this.open=false;this.menu.classList.add("hidden");
   this.input.setAttribute("aria-expanded","false");
  }
  toggle(){this.open?this.close():this.show();}
  choose(index){
   const choice=CHOICES[index];if(!choice)return;
   this.close();
   if(choice.id==="objects"){
    this.enterSearchMode();this.execute();return;
   }
   this.onChoose(choice.id);
  }
 }
 SearchTypeMenu.CHOICES=CHOICES;
 root.Pin2MapSearchTypeMenu=SearchTypeMenu;
 if(typeof module!=="undefined"&&module.exports)module.exports={SearchTypeMenu,CHOICES};
})(typeof window!=="undefined"?window:globalThis);
