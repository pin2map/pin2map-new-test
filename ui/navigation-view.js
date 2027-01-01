"use strict";
(function(root){
  const icons=root.Pin2MapIcons;
  const symbols={left:"corner-up-left",right:"corner-up-right",goal:"goal",waypoint:"flag",gap:"route-off"};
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
    constructor({onOverview,onPause,onEnd,onResolve,onVoice,onCourse,onCancel}){
      this.panel=node("section","pilot");
      this.panel.setAttribute("aria-label","Visuelle Pilotführung");
      const top=node("div","top"),head=node("div","head"),info=node("div","info"),line=node("div","line");
      this.icon=node("div","symbol");
      this.distance=node("strong","distance");
      this.label=node("span","label");
      this.cue=node("div","cue");
      this.cue.setAttribute("aria-live","polite");
      this.source=node("div","source");
      this.notice=node("div","notice");
      this.notice.setAttribute("role","status");
      this.resolve=node("button","resolve");
      this.resolve.type="button";this.resolve.onclick=onResolve;
      line.append(this.distance,this.label);
      info.append(line,this.cue,this.source);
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
      const bottom=node("div","bottom");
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
      this.panel.append(top,bottom,overview,this.voice,this.compass);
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
    show(){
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
    render({cue,remaining,seconds,eta,meters,range,axis=range,active=0,fraction,paused,warning,message,resolve,simulation}){
      const name=warning?"route-off":symbols[cue.kind]||"route";
      if(this.icon.dataset.pinIcon!==name)icons.mount(this.icon,name);
      this.label.textContent=simulation?"Pilot · Simulation":"Pilot";
      this.distance.textContent=distance(meters);
      this.cue.textContent=cue.text;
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
      this.panel.remove();
      root.document.body.classList.remove("nav-running");
    }
  }
  root.Pin2MapNavigationView=NavigationView;
})(window);
