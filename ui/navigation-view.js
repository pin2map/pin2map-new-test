"use strict";
(function(root){
  const icons=root.Pin2MapIcons;
  const symbols={uturn:"navigation-uturn",circle:"navigation-circle",left:"corner-up-left",right:"corner-up-right",goal:"goal",waypoint:"flag",gap:"route-off"};
  const distance=m=>m==null?"—":m<1000?Math.round(m)+" m":
    (m/1000).toLocaleString("de-DE",{maximumFractionDigits:1})+" km";
  const duration=s=>{
    if(!Number.isFinite(s))return "—";
    const m=Math.ceil(s/60);
    return m<60?m+" min":Math.floor(m/60)+" h "+String(m%60).padStart(2,"0");
  };
  function node(tag,name,text){
    const el=root.document.createElement(tag);
    el.className="nav-"+name;
    if(text)el.textContent=text;
    return el;
  }
  function action(symbol,label,fn){
    const el=node("button","button");
    el.type="button";el.onclick=fn;
    update(el,symbol,label);
    return el;
  }
  function update(el,symbol,label){
    if(el.dataset.pinIcon!==symbol)icons.mount(el,symbol);
    el.setAttribute("aria-label",label);el.title=label;
  }
  class NavigationView {
    constructor({onOverview,onPause,onEnd,onResolve,onVoice,onCourse,onCancel,onReplay}){
      this.panel=node("section","pilot");
      this.panel.setAttribute("aria-label","Visuelle Pilotführung");
      const top=node("div","top"),head=node("div","head"),info=node("div","info"),line=node("div","line");
      this.icon=node("div","symbol");
      this.distance=node("strong","distance");
      this.head=head;
      this.caption=node("div","caption");
      this.street=node("strong","street");
      this.speed=node("strong","speed");
      this.unit=node("small","unit","km/h");
      this.value=node("span","number");
      this.speed.append(this.value,this.unit);
      this.label=node("button","label","Simulation");
      this.label.type="button";this.label.onclick=onReplay;
      this.label.setAttribute("aria-label","Simulation steuern");
      this.label.setAttribute("aria-haspopup","dialog");
      const chevron=node("span","chevron");icons.mount(chevron,"chevron-down");this.label.append(chevron);
      this.cue=node("div","cue");
      this.cue.setAttribute("aria-live","polite");
      this.source=node("div","source");
      this.notice=node("div","notice");
      this.notice.setAttribute("role","status");
      this.resolve=node("button","resolve");
      this.resolve.type="button";this.resolve.onclick=onResolve;
      line.append(this.distance,this.speed);
      info.append(line,this.caption,this.street,this.cue,this.source,this.label);
      this.cancel=node("button","resolve");
      this.cancel.type="button";this.cancel.onclick=onCancel;
      this.cancel.hidden=true;
      head.append(this.icon,info,this.notice,this.resolve,this.cancel);
      const meter=node("div","meter"),track=node("div","track");
      this.axis=node("div","axis");this.track=track;
      this.fill=node("div","fill");track.append(this.fill);
      this.axis.append(track);
      meter.setAttribute("role","progressbar");
      meter.setAttribute("aria-label","Annäherung an den nächsten Punkt");
      this.scale=node("span","scale");
      meter.append(node("span","zero","0 m"),this.axis,this.scale);this.meter=meter;
      top.append(head,meter);
      const bottom=this.bottom=node("div","bottom");
      for(const [key,title] of [["remaining","Strecke"],["time","Restzeit"],["arrival","Ankunft"]]){
        const metric=node("div","metric");
        this[key]=node("b","value");
        metric.append(this[key],node("span","key",title));bottom.append(metric);
      }
      this.pause=action("pause","Pausieren",onPause);
      bottom.append(this.pause,action("x","Navigation beenden",onEnd));
      const overview=action("scan","Streckenübersicht",onOverview);
      overview.classList.add("nav-overview");
      this.voice=action("volume-x","Sprachführung",onVoice);
      this.compass=action("navigation","Ausrichtung",onCourse);
      this.voice.classList.add("nav-voice");this.compass.classList.add("nav-compass");
      this.options=action("menu","Kartenoptionen",()=>this.optionsOpen(!root.document.body.classList.contains("nav-options-open")));
      this.options.classList.add("nav-options");
      this.options.setAttribute("aria-controls","labelsToggle layersButton settingsButton");
      this.panel.append(top,bottom,overview,this.voice,this.compass,this.options);
    }
    controls({options,speech,angle,cancel,status}){
      const enabled=speech.available&&options.speech;
      update(this.voice,enabled?"volume-2":"volume-x",!speech.available?speech.status:
        enabled?"Sprachführung stummschalten":"Sprachführung einschalten");
      this.voice.setAttribute("aria-pressed",String(enabled));
      update(this.compass,"navigation",options.course?"Nord oben":"Bewegungsrichtung oben");
      this.compass.setAttribute("aria-pressed",String(options.course));
      this.compass.querySelector("svg").style.transform="rotate("+(-45-angle)+"deg)";
      this.cancel.hidden=!cancel;this.cancel.textContent=cancel;
      this.panel.dataset.status=status||"";
    }
    optionsOpen(value){
      this.options.setAttribute("aria-expanded",String(value));
      root.document.body.classList.toggle("nav-options-open",value);
    }
    replay(session,center){
      if(!session.record?.simulation||this.dialog)return;
      const dialog=this.dialog=node("dialog","replay");
      dialog.classList.add("offline-detail");
      dialog.setAttribute("aria-label","Simulation steuern");
      const {state,stage}=session,chain=stage.chains[state.chain];
      const input=(title,min,max,value,unit)=>{
        const field=node("label","field"),caption=node("span","caption"),control=node("input","range");
        Object.assign(control,{type:"range",min,max,value});
        control.setAttribute("aria-label",title);
        const change=()=>{caption.textContent=title+" · "+control.value+" "+unit;};
        change();control.addEventListener("input",change);
        field.append(caption,control);dialog.append(field);return control;
      };
      const add=(text,run)=>{
        const button=node("button","command",text);
        button.type="button";button.classList.add("secondary");
        button.onclick=()=>{run();dialog.close();};dialog.append(button);
        return button;
      };
      dialog.append(node("h2","title","Simulation"));
      const speed=input("Tempo",0,{car:180,bicycle:70,pedestrian:18}[stage.mode],Math.round(session.replaySpeed*3.6),"km/h");
      speed.oninput=()=>session.replayVelocity(+speed.value);
      const at=input("Position im Abschnitt",Math.floor(state.entry),Math.floor(chain.length),Math.floor(state.along),"m");
      const jump=run=>{run();center();};
      add("Zur Position springen",()=>jump(()=>session.seek(+at.value)));
      const turn=add("Vor das nächste Manöver",()=>jump(()=>session.beforeTurn()));
      turn.disabled=!chain.cues.some(c=>c.along>state.along+.5&&!["goal","gap","waypoint"].includes(c.kind));
      add("Neu starten",()=>jump(()=>session.seek(0,true)));
      add("Schließen",()=>{});
      dialog.onclose=()=>{dialog.remove();this.dialog=null;};
      root.document.body.append(dialog);dialog.showModal();
    }
    show(){
      const doc=root.document;
      this.cleanup=new AbortController();
      const {signal}=this.cleanup;
      this.optionsOpen(false);
      doc.addEventListener("pointerdown",e=>{
        if(!e.target.closest(".nav-options,#labelsToggle,#settingsButton,#layersButton"))this.optionsOpen(false);
      },{signal,capture:true});
      doc.addEventListener("click",e=>{
        if(e.target.closest("#labelsToggle,#layersButton,#settingsButton"))this.optionsOpen(false);
      },{signal});
      doc.addEventListener("keydown",e=>{if(e.key==="Escape")this.optionsOpen(false);},{signal});
      root.document.body.classList.add("nav-running");
      root.document.body.append(this.panel);
    }
    ruler(axis){
      if(this.extent===axis)return;
      this.extent=axis;
      this.scale.textContent=axis+" m";
      this.axis.replaceChildren(this.track);
      const step=[5,10,20,25,50,100,200,250,500,1000].find(n=>n*6>=axis);
      for(let m=step;m<=axis*.89;m+=step){
        const tick=node("span","tick",String(m));
        tick.style.top=(100*m/axis)+"%";
        this.axis.append(tick);
      }
    }
    render({cue,expanded=true,street="",speed,remaining,seconds,eta,meters,range,axis=range,active=0,fraction,paused,warning,message,resolve,simulation}){
      const name=warning?"route-off":symbols[cue.kind]||"route";
      if(this.icon.dataset.pinIcon!==name)icons.mount(this.icon,name);
      this.label.hidden=!simulation;
      this.value.textContent=Number.isFinite(speed)?String(Math.round(speed*3.6)):"—";
      this.street.textContent=street;
      this.head.classList.toggle("nav-compact",!expanded);
      this.street.hidden=expanded||!street;
      this.caption.hidden=expanded;
      this.caption.textContent=["goal","gap","waypoint"].includes(cue.kind)?cue.text:"Nächstes Manöver";
      this.icon.hidden=this.cue.hidden=!expanded;
      this.source.hidden=!expanded||!cue.source;
      this.meter.hidden=!expanded||meters==null;
      this.head.dataset.cue=cue.id||"";
      this.distance.textContent=distance(meters);
      if(this.cue.textContent!==cue.text)this.cue.textContent=cue.text;
      this.source.textContent=cue.source;
      this.notice.hidden=!message;this.notice.textContent=message||"";
      this.resolve.hidden=!resolve;this.resolve.textContent=resolve||"";
      this.panel.classList.toggle("nav-warning",!!warning);
      this.ruler(axis);
      this.track.style.height=(100*active/axis)+"%";
      this.fill.style.height=(fraction*100)+"%";
      this.meter.setAttribute("aria-valuenow",String(Math.round(100*fraction)));
      this.meter.setAttribute("aria-valuetext",distance(meters)+" verbleibend, Skala "+axis+" m"+(active?", Beginn bei "+distance(active):""));
      this.remaining.textContent=distance(remaining);
      this.time.textContent=duration(seconds);
      this.arrival.textContent=eta==null?"—":new Date(eta).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
      update(this.pause,paused?"play":"pause",paused?"Fortsetzen":"Pausieren");
    }
    hide(){
      this.optionsOpen(false);this.cleanup?.abort();this.dialog?.close();
      this.panel.remove();
      root.document.body.classList.remove("nav-running");
    }
  }
  root.Pin2MapNavigationView=NavigationView;
})(window);
