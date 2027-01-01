"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  const labels={unavailable:["lock-keyhole","OpenFreeMap wählen"],complete:["check","Verfügbar"],
    active:["download","Lädt"],selected:["check","Gewählt"],mixed:["check","Teilauswahl"],
    partial:["download","Teilweise"],missing:["download","Auswählen"],overview:["zoom-in","Zoomen"]};
  class OfflineGridView {
    constructor(owner){
      this.owner=owner;this.map=owner.map;this.doc=owner.dialog.ownerDocument;
      this.node=(...args)=>owner.view.node(...args);
      this.cells=new Map();
    }
    open(suggested){
      if(this.layer)return;
      this.suggested=suggested;this.lastAction=-Infinity;
      const node=this.node,container=this.map.getContainer();
      this.head=node("section",null,"offline-grid-head");
      this.totals=node("div");this.totals.setAttribute("role","status");
      const close=this.owner.view.action("x","Offline-Karten schließen",()=>this.close());
      const info=node("div");
      info.append(node("strong","Offline-Karten"),this.totals);
      this.action=node("button",null,"offline-grid-action");
      this.action.type="button";
      this.action.onkeydown=event=>{if(event.repeat)event.preventDefault();};
      this.action.onclick=event=>{
        if(event.detail>1||event.detail&&event.timeStamp-this.lastAction<340)return;
        this.lastAction=event.timeStamp;
        if(this.owner.queue?.active)this.owner.queue.cancel();
        else{
          this.notice("");
          this.owner.start();
        }
      };
      this.head.append(info,this.action,close);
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
        // retain their own actions, including quick consecutive selections.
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
      const back=this.onReturn;this.onReturn=null;back?.();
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
        this.suggested?"Markierte Felder entlang der Strecke auswählen.":"";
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
      this.message.style.top=(this.head.getBoundingClientRect().bottom+6)+"px";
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
      const active=queue?.active,plan=queue?.plans.get(this.owner.style());
      const choice=plan?.selection;
      const buttonText=active?"Abbrechen":plan?.number?"Weiter":"Laden";
      if(this.action.textContent!==buttonText){
        this.action.replaceChildren(root.Pin2MapIcons.svg(active?"x":"download",this.doc),buttonText);
      }
      this.action.disabled=active?active.finished||active.abort.signal.aborted:!choice?.size;
      const stored=bytes==null?"Prüfe …":view.size(bytes)+" lokal";
      let text=stored;
      if(!active)this.totals.removeAttribute("aria-label");
      if(active){
        const {number,total,budget}=active;
        text="Block "+number+(total>1?"/~"+total:"")+" · "+view.size(budget.bytes);
        this.totals.setAttribute("aria-label",text+" · "+budget.tiles+" Kachelabrufe");
      }else if(choice?.size){
        const {estimate,number}=plan;
        const remaining="ca. "+Math.ceil(estimate.bytes/1000000)+" MB";
        text=number?"Block "+(number+1)+"/~"+(number+estimate.blocks)+" · "+remaining:
          choice.size+" gewählt · "+remaining+(estimate.blocks>1?" · ~"+estimate.blocks+" Blöcke":"");
      }
      this.totals.textContent=text;
      this.totals.title=stored;
      for(const button of this.cells.values()){
        const {field,coverage}=button;
        const selected=choice?.state(field)||"none";
        const loading=active?.field?.id===field.id;
        const state=!field.style?"unavailable":!field.part?"overview":coverage.state==="complete"?"complete":
          loading?"active":selected==="all"?"selected":selected==="some"?"mixed":coverage.state;
        const progress=loading&&active.status;
        const count=progress?progress.tiles+"/"+progress.total:"";
        const [icon,label]=labels[state];
        const description=state==="overview"&&coverage.state==="partial"?"Teilweise · Zoomen":label;
        const key=state+description+count+this.owner.style()+selected+coverage.state;
        if(button.rendered===key)continue;
        button.rendered=key;button.dataset.state=state;
        if(field.part&&field.style&&state!=="complete")
          button.setAttribute("aria-pressed",selected==="some"?"mixed":String(selected==="all"));
        else button.removeAttribute("aria-pressed");
        const partial=coverage.state==="partial"&&selected!=="none";
        button.setAttribute("aria-label","Kartenfeld "+field.label+" · "+description+" "+count+(partial?" · Teilweise vorhanden":""));
        const badge=this.node("span",null,"offline-grid-badge");
        badge.append(root.Pin2MapIcons.svg(icon,this.doc));
        if(["partial","overview","active","mixed"].includes(state)||partial)
          badge.append(this.node("small",count||(partial&&state==="selected"?"Teilweise":description)));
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
