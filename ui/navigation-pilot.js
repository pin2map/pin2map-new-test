"use strict";
(function(root){
  const progress=root.Pin2MapNavigationProgress;
  const positionAnchor=2/3;
  const modes={car:"Auto",pedestrian:"Zu Fuß",bicycle:"Fahrrad"};
  const number=m=>new Intl.NumberFormat("de-DE",{maximumFractionDigits:2}).format(m/1000)+" km";
  function unwrap(points,reference){
    return points.map(([lat,lng])=>{
      reference=lng+360*Math.round((reference-lng)/360);
      return [lat,reference];
    });
  }
  class NavigationPilot {
    constructor({map,gps,library,session,notify,closeMenus}){
      Object.assign(this,{map,gps,library,session,notify,closeMenus});
      this.view=new root.Pin2MapNavigationView({onPause:()=>this.session.pause(),onOverview:()=>this.overview(),
        onEnd:()=>this.end(),onResolve:()=>this.resolve()});
      session.onChange=()=>this.render();
    }
    show(){
      const {map,gps,session}=this,simulation=session.record.simulation;
      this.closeMenus();
      this.before=map.getViewport();
      this.follow=true;
      this.lines=session.stage.chains.map(c=>unwrap(c.points,this.before.center.lng));
      this.overlays=this.lines.map(points=>map.createLine(points,{weight:6,color:"#e3242b",opacity:.88,
        className:"nav-original",interactive:false}));
      this.view.show();
      this.cleanup=new AbortController();
      const {signal}=this.cleanup;
      const button=root.document.getElementById("liveGpsButton");
      if(simulation){
        this.resumeCamera=gps.mode==="follow";
        gps.pause();
        this.priorLabel=button.title;
        button.title="Simulierte Position zentrieren";button.setAttribute("aria-label",button.title);
        button.addEventListener("click",event=>{
          event.stopImmediatePropagation();
          this.follow=true;this.render();
        },{signal,capture:true});
        session.tick();
      }else gps.navigate(true,positionAnchor);
      this.unresize=map.on("resize",()=>{
        if(simulation)this.render();
        else gps.follow();
      });
      this.unbind=map.on("dragstart zoomstart",()=>this.free());
      root.document.addEventListener("visibilitychange",()=>{
        if(root.document.hidden&&!simulation)session.interrupt();
        else if(!root.document.hidden)this.verify();
      },{signal});
      const container=map.getContainer();
      for(const type of ["click","contextmenu"])container.addEventListener(type,event=>{
        if(!event.target.closest(".leaflet-control")){event.preventDefault();event.stopImmediatePropagation();}
      },{capture:true,signal});
      this.render();
      this.timer=root.setInterval(()=>{if(!root.document.hidden)session.tick();},1000);
    }
    async verify(){
      const {session}=this,record=session.record;
      if(!record||record.simulation||this.checking)return;
      this.checking=true;
      try{
        const saved=await session.saved();
        if(saved?.id!==record.id||record.packages.length&&!saved.reserved)throw Error("Kartenreservierung fehlt.");
        const check=await session.check(record.journey,record.style);
        if(record.offlineReady&&!check.ready)throw Error(check.reason);
      }catch(e){
        if(session.record===record){session.failure="Offline-Schutz prüfen. "+e.message;this.render();}
      }finally{this.checking=false;}
    }
    free(){
      this.follow=false;
      if(!this.session.record.simulation)this.gps.pause();
    }
    overview(){
      this.free();
      this.map.fitBounds(this.lines.flat(),{animate:false,paddingTopLeft:[74,125],paddingBottomRight:[64,114]});
    }
    render(){
      const {session,map}=this,{state:s,record,stage}=session;
      if(!record)return;
      const data=progress.display(stage,s);
      const note=data.cue;
      const cue={...note,source:[modes[stage.mode],note.street,note.source].filter(Boolean).join(" · ")};
      let message=s.reason||"",resolve="";
      if(s.state==="locating")message||="Standort wird ermittelt";
      if(s.state==="arrived"){message="Ziel erreicht";resolve="Ankunft bestätigen";}
      if(s.state==="gap"){message="Lücke im Verlauf. Führung angehalten.";resolve="Nächster Abschnitt";}
      if(s.choices?.length)resolve="Position zuordnen";
      if(s.deviation)message+=" · "+Math.round(s.deviation.meters)+" m seitlich";
      if(s.state==="uncertain"&&s.lastTime)message+=" · letzter Stand "+new Date(s.lastTime)
        .toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
      if(session.failure)message=[message,session.failure].filter(Boolean).join(" · ");
      if(!record.simulation){
        const warning=!record.offlineReady?"Offline nicht gesichert · Kartenlücken möglich":
          this.library.manager.style()!==record.style?"Offline-Karte nur in "+record.style:"";
        message=[message,warning].filter(Boolean).join(" · ");
      }
      if(!s.started){cue.text="Zum Einstieg";data.meters=null;data.fraction=0;cue.kind="neutral";}
      if(stage.chains.length>1)cue.source+=" · Abschnitt "+(s.chain+1)+"/"+stage.chains.length;
      this.view.render({...data,cue,resolve,message,paused:s.state==="paused",simulation:record.simulation,warning:s.state==="off"});
      this.view.pause.hidden=["arrived","gap"].includes(s.state);
      if(this.gap)map.removeOverlay(this.gap);
      this.gap=s.deviation?map.createLine(unwrap([s.deviation.point,s.deviation.to],map.getViewport().center.lng),
        {color:"#d9650b",weight:5,dashArray:"7 8",interactive:false,className:"nav-deviation"}):null;
      if(record.simulation&&session.replayPoint){
        const point=session.replayPoint;
        if(!this.marker){
          this.marker=map.createMarker(point,{interactive:false,keyboard:false,title:"Simulation"});
          map.setMarkerAppearance(this.marker,{html:'<span class="nav-replay-dot"></span>',title:"Simulation"});
        }
        map.setMarkerPosition(this.marker,point);
        if(this.follow)map.followLivePosition(point,undefined,positionAnchor);
      }
    }
    async resolve(){
      const {session}=this,{state:s}=session;
      if(s.state==="arrived")return this.end(true);
      if(s.state==="gap"){
        const ok=await this.library.manager.ask("Lücke im Verlauf",
          "Weiter erst am Anfang des nächsten Abschnitts. Für die Lücke gibt es keine Wegführung.",[["next","Zum nächsten Einstieg"]]);
        if(ok)session.nextChain();
      }else if(s.choices?.length){
        const result=await this.library.manager.ask("Standort zuordnen","Position ab Abschnittsbeginn bestätigen.",
          s.choices.map(({along,heading,wait},i)=>[String(i),(wait?"Bisheriger Stand · ":"")+number(along)+
            (Number.isFinite(heading)?" · "+Math.round((heading+360)%360)+"°":"")]));
        if(result!=null)session.choose(s.choices[Number(result)]);
      }
    }
    async end(arrived=false){
      const simulation=this.session.record.simulation;
      if(!arrived&&!await this.library.manager.ask(simulation?"Simulation beenden?":"Navigation beenden?",
        "Der Fortschritt wird verworfen. Die Strecke bleibt gespeichert.",[["delete","Beenden"]]))return;
      try{await this.session.end();}
      catch(error){this.notify(error.message);return;}
      root.clearInterval(this.timer);
      this.unbind();this.unresize();this.cleanup.abort();
      for(const item of [...this.overlays,this.marker,this.gap])if(item)this.map.removeOverlay(item);
      this.marker=this.gap=null;
      this.view.hide();this.closeMenus();
      if(simulation){
        const button=root.document.getElementById("liveGpsButton");
        button.title=this.priorLabel;button.setAttribute("aria-label",button.title);
        if(this.resumeCamera&&this.gps.mode==="free")this.gps.setMode("follow");
      }else this.gps.navigate(false);
      this.map.setView(this.before,{animate:false});
      this.gps.follow();
    }
  }
  root.Pin2MapNavigationPilot=NavigationPilot;
})(window);
