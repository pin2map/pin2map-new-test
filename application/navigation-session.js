"use strict";
(function(root){
  const progress=root.Pin2MapNavigationProgress||require("../domain/navigation-progress.js");
  const plan=root.Pin2MapNavigationPlan||require("../domain/navigation-plan.js");
  const geo=root.Pin2MapNavigationGeometry||require("../domain/navigation-geometry.js");
  const stopped=["gap","arrived","paused","ended","resume"];
  function checkpoint(state){
    // Persist only confirmed progress. Never replay a previous position or a
    // pending passage as a new observation after reload.
    const {previous,choices,deviation,passed,passing,confirmed,sampleTime,...value}=state;
    return value;
  }
  class NavigationSession {
    constructor({runtime,service,onChange,onError,now=()=>Date.now()}){
      Object.assign(this,{runtime,service,onChange,onError,now});
      this.writes=Promise.resolve();
    }
    get stage(){return this.record?.journey.stages[0];}
    async saved(){
      const saved=await (await this.service()).store.navigation();
      if(!saved)return null;
      if(!saved.id?.startsWith("nav:")||saved.version!==1||saved.journey?.version!==1)
        throw Error("Navigationsversion nicht unterstützt.");
      plan.freeze(saved.journey);
      return saved;
    }
    async check(journey,style,reservation){
      const areas=plan.areas(journey);
      const shell=await this.runtime.shell(),service=await this.service();
      const outside=areas.some(area=>area.chains.some(c=>c.some(p=>Math.abs(p[0])>85.05112878)));
      if(!style||outside){
        if(reservation)await service.store.reserve(reservation,[]);
        const detail=outside?"Strecke außerhalb der Kartenabdeckung.":"Für Offline-Karten OpenFreeMap wählen.";
        return {ready:false,packages:[],reason:"GPS-Start möglich. "+detail};
      }
      const result=await service.coverage(areas,7,14,style,reservation);
      const ready=shell&&result.state==="complete"&&result.packages.length>0;
      const missing=new Set(result.missing);
      const parts=[];
      if(missing.size){
        for(const area of areas)area.chains.forEach((chain,i)=>{
          if(root.Pin2MapOfflineMapCoverage.plan({...area,chains:[chain]},7,14).some(k=>missing.has("tile/"+k)))parts.push(i+1);
        });
      }
      const detail=missing.size?missing.size+" Kacheln fehlen · Abschnitt "+parts.join(", "):result.reason;
      const reason=ready?"Offline-Karten und App vollständig geprüft.":
        ["GPS-Start möglich.",detail,!shell&&"App offline nicht gesichert."].filter(Boolean).join(" ");
      return {ready,reason,packages:result.packages,revision:result.revision};
    }
    async start({journey,entry,seconds,style,saved,simulation=false}){
      if(this.record||this.starting)throw Error("Navigation läuft bereits.");
      this.starting=true;
      let unlock;
      try{
        unlock=await this.runtime.claim();
        const existing=await this.saved();
        if(existing?.id!==saved?.id)throw Error("Gespeicherte Sitzung hat sich geändert.");
        if(existing){
          ({journey,entry}=existing);
          if(style===undefined)style=existing.style;
        }
        const id=existing?.id||this.runtime.id();
        const state=existing?["gap","arrived"].includes(existing.progress.state)?existing.progress:
          progress.suspend(existing.progress,"locating","Neuen Standort abwarten"):
          progress.initial(journey.stages[0],entry,seconds);
        const record={id,journey,entry,style,version:1,simulation};
        if(!simulation){
          const result=await this.check(journey,style,{id,expectedId:existing?.id,navigation:record,progress:checkpoint(state)});
          record.offlineReady=result.ready;
          record.packages=result.packages;
        }
        this.unlock=unlock;
        this.record=record;
        this.failure=null;this.lastSave=0;
        this.state=state;
        this.replayAt=state.along;
      }catch(error){await unlock?.();throw error;}
      finally{this.starting=false;}
    }
    async discard(saved){
      if(this.record||this.starting)return;
      const unlock=await this.runtime.claim();
      try{
        if((await this.saved())?.id!==saved.id)throw Error("Andere Sitzung aktiv.");
        await (await this.service()).release(saved.id);
      }finally{await unlock();}
    }
    save(){
      const {id,simulation}=this.record;
      if(simulation)return;
      const value=checkpoint(this.state);
      this.lastSave=this.now();
      this.writes=this.writes.then(async()=>{
        const service=await this.service();
        await service.store.navigationCheckpoint(id,value);
      }).catch(e=>{
        if(this.record?.id!==id||this.failure)return;
        this.failure="Offline-Schutz nicht bestätigt. "+e.message;
        this.onChange();
      });
    }
    set(state,force=false){
      const prior=this.state;
      this.state=state;
      if(force||prior.state!==state.state||prior.next!==state.next||
        prior.approach!==state.approach||this.now()-this.lastSave>=5000)this.save();
      this.onChange();
    }
    position(fix){
      if(!this.record||this.record.simulation||this.ending)return;
      if(!fix){this.interrupt();return;}
      this.set(progress.fix(this.stage,this.state,fix,this.now()));
    }
    interrupt(){
      if(!this.record||this.ending)return;
      if(!stopped.includes(this.state.state))this.set(progress.suspend(this.state),true);
      else this.save();
    }
    tick(){
      if(!this.record||this.ending||stopped.includes(this.state.state)||this.state.choices?.length)return;
      const s=this.state,now=this.now();
      if(!this.record.simulation){
        if(now-s.sampleTime>15000&&s.reason!=="GPS unterbrochen")this.interrupt();
        else if(now-this.lastSave>=5000)this.save();
        return;
      }
      const profile=plan.profiles[this.stage.mode],chain=this.stage.chains[s.chain];
      const speed=profile.speed;
      // One synthetic observation each tick, no wall-clock catch-up.
      const [lat,lng]=geo.pointAt(chain,this.replayAt);
      this.replayPoint={lat,lng};
      this.set(progress.fix(this.stage,s,{lat,lng,time:now,speed,accuracy:3},now));
      if(this.state.started&&!this.state.choices)this.replayAt=Math.min(chain.length,this.replayAt+speed);
    }
    pause(){
      if(!this.record||this.ending||["gap","arrived"].includes(this.state.state))return;
      const paused=this.state.state==="paused";
      this.set(progress.suspend(this.state,paused?"locating":"paused",paused?"Standort wird ermittelt":"Pausiert"),true);
    }
    choose(choice){
      if(!this.state.choices?.includes(choice))return;
      if(this.record.simulation)this.replayAt=choice.along;
      this.set(progress.accept(this.state,choice),true);
    }
    nextChain(){
      if(this.state.state!=="gap")return;
      this.replayAt=0;
      this.set(progress.initial(this.stage,{chain:this.state.chain+1,along:0},this.state.seconds),true);
    }
    async end(){
      if(!this.record||this.ending)return;
      this.ending=true;
      try{
        await this.writes;
        if(!this.record.simulation)await (await this.service()).release(this.record.id);
        this.state={state:"ended"};this.record=null;
        this.replayPoint=null;
        await this.unlock();
      }finally{this.ending=false;}
    }
  }
  root.Pin2MapNavigationSession=NavigationSession;
  if(typeof module!=="undefined"&&module.exports)module.exports=NavigationSession;
})(globalThis);
