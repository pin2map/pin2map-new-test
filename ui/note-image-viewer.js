"use strict";
(function(root){
  class NoteImageViewer{
    static open(image,label){
      const doc=image.ownerDocument;
      if(doc.querySelector(".note-image-viewer[open]"))return;
      const dialog=doc.createElement("dialog"),stage=doc.createElement("div"),close=doc.createElement("button");
      const placeholder=doc.createComment("note image"),field=image.closest(".note-link-field"),focus=doc.activeElement;
      const scrollTop=field?.scrollTop,scrollLeft=field?.scrollLeft;
      const selection=doc.getSelection();
      const range=selection?.rangeCount&&field?.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;
      dialog.className="note-image-viewer";
      dialog.setAttribute("aria-label",label||"Notizbild");
      stage.className="note-image-viewer-stage";
      close.type="button";
      root.Pin2MapObjectDialogCore.roundAction(close,"x","Bild schließen");
      image.before(placeholder);
      stage.append(image);
      dialog.append(stage,close);
      doc.body.append(dialog);
      const pointers=new Map();
      let scale=1,x=0,y=0;
      const clamp=(value,limit)=>Math.max(-limit,Math.min(limit,value));
      const paint=()=>{
        const fit=Math.min(stage.clientWidth/image.naturalWidth,stage.clientHeight/image.naturalHeight);
        image.style.width=(image.naturalWidth*fit)+"px";
        image.style.height=(image.naturalHeight*fit)+"px";
        x=clamp(x,Math.max(0,(image.offsetWidth*scale-stage.clientWidth)/2));
        y=clamp(y,Math.max(0,(image.offsetHeight*scale-stage.clientHeight)/2));
        image.style.transform=`translate(${x}px, ${y}px) scale(${scale})`;
      };
      const metrics=()=>{
        const [a,b]=pointers.values();
        return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)}:a;
      };
      stage.addEventListener("pointerdown",event=>{
        if(event.button!==0||pointers.size>=2)return;
        pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
        stage.setPointerCapture(event.pointerId);
      });
      stage.addEventListener("pointermove",event=>{
        if(!pointers.has(event.pointerId))return;
        const before=metrics();
        pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
        const after=metrics(),box=stage.getBoundingClientRect();
        const next=before.distance?Math.max(1,Math.min(5,scale*after.distance/before.distance)):scale;
        const midX=box.left+box.width/2,midY=box.top+box.height/2;
        x=after.x-midX+(x-(before.x-midX))*next/scale;
        y=after.y-midY+(y-(before.y-midY))*next/scale;
        scale=next;
        paint();
      });
      for(const type of ["pointerup","pointercancel","lostpointercapture"])
        stage.addEventListener(type,event=>pointers.delete(event.pointerId));
      const escape=event=>{
        if(event.key!=="Escape")return;
        event.preventDefault();event.stopImmediatePropagation();dialog.close();
      };
      close.addEventListener("click",()=>dialog.close());
      dialog.addEventListener("keydown",escape);
      dialog.addEventListener("close",()=>{
        unwatch?.();
        image.style.removeProperty("transform");
        image.style.removeProperty("width");
        image.style.removeProperty("height");
        placeholder.replaceWith(image);
        dialog.remove();
        if(focus?.isConnected)focus.focus({preventScroll:true});
        if(range?.startContainer.isConnected&&range.endContainer.isConnected){
          selection.removeAllRanges();selection.addRange(range);
        }
        if(field?.isConnected){field.scrollTop=scrollTop;field.scrollLeft=scrollLeft;}
      },{once:true});
      const viewport=root.Pin2MapDialogViewport?.for(doc);
      const unwatch=viewport?.watch(({top,left,width,height})=>{
        Object.assign(dialog.style,{top:top+"px",left:left+"px",width:width+"px",height:height+"px"});
        paint();
      });
      dialog.showModal();
      close.focus({preventScroll:true});
      paint();
    }
  }
  root.Pin2MapNoteImageViewer=NoteImageViewer;
})(window);
