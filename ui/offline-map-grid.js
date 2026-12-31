"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  const labels={unavailable:["lock-keyhole","OpenFreeMap wählen"],complete:["check","Verfügbar"],active:["download","Lädt"],waiting:["clock","Wartet"],
    partial:["download","Teilweise"],missing:["download","Laden"],paused:["refresh-cw","Fortsetzen"],overview:["zoom-in","Zoomen"]};
  class OfflineGridView {
    constructor(owner){
      this.owner=owner;this.map=owner.map;this.doc=owner.dialog.ownerDocument;
      this.node=(...args)=>owner.view.node(...args);
      this.cells=new Map();
    }
    open(suggested){
      if(this.layer)return;
      this.suggested=suggested;
      const node=this.node,container=this.map.getContainer();
      this.head=node("section",null,"offline-grid-head");
      this.totals=node("div");this.totals.setAttribute("role","status");
      const close=this.owner.view.action("x","Offline-Karten schließen",()=>this.close());
      this.head.append(node("strong","Offline-Karten"),this.totals,close);
      this.message=node("div",null,"offline-grid-message");
      this.message.setAttribute("role","status");
      this.layer=node("div",null,"offline-grid");
      this.layer.setAttribute("role","group");
      this.layer.setAttribute("aria-label","Kartenfelder");
      this.doc.body.classList.add("offline-grid-open");
      container.append(this.layer);
      this.doc.body.append(this.head,this.message);
      this.cleanup=new AbortController();
      const {signal}=this.cleanup;
      this.doc.addEventListener("keydown",event=>{
        if(event.key==="Escape"&&!this.doc.querySelector("dialog[open]")){
          event.preventDefault();event.stopPropagation();this.close();
        }
      },{signal,capture:true});
      const invalidate=()=>{this.press=null;clearTimeout(this.tap);};
      this.stop=this.map.on("move zoom resize",()=>{
        invalidate();
        if(!this.frame)this.frame=root.requestAnimationFrame(()=>{this.frame=null;this.draw();});
      });
      this.layer.addEventListener("pointerdown",e=>{
        this.press=null;
        if(!e.isPrimary||e.button!==0){invalidate();return;}
        const target=e.target.closest(".offline-grid-cell");
        if(!target)return;
        if(this.last&&performance.now()-this.last.at<340&&Math.hypot(e.clientX-this.last.x,e.clientY-this.last.y)<30){
          invalidate();this.last=null;return;
        }
        this.press={x:e.clientX,y:e.clientY,id:e.pointerId,at:performance.now(),target};
      });
      this.doc.addEventListener("pointermove",e=>{
        if(this.press&&Math.hypot(e.clientX-this.press.x,e.clientY-this.press.y)>7)this.press=null;
      },{signal,capture:true});
      this.doc.addEventListener("pointerup",e=>{
        const press=this.press;this.press=null;
        if(!press||e.pointerId!==press.id||performance.now()-press.at>=480||
          Math.hypot(e.clientX-press.x,e.clientY-press.y)>7||!press.target.contains(this.doc.elementFromPoint(e.clientX,e.clientY)))return;
        this.last={...press,at:performance.now()};
        const action=()=>{if(this.layer&&press.target.isConnected)this.activate(press.target);};
        // A second nearby tap cancels the tentative first tap. Distinct cells
        // retain their own actions, including quick consecutive queue entries.
        this.tap=setTimeout(action,340);
      },{signal,capture:true});
      for(const type of ["pointercancel","wheel"])this.layer.addEventListener(type,invalidate);
      this.layer.addEventListener("touchstart",e=>{if(e.touches.length>1)invalidate();},{passive:true});
      this.layer.addEventListener("click",event=>{
        event.stopPropagation();
        const target=event.target.closest(".offline-grid-cell");
        if(event.detail===0&&target&&!event.pointerType)this.activate(target);
      });
      for(const type of ["dblclick","contextmenu"])this.layer.addEventListener(type,e=>{
        e.preventDefault();e.stopPropagation();invalidate();
      });
      this.resize=new ResizeObserver(()=>this.draw());
      this.resize.observe(this.head);
      this.draw();close.focus({preventScroll:true});
    }
    close(){
      if(!this.layer)return;
      this.stop();this.resize.disconnect();this.cleanup.abort();clearTimeout(this.tap);clearTimeout(this.messageTimer);
      root.cancelAnimationFrame(this.frame);this.frame=null;this.press=this.last=null;
      this.head.remove();this.layer.remove();this.message.remove();this.layer=null;
      this.cells.clear();this.doc.body.classList.remove("offline-grid-open");
      this.doc.getElementById("basemapButton")?.focus({preventScroll:true});
    }
    notice(text){
      if(!this.layer)return;
      clearTimeout(this.messageTimer);this.message.textContent=text;
      this.draw();
      this.messageTimer=setTimeout(()=>{
        if(this.layer){this.message.textContent=this.hint();this.draw();}
      },5000);
    }
    hint(){
      return !this.owner.style()?"Für Downloads in der Kartenwahl einen OpenFreeMap-Stil wählen.":
        this.suggested?"Markierte Felder entlang der Strecke einzeln laden.":"";
    }
    activate(button){
      if(button.classList.contains("clipped")||this.doc.querySelector("dialog[open]"))return;
      const field=button.field;
      if(!field.style){this.notice(this.hint());return;}
      if(!field.part){
        const [lat,lng]=field.center;
        this.map.setView({center:{lat,lng},zoom:Math.max(10,field.z+1)},{animate:false});
        return;
      }
      if(!this.owner.style()){this.notice(this.hint());return;}
      this.owner.choose(field).catch(e=>this.notice(e.message));
    }
    draw(){
      if(!this.layer)return;
      const camera=this.map.offlineCamera();
      if(!this.message.textContent)this.message.textContent=this.hint();
      const edge=Math.max(this.head.getBoundingClientRect().bottom,this.message.getBoundingClientRect().bottom)+4;
      const keep=new Set();
      const limit=camera.height-Math.max(30,camera.bottomInset+3);
      for(const f of grid.visible(camera,this.owner.style())){
        const x=Math.max(0,f.left),y=Math.max(0,f.top);
        const width=Math.min(f.left+f.width,camera.width)-x,height=Math.min(f.top+f.height,camera.height)-y;
        if(width<=0||height<=0)continue;
        let button=this.cells.get(f.key);
        if(!button){
          button=this.node("button",null,"offline-grid-cell");
          button.type="button";button.dataset.id=f.id;
          this.cells.set(f.key,button);this.layer.append(button);
        }
        button.field=f;keep.add(f.key);
        const visibleTop=Math.max(edge,y);
        const bottom=Math.min(y+height,limit);
        const room=bottom-visibleTop;
        const small=width<72||room<64;
        button.classList.toggle("clipped",small);
        button.tabIndex=small?-1:0;
        button.setAttribute("aria-hidden",String(small));
        Object.assign(button.style,{left:x+"px",top:y+"px",width:width+"px",height:height+"px",
          paddingTop:Math.min(height,visibleTop-y)+"px",paddingBottom:Math.max(0,y+height-bottom)+"px"});
        button.classList.toggle("suggested",!!this.suggested?.has(f.z+"/"+f.x+"/"+f.y));
        button.coverage=grid.coverage(f,this.owner.groups||[]);
      }
      for(const [key,button] of this.cells)if(!keep.has(key)){button.remove();this.cells.delete(key);}
      this.refresh();
    }
    refresh(){
      if(!this.layer)return;
      const {queue,view,bytes}=this.owner;
      const paused=queue?[...queue.paused.keys()].filter(id=>!queue.find(id)).length:0;
      const jobs=[queue?.active?"1 lädt":"",queue?.waiting.length?queue.waiting.length+(queue.waiting.length===1?" wartet":" warten"):"",
        paused?paused+" pausiert":""].filter(Boolean).join(" · ");
      this.totals.textContent=(bytes==null?"Prüfe …":view.size(bytes))+(jobs?"\n"+jobs:"");
      for(const button of this.cells.values()){
        const {field,coverage}=button;
        const {job,pause}=queue?.forField(field)||{};
        const state=!field.style?"unavailable":!field.part?"overview":job?job===queue.active?"active":"waiting":pause?"paused":coverage.state;
        const progress=job?.status;
        const count=progress?progress.tiles+"/"+progress.total:"";
        const [icon,label]=labels[state];
        const description=state==="overview"&&coverage.state==="partial"?"Teilweise · Zoomen":
          state==="paused"&&pause.exhausted?"Teilen":label;
        const key=state+description+count+this.owner.style();
        if(button.rendered===key)continue;
        button.rendered=key;button.dataset.state=state;
        const instruction=job?" · Abbrechen":"";
        button.setAttribute("aria-label","Kartenfeld "+field.label+" · "+description+" "+count+instruction);
        const badge=this.node("span",null,"offline-grid-badge");
        badge.append(root.Pin2MapIcons.svg(icon,this.doc));
        if(["paused","partial","overview","active"].includes(state))
          badge.append(this.node("small",count||description));
        if(state==="active"){
          const bar=this.node("progress");
          if(progress){bar.max=progress.total;bar.value=progress.tiles;}
          badge.append(bar);
        }
        button.replaceChildren(badge);
      }
    }
  }
  root.Pin2MapOfflineGridView=OfflineGridView;
})(globalThis);
