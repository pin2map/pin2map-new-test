"use strict";
/*
 * Search-results presentation only: no geocoding, pin creation, routing,
 * map engine, IndexedDB, or ownership of application search state.
 */
(function(root){
  class SearchResultsView {
    constructor({container,document:doc,onChoose,onCancel=()=>{},titleOf,detailOf,kindOf=()=>null,duplicateCoordinates=()=>[],featureIconOf=()=>null,icons=null}){
      if(!container||typeof container.replaceChildren!=="function")
        throw new TypeError("Search result container required");
      if(!doc||typeof doc.createElement!=="function")
        throw new TypeError("Document element factory required");
      if(typeof onChoose!=="function"||typeof titleOf!=="function"||typeof detailOf!=="function")
        throw new TypeError("Search result callbacks required");
      this.container=container;
      this.document=doc;
      this.onChoose=onChoose;
      this.titleOf=titleOf;
      this.detailOf=detailOf;
      this.kindOf=kindOf;
      this.duplicateCoordinates=duplicateCoordinates;
      this.featureIconOf=featureIconOf;this.icons=icons;
      this.objectIcons=root.Pin2MapObjectTypeIcons||
       (typeof require==="function"?require("./object-type-icons.js"):null);
      this.onCancel=onCancel;
      this.phoneLayout=root.matchMedia?.("(max-width:630px), (pointer:coarse) and (max-height:500px)");
      this.onPhoneLayout=()=>{if(this.pinResults)this.syncWidth();};
      this.phoneLayout?.addEventListener?.("change",this.onPhoneLayout);
      this.syncFullHeightViewport=()=>{if(this.fullHeight)this.syncWidth();};
      root.visualViewport?.addEventListener("resize",this.syncFullHeightViewport);
      root.visualViewport?.addEventListener("scroll",this.syncFullHeightViewport);
      // Presentation geometry only: the results sheet is attached to the
      // OUTER search block, appears below the outer block and can extend
      // to the BOTTOM baseline of the lowest map controls. No domain/state ownership.
      this.searchAnchor=doc.getElementById?.("searchForm")||null;
      this.outerSearch=this.searchAnchor?.closest?.(".topbar")||this.searchAnchor;
      this.bottomControl=doc.getElementById?.("basemapButton")||null;
      this.appRoot=doc.getElementById?.("app")||null;
      if(this.outerSearch&&root.ResizeObserver){
        this.widthObserver=new root.ResizeObserver(()=>this.syncWidth());
        this.widthObserver.observe(this.outerSearch);
        if(this.bottomControl)this.widthObserver.observe(this.bottomControl);
      }
      // Only the current view for this results container owns keyboard input.
      // No document-global shortcut may alter map or search input semantics.
      this.container.__pin2mapResultsKeyboardOwner=this;
      this.keyHandler=event=>this.handleKey(event);
      doc.addEventListener?.("keydown",this.keyHandler);
      this.beginHierarchyPress=event=>{
        if(this.hierarchyPointer==null&&this.hierarchyItems?.contains(event.target))
          this.hierarchyPointer=event.pointerId;
      };
      this.endHierarchyPress=event=>{
        if(this.hierarchyPointer!==event.pointerId)return;
        // Allow the native click to reach the original row before reordering.
        // Touch compatibility clicks can follow pointerup on a later task.
        clearTimeout(this.hierarchyRelease);
        this.hierarchyRelease=setTimeout(()=>this.releaseHierarchyPress(),
          event.type==="pointercancel"||event.pointerType!=="touch"?0:350);
      };
      container.addEventListener?.("pointerdown",this.beginHierarchyPress);
      doc.addEventListener?.("pointerup",this.endHierarchyPress,true);
      doc.addEventListener?.("pointercancel",this.endHierarchyPress,true);
    }
    syncWidth(){
      const box=this.outerSearch?.getBoundingClientRect?.();
      if(!box||!this.container.style)return;
      const origin=this.appRoot?.getBoundingClientRect?.().top||0;
      // The predecessor's choice dialog is a separate framed panel, not
      // a visually attached drawer. Keep its top below the OUTER search block.
      const sheetTop=box.bottom-origin+8;
      const bottomEdge=this.bottomControl?.getBoundingClientRect?.().bottom;
      const appBottom=this.appRoot?.getBoundingClientRect?.().bottom;
      const viewport=root.visualViewport;
      const limit=this.fullHeight?
        Math.min(appBottom??Infinity,viewport?viewport.offsetTop+viewport.height:root.innerHeight):
        Number.isFinite(bottomEdge)?bottomEdge:appBottom;
      this.container.style.width=this.pinResults&&this.phoneLayout?.matches?
        "calc(100% - 2 * var(--p2m-top-corner-inset))":box.width+"px";
      this.container.style.top=sheetTop+"px";
      if(Number.isFinite(limit))
        this.container.style.maxHeight=this.fullHeight?
          "max(0px, calc("+ (limit-origin-sheetTop-8)+"px - env(safe-area-inset-bottom, 0px)))":
          Math.max(0,limit-origin-sheetTop)+"px";
      // Interior spacing belongs to the single .results-items CSS rule.
    }
    isVisible(){return !this.container.classList.contains("hidden");}
    choices(){return [...(this.container.querySelectorAll?.(".results-items .result")||[])].filter(button=>!button.disabled);}
    mark(target){
      for(const button of this.choices())button.classList.toggle("is-keyboard-selected",button===target);
      if(target){
        target.focus?.({preventScroll:true});
        target.scrollIntoView?.({block:"nearest",inline:"nearest"});
      }
    }
    handleKey(event){
      if(this.container.__pin2mapResultsKeyboardOwner!==this||!this.isVisible())return;
      const key=event.key;
      if(!["ArrowDown","ArrowUp","Enter","Escape"].includes(key))return;
      const options=this.choices();
      const active=this.document.activeElement;
      const searchInput=this.document.getElementById?.("searchInput");
      // Enter in the input always remains an explicit NEW search request.
      if(key==="Enter"&&active===searchInput)return;
      if(key==="Escape"){
        event.preventDefault();
        event.stopPropagation?.();
        this.hide();
        this.onCancel();
        searchInput?.focus?.({preventScroll:true});
        return;
      }
      if(!options.length)return;
      const focused=options.indexOf(active);
      const selected=options.findIndex(el=>el.classList.contains("is-keyboard-selected"));
      const index=focused>=0?focused:selected>=0?selected:0;
      if(key==="ArrowDown"||key==="ArrowUp"){
        event.preventDefault();
        event.stopPropagation?.();
        const next=focused<0&&selected<0
          ?(key==="ArrowDown"?0:options.length-1)
          :(index+(key==="ArrowDown"?1:-1)+options.length)%options.length;
        this.mark(options[next]);
      }else if(key==="Enter"&&active!==this.container.querySelector?.(".results-cancel")){
        event.preventDefault();
        event.stopPropagation?.();
        options[index].click();
      }
    }
    releaseHierarchyPress(){
      this.hierarchyPointer=null;
      const pending=this.pendingHierarchy;
      this.pendingHierarchy=null;
      if(pending&&this.hierarchyItems)this.show(pending.results,pending);
    }
    resetHierarchy(){
      clearTimeout(this.hierarchyRelease);
      this.hierarchyPointer=null;
      this.pendingHierarchy=null;
      this.hierarchyItems=null;
      this.fullHeight=false;
      this.pinResults=false;
    }
    captureHierarchy(){
      const items=this.hierarchyItems;
      if(!items)return null;
      const choices=this.choices(),active=this.document.activeElement;
      const rect=items.getBoundingClientRect();
      const focused=choices.includes(active)?active:null;
      const visible=element=>{
        const row=element.getBoundingClientRect();
        return row.bottom>rect.top&&row.top<rect.bottom;
      };
      const row=items.scrollTop>0?
        (focused&&visible(focused)?focused:choices.find(visible)):null;
      return {focused:focused?.getAttribute("data-hierarchy-key"),
        selected:choices.find(el=>el.classList.contains("is-keyboard-selected"))?.getAttribute("data-hierarchy-key"),
        anchor:row?.getAttribute("data-hierarchy-key"),offset:row?row.getBoundingClientRect().top-rect.top:0,
        scrollTop:items.scrollTop};
    }
    restoreHierarchy(previous,items){
      const choices=this.choices();
      const find=key=>key?choices.find(choice=>choice.getAttribute("data-hierarchy-key")===key):null;
      const anchor=find(previous.anchor);
      if(anchor)items.scrollTop+=anchor.getBoundingClientRect().top-
        items.getBoundingClientRect().top-previous.offset;
      else items.scrollTop=previous.scrollTop;
      (find(previous.selected)||choices[0])?.classList.add("is-keyboard-selected");
      find(previous.focused)?.focus({preventScroll:true});
    }
    hide(){
      this.resetHierarchy();
      this.container.classList.add("hidden");
      this.container.replaceChildren();
    }
    dispose(){
      this.resetHierarchy();
      this.phoneLayout?.removeEventListener?.("change",this.onPhoneLayout);
      this.document.removeEventListener?.("keydown",this.keyHandler);
      this.container.removeEventListener?.("pointerdown",this.beginHierarchyPress);
      this.document.removeEventListener?.("pointerup",this.endHierarchyPress,true);
      this.document.removeEventListener?.("pointercancel",this.endHierarchyPress,true);
      this.widthObserver?.disconnect?.();
      root.visualViewport?.removeEventListener("resize",this.syncFullHeightViewport);
      root.visualViewport?.removeEventListener("scroll",this.syncFullHeightViewport);
      if(this.container.__pin2mapResultsKeyboardOwner===this)
        delete this.container.__pin2mapResultsKeyboardOwner;
    }
    cancelFooter(){
      const footer=this.document.createElement("div");
      footer.className="results-footer";
      const close=this.document.createElement("button");
      close.type="button";
      close.className="results-cancel";
      close.textContent="Abbrechen";
      close.addEventListener("click",()=>{this.hide();this.onCancel();});
      footer.append(close);
      return footer;
    }
    message(message){
      this.resetHierarchy();
      this.container.replaceChildren();
      const p=this.document.createElement("div");
      p.className="message";
      p.textContent=String(message);
      const items=this.document.createElement("div");
      items.className="results-items";
      items.append(p);
      this.container.append(items,this.cancelFooter());
      this.container.classList.remove("hidden");
      this.syncWidth();
    }
    show(results,{loading=false,incremental=false,actions=[],message=""}={}){
      if(!Array.isArray(results))throw new TypeError("Search results must be an array");
      const hierarchyResults=results.length>0&&results.every(row=>row.__featureType==="areaHierarchy");
      if((hierarchyResults||incremental)&&this.hierarchyPointer!=null){
        this.pendingHierarchy={results,loading,incremental,actions,message};
        return;
      }
      const previous=hierarchyResults||incremental?this.captureHierarchy():null;
      if(!hierarchyResults)this.resetHierarchy();
      this.container.replaceChildren();
      const items=this.document.createElement("div");
      items.className="results-items";
      const duplicateNotes=this.duplicateCoordinates(results);
      results.forEach((result,index)=>{
        const item=this.document.createElement("button");
        item.type="button";
        item.className="result";
        const heading=this.document.createElement("div");
        heading.className="result-heading";
        const title=this.document.createElement("strong");
        title.textContent=this.titleOf(result);
        const hierarchy=result.__featureType==="areaHierarchy";
        const pinSearch=result.__featureType==="pinSearch";
        const river=Boolean(result.watercourse)||result.__featureType==="river";
        const plate=Boolean(result.__plateEntry)&&Boolean(result.geographicResult);
        const detailed=hierarchy||pinSearch||river||plate;
        const dualAction=detailed&&!river&&!plate;
        const distinction=pinSearch||river||plate?[result.location,duplicateNotes[index]].filter(Boolean).join(" · "):"";
        const hierarchyKey=result.hierarchyKey||(result.osm_id?result.osm_type+":"+result.osm_id:result.osmId?result.osmType+":"+result.osmId:result.kind+"|"+title.textContent);
        if(detailed){
          item.classList.add("result-area-hierarchy");
          item.title=[title.textContent,distinction].filter(Boolean).join(" · ");
          if(pinSearch&&!river&&!result.canCreateArea){
            item.disabled=true;
            item.title+=" · Keine Fläche verfügbar";
          }
          item.setAttribute("data-hierarchy-key",hierarchyKey);
          const path=river?null:root.Pin2MapAreaHierarchy?.iconPath(result.categoryId);
          const symbol=path?this.document.createElement("img"):
            this.objectIcons.element(plate?"plate":river?"river":result.postalCode?"pin":result.kind==="lake"?"lake":"area",this.document,this.icons);
          if(path){symbol.src=path;symbol.alt="";}
          symbol.classList.add("result-area-symbol");
          heading.append(symbol);
        }
        const featureIcon=detailed?null:this.featureIconOf(result);
        if(featureIcon&&this.icons){
          const holder=this.document.createElement("span");
          holder.className="result-feature-icon";
          holder.append(this.objectIcons.descriptor(featureIcon)?
           this.objectIcons.element(featureIcon,this.document,this.icons):
           this.icons.svg(featureIcon,this.document));
          heading.append(holder);
        }
        if(detailed){
          const caption=this.document.createElement("span");
          caption.className="result-area-caption";
          const type=this.document.createElement("span");
          type.className="result-area-type";
          const category=plate?"Kennzeichen":result.postalCode?"Postleitzahl":river?"Fluss":root.Pin2MapAreaHierarchy?.categoryLabel(result.categoryId)||"Gebiet";
          const rawLength=String(result.length??"").trim().replace(",",".");
          const length=rawLength.match(/^(\d+(?:\.\d+)?)\s*(km|m)?$/i);
          const distance=pinSearch&&Number.isFinite(result.distanceKm)?
            " ("+result.distanceKm.toLocaleString("de-DE")+" km)":
            river&&length?" (Länge: "+(Number(length[1])/(length[2]?.toLowerCase()==="m"?1000:1))
              .toLocaleString("de-DE")+" km)":"";
          caption.append(title);
          if(pinSearch||river||plate){
            const location=this.document.createElement("span");
            location.className="result-pin-location";
            const context=result.location||"";
            const country=context.split(",",1)[0];
            if(country&&result.address?.country&&country.localeCompare(result.address.country,"de",{sensitivity:"base"})===0){
              const countryName=this.document.createElement("b");
              countryName.textContent=country;
              location.append(countryName,context.slice(country.length));
            }else location.textContent=context;
            const categoryName=this.document.createElement("b");
            categoryName.textContent=category;
            type.append(categoryName);
            if(distance){
              const distanceLabel=this.document.createElement("span");
              distanceLabel.className="result-pin-distance";
              distanceLabel.textContent=distance;
              type.append(distanceLabel);
            }
            caption.append(location);
          }else type.textContent=category;
          caption.append(type);
          heading.append(caption);
          const areaAction=result.watercourse?"Fluss suchen":pinSearch?(result.canCreateArea?"Als Fläche erstellen":"Keine Fläche verfügbar"):"";
          item.setAttribute("aria-label",[title.textContent,distinction,category+distance,areaAction].filter(Boolean).join(", "));
        }else heading.append(title);
        const kind=this.kindOf(result);
        if(kind?.label){
          const badge=this.document.createElement("span");
          badge.className="result-kind";
          badge.textContent=kind.symbol+" "+kind.label;
          heading.append(badge);
        }
        const detail=this.document.createElement("small");
        detail.textContent=this.detailOf(result);
        item.append(heading);
        if(!detailed)item.append(detail);
        if(!detailed&&duplicateNotes[index]){
          const coords=this.document.createElement("span");
          coords.className="result-coordinates";
          coords.textContent=duplicateNotes[index];
          item.append(coords);
        }
        item.addEventListener("click",()=>{
          this.onChoose(result);
          this.releaseHierarchyPress();
        });
        if(dualAction){
          const row=this.document.createElement("div");
          row.className="result-area-actions";
          if(pinSearch)row.classList.add("result-pin-search");
          if(root.Pin2MapAreaHierarchy?.isGeographic(result.categoryId))
            row.classList.add("result-area-geographic");
          const pin=this.document.createElement("button");
          pin.type="button";
          pin.className="result result-area-pin-action";
          pin.setAttribute("data-hierarchy-key",hierarchyKey+"|pin");
          pin.setAttribute("aria-label",title.textContent+" als Pin erstellen"+(distinction?", "+distinction:""));
          if(distinction)pin.title=distinction;
          pin.append(this.objectIcons.element("pin",this.document,this.icons));
          pin.addEventListener("click",()=>{
            this.onChoose(result,"pin");
            this.releaseHierarchyPress();
          });
          row.append(item,pin);
          items.append(row);
        }else if(river){
          const row=this.document.createElement("div");
          row.className="result-area-actions result-pin-search result-river-search";
          row.append(item);
          items.append(row);
        }else items.append(item);
      });
      if(message){
        const notice=this.document.createElement("div");
        notice.className="message";
        notice.textContent=message;
        items.append(notice);
      }
      for(const action of actions){
        const button=this.document.createElement("button");
        button.type="button";
        button.className="result result-search-alternative";
        if(action.river){
          button.classList.add("result-search-river-action");
          button.append(this.objectIcons.element("river",this.document,this.icons));
        }
        button.append(action.label);
        button.addEventListener("click",action.run);
        items.append(button);
      }
      if(loading){
        const notice=this.document.createElement("p");
        notice.className="message results-loading";
        notice.setAttribute("role","status");
        notice.textContent="Weitere Flächen werden gesucht …";
        items.append(notice);
      }
      this.container.append(items);
      this.hierarchyItems=(hierarchyResults||results.some(row=>row.geographicResult))?items:null;
      this.pinResults=results.some(row=>row.__featureType==="pinSearch"||row.geographicResult);
      this.fullHeight=hierarchyResults||this.pinResults||results[0]?.__featureType==="river";
      if(!results.length||!results.every(result=>result.__featureType||result.geographicResult))this.container.append(this.cancelFooter());
      this.container.classList.remove("hidden");
      this.syncWidth();
      if(previous){this.restoreHierarchy(previous,items);return;}
      // Predecessor: first result is the keyboard selection on opening.
      // Avoid forcing virtual keyboards or changing touch focus.
      const choices=this.choices();
      const first=(this.pinResults&&choices.find(button=>button.classList.contains("result-area-pin-action")))||choices[0];
      if(first){
        first.classList.add("is-keyboard-selected");
        if(!root.matchMedia?.("(pointer: coarse)")?.matches)
          first.focus?.({preventScroll:true});
      }
    }
  }
  root.Pin2MapSearchResultsView=SearchResultsView;
  if(typeof module!=="undefined"&&module.exports)module.exports=SearchResultsView;
})(typeof window!=="undefined"?window:globalThis);
