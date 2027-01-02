"use strict";
(function(root){
  const plan=root.Pin2MapNavigationPlan,geo=root.Pin2MapNavigationGeometry;
  const progress=root.Pin2MapNavigationProgress;
  const modes={pedestrian:"Zu Fuß",bicycle:"Fahrrad",car:"Auto"};
  const key="pin2map-navigation-seconds-v1";
  const length=m=>m<1000?Math.round(m)+" m":(m/1000).toLocaleString("de-DE",{maximumFractionDigits:2})+" km";
  const label=(attr,value)=>[...document.querySelectorAll("["+attr+"]")]
    .find(el=>el.getAttribute(attr)===value)?.textContent.trim();
  function node(tag,text,cls){
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  }
  function button(text,run,cls="secondary"){
    const b=node("button",text,cls);
    b.type="button";b.onclick=run;
    return b;
  }
  function select(parent,title,entries,selected,onchange){
    const field=node("label",title),input=node("select");
    for(const [value,name] of entries)input.add(new Option(name,value));
    input.value=selected;
    input.onchange=()=>onchange(input.value);
    field.append(input);parent.append(field);
    return input;
  }
  class NavigationPreparation {
    constructor({pilot,storage,selectMap}){
      this.pilot=pilot;this.session=pilot.session;this.manager=pilot.library.manager;this.selectMap=selectMap;
      const preferences="pin2map-navigation-options-v1",session=this.session;
      const fields=[...document.querySelectorAll("[data-nav-option]")];
      try{
        const value=JSON.parse(storage.readPreference(preferences)||"{}");
        for(const k of Object.keys(session.options))if(typeof value[k]==="boolean")session.options[k]=value[k];
      }catch{/* Defaults apply. */}
      const sync=()=>{
        for(const input of fields)input.checked=session.options[input.dataset.navOption];
        if(!session.speech)return;
        const output=document.getElementById("navigationVoiceStatus");
        if(output)output.textContent=session.speech.status;
        if(this.voice)this.voice.textContent=session.speech.status;
        if(session.record)pilot.render();
      };
      session.speech=new root.Pin2MapNavigationSpeech(sync);
      pilot.option=(name,value)=>{
        session.options[name]=value;
        if(!session.options.speech)session.speech.cancel();
        else if(name==="speech"&&session.record)session.speech.activate("Sprachführung aktiviert");
        if(session.record&&["autoZoom","course"].includes(name))pilot.reorient();
        try{storage.writePreference(preferences,JSON.stringify(session.options));}
        catch{pilot.notify("Einstellung konnte nicht gespeichert werden.");}
        sync();
      };
      for(const field of fields)field.onchange=()=>pilot.option(field.dataset.navOption,field.checked);
      const test=document.getElementById("navigationVoiceTest");
      if(test)test.onclick=()=>{if(!session.speech.test())pilot.notify(session.speech.status);};
      sync();
      this.seconds=60;
      const option=document.getElementById("navigationSeconds");
      if(!option)return;
      try{
        const saved=Number(storage.readPreference(key));
        if(progress.validSeconds(saved))this.seconds=saved;
      }catch{/* Defaults are safe without preferences. */}
      for(let n=15;n<=180;n+=15)option.add(new Option(n+" s",n));
      option.value=this.seconds;
      option.onchange=()=>{
        const seconds=Number(option.value);
        if(progress.validSeconds(seconds)){
          try{storage.writePreference(key,String(seconds));this.seconds=seconds;
            if(session.record){
              session.setSeconds(seconds);
              if(session.state.pendingSeconds)pilot.notify("Neue Zeit ab der nächsten Annäherung.");
            }
          }
          catch{pilot.notify("Annäherungszeit konnte nicht gespeichert werden.");}
        }
        option.value=this.seconds;
      };
    }
    async restore(){
      try{
        const saved=await this.session.saved();
        if(saved&&!this.dialog&&!this.session.record&&!this.pending)this.show({saved});
      }catch(e){this.pilot.notify("Navigation konnte nicht geprüft werden. "+e.message);}
    }
    async open(source,close){
      if(this.session.record||this.dialog||this.pending)return;
      this.pending=true;
      try{
        const saved=await this.session.saved();
        const data=source();
        const mode=data.chains?"pedestrian":data.mode;
        this.show({saved,data,mode,reverse:false,close});
      }catch(e){this.pilot.notify(e.message);}
      finally{this.pending=false;}
    }
    show(request){
      const {saved,data}=request;
      const journey=saved?.journey||plan.journey(data,request);
      const stage=journey.stages[0],path=stage.sourceKind==="path";
      const entry=saved?{chain:saved.progress.chain,along:saved.progress.along}:request.entry||{chain:0,along:0};
      request.entry=entry;
      const dialog=this.dialog=node("dialog",null,"offline-detail nav-prep");
      const title=saved?"Navigation wiederaufnehmen":"Navigation vorbereiten";
      dialog.setAttribute("aria-label",title);
      const close=()=>{dialog.close();dialog.remove();if(this.dialog===dialog)this.dialog=null;};
      const redraw=change=>{close();this.show({...request,...change});};
      dialog.oncancel=e=>{e.preventDefault();if(!this.session.starting)close();};
      const profile=[modes[stage.mode],label("data-active-profile",stage.profile)||label("data-car-profile",stage.profile),
        stage.mode==="car"&&label("data-time-profile",stage.timeProfile)].filter(Boolean);
      dialog.append(node("h2",title),node("p","Pilot · Visuelle Führung im Vordergrund","nav-caption"),
        node("strong",stage.title),node("p",[length(stage.length),stage.chains.length>1?
          (stage.chains.length-1)+" Lücke(n) · Halt je Abschnitt":null,
          path?"Hinweise aus der Pfadgeometrie":profile.join(" · "),
          !path&&stage.variant!=null?"Variante "+(stage.variant+1):null,...journey.warnings].filter(Boolean).join(" · ")));
      if(saved){
        const prior=saved.progress;
        dialog.append(node("p",[path?modes[stage.mode]:null,stage.reverse?"Rückwärts":"Vorwärts",
          "Abschnitt "+(entry.chain+1)+" bei "+length(entry.along),
          prior.state==="paused"?"Pausiert":prior.state==="off"?"Zuletzt abgewichen":null,
          prior.lastTime?"Letzter Standort vom "+new Date(prior.lastTime).toLocaleString("de-DE"):"Noch kein Standort",
          "Neue Position erforderlich."].filter(Boolean).join(" · ")));
      }else{
        const fields=node("div",null,"nav-fields");
        if(path){
          select(fields,"Modus",Object.entries(modes),stage.mode,mode=>redraw({mode}));
          select(fields,"Richtung",[["forward","Vorwärts"],["reverse","Rückwärts"]],stage.reverse?"reverse":"forward",
            value=>redraw({reverse:value==="reverse",entry:null}));
        }
        const entries=stage.chains.map(c=>[c.index,"Abschnitt "+(c.index+1)+" · "+length(c.length)]);
        if(entries.length>1)select(fields,"Einstieg",entries,entry.chain,value=>redraw({entry:{chain:+value,along:0}}));
        const start=node("label","Einstieg ab Abschnittsbeginn (m)");
        const along=node("input");
        Object.assign(along,{type:"number",inputMode:"numeric",min:"0",step:"1",
          max:String(Math.ceil(stage.chains[entry.chain].length)-1),value:String(Math.floor(entry.along))});
        along.oninput=()=>{entry.along=along.valueAsNumber;};
        along.required=true;
        start.append(along);fields.append(start);
        dialog.append(fields);
        const gps=this.pilot.gps;
        const fix=gps.position&&{...gps.position,time:gps.positionTime};
        if(gps.mode!=="off"&&progress.reliable(fix,Date.now(),plan.profiles[stage.mode])){
          const choices=stage.chains.flatMap(chain=>geo.matches(chain,[fix.lat,fix.lng],fix)
            .filter(m=>m.along<chain.length).map(m=>({...m,chain:chain.index})))
            .sort((a,b)=>a.cross-b.cross).slice(0,12);
          if(choices.length)dialog.append(button("Einstieg nahe GPS wählen",async()=>{
            const choice=await this.manager.ask("Einstieg wählen","Entfernung ab Abschnittsbeginn und Abstand zum Standort.",
              choices.map((m,i)=>[String(i),"Abschnitt "+(m.chain+1)+" · "+length(m.along)+" · "+length(m.cross)+" entfernt"]));
            if(choice!=null)redraw({entry:{chain:choices[choice].chain,along:Math.floor(choices[choice].along)}});
          }));
        }
      }
      const style=request.style||saved?.style||this.manager.style(),status=node("p","Offline-Karten werden geprüft …","nav-check");
      status.setAttribute("role","status");
      this.voice=node("p",this.session.speech.status,"nav-caption");
      dialog.append(this.voice);
      if(saved?.returnTo)dialog.append(node("strong","Zum Pfad zurück · Rückroute gespeichert"));
      const area=this.session.areas(journey,saved);
      const styleSelect=select(dialog,"Offline-Karte · "+area[0].radiusMeters/1000+" km je Seite",
        [["","OpenFreeMap wählen"],...root.Pin2MapBasemaps.vectorIds.map(id=>[id.slice(12),id.slice(12)[0].toUpperCase()+id.slice(13)])],
        style||"",value=>{
          if(value){this.selectMap(value);redraw({style:value});}
          else styleSelect.value=style||"";
        });
      styleSelect.options[0].disabled=true;
      const manage=button("Offline-Karten verwalten",async()=>{
        try{
          this.pilot.gps.pause();
          this.pilot.map.fitBounds(stage.chains.flatMap(c=>c.points),{padding:[50,65],maxZoom:14,animate:false});
          close();
          this.manager.grid.onReturn=()=>this.show(request);
          await this.manager.open(area);
        }catch(e){
          this.manager.grid.onReturn=null;
          if(!this.dialog)this.show(request);
          this.pilot.notify(e.message);
        }
      });
      manage.disabled=!style;
      dialog.append(status,manage);
      const launch=async simulation=>{
        if(this.session.starting||dialog.querySelector("input:invalid")?.reportValidity()===false)return;
        if(!simulation&&!root.navigator.geolocation){status.textContent="Standort nicht verfügbar.";return;}
        const controls=[...dialog.querySelectorAll("button,input,select")].filter(el=>!el.disabled);
        controls.forEach(el=>el.disabled=true);
        status.textContent=simulation?"Simulation startet …":"Karten und Sitzung werden gesichert …";
        try{
          if(this.session.options.speech)this.session.speech.activate(simulation?"Simulation":"Navigation");
          await this.session.start({journey,entry:{...entry},style,saved,seconds:this.seconds,simulation});
          close();request.close?.();this.pilot.show();
        }catch(e){
          this.session.speech.cancel();status.textContent=e.message;controls.forEach(el=>el.disabled=false);
          if(!dialog.open)this.pilot.notify(e.message);
        }
      };
      const start=button(saved?"Fortsetzen":"Mit GPS starten",()=>launch(false),"secondary nav-start");
      start.disabled=true;
      dialog.append(start);
      if(!saved)dialog.append(button("Simulation ohne GPS",()=>launch(true)));
      else dialog.append(button("Gespeicherte Navigation beenden",async()=>{
        if(!await this.manager.ask("Navigation beenden?","Der Fortschritt wird verworfen. Die Strecke bleibt erhalten.",[["delete","Beenden"]]))return;
        try{
          await this.session.discard(saved);close();
          if(data)this.show({...request,saved:null,entry:null});
        }catch(e){status.textContent=e.message;}
      },"secondary danger"));
      dialog.append(button(saved?"Später":"Abbrechen",close));
      document.body.append(dialog);dialog.showModal();
      this.session.check(journey,style,null,saved).then(result=>{
        if(!dialog.open||this.session.starting)return;
        status.textContent=result.reason;start.disabled=false;
      }).catch(e=>{status.textContent=e.message;});
    }
  }
  root.Pin2MapNavigationPreparation=NavigationPreparation;
})(window);
