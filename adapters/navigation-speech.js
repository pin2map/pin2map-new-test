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
    test(){
      this.cancel();this.refresh();
      return this.say({text:"Die Sprachführung ist aktiviert.",priority:4});
    }
    cancel(){
      this.waiting=null;
      if(!this.current)return;
      this.current=null;
      clearTimeout(this.timer);
      try{this.synth.cancel();}catch{/* Already suspended. */}
    }
    say(event){
      if(!this.available||this.voice.localService!==true)return false;
      if(this.current){
        if(event.priority>this.current.priority)this.cancel();
        else{
          if(event.priority===this.current.priority)this.waiting=event;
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
        u.onstart=()=>{if(this.current===event)clearTimeout(this.timer);};
        u.onend=()=>{
          if(this.current!==event)return;
          clearTimeout(this.timer);this.current=null;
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
