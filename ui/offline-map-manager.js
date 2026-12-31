"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  class OfflineMapManager {
    constructor(controller,storage,style,closeMenus){
      this.controller=controller;
      this.closeMenus=closeMenus;
      this.view=controller.view;
      this.map=controller.map;
      this.dialog=controller.dialog;
      this.style=()=>controller.current?null:style()?.split("openfreemap-")[1]||null;
      this.grid=new root.Pin2MapOfflineGridView(this);
      this.connection=new root.Pin2MapOfflineMapConnection(storage);
      this.options();
    }
    options(){
      const view=this.view;
      const controls=view.node("div",null,"offline-options");
      const enter=view.node("button","Offline-Karten verwalten","secondary offline-entry");
      enter.onclick=()=>this.open();
      const policy=view.node("select",null,"settings-field");
      policy.setAttribute("aria-label","Verbindung für Kartendownloads");
      for(const [key,name] of [["ask","Bei Mobilfunk nachfragen"],["wifi","Nur über WLAN laden"],["always","Immer erlauben"]])
        policy.add(new Option(name,key));
      policy.value=this.connection.mode;
      policy.onchange=()=>{
        try{this.connection.mode=policy.value;this.queue?.check();}
        catch{policy.value=this.connection.mode;view.message.textContent="Einstellung konnte nicht gespeichert werden.";}
      };
      this.pending=view.node("button","Pausierte Downloads","secondary");
      this.pending.hidden=true;
      this.pending.onclick=()=>this.showPending();
      this.route=view.node("button","Streckenraster","secondary");
      this.route.onclick=()=>this.routes();
      controls.append(policy,this.route,this.pending);
      view.prepare.textContent="Erweiterte Planung";
      controls.append(view.prepare);
      view.totals.before(enter,controls);
    }
    async initialize(){
      const store=await this.controller.storage();
      if(!this.queue){
        this.queue=new root.Pin2MapOfflineMapQueue({store,connection:this.connection,
          release:id=>this.map.releaseOfflineDisplay([id]),restoreDisplay:()=>this.controller.onRestore(),
          change:()=>{this.pending.hidden=![...this.queue.paused.keys()].some(id=>!this.queue.find(id));this.grid.refresh();},
          installed:()=>this.reload(true),notice:message=>this.grid.notice(message)});
      }
      return store;
    }
    async catalog(style){
      const library=await this.controller.storage();
      const packages=await (await this.controller.service()).verified(style);
      return {groups:grid.index(packages),library};
    }
    get bytes(){
      if(this.installedBytes==null)return null;
      const partial=new Map(this.partialBytes);
      for(const job of [...this.queue.paused.values(),this.queue.active])
        if(job?.status)partial.set(job.id,job.status.stored);
      return this.installedBytes+[...partial.values()].reduce((a,b)=>a+b,0);
    }
    async reload(redraw=false){
      const db=await this.initialize();
      const version=this.version=(this.version||0)+1;
      const packages=await (await this.controller.service()).verified();
      const saved=await db.unfinished();
      if(this.version!==version)return;
      this.packages=packages;
      this.groups=grid.index(packages);
      this.installedBytes=root.Pin2MapOfflineMapInventory.inventory(packages).unique;
      this.partialBytes=new Map(saved.map(s=>[s.id,s.resources.reduce((t,row)=>t+row.bytes,0)]));
      if(!this.queue.active)await this.queue.restore();
      this.grid.draw();
      if(this.dialog.open)this.view.setPackages(await this.controller.packages());
      if(redraw&&this.style()&&!this.map.refreshOfflineDisplay())this.controller.onRestore();
    }
    async open(areas){
      this.dialog.close();
      this.closeMenus();
      let suggested;
      if(areas){
        suggested=new Set();
        for(const area of areas)for(let z=0;z<=14;z++)
          for(const key of root.Pin2MapOfflineMapCoverage.plan(area,z,z))suggested.add(key);
      }
      this.grid.open(suggested);
      try{await this.reload();}catch(e){this.grid.notice(e.message);}
    }
    async routes(){
      try{
        const routes=this.controller.getSources().filter(c=>c.area.kind==="corridor");
        const option=await this.ask("Streckenraster","Die Markierung zeigt nur den Bedarf. Jedes Feld einzeln laden.",
          routes.map(({name},i)=>[String(i),name]));
        if(option!==null)await this.open([routes[+option].area]);
      }catch(e){this.view.message.textContent=e.message;}
    }
    ask(title,text,actions){
      const view=this.view;
      const dialog=view.node("dialog",null,"offline-detail");
      dialog.setAttribute("aria-label",title);
      dialog.append(view.node("h2",title),view.node("p",text));
      for(const [key,name] of [...actions,["","Abbrechen"]]){
        const button=view.node("button",name,"secondary"+(key==="delete"?" danger":""));
        if(!key)button.autofocus=true;
        button.onclick=()=>dialog.close(key);dialog.append(button);
      }
      this.view.document.body.append(dialog);
      return new Promise(resolve=>{
        dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue||null);};
        dialog.showModal();
      });
    }
    async authorize(estimate){
      const connection=this.connection,policy=connection.policy();
      if(policy==="offline")throw new Error("Offline. Bei Verbindung erneut tippen.");
      if(policy==="blocked")throw new Error("WLAN nicht sicher erkannt. Unter Einstellungen → Offline-Karten die Verbindung wählen.");
      if(policy==="allow")return {grant:null};
      const type=connection.transport();
      const answer=await this.ask(type==="unknown"?"Verbindungstyp nicht ermittelbar":"Mobile Daten verwenden?",
        "Geschätzt "+this.view.size(estimate)+" für diesen Bereich. Maximal 50 MB pro Download.",
        [["once","Laden"],["session","Mobilfunk für diese Sitzung erlauben"]]);
      if(!answer)return null;
      if(connection.transport()!==type)throw new Error("Verbindung geändert. Bitte erneut tippen.");
      if(answer==="session")connection.session=type;
      return {grant:type};
    }
    async choose(field){
      const queue=this.queue;
      if(!queue||!this.packages)throw new Error("Bibliothek wird geprüft.");
      const {job,pause}=queue.forField(field);
      if(job){queue.cancel(job.id);return;}
      if(pause)return this.resume(pause);
      const coverage=grid.coverage(field,this.groups);
      if(coverage.state==="complete")return this.details(field,coverage.group);
      const consent=await this.authorize(coverage.estimate);
      if(consent)queue.enqueue(field,consent.grant);
    }
    async details(field,group){
      const keys=new Set(field.part.detail.map(k=>"tile/"+k));
      const pkgs=group.packages.filter(p=>p.resources.some(r=>keys.has(r.key)));
      const index=pkgs.length===1?"0":await this.ask("Kartenpakete","Mehrere Pakete decken das Feld ab.",
        pkgs.map((p,i)=>[String(i),p.name]));
      if(index===null)return;
      const pkg=pkgs[+index];
      const inventory=root.Pin2MapOfflineMapInventory.inventory(this.packages,[pkg.id]);
      const info=[pkg.name,pkg.region,pkg.style+" · Z"+pkg.min+"–"+pkg.max+" · "+pkg.detail.length+" Detailkacheln",
        "Datenstand "+pkg.revision.slice(0,8)+" · "+this.view.size(root.Pin2MapOfflineMapInventory.inventory([pkg]).unique),
        pkg.reserved?"Reserviert und geschützt":"Beim Löschen frei "+this.view.size(inventory.freeable)].join("\n");
      const action=await this.ask("Kartenfeld verfügbar",info,pkg.reserved?[]:
        [["update","Paket aktualisieren"],["delete","Paket löschen"]]);
      if(action==="delete"){
        const approved=await this.ask("Ganzes Paket löschen?",pkg.name+" · Frei werden "+this.view.size(inventory.freeable)+
          ". Gemeinsam genutzte Inhalte bleiben erhalten. Reservierte Pakete sind geschützt.",[["delete","Löschen"]]);
        if(approved){
          await this.controller.delete([pkg.id],inventory.freeable);
          await this.reload();
        }
      }
      if(action==="update"){
        const part=root.Pin2MapOfflineMapPlan.section(pkg.detail,pkg.min,pkg.style==="liberty");
        const consent=await this.authorize(Math.min(50000000,2000000+part.tiles.length*100000));
        if(consent)this.queue.enqueue({...field,id:pkg.id,part,label:pkg.region},consent.grant,pkg);
      }
    }
    async resume(job){
      const actions=job.exhausted?[]:[["resume","Fortsetzen"]];
      actions.push(["delete","Teilstand verwerfen"]);
      const result=await this.ask(job.name||job.field.label,job.reason+(job.exhausted?
        " Für einen kleineren Bereich näher heranzoomen.":""),actions);
      if(result==="delete"){
        await this.queue.discard(job.id);await this.reload();
      }else if(result){
        const consent=await this.authorize(grid.coverage(job.field,this.groups).estimate);
        if(consent)this.queue.enqueue(job.field,consent.grant,job.existing);
      }
    }
    async showPending(){
      try{
        const jobs=[...this.queue.paused.values()].filter(job=>!this.queue.find(job.id));
        const key=await this.ask("Pausierte Downloads","Bitte einen Teilstand wählen.",
          jobs.map(({field,name},i)=>[String(i),name||field.label]));
        if(key!==null)await this.resume(jobs[+key]);
      }catch(error){this.view.message.textContent=error.message;}
    }
  }
  root.Pin2MapOfflineMapManager=OfflineMapManager;
})(globalThis);
