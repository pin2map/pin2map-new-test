"use strict";
(function(root){
  const progress=root.Pin2MapNavigationProgress||require("../domain/navigation-progress.js");
  const plan=root.Pin2MapNavigationPlan||require("../domain/navigation-plan.js");
  const geo=root.Pin2MapNavigationGeometry||require("../domain/navigation-geometry.js");
  const guidance=root.Pin2MapNavigationGuidance||require("../domain/navigation-guidance.js");
  const routing=root.Pin2MapNavigationReroute||require("./navigation-reroute.js");
  // A deviation has one automatic attempt. A transition back online can
  // re-arm it. Manual retries share the same quiet period and provider fence.
  class Revisions {
    constructor(session){
      this.session=session;this.retryAt=0;this.nextStart=0;
    }
    get online(){return this.session.runtime.online?.()!==false;}
    get eligible(){
      const s=this.session;
      return !!s.record&&!s.record.simulation&&!s.ending&&!s.failure&&guidance.deviation(s.stage,s.state,s.now());
    }
    reset(){
      this.job?.abort();this.job=null;this.status=null;this.restoring=false;
      this.since=null;this.attempted=false;this.offline=false;
    }
    statusFor(text,kind="warning",until=null){
      this.status={text,kind,until};this.session.onChange();
    }
    update(){
      const s=this.session;
      if(!s.record||s.record.simulation)return;
      if(this.restoring)return;
      if(s.record.returnTo&&s.state.state==="arrived"){
        if(!this.job&&!this.status?.failed)void this.restore(true);
        return;
      }
      if(!this.eligible){
        if(this.status?.until&&s.now()<this.status.until&&["active","locating","uncertain"].includes(s.state.state))return;
        if(this.status||this.job||this.since!=null){this.reset();s.onChange();}
        return;
      }
      const path=s.stage.sourceKind==="path";
      if(!this.online){
        if(this.offline)return;
        this.reset();this.offline=true;
        this.statusFor(path?"Keine Verbindung – selbst zum Pfad zurückkehren":"Keine Verbindung – bisherige Route verfügbar");
        return;
      }
      if(this.offline)this.reset();
      this.since??=s.now();
      if(this.job||this.attempted||path||s.record.returnTo||!s.options.automatic)return;
      if(s.now()>=Math.max(this.since+1500,this.nextStart,this.retryAt))void this.start();
    }
    options(){
      const s=this.session;
      return this.eligible&&s.stage.sourceKind==="path"?guidance.reentries(s.stage,s.state):[];
    }
    async start(target){
      const s=this.session,{record,stage,state}=s;
      if(!this.eligible||this.job||!this.online)return;
      if(stage.sourceKind==="path"&&(!target||target.chain!==state.chain||target.along<state.along||
        target.along>=stage.chains[state.chain].length||
        geo.distance(geo.pointAt(stage.chains[state.chain],target.along),target.point)>.1)){
        this.statusFor("Wiedereinstieg erneut prüfen.");return;
      }
      target=target||record.returnTo?.target;
      this.attempted=true;
      const wait=Math.max(this.nextStart,this.retryAt)-s.now();
      if(wait>0){this.statusFor("Erneut versuchen in "+Math.ceil(wait/1000)+" s");return;}
      try{routing.parameters(stage,state,target);}
      catch(error){this.statusFor(error.message);return;}
      const job=this.job=new AbortController(),{signal}=job;
      this.nextStart=s.now()+30000;
      let timedOut=false;
      const timer=setTimeout(()=>{timedOut=true;job.abort();},30000);
      const text=target?"Rückroute wird berechnet …":"Route wird neu berechnet …";
      s.say({id:"request:"+record.revision+":"+state.incident+":"+s.now(),
        text:target?"Wiedereinstieg bestätigt. "+text:text,priority:3});
      this.statusFor(text,"pending");
      try{
        const cancelled=new Promise((_,reject)=>signal.addEventListener("abort",
          ()=>reject(Error("Berechnung abgebrochen.")),{once:true}));
        const journey=await Promise.race([routing.calculate(stage,state,target,s.calculate,signal),cancelled]);
        clearTimeout(timer);
        const first=journey.stages[0].chains[0].points[0];
        const valid=()=>!signal.aborted&&this.eligible&&record===s.record&&
          geo.distance(first,s.state.previous)<=Math.max(plan.profiles[stage.mode].off,1.35*s.state.accuracy);
        if(!valid())throw Error("Standort hat sich geändert.");
        const entry={chain:0,along:0},initial=progress.initial(journey.stages[0],entry,state.seconds);
        const next={...record,journey,entry,revision:record.revision+1,source:target?"return":"reroute",
          history:[...(record.history||[]),{revision:record.revision,chain:state.chain,along:state.along,
            visited:state.visited||[],source:record.source}]};
        if(target)next.returnTo=record.returnTo||{target,entry:record.entry,progress:s.checkpoint()};
        await s.replace(next,initial,job,valid);
        this.success(target?"Zum Pfad zurück":"Neue Route übernommen");
      }catch(error){
        if(error.retryMs||[429,503].includes(error.status)){
          this.retryAt=Math.max(this.retryAt,s.now()+Math.max(60000,error.retryMs||0));
          if(s.record===record){s.state={...s.state,retryAt:this.retryAt};s.save();}
        }
        if(this.job===job){
          this.job=null;
          const msg=stage.sourceKind==="path"?"Rückroute nicht möglich – selbst zum Pfad zurückkehren":
            "Neuberechnung nicht möglich – bisherige Route bleibt erhalten";
          const retry=this.retryAt>s.now()?" · Anbieterpause bis "+new Date(this.retryAt).toLocaleTimeString("de-DE"):"";
          this.statusFor(msg+(timedOut?" · Zeitlimit":retry));
        }
      }finally{clearTimeout(timer);}
    }
    success(text){
      const s=this.session;
      this.reset();s.speech?.cancel();
      s.say({id:"revision:"+s.record.revision,text,priority:3});s.save();
      this.statusFor(text,"success",s.now()+3500);
    }
    async restore(reached=false){
      const s=this.session,record=s.record,r=record?.returnTo;
      if(!r||s.ending||reached&&s.state.state!=="arrived")return;
      this.reset();
      this.restoring=true;
      const job=this.job=new AbortController();
      const next={...record,journey:record.original,entry:r.entry,revision:record.revision+1,
        source:"path",returnTo:null};
      let state=progress.suspend(r.progress,"locating","Standort bestätigen");
      if(reached){
        const {target}=r;
        const c=next.journey.stages[0].chains[target.chain];
        const index=c.cues.findIndex(cue=>cue.along>=target.along);
        state={...state,along:target.along,confirmed:target.along,next:index,
          approach:target.skip>0?null:state.approach,seen:Math.max(index-1,state.seen)};
        next.reentries=[...(next.reentries||[]),target];
      }
      try{
        await s.replace(next,state,job,()=>record===s.record&&!s.ending&&!job.signal.aborted);
        this.success(reached?"Pfad wieder erreicht":"Zurück zur Pfadführung");
      }catch(error){
        if(job===this.job){
          this.job=null;this.restoring=false;
          this.status={failed:true,kind:"warning",text:"Pfadwechsel nicht gespeichert. Erneut versuchen."};s.onChange();
        }
      }
    }
  }
  root.Pin2MapNavigationRevision=Revisions;
  if(typeof module!=="undefined"&&module.exports)module.exports=Revisions;
})(globalThis);
