"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  const prefix=id=>"grid:"+id+":";
  const maximum=8;
  class OfflineMapQueue {
    constructor({store,connection,change,installed,request,notice,release,restoreDisplay}){
      Object.assign(this,{store,connection,change,installed,request,notice,release,restoreDisplay});
      this.waiting=[];this.paused=new Map();
      connection.watch(()=>this.check());
    }
    check(){
      const job=this.active;
      if(job&&this.connection.policy(job.grant)!=="allow"){
        job.reason="Verbindung geändert. Zum Fortsetzen erneut tippen.";
        job.abort.abort();
      }
    }
    async restore(){
      const saved=await this.store.unfinished();
      for(const [id,job] of this.paused)if(!job.abort)this.paused.delete(id);
      for(const state of saved){
        const {id,field}=state;
        if(!field||this.find(id))continue;
        this.paused.set(id,{id,field,name:state.name,progress:state.resources.length,
          reason:"Teilstand vorhanden",exhausted:state.budget.bytes>48000000});
      }
      this.change();
    }
    forField(field){
      const matches=job=>job&&(job.id===field.id||job.field.style===field.style&&
        job.field.z===field.z&&job.field.x===field.x&&job.field.y===field.y);
      const job=matches(this.active)?this.active:this.waiting.find(matches);
      const pause=this.paused.get(field.id)||Array.from(this.paused.values()).find(matches);
      return {job,pause};
    }
    find(id){
      return this.active?.id===id?this.active:this.waiting.find(j=>j.id===id);
    }
    cancel(id){
      if(this.active?.id===id)this.active.abort.abort();
      else this.waiting=this.waiting.filter(j=>j.id!==id);
      this.change();
    }
    enqueue(field,grant,existing){
      const id=existing?.id||field.id;
      if(this.find(id))return false;
      if(this.waiting.length+(this.active?1:0)>=maximum)throw new Error("Acht Aufträge aktiv. Bitte warten oder ein Feld abbrechen.");
      const job={field,id,grant,existing,abort:new AbortController()};
      this.waiting.push(job);
      this.change();void this.drain();
      return true;
    }
    async discard(id){
      await new root.Pin2MapOfflineMapService(this.store).discard(prefix(id));
      this.paused.delete(id);this.change();
    }
    async drain(){
      if(this.active)return;
      while(this.waiting.length){
        const job=this.active=this.waiting.shift();
        try{
          this.change();
          const policy=this.connection.policy(job.grant);
          if(policy!=="allow")throw new Error("Verbindung prüfen und erneut tippen.");
          const service=new root.Pin2MapOfflineMapService(this.store,this.request,()=>this.connection.policy(job.grant)==="allow");
          await service.lock(()=>this.run(service,job));
          this.paused.delete(job.id);
          job.status=null;
          await this.installed();
        }catch(error){
          if(job.released)this.restoreDisplay();
          job.reason=job.reason||(error.name==="AbortError"?"Angehalten":error.name==="QuotaExceededError"?
            "Speicher voll":error.message);
          job.exhausted=/Downloadlimit|Größenlimit/.test(job.reason);
          this.paused.set(job.id,job);
          this.notice(job.reason);
        }finally{
          this.active=null;this.change();
        }
      }
    }
    async run(service,job){
      const {id,field,existing,abort:{signal}}=job;
      const scope=prefix(id);
      signal.throwIfAborted();
      const checkpoint=await this.store.pending(scope+"state");
      let input=null;
      if(!checkpoint){
        const packages=await service.verified(field.style);
        signal.throwIfAborted();
        if(!existing&&grid.coverage(field,grid.index(packages)).state==="complete")return;
        // An existing ID with damaged bytes must be replaced transactionally.
        // Never overwrite an unrelated archive occupying the same identifier.
        const stored=packages.find(pkg=>pkg.id===id);
        if(stored&&(!existing&&(stored.origin!=="openfreemap-public"||stored.style!==field.style||
          stored.detail?.join()!==field.part.detail.join())))throw new Error("Kartenfeld-ID bereits vergeben.");
        const replacement=existing||stored;
        if(stored?.reserved||existing?.reserved)throw new Error("Das Kartenpaket ist reserviert.");
        const meta=await service.source(signal);
        if(meta.max!==14||meta.min>field.part.min)throw new Error("Geänderte Zoomstufen beim Anbieter.");
        input={field,id,part:field.part,style:field.style,meta,region:field.label,
          name:replacement?.name||"Kartenfeld "+field.label,automatic:false,
          expected:replacement&&{date:replacement.date,name:replacement.name}};
      }
      await root.navigator.storage?.persist?.().catch(()=>false);
      await service.transfer(input,signal,p=>{job.status=p;this.change();},scope,async()=>{job.released=await this.release(id);});
    }
  }
  root.Pin2MapOfflineMapQueue=OfflineMapQueue;
})(globalThis);
