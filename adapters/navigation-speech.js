"use strict";
(function(root){
  class Speech {
    constructor(change,synth=root.speechSynthesis,Utterance=root.SpeechSynthesisUtterance){
      Object.assign(this,{change,synth,Utterance});
      synth?.addEventListener?.("voiceschanged",()=>this.refresh());
      this.refresh();
    }
    refresh(){
      let voices=[];
      try{voices=this.synth?.getVoices()||[];}catch{/* Platform disabled. */}
      const local=voices.filter(v=>v.localService===true&&/^de(?:[-_]|$)/i.test(v.lang));
      const voice=local.find(v=>v.lang==="de-DE")||local[0];
      if(this.voice&&this.voice!==voice)this.cancel();
      this.voice=voice;this.failed=false;
      this.change?.();
    }
    get available(){return !!(this.voice&&this.Utterance&&!this.failed);}
    get status(){return this.available?"Lokale Stimme · "+this.voice.name:"Sprachausgabe nicht verfügbar";}
    activate(text){
      // Enter Web Speech synchronously in the actual user gesture, before
      // acquiring the tab lock or reading any IndexedDB records.
      this.cancel();this.refresh();
      if(this.available)return this.say({text,priority:0,priming:true});
      const token=this.loading={};
      for(const ms of [300,1200,3000])setTimeout(()=>{
        if(token===this.loading&&!this.available)this.refresh();
      },ms);
      return false;
    }
    test(){
      this.cancel();this.refresh();
      return this.say({text:"Die Sprachführung ist aktiviert.",priority:4});
    }
    cancel(){
      this.loading=null;
      this.waiting?.finish?.(false);
      this.waiting=null;
      if(!this.current)return;
      this.current.finish?.(false);this.current=null;
      clearTimeout(this.timer);
      try{this.synth.cancel();}catch{/* Already suspended. */}
    }
    say(event){
      if(!this.available||this.voice.localService!==true)return false;
      if(this.current){
        if(event.priority>this.current.priority)this.cancel();
        else{
          if(event.priority===this.current.priority){
            this.waiting?.finish?.(false);this.waiting=event;return true;
          }
          return false;
        }
      }
      const fail=()=>{
        if(this.current!==event)return;
        this.cancel();this.failed=true;this.change?.();
      };
      this.current=event;
      try{
        const u=new this.Utterance(event.text);
        u.voice=this.voice;u.lang=this.voice.lang;
        u.onerror=fail;
        let started=false;
        u.onstart=()=>{
          if(this.current!==event)return;
          started=true;clearTimeout(this.timer);this.timer=setTimeout(fail,20000);
        };
        u.onend=()=>{
          if(this.current!==event)return;
          if(!started){fail();return;}
          clearTimeout(this.timer);this.current=null;
          event.finish?.(true);
          const queued=this.waiting;this.waiting=null;
          if(queued)this.say(queued);
        };
        this.timer=setTimeout(fail,6000);
        this.synth.speak(u);
        return true;
      }catch{fail();return false;}
    }
  }
  root.Pin2MapNavigationSpeech=Speech;
  if(typeof module!=="undefined"&&module.exports)module.exports=Speech;
})(globalThis);
