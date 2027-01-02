"use strict";
(function(root){
  const progress=root.Pin2MapNavigationProgress||require("../domain/navigation-progress.js");
  const plan=root.Pin2MapNavigationPlan||require("../domain/navigation-plan.js");
  const geo=root.Pin2MapNavigationGeometry||require("../domain/navigation-geometry.js");
  const stopped=["gap","arrived","paused","ended","resume"];
  function checkpoint(state){
    // Persist only confirmed progress. Never replay a previous position or a
    // pending passage as a new observation after reload.
    const {previous,choices,deviation,passed,passing,confirmed,sampleTime,measured,...value}=state;
    return value;
  }
  class NavigationSession {
    constructor({runtime,service,calculate,onChange,onError,now=()=>Date.now()}){
      Object.assign(this,{runtime,service,calculate,onChange,onError,now});
      this.options={automatic:true,autoZoom:true,course:false,speech:true};
      const Revisions=root.Pin2MapNavigationRevision||require("./navigation-revision.js");
      this.guidance=root.Pin2MapNavigationGuidance||require("../domain/navigation-guidance.js");
      this.revisions=new Revisions(this);
      this.writes=Promise.resolve();
    }
    get stage(){return this.record?.journey.stages[0];}
    async saved(){
      const saved=await (await this.service()).store.navigation();
      if(!saved)return null;
      if(!saved.id?.startsWith("nav:")||![1,2].includes(saved.version)||saved.journey?.version!==1)
        throw Error("Navigationsversion nicht unterstützt.");
      if(saved.version===1)Object.assign(saved,{version:2,revision:0,original:saved.journey,source:"original"});
      saved.original=plan.migrate(saved.original,saved.returnTo?.progress);
      saved.journey=plan.migrate(saved.journey,saved.progress);
      plan.freeze(saved.original);
      plan.freeze(saved.journey);
      return saved;
    }
    areas(journey,record){
      return [...plan.areas(journey),...record?.returnTo?plan.areas(record.original):[]];
    }
    async check(journey,style,reservation,record=reservation?.navigation||this.record){
      const areas=this.areas(journey,record);
      const shell=await this.runtime.shell(),service=await this.service();
      if(reservation){
        reservation.navigation.offlineReady=false;
        reservation.navigation.mapRevision=null;
        reservation.shell=shell;
      }
      const outside=areas.some(area=>area.chains.some(c=>c.some(p=>Math.abs(p[0])>85.05112878)));
      if(!style||outside){
        if(reservation)await service.store.reserve(reservation,[]);
        const detail=outside?"Strecke außerhalb der Kartenabdeckung.":"Für Offline-Karten OpenFreeMap wählen.";
        return {ready:false,packages:[],reason:"GPS-Start möglich. "+detail};
      }
      const result=await service.coverage(areas,7,14,style,reservation);
      const ready=shell&&result.state==="complete"&&result.packages.length>0;
      // Do not run any fallible presentation analysis after the atomic write.
      if(reservation)return {ready,packages:result.packages,revision:result.revision};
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
        const {key,progress:prior,reserved,...base}=existing||{};
        const record={revision:0,original:journey,source:"original",...base,id,journey,entry,style,version:2,simulation};
        this.revisions.reset();
        this.revisions.retryAt=Math.max(this.revisions.retryAt,state.retryAt||0);
        this.fix=null;
        if(!simulation){
          const result=await this.check(journey,style,{id,expectedId:existing?.id,expectedRevision:existing?.revision,navigation:record,progress:checkpoint(state)});
          record.offlineReady=result.ready;
          record.packages=result.packages;
        }
        this.unlock=unlock;
        this.record=record;
        this.failure=null;this.lastSave=0;
        this.state=state;
        this.replayAt=state.along;
        this.replaySpeed=plan.profiles[this.stage.mode].speed;
        this.replayTime=null;this.attempt=null;this.lastReliable=null;this.mutedEvent=null;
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
    checkpoint(){return checkpoint(this.state);}
    async replace(record,state,job,valid){
      const old=this.record;
      await this.writes;
      if(!valid())throw Error("Ungültiger Wechsel.");
      const result=await this.check(record.journey,record.style,{id:old.id,expectedId:old.id,
        expectedRevision:old.revision,navigation:record,progress:checkpoint(state),signal:job.signal,valid});
      record.offlineReady=result.ready;record.packages=result.packages;
      this.record=record;
      this.state=state;this.lastReliable=null;this.attempt=null;
      this.lastSave=this.now();this.failure=null;
    }
    say(event){
      if(event&&!this.options.speech)this.mutedEvent=event.id;
      if(!event||event.id===this.mutedEvent||this.failure||!this.options.speech||!this.speech||
        this.state.spoken?.includes(event.id)||this.ending||this.hidden)return false;
      const record=this.record,now=this.now();
      if(this.attempt?.id!==event.id)this.attempt={id:event.id,count:0};
      const attempt=this.attempt;
      if(attempt.count>=2||attempt.pending||now<attempt.after||this.speech.available===false)return false;
      attempt.count++;attempt.pending=true;attempt.after=now+1800;
      const finish=ok=>{
        attempt.pending=false;
        if(!ok||this.record!==record||this.ending||this.attempt!==attempt)return;
        this.state={...this.state,spoken:[...(this.state.spoken||[]).slice(-63),event.id]};
        this.save();
      };
      if(!this.speech.say({...event,finish}))attempt.pending=false;
      return true;
    }
    setSeconds(seconds){
      if(!this.record||!progress.validSeconds(seconds))return;
      const s=this.state;
      this.state=s.approach?{...s,pendingSeconds:seconds}:
        {...s,seconds,range:progress.scale(s.speed,seconds)};
      this.save();this.onChange();
    }
    replayVelocity(kmh){
      if(!this.record?.simulation||!Number.isFinite(kmh))return;
      if(this.state.state==="active"&&this.now()>this.replayTime)this.tick();
      this.replaySpeed=geo.clamp(kmh/3.6,0,plan.profiles[this.stage.mode].max);
      this.onChange();
    }
    seek(meters,restart=false){
      if(!this.record?.simulation||!Number.isFinite(meters))return;
      const prior=this.state,entry=restart?this.record.entry:{chain:prior.chain,
        along:geo.clamp(meters,prior.entry,this.stage.chains[prior.chain].length-.01)};
      this.speech?.cancel();this.attempt=null;this.lastReliable=null;
      this.replayAt=entry.along;this.replayTime=null;
      this.state=progress.initial(this.stage,entry,prior.pendingSeconds||prior.seconds);
      this.mutedEvent=null;this.skipSpeech=true;
      const t=this.now();
      this.replayFix(t-1);this.replayFix(t);
      this.skipSpeech=false;
      this.state={...this.state,entry:restart?entry.along:prior.entry};
      if(prior.state==="paused")this.pause();
      else this.onChange();
    }
    beforeTurn(){
      const s=this.state,c=this.stage.chains[s.chain];
      const next=c.cues.find(cue=>cue.along>s.along+.5&&!["goal","gap","waypoint"].includes(cue.kind));
      if(!next)return;
      this.seek(Math.max(s.along,next.along-Math.max(10,this.replaySpeed*12)));
    }
    save(){
      const {id,simulation,revision}=this.record;
      if(simulation)return;
      const value=checkpoint(this.state);
      this.lastSave=this.now();
      this.writes=this.writes.then(async()=>{
        const service=await this.service();
        await service.store.navigationCheckpoint(id,value,revision);
      }).catch(e=>{
        if(this.record?.id!==id||this.failure)return;
        this.speech?.cancel();this.revisions.reset();
        this.failure="Offline-Schutz nicht bestätigt. "+e.message;
        this.onChange();
      });
    }
    set(state,force=false){
      const prior=this.state;
      if(state.state==="off"&&prior.state!=="off")state={...state,incident:(prior.incident||0)+1};
      const cue=state.passed!=null&&this.stage.chains[state.chain].cues[state.passed];
      if(cue?.kind==="waypoint")state={...state,visited:[...(state.visited||[]),cue.roleId]};
      this.state=state;
      if(state.state==="active"||state.state==="off")this.lastReliable=this.fix;
      if(prior.state!==state.state||prior.next!==state.next||state.passed!=null){
        if(stopped.includes(state.state)||this.speech?.current&&!this.speech.current.priming)this.speech?.cancel();
        this.attempt=null;
      }
      const event=this.guidance.announcement(this.stage,state,this.record.revision,this.record.returnTo);
      if(!this.skipSpeech)force=this.say(event)||force;
      if(!this.record.simulation)this.revisions.update();
      if(force||prior.state!==state.state||prior.next!==state.next||
        prior.approach!==state.approach||this.now()-this.lastSave>=5000)this.save();
      this.onChange();
    }
    position(fix){
      if(!this.record||this.record.simulation||this.ending)return;
      if(!fix){this.interrupt();return;}
      const next=progress.fix(this.stage,this.state,fix,this.now());
      if(next!==this.state){
        this.fix=fix;this.set({...next,accuracy:fix.accuracy});
      }
    }
    interrupt(){
      if(!this.record||this.ending)return;
      this.speech?.cancel();this.revisions.reset();
      if(!stopped.includes(this.state.state))this.set(progress.suspend(this.state),true);
      else this.save();
    }
    tick(){
      if(!this.record||this.ending||this.state.choices?.length)return;
      if(this.record.returnTo&&this.state.state==="arrived")this.revisions.update();
      if(stopped.includes(this.state.state))return;
      const s=this.state,now=this.now();
      if(!this.record.simulation){
        if(now-s.sampleTime>15000&&s.reason!=="GPS unterbrochen")this.interrupt();
        else{
          this.revisions.update();
          if(now-this.lastSave>=5000)this.save();
        }
        return;
      }
      this.replayFix(now);
    }
    replayFix(now){
      const s=this.state,chain=this.stage.chains[s.chain],speed=this.replaySpeed;
      // Integrate elapsed foreground time only. Discard suspension, never
      // project across a gap or accelerate to catch up with a sleeping tab.
      const dt=this.replayTime==null?0:Math.max(0,(now-this.replayTime)/1000);
      if(s.state==="active"&&dt<=3)this.replayAt=Math.min(chain.length,this.replayAt+speed*dt);
      this.replayTime=now;
      const point=geo.pointAt(chain,this.replayAt);
      // Use the tangent of this segment, even within a metre of a turn.
      const ahead=chain.points[geo.locate(chain.offsets,this.replayAt)+1];
      const heading=this.replayAt<chain.length?(geo.bearing(point,ahead)+360)%360:undefined;
      const fix={lat:point[0],lng:point[1],time:now,speed,heading,accuracy:3,simulated:true};
      this.fix=fix;
      this.set(progress.fix(this.stage,s,fix,now));
    }
    pause(){
      if(!this.record||this.ending||["gap","arrived"].includes(this.state.state))return;
      this.revisions.reset();
      const paused=this.state.state==="paused";
      this.replayTime=null;
      if(paused&&this.options.speech)this.speech?.activate?.("Navigation fortgesetzt");
      this.set(progress.suspend(this.state,paused?"locating":"paused",paused?"Standort wird ermittelt":"Pausiert"),true);
    }
    choose(choice){
      if(!this.state.choices?.includes(choice))return;
      if(this.record.simulation)this.replayAt=choice.along;
      this.set(progress.accept(this.state,choice),true);
    }
    nextChain(){
      if(this.state.state!=="gap")return;
      this.replayAt=0;this.replayTime=null;this.lastReliable=null;
      this.set(progress.initial(this.stage,{chain:this.state.chain+1,along:0},this.state.pendingSeconds||this.state.seconds),true);
    }
    async end(){
      if(!this.record||this.ending)return;
      this.ending=true;this.speech?.cancel();this.revisions.reset();
      try{
        await this.writes;
        if(!this.record.simulation)await (await this.service()).release(this.record.id);
        this.state={state:"ended"};this.record=null;
        this.fix=null;
        await this.unlock();
      }finally{this.ending=false;}
    }
  }
  root.Pin2MapNavigationSession=NavigationSession;
  if(typeof module!=="undefined"&&module.exports)module.exports=NavigationSession;
})(globalThis);
