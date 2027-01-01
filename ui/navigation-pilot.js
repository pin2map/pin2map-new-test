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
        onVoice:()=>{
          if(!session.speech.available){session.speech.refresh();if(!session.speech.available)return this.notify(session.speech.status);}
          this.option("speech",!session.options.speech);
        },
        onCourse:()=>{
          this.option("course",!session.options.course);
          if(!session.options.course)this.orient(0);
          this.camera=null;
          if(session.record.simulation)this.move(true);
          else this.gps.follow();
        },
        onCancel:()=>{
          if(session.revisions.job){
            session.revisions.reset();session.revisions.attempted=true;session.speech.cancel();this.render();
          }else void session.revisions.restore();
        },
        onEnd:()=>this.end(),onResolve:()=>this.resolve()});
      session.onChange=()=>this.render();
    }
    draw(){
      const {map,session}=this,base=map.getViewport().center.lng;
      for(const line of this.overlays||[])map.removeOverlay(line);
      const returning=!!session.record.returnTo;
      const stages=returning?[session.record.original.stages[0],session.stage]:[session.stage];
      this.lines=[];this.overlays=[];
      for(const stage of stages)for(const chain of stage.chains){
        const points=unwrap(chain.points,base);
        this.lines.push(points);
        const temporary=returning&&stage===session.stage;
        this.overlays.push(map.createLine(points,{weight:6,color:temporary?"#1764bf":"#e3242b",opacity:.88,
          className:temporary?"nav-return":"nav-original",interactive:false}));
      }
      this.drawn=session.record;
    }
    orient(angle){
      this.map.setNavigationBearing(angle);
      this.angle=angle;
      this.view.compass.querySelector("svg").style.transform="rotate("+(-45-angle)+"deg)";
    }
    move(force=false){
      const {map,session,gps}=this;
      if(this.moving||!session.record)return;
      if(session.record.simulation){
        if(!this.follow||!session.fix)return;
        if(!["active","off"].includes(session.state.state)){
          map.followLivePosition(session.fix,undefined,positionAnchor);
          return;
        }
      }else if(gps.mode!=="follow")return;
      const size=map.getSize();
      const camera=root.Pin2MapNavigationGuidance.camera(session.stage,session.state,session.fix,this.camera||{},
        {...session.options,force:force||!this.follow,pixels:Math.min(size.x*.31,size.y*.24)});
      if(!camera.point||camera===this.camera)return;
      this.follow=true;this.camera=camera;this.moving=true;
      try{
        this.orient(camera.angle);
        map.followLivePosition({lat:camera.point[0],lng:camera.point[1]},camera.zoom,positionAnchor);
      }finally{this.moving=false;}
    }
    show(){
      const {map,gps,session}=this,simulation=session.record.simulation;
      this.closeMenus();
      this.before=map.getViewport();
      this.follow=true;
      this.camera=null;this.draw();
      this.view.show();
      gps.pilotScreen(true);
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
          this.follow=true;this.move(true);
        },{signal,capture:true});
        session.tick();
      }else{
        gps.navigationFollow=()=>this.move();
        gps.navigate(true,positionAnchor);
        root.addEventListener("resize",()=>this.move(true),{signal});
        for(const name of ["online","offline"])root.addEventListener(name,()=>{
          session.revisions.update();this.render();
        },{signal});
      }
      this.unresize=map.on("resize",()=>{
        if(!map.liveCameraChanging)this.move(true);
      });
      root.document.getElementById("basemapOffline")?.addEventListener("click",event=>{
        event.stopImmediatePropagation();
        this.offline();
      },{signal,capture:true});
      this.unbind=map.on("dragstart zoomstart",()=>{if(!this.moving&&!map.liveCameraChanging)this.free();});
      root.document.addEventListener("visibilitychange",()=>{
        if(root.document.hidden&&simulation)session.speech.cancel();
        else if(root.document.hidden)session.interrupt();
        else this.verify();
      },{signal});
      const container=map.getContainer();
      for(const type of ["click","contextmenu"])container.addEventListener(type,event=>{
        if(!event.target.closest(".leaflet-control,.offline-grid")){event.preventDefault();event.stopImmediatePropagation();}
      },{capture:true,signal});
      this.render();
      this.timer=root.setInterval(()=>{if(!root.document.hidden)session.tick();},1000);
    }
    async offline(){
      const {manager}=this.library,{session,gps}=this;
      const resume=gps.mode==="follow";
      this.overview();
      const back=()=>{
        if(!session.record)return;
        if(resume){gps.setMode("follow");gps.follow();}
        this.verify();
      };
      manager.grid.onReturn=back;
      try{await manager.open(session.areas(session.record.journey,session.record));}
      catch(e){manager.grid.onReturn=null;back();this.notify(e.message);}
    }
    async verify(){
      const {session}=this,record=session.record;
      if(!record||record.simulation||this.checking)return;
      this.checking=true;
      try{
        const saved=await session.saved();
        if(saved?.id!==record.id||saved.revision!==record.revision||record.packages.length&&!saved.reserved)throw Error("Kartenreservierung fehlt.");
        const check=await session.check(record.journey,record.style);
        if(record.offlineReady&&!check.ready)throw Error(check.reason);
      }catch(e){
        if(session.record===record){session.speech.cancel();session.revisions.reset();session.failure="Offline-Schutz prüfen. "+e.message;this.render();}
      }finally{this.checking=false;}
    }
    free(){
      this.follow=false;
      if(!this.session.record.simulation)this.gps.pause();
    }
    overview(){
      this.free();this.orient(0);this.camera=null;
      this.map.fitBounds(this.lines.flat(),{animate:false,paddingTopLeft:[74,125],paddingBottomRight:[64,114]});
    }
    render(){
      const {session,map}=this,{state:s,record,stage}=session;
      if(!record)return;
      if(this.drawn!==record){this.draw();this.camera=null;}
      const data=progress.display(stage,s);
      const note=data.cue;
      const cue={...note,source:[modes[stage.mode],note.street,note.source].filter(Boolean).join(" · ")};
      let message=s.reason||"",resolve="";
      if(s.state==="locating")message||="Standort wird ermittelt";
      if(s.state==="arrived"){message="Ziel erreicht";resolve="Ankunft bestätigen";}
      if(s.state==="gap"){message="Lücke im Verlauf. Führung angehalten.";resolve="Nächster Abschnitt";}
      if(s.choices?.length)resolve="Position zuordnen";
      const {status,eligible,job,online,restoring}=session.revisions;
      const path=stage.sourceKind==="path";
      if(s.state==="off"){
        message=path?"Vom Pfad abgewichen":"Von der Route abgewichen";
        if(eligible&&!job&&online)resolve=path?"Zum Pfad zurück":"Neu berechnen";
      }
      if(record.returnTo){
        cue.source="Zum Pfad zurück · "+cue.source;
        if(cue.kind==="goal")cue.text="Wiedereinstieg";
        if(s.state==="arrived"){resolve=status?.failed?"Erneut versuchen":"";message="Wiedereinstieg";}
      }
      if(status)message=status.text;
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
      this.view.controls({options:session.options,speech:session.speech,angle:this.angle||0,
        status:status?.kind,cancel:restoring?"":job?"Berechnung abbrechen":record.returnTo?"Rückroute abbrechen":""});
      this.view.render({...data,cue,resolve,message,paused:s.state==="paused",simulation:record.simulation,warning:s.state==="off"});
      this.view.pause.hidden=["arrived","gap"].includes(s.state);
      if(this.gap)map.removeOverlay(this.gap);
      this.gap=s.deviation?map.createLine(unwrap([s.deviation.point,s.deviation.to],map.getViewport().center.lng),
        {color:"#d9650b",weight:5,dashArray:"7 8",interactive:false,className:"nav-deviation"}):null;
      if(record.simulation&&session.fix){
        const point=session.fix;
        if(!this.marker){
          this.marker=map.createMarker(point,{interactive:false,keyboard:false,title:"Simulation"});
          map.setMarkerAppearance(this.marker,{html:'<span class="nav-replay-dot"></span>',title:"Simulation"});
        }
        map.setMarkerPosition(this.marker,point);
        this.move();
      }
    }
    async resolve(){
      const {session}=this,{state:s}=session;
      if(s.state==="arrived")return session.record.returnTo?session.revisions.restore(true):this.end(true);
      if(s.state==="off"&&session.revisions.eligible){
        if(session.stage.sourceKind==="route")return session.revisions.start();
        const record=session.record,incident=s.incident;
        const choices=session.revisions.options();
        const label=o=>(o.skip?"Weiter vorn":"Letzter bestätigter Punkt")+" · "+Math.round(o.along)+" m · "+
          Math.round(o.heading)+"°"+(o.skip?" · "+Math.round(o.skip)+" m auslassen":"");
        const selected=await this.library.manager.ask("Zum Pfad zurück",
          "Abschnitt "+(s.chain+1)+" · "+(session.stage.reverse?"Rückwärts":"Vorwärts")+" · Entfernung ab Abschnittsbeginn",
          choices.map((o,i)=>[String(i),label(o)]),"nav-reentry");
        if(selected==null||session.record!==record||session.state.incident!==incident)return;
        const target=choices[selected],point=target.point;
        const marker=this.map.createMarker(point,{interactive:false,keyboard:false,title:"Wiedereinstieg"});
        this.map.setMarkerAppearance(marker,{html:'<span class="nav-replay-dot nav-target"></span>',title:"Wiedereinstieg"});
        const resume=this.gps.mode==="follow",prior=this.map.getViewport(),angle=this.angle;
        this.free();this.orient(0);
        this.map.followLivePosition({lat:point[0],lng:point[1]},Math.max(16,prior.zoom),.44);
        try{
          const ok=await this.library.manager.ask("Wiedereinstieg bestätigen",label(target)+" · "+
            point.map(x=>x.toFixed(5)).join(", "),[["go","Rückroute berechnen"]],"nav-confirm");
          if(ok&&session.record===record&&session.state.incident===incident)return session.revisions.start(target);
        }finally{
          this.map.removeOverlay(marker);
          if(session.record){
            if(resume){this.gps.setMode("follow");this.gps.follow();}
            else{this.orient(angle||0);this.map.setView(prior,{animate:false});}
          }
        }
        return;
      }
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
      this.gps.navigationFollow=null;this.orient(0);this.drawn=null;
      for(const item of [...this.overlays,this.marker,this.gap])if(item)this.map.removeOverlay(item);
      this.marker=this.gap=null;this.overlays=[];
      this.gps.pilotScreen(false);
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
  // The v554 worker can return cached HTML alongside newer network scripts.
  // Expose the pilot only when its dependencies have actually loaded.
  function complete(){
    return root.Pin2MapNavigationGuidance&&root.Pin2MapNavigationReroute&&root.Pin2MapNavigationRevision&&
      root.Pin2MapBearing&&root.Pin2MapNavigationSpeech;
  }
  if(complete())root.Pin2MapNavigationPilot=NavigationPilot;
  else root.Pin2MapLoadNavigationPilot=async()=>{
    if(!root.Pin2MapNavigationGuidance)await import("../domain/navigation-guidance.js");
    if(!root.Pin2MapNavigationReroute)await import("../application/navigation-reroute.js");
    if(!root.Pin2MapNavigationRevision)await import("../application/navigation-revision.js");
    if(!root.Pin2MapBearing)await import("../adapters/map/navigation-bearing.js");
    if(!root.Pin2MapNavigationSpeech)await import("../adapters/navigation-speech.js");
    if(!complete())throw Error("Navigation unvollständig.");
    root.Pin2MapNavigationPilot=NavigationPilot;
  };
})(window);
