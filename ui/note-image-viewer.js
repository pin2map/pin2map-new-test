"use strict";
(function(root){
  class NoteImageViewer{
    static open(gallery,index,field,focus){
      const doc=field.ownerDocument;
      if(doc.querySelector(".note-image-viewer[open]"))return;
      const owner=gallery.getObject().id;
      const make=(tag,style,text)=>{
        const node=doc.createElement(tag);
        node.className=style;
        if(text)node.textContent=text;
        return node;
      };
      const round=(icon,label,action)=>{
        const button=make("button","gallery-control");
        button.type="button";
        root.Pin2MapObjectDialogCore.roundAction(button,icon,label);
        button.addEventListener("click",action);
        return button;
      };
      const dialog=make("dialog","note-image-viewer");
      const stage=make("div","note-image-viewer-stage");
      const position=make("span","gallery-index");
      position.setAttribute("aria-live","polite");
      const close=round("x","Bild schließen",dismiss);
      const previous=round("chevron-left","Vorheriger Bildplatz",()=>move(-1));
      const next=round("chevron-right","Nächster Bildplatz",()=>move(1));
      close.classList.add("gallery-close");
      previous.classList.add("gallery-back");
      next.classList.add("gallery-next");
      const actions=make("footer","gallery-actions");
      const edit=round("link","Bild hinzufügen",()=>{
        const row=gallery.rows[index];
        gallery.editor.editLink(row||{label:""},{viewer:dialog,save:({value,loaded})=>{
          gallery.commit(owner,index,row,value,loaded);
          render(loaded);
        },returnFocus:()=>edit.hidden?add:edit});
      });
      const remove=round("trash","Bild entfernen",()=>{
        const row=gallery.rows[index];
        const prompt=make("dialog","note-link-dialog gallery-confirm");
        prompt.setAttribute("aria-label","Bild entfernen");
        const cancel=round("x","Abbrechen",()=>prompt.close());
        const confirm=round("check","Entfernen bestätigen",()=>{
          try{gallery.commit(owner,index,row,null);render();}
          catch(error){stage.textContent=error.message;}
          prompt.close();
        });
        confirm.dataset.actionRole="destructive";
        const buttons=make("div","note-link-dialog-actions");
        buttons.append(cancel,confirm);
        prompt.append(make("p","","Bild aus Platz "+(index+1)+" entfernen?"),buttons);
        prompt.addEventListener("keydown",event=>event.stopPropagation());
        prompt.addEventListener("close",()=>{prompt.remove();(edit.hidden?add:edit).focus({preventScroll:true});},{once:true});
        dialog.append(prompt);
        prompt.showModal();
      });
      remove.dataset.actionRole="destructive";
      const add=make("button","gallery-add");
      add.type="button";
      add.append(root.Pin2MapIcons.svg("image-plus",doc),"Bild hinzufügen");
      add.addEventListener("click",()=>edit.click());
      edit.setAttribute("aria-label","Bildadresse bearbeiten");
      edit.title="Bildadresse bearbeiten";
      actions.append(add,edit,remove);
      dialog.append(position,close,stage,previous,next,actions);
      doc.body.append(dialog);

      const scrollTop=field.scrollTop,scrollLeft=field.scrollLeft;
      const selection=doc.getSelection();
      const range=selection?.rangeCount&&field.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;
      const pointers=new Map();
      let image,swipe,scale=1,x=0,y=0;
      const clamp=(value,limit)=>Math.max(-limit,Math.min(limit,value));
      const paint=()=>{
        if(!image?.naturalWidth||!stage.contains(image))return;
        const {width,height}=stage.decoded;
        const fit=Math.min(stage.clientWidth/width,stage.clientHeight/height);
        image.style.width=(width*fit)+"px";
        image.style.height=(height*fit)+"px";
        x=clamp(x,Math.max(0,(image.offsetWidth*scale-stage.clientWidth)/2));
        y=clamp(y,Math.max(0,(image.offsetHeight*scale-stage.clientHeight)/2));
        image.style.transform=`translate(${x}px, ${y}px) scale(${scale})`;
      };
      const render=loaded=>{
        stage.release?.();
        stage.replaceChildren();
        delete stage.dataset.imageState;
        scale=1;x=0;y=0;image=null;swipe=null;pointers.clear();
        const row=gallery.rows[index];
        const label="Bildplatz "+(index+1);
        dialog.setAttribute("aria-label",row?.label||label);
        position.textContent=(index+1)+"/3";
        edit.hidden=remove.hidden=!row?.href;
        add.hidden=!!row?.href;
        if(!row?.href){
          stage.append(make("span","gallery-empty",label+" ist leer"));
          return;
        }
        const cached=gallery.strip.children[index].decoded;
        gallery.display(stage,row,loaded||cached,{
          onLoad:node=>{image=node;paint();},
          onError:retry=>{
            const message=make("div","gallery-error");
            message.append(make("p","","Bild nicht verfügbar"));
            if(!retry){stage.replaceChildren(message);return;}
            const link=make("a","",row.label||"Bildlink öffnen");
            link.href=row.href;link.rel="noopener noreferrer";link.target="_blank";
            message.append(link,round("refresh-cw","Erneut versuchen",retry));
            stage.replaceChildren(message);
          }
        });
      };
      function move(delta){
        if(pointers.size||gallery.getObject()?.id!==owner)return;
        index=(index+3+delta)%3;
        render();
        if(doc.activeElement===doc.body||doc.activeElement?.hidden)close.focus({preventScroll:true});
      }
      const metrics=()=>{
        const [a,b]=pointers.values();
        return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)}:a;
      };
      stage.addEventListener("pointerdown",event=>{
        if(event.button!==0||pointers.size>=2||event.target.closest("button,a"))return;
        const point={x:event.clientX,y:event.clientY};
        swipe=!pointers.size&&scale===1?point:null;
        pointers.set(event.pointerId,point);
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
        stage.addEventListener(type,event=>{
          if(!pointers.delete(event.pointerId)||!swipe)return;
          const dx=event.clientX-swipe.x,dy=event.clientY-swipe.y;
          swipe=null;
          if(type==="pointerup"&&scale===1&&Math.abs(dx)>Math.max(45,Math.abs(dy)*1.5))move(dx<0?1:-1);
        });
      dialog.addEventListener("keydown",event=>{
        event.stopPropagation();
        if(event.key==="Escape"){event.preventDefault();dismiss();}
        if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
          event.preventDefault();move(event.key==="ArrowLeft"?-1:1);
        }
      });
      // The native close event is queued. Return focus in the initiating
      // action so the next keystroke cannot be redirected by that later event.
      function dismiss(){
        dialog.close();
        finish();
      }
      function finish(){
        dialog.removeEventListener("close",finish);
        unwatch?.();stage.release?.();
        dialog.remove();
        if(focus?.isConnected)focus.focus({preventScroll:true});
        if(range?.startContainer.isConnected&&range.endContainer.isConnected){
          selection.removeAllRanges();selection.addRange(range);
        }
        if(field.isConnected){field.scrollTop=scrollTop;field.scrollLeft=scrollLeft;}
      }
      dialog.addEventListener("close",finish);
      const viewport=root.Pin2MapDialogViewport?.for(doc);
      const unwatch=viewport?.watch(({top,left,width,height})=>{
        Object.assign(dialog.style,{top:top+"px",left:left+"px",width:width+"px",height:height+"px"});
        paint();
      });
      dialog.showModal();
      render();
      close.focus({preventScroll:true});
    }
  }
  root.Pin2MapNoteImageViewer=NoteImageViewer;
})(window);
