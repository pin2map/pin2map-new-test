"use strict";
(function(root){
  const plan=root.Pin2MapOfflineMapPlan;
  const position=coords=>coords.map(n=>n.toFixed(3)).join(", ");
  function begin(controller,service,choices,existing,pending){
    const view=controller.view,doc=view.document;
    const node=(...args)=>view.node(...args);
    const dialog=node("dialog",null,"offline-map-library offline-preparation");
    dialog.setAttribute("aria-label","Offline-Karte vorbereiten");
    const header=node("header",null,"panel-head");
    header.append(node("h2","Offline-Karte vorbereiten"),view.action("x","Schließen",()=>dialog.close()));
    const body=node("div",null,"offline-plan-body");
    const status=node("p",null,"offline-map-message");
    status.setAttribute("role","status");
    const start=node("button","Kartenmaterial herunterladen","offline-start");
    start.disabled=true;
    const stop=node("button","Abbrechen","secondary");
    stop.hidden=true;
    const discard=node("button","Unvollständigen Abschnitt verwerfen","secondary");
    discard.hidden=true;
    dialog.append(header,body,status,start,stop,discard);
    doc.body.append(dialog);
    dialog.showModal();
    let abort=new AbortController(),parts=[],meta,estimate,working=false,verified=[];
    dialog.addEventListener("close",()=>{
      if(dialog.returnValue==="preview"){dialog.returnValue="";return;}
      abort.abort();controller.mark(null);dialog.remove();
    });
    stop.onclick=()=>abort.abort();
    discard.onclick=async()=>{
      try{await service.discard();dialog.close();}catch(e){status.textContent=e.message;}
    };
    function field(title,el){
      const label=node("label",title);
      label.append(el);body.append(label);
      el.setAttribute("aria-label",title);
      return el;
    }
    function select(title,options){
      const el=field(title,node("select",null,"settings-field"));
      for(const [key,name] of options)el.add(new Option(name,key));
      return el;
    }
    const source=select("Bereich",choices.map((item,i)=>[i,item.name]));
    const name=field("Paketname",node("input",null,"settings-field"));
    name.maxLength=180;
    const style=select("Kartenstil",[["liberty","Liberty"],["bright","Bright"],["positron","Positron"]]);
    const width=select("Umgebung der Strecke",[1,2,3,5].map(k=>[k*1000,"±"+k+" km"]));
    const zoom=node("div",null,"offline-zoom");body.append(zoom);
    const low=select("Zoom von",[]),high=select("bis",[]);
    zoom.append(low.parentNode,high.parentNode);
    const scale=select("Abschnittsgröße",[[96,"Standard"],[32,"Klein"],[8,"Sehr klein"],[1,"Einzelne Detailkachel"]]);
    const segment=select("Abschnitt",[]);
    const info=node("div",null,"offline-map-totals");
    const note=node("small","Jeden Teil einzeln starten. Pro Download höchstens 3.000 Kacheln und 50 MB. Kein Export öffentlicher OpenFreeMap-Pakete bis zur Klärung der Rechte.");
    body.append(info,note);
    const preview=node("button","Auf Karte prüfen","secondary");
    body.insertBefore(preview,info);
    preview.onclick=()=>{
      dialog.close("preview");
      controller.dialog.close();
      controller.preview(parts[+segment.value],()=>{controller.open();dialog.showModal();});
    };
    function details(){
      const part=parts[+segment.value];
      const cached=new Set(verified.filter(p=>p.available&&p.revision===meta.revision&&p.origin==="openfreemap-public")
        .flatMap(pkg=>pkg.resources.filter(r=>r.kind==="tile").map(r=>r.key)));
      const known=part.tiles.filter(k=>cached.has(k)).length;
      const area=choices[+source.value];
      info.textContent=[area?.length?area.length.toFixed(1)+" km · "+area.area.chains.length+" Linien (ohne Lückenfüllung)":"",
        "Mitte "+position(part.center)+" · "+meta.revision.slice(0,8),
        part.tiles.length+" Kacheln · "+known+" lokal gefunden. Datenstand wird beim Start geprüft.",
        "Schätzung ca. "+view.size(2000000+(part.tiles.length-known)*100000)+" · Umfang abhängig von Beschriftung und Dichte",
        estimate?"Frei ca. "+view.size(Math.max(0,estimate.quota-estimate.usage)):"Freier Speicher unbekannt"].filter(Boolean).join("\n");
      start.disabled=false;preview.disabled=false;
      controller.mark(part);
    }
    function update(){
      if(!meta||working)return;
      const choice=choices[+source.value];
      start.disabled=true;preview.disabled=true;
      status.textContent="";info.textContent="";
      controller.mark(null);
      width.parentNode.hidden=choice.area.kind!=="corridor"||!!existing;
      segment.replaceChildren();
      try{
        if(+low.value>+high.value)throw new Error("Die erste Zoomstufe muss kleiner oder gleich der letzten sein.");
        parts=existing?[plan.section(existing.detail,existing.min,existing.style==="liberty")]:
          plan.sections({...choice.area,radiusMeters:+width.value},+low.value,+high.value,style.value==="liberty",+scale.value);
        if(parts.length>2000)throw new Error("Zu viele Abschnitte.");
        parts.forEach((part,i)=>segment.add(new Option((i+1)+" / "+parts.length+" · "+position(part.center)+" · "+part.tiles.length+" Kacheln",i)));
        segment.parentNode.hidden=parts.length<2;
        details();
      }catch(e){status.textContent=e.message+" Bitte näher heranzoomen oder einen kleineren Bereich wählen.";}
    }
    source.onchange=()=>{
      const item=choices[+source.value];
      name.value=existing?.name||item.name;
      width.value=item.area.radiusMeters||2000;update();
    };
    for(const el of [style,width,low,high,scale])el.onchange=update;
    segment.onchange=details;
    function resume(state){
      pending=state;
      for(const child of body.children)child.hidden=child!==info&&child!==note;
      info.textContent=state.name+" · "+state.style+" · "+position(state.part.center)+"\n"+
        state.resources.length+" Ressourcen gespeichert · "+view.size(state.budget.bytes)+" angerechnet";
      start.textContent="Fortsetzen";start.disabled=false;discard.hidden=false;
      controller.mark(state.part);
    }
    start.onclick=async()=>{
      if(working||(!pending&&!name.value.trim())){status.textContent="Bitte einen Paketnamen eingeben.";return;}
      const estimateBytes=Math.min(50000000,2000000+(pending?.part||parts[+segment.value]).tiles.length*100000);
      try{
        const approval=await controller.manager.authorize(estimateBytes);
        if(!approval)return;
        service=await controller.service(approval.grant);
      }catch(error){status.textContent=error.message;return;}
      working=true;body.inert=true;stop.hidden=false;discard.hidden=true;start.hidden=true;
      abort=new AbortController();
      try{
        const persisted=await root.navigator.storage?.persist?.().catch(()=>false);
        const part=parts[+segment.value];
        if(!pending){
          meta=await service.metadata(abort.signal);
          if(meta.max<part.max||meta.min>part.min)throw new Error("Zoomstufen nicht verfügbar.");
        }
        const input=pending?null:{id:existing?.id||root.crypto.randomUUID(),part,meta,
          name:name.value.trim()+(parts.length>1?" · Teil "+(+segment.value+1):""),style:style.value,
          automatic:false,region:position(part.center),expected:existing&&{date:existing.date,name:existing.name}};
        const pkg=await service.download(input,abort.signal,({verified,tiles,total,bytes})=>{
          status.textContent=tiles+" / "+total+" Kacheln · "+verified+" Ressourcen · "+view.size(bytes);
        }, "",()=>controller.map.releaseOfflineDisplay([input?.id||pending.id]));
        view.setPackages(await controller.packages());
        void controller.manager.reload(true);
        status.textContent=pkg.name+" gespeichert."+(persisted?"":" Browser kann lokale Daten entfernen.");
        if(parts.length>1&&!pending){
          segment.selectedOptions[0].textContent+=" ✓";
          details();start.disabled=true;
        }else{
          view.message.textContent=status.textContent;
          dialog.close();
        }
      }catch(e){
        if(existing||pending?.expected)controller.onRestore();
        const state=await service.store.pending("state");
        if(state&&dialog.open)resume(state);
        status.textContent=e.name==="AbortError"?"Download angehalten.":e.name==="QuotaExceededError"?
          "Speicher voll. Vorhandene Karten bleiben erhalten.":e.message;
      }finally{stop.hidden=true;start.hidden=false;body.inert=false;working=false;}
    };
    if(pending){resume(pending);return;}
    status.textContent="Speicher wird geprüft …";body.hidden=true;
    (async()=>{
      estimate=await root.navigator.storage?.estimate?.().catch(()=>null);
      // Planning is local. Resolve and verify the edition only on explicit start.
      verified=await service.verified();
      const revisions=verified.filter(p=>p.available).map(p=>p.revision).sort();
      meta={min:0,max:14,revision:revisions.at(-1)||"offen"};
      if(!dialog.open)return;
      for(let z=meta.min;z<=meta.max;z++)for(const el of [low,high])el.add(new Option(z,z));
      low.value=existing?.min??Math.min(meta.max,Math.max(meta.min,7));high.value=existing?.max??meta.max;
      if(existing){
        if(existing.min<meta.min||existing.max>meta.max)throw new Error("Bisherige Zoomstufen fehlen beim Anbieter.");
        style.value=existing.style;
        for(const el of [source,style,scale])el.parentNode.hidden=true;
        low.disabled=high.disabled=true;name.readOnly=true;
        start.textContent="Kartenpaket aktualisieren";
      }
      body.hidden=false;source.onchange();body.scrollTop=0;
    })().catch(e=>{status.textContent="Datenstand nicht abrufbar. "+e.message;});
  }
  root.Pin2MapOfflineMapPreparation=begin;
})(globalThis);
