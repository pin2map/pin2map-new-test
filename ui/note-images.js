"use strict";
(function(root){
  const flights=new Map(),queue=[];
  let busy=0;
  function enqueue(operation){
    return new Promise(resolve=>{
      queue.push(async()=>{
        busy++;
        try{resolve(await operation());}catch{resolve(null);}
        finally{busy--;queue.shift()?.();}
      });
      if(busy<3)queue.shift()();
    });
  }
  function message(controller,data){
    if(!controller)return Promise.resolve(null);
    return new Promise(resolve=>{
      const channel=new MessageChannel();
      const done=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
      const timer=setTimeout(()=>done(null),20000);
      channel.port1.onmessage=event=>done(event.data);
      try{controller.postMessage(data,[channel.port2]);}catch{done(null);}
    });
  }
  async function decode(src){
    const image=new Image();
    image.referrerPolicy="no-referrer";
    image.src=src;
    let timer;
    try{
      await Promise.race([image.decode(),new Promise((_,reject)=>{timer=setTimeout(reject,20000);})]);
      return image.naturalWidth&&image.naturalHeight?{
        src,width:image.naturalWidth,height:image.naturalHeight
      }:null;
    }catch{return null;}
    finally{clearTimeout(timer);}
  }
  async function load(url,refresh){
    const service=navigator.serviceWorker;
    if(service&&!service.controller&&!refresh){
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);service.removeEventListener("controllerchange",done);resolve();};
        const timer=setTimeout(done,1500);
        service.addEventListener("controllerchange",done);
        if(service.controller)done();
      });
    }
    const controller=service?.controller;
    if(!controller){
      const decoded=refresh?null:await decode(url);
      return decoded?{...decoded,direct:true}:null;
    }
    let entry=await message(controller,{type:"NOTE_IMAGE_LOAD",url,refresh});
    for(let n=0;entry?.retry&&n<3;n++){
      await new Promise(resolve=>setTimeout(resolve,200));
      entry=await message(controller,{type:"NOTE_IMAGE_LOAD",url,refresh});
    }
    if(!entry?.src)return null;
    const decoded=await decode(entry.src);
    if(!decoded){
      if(entry.pending)void message(controller,{type:"NOTE_IMAGE_REJECT",src:entry.src});
      return null;
    }
    // Persist only after the actual browser verified the image resource.
    void message(controller,{type:"NOTE_IMAGE_USED",src:entry.src});
    return {...decoded,stale:entry.stale};
  }
  function sharedLoad(url,refresh=false){
    const key=(refresh?"refresh:":"display:")+url;
    if(!flights.has(key))flights.set(key,enqueue(()=>load(url,refresh)).finally(()=>flights.delete(key)));
    return flights.get(key);
  }
  const rangeKey=({start,end,href,label})=>JSON.stringify([start,end,href,label]);
  class NoteImages{
    constructor(editor){
      this.editor=editor;
      this.rendered=new Map();
      this.observer=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting)entry.target.loadImage();
      },{root:editor.field});
    }
    decorations(state,ranges){
      const decorations=[],present=new Set(),pm=root.Pin2MapEditing;
      for(const range of ranges){
        const url=root.Pin2MapNoteImageUrl(range.href);
        if(!url)continue;
        const key=rangeKey(range);
        present.add(key);
        const editable=this.editor.editable();
        const focusedLink=editable&&state.selection.from>=range.start&&state.selection.from<range.end;
        if(this.rendered.has(key)&&!focusedLink){
          decorations.push(pm.Decoration.inline(range.start,range.end,{class:"note-image-source"}));
        }
        // A trailing widget forces ProseMirror to add a line break to plain links.
        decorations.push(pm.Decoration.widget(range.start,()=>this.widget(range,key,url),{
          side:1,marks:[],key,ignoreSelection:true,stopEvent:()=>true,
          destroy:element=>element.releaseImage?.()
        }));
      }
      for(const key of this.rendered.keys())if(!present.has(key))this.rendered.delete(key);
      return pm.DecorationSet.create(state.doc,decorations);
    }
    widget(range,key,url){
      const editor=this.editor,doc=editor.doc;
      const slot=doc.createElement("span");
      slot.className="note-image-slot";
      slot.contentEditable="false";
      let live=true,loading=false,retryAt=0;
      const online=()=>{if(slot.getClientRects().length)slot.loadImage();};
      const workerReady=()=>{if(slot.getClientRects().length)void sharedLoad(url);};
      slot.releaseImage=()=>{
        live=false;this.observer.unobserve(slot);root.removeEventListener("online",online);
        navigator.serviceWorker?.removeEventListener("controllerchange",workerReady);
      };
      const repaint=()=>editor.view.dispatch(editor.view.state.tr.setMeta("addToHistory",false));
      const add=({src,width,height})=>{
        const button=doc.createElement("button"),image=doc.createElement("img");
        button.type="button";
        button.className="inline-button note-image-open";
        button.setAttribute("aria-label",(range.label||"Notizbild")+" vergrößern");
        image.alt=range.label;
        image.referrerPolicy="no-referrer";
        image.draggable=false;
        image.width=width;
        image.height=height;
        image.src=src;
        button.append(image);
        slot.replaceChildren(button);
        slot.classList.add("has-image");
        let press=null,hold=null;
        const cancel=()=>{clearTimeout(hold);press=null;};
        const stationary=event=>press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<=8&&
          editor.field.scrollTop===press.scroll;
        button.addEventListener("mousedown",event=>event.preventDefault());
        button.addEventListener("pointerdown",event=>{
          cancel();
          if(event.button!==0||!event.isPrimary)return;
          press={x:event.clientX,y:event.clientY,scroll:editor.field.scrollTop};
          if(editor.onLinkEdit)hold=setTimeout(()=>{
            if(!press)return;
            cancel();
            editor.onLinkEdit(range);
          },550);
        });
        button.addEventListener("pointermove",event=>{if(!stationary(event))cancel();});
        button.addEventListener("pointercancel",cancel);
        button.addEventListener("pointerleave",event=>{if(event.pointerType!=="touch")cancel();});
        button.addEventListener("pointerup",()=>clearTimeout(hold));
        button.addEventListener("touchend",event=>{
          if(event.touches.length||event.changedTouches.length!==1||!stationary(event.changedTouches[0]))return;
          event.preventDefault();event.stopPropagation();
          cancel();
          root.Pin2MapNoteImageViewer.open(image,range.label);
        },{passive:false});
        button.addEventListener("contextmenu",event=>event.preventDefault());
        button.addEventListener("click",event=>{
          event.preventDefault();event.stopPropagation();
          if(event.detail===0||stationary(event))root.Pin2MapNoteImageViewer.open(image,range.label);
          cancel();
        });
      };
      slot.loadImage=async()=>{
        if(loading||Date.now()<retryAt)return;
        loading=true;
        const result=await sharedLoad(url);
        if(!live)return;
        loading=false;
        if(!result){retryAt=Date.now()+1500;root.addEventListener("online",online,{once:true});return;}
        root.removeEventListener("online",online);
        add(result);
        this.rendered.set(key,result);
        this.observer.unobserve(slot);
        repaint();
        if(result.direct){
          if(navigator.serviceWorker?.controller)workerReady();
          else navigator.serviceWorker?.addEventListener("controllerchange",workerReady,{once:true});
        }
        if(result.stale){
          const current=slot.querySelector("img");
          const replacement=await sharedLoad(url,true);
          if(live&&replacement&&slot.contains(current)){
            add(replacement);
            this.rendered.set(key,replacement);
          }
        }
      };
      this.observer.observe(slot);
      return slot;
    }
  }
  root.Pin2MapNoteImages=NoteImages;
})(window);
