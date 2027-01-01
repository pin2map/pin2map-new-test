"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  const prefix=id=>"grid:"+id+":";
  const styles=["liberty","bright","positron"];
  class OfflineMapQueue {
    constructor({store,connection,change,installed,request,notice,release,restoreDisplay,refresh}){
      Object.assign(this,{store,connection,change,installed,request,notice,release,restoreDisplay,refresh});
      this.paused=new Map();
      this.plans=new Map();
      connection.watch(()=>this.check());
    }
    check(){
      if(this.active&&this.connection.policy()!=="allow"){
        this.active.reason="Verbindung geändert. Zum Fortsetzen erneut tippen.";
        this.cancel();
      }
    }
    cancel(){
      this.active?.abort.abort();
      this.change();
    }
    async restore(groups=[]){
      const saved=await this.store.unfinished();
      this.paused=new Map(saved.filter(s=>s.field).map(s=>[s.id,s]));
      for(const style of styles){
        if(!this.plans.has(style)){
          const record=await this.store.pending("grid:block:"+style);
          const selection=new grid.Selection(style);
          const fields=record?.fields??saved.filter(s=>s.field&&!s.expected&&s.style===style).map(s=>s.field);
          for(const {z,x,y} of fields)selection.set(grid.cell(style,z,x,y),true);
          this.plans.set(style,{selection,id:record?.id,number:record?.number||Number(!!fields.length)});
        }
        this.replan(style,groups);
      }
      this.change();
    }
    replan(style,groups){
      const plan=this.plans.get(style);
      const {selection}=plan;
      if(groups.some(g=>g.style===style))for(const field of selection.fields())
        if(grid.coverage(field,groups).state==="complete")selection.set(field,false);
      if(!selection.size)plan.number=0;
      plan.estimate=selection.estimate(groups,this.paused.values());
    }
    toggle(field,groups){
      if(this.active)throw new Error("Auswahl nach Blockende wieder möglich.");
      const plan=this.plans.get(field.style);
      if(!plan)throw new Error("Bibliothek wird geprüft.");
      const {selection}=plan;
      const add=selection.state(field)!=="all";
      selection.set(field,add);
      if(add)plan.estimate=selection.estimate(groups,this.paused.values());
      else this.replan(field.style,groups);
      if(plan.id)this.store.saveBlock(field.style,{fields:selection.save(),number:plan.number},plan.id)
        .catch(()=>this.notice("Auswahl nur in diesem Fenster gespeichert."));
      this.change();
    }
    async discard(id){
      await new root.Pin2MapOfflineMapService(this.store).discard(prefix(id));
      this.paused.delete(id);this.change();
    }
    // Only a user action can enter here. No timer, completion handler or
    // connection change can start the next block.
    async start(style,single){
      const plan=this.plans.get(style);
      if(this.active||!single&&!plan?.selection.size)return;
      const number=single?1:plan.number+1;
      const block=this.active={style,number,total:single?1:number-1+plan.estimate.blocks,
        id:root.crypto.randomUUID(),abort:new AbortController(),budget:{bytes:0,tiles:0},single};
      this.change();
      try{
        const service=new root.Pin2MapOfflineMapService(this.store,this.request,()=>this.connection.policy()==="allow");
        await service.lock(async()=>{
          if(this.connection.policy()!=="allow")throw new Error("Verbindung prüfen und erneut tippen.");
          const pause=await this.store.pending("retry");
          if(pause?.until>Date.now())throw new Error("Anbieterpause bis "+new Date(pause).toLocaleTimeString());
          if(!single){
            block.save=()=>this.store.saveBlock(style,{number,fields:plan.selection.save(),id:block.id,budget:block.budget});
            await block.save();
            plan.number=number;plan.id=block.id;
          }
          await root.navigator.storage?.persist?.().catch(()=>false);
          try{await this.run(service,block,plan?.selection);}
          finally{
            if(!single){
              if(block.groups)this.replan(style,block.groups);
              await this.store.saveBlock(style,{number:plan.number,fields:plan.selection.save(),budget:block.budget},block.id);
            }
          }
        });
      }catch(error){
        if(block.released)this.restoreDisplay();
        block.reason||=error.code==="BLOCK_FULL"?"Block beendet. Mit Weiter fortsetzen.":
          error.name==="AbortError"?"Angehalten":error.name==="QuotaExceededError"?"Speicher voll":error.message;
      }finally{
        block.finished=true;
        try{await this.refresh(!!block.installed);}catch(error){block.reason||=error.message;}
        this.active=null;this.change();
        if(block.reason)this.notice(block.reason);
      }
    }
    async run(service,block,selection){
      const {style,single,abort:{signal}}=block;
      const packages=await service.verified(style);
      let groups=block.groups=grid.index(packages);
      const previous=await this.store.unfinished();
      block.partial=new Map();
      for(const job of previous){
        const source=job.resources.find(row=>row.key==="source");
        if(!source)continue;
        for(const row of job.resources)if(row.kind==="tile")
          block.partial.set(source.hash+":"+row.key,{hash:row.hash,key:prefix(job.id)+row.key});
      }
      const resume=previous.filter(s=>s.style===style&&s.field&&!s.expected&&selection?.state(s.field)==="all");
      const targets=single?[single.field]:selection.parts();
      // Finish contained v551 checkpoints first. A deselected child must
      // never authorize the rest of a larger, unfinished job.
      function* tasks(){
        if(!single)for(const state of resume)yield {field:state.field,resumed:state.id};
        for(const field of targets)yield {field};
      }
      for(const {field,resumed} of tasks()){
        signal.throwIfAborted();
        // Choose one compatible family for the entire selected parent. Four
        // separately complete children from different editions are insufficient.
        const parent=!single&&selection.parent(field);
        const area=parent&&parent.z<field.z?grid.cell(style,parent.z,parent.x,parent.y):field;
        const family=grid.coverage(area,groups).group;
        if(!single&&family&&grid.coverage(field,[family]).state==="complete")continue;
        let id=single?.id||resumed||field.id;
        let stored=packages.find(p=>p.id===id);
        if(!single&&!resumed&&stored?.available){
          // A valid older or unrelated package must not be overwritten.
          id=field.id+"_"+block.id;
          stored=null;
        }
        const scope=prefix(id);
        const checkpoint=await this.store.pending(scope+"state");
        if(checkpoint&&(checkpoint.style!==style||checkpoint.id!==id||
          !single&&(checkpoint.expected&&stored?.available||checkpoint.part.detail.join()!==field.part.detail.join())))
          throw new Error("Abweichender Teilstand. Pausierte Downloads prüfen.");
        block.group=family||groups.find(g=>g.style===style);
        const replacement=single?.existing||stored;
        if(stored?.reserved||replacement?.reserved)throw new Error("Das Kartenpaket ist reserviert.");
        if(stored&&!single&&(stored.origin!=="openfreemap-public"||stored.style!==style||
          stored.detail?.join()!==field.part.detail.join()))throw new Error("Kartenfeld-ID bereits vergeben.");
        let input=null;
        if(!checkpoint){
          // A partially local parent must use its pinned edition. Live
          // metadata is needed once for new areas or an explicit update.
          const meta=!single&&family?await service.localSource(family):
            (block.meta??=await service.source(signal,block.budget,block.save));
          if(meta.max!==14||meta.min>field.part.min)throw new Error("Geänderte Zoomstufen beim Anbieter.");
          input={field,id,part:field.part,style,meta,region:field.label,
            name:replacement?.name||"Kartenfeld "+field.label,automatic:false,
            expected:replacement&&{date:replacement.date,name:replacement.name}};
        }
        block.field=field;block.partId=id;block.status=null;
        const manifest=await service.transfer(input,signal,p=>{block.status=p;this.change();},scope,
          async()=>{block.released=await this.release(id);},block);
        manifest.available=true;
        if(stored)packages.splice(packages.indexOf(stored),1);
        packages.push(manifest);
        groups=block.groups=grid.index(packages);
        this.paused.delete(id);
        block.installed=true;block.released=false;block.status=null;
        this.installed(manifest);
      }
    }
  }
  root.Pin2MapOfflineMapQueue=OfflineMapQueue;
})(globalThis);
