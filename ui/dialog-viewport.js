"use strict";

/* One reading of the browser's visible rectangle for dialog layout roles.
 * The map's stable frame and each dialog's content/scroll roles stay separate. */
(function(root){
  const instances=new WeakMap();
  class DialogViewport{
    static for(document){
      const win=document?.defaultView;
      if(!win||!document.documentElement)return null;
      if(!instances.has(document))instances.set(document,new DialogViewport(document,win));
      return instances.get(document);
    }

    constructor(document,win){
      this.win=win;
      this.element=document.documentElement;
      this.clients=new Set();
      this.update=()=>this.layout();
      win.addEventListener("resize",this.update);
      win.visualViewport?.addEventListener("resize",this.update);
      win.visualViewport?.addEventListener("scroll",this.update);
      this.layout();
    }

    static bounds(win){
      const {innerWidth,innerHeight,visualViewport:viewport}=win;
      const left=viewport?.offsetLeft||0,top=viewport?.offsetTop||0;
      const width=viewport?.width||innerWidth,height=viewport?.height||innerHeight;
      const right=left+width,bottom=top+height;
      return {left,top,width,height,right,bottom,pageLeft:viewport?.pageLeft??left,pageTop:viewport?.pageTop??top,
        rightInset:Math.max(0,innerWidth-right),bottomInset:Math.max(0,innerHeight-bottom),
        reduced:height<innerHeight-1||width<innerWidth-1||top>1||left>1};
    }

    bounds(){return DialogViewport.bounds(this.win);}

    layout(){
      const bounds=this.bounds();
      const names=["top","left","rightInset","bottomInset","height"];
      if(bounds.reduced){
        for(const name of names)this.element.style.setProperty("--dialog-viewport-"+name,bounds[name]+"px");
        this.element.setAttribute("data-dialog-viewport",bounds.height<300?"short":"reduced");
      }else if(this.element.hasAttribute("data-dialog-viewport")){
        this.element.removeAttribute("data-dialog-viewport");
        for(const name of names)this.element.style.removeProperty("--dialog-viewport-"+name);
      }
      for(const client of this.clients)client(bounds);
    }

    fitObjectEditor(panel,tip,frame){
      const viewport=this.bounds();
      const active=panel.ownerDocument.activeElement;
      const editing=viewport.reduced&&panel.contains(active)&&
        active.matches("input:not([type]),input[type=text],input[type=url],input[type=search],textarea");
      panel.classList.toggle("object-keyboard-mode",editing);
      if(!editing){
        panel.style.removeProperty("--object-keyboard-height");
        return false;
      }
      const box=panel.getBoundingClientRect();
      panel.style.setProperty("--object-keyboard-height",Math.max(0,viewport.height-24)+"px");
      panel.style.left=(viewport.left-frame.left+Math.max(8,(viewport.width-box.width)/2))+"px";
      panel.style.top=(viewport.top-frame.top+12)+"px";
      tip.classList.add("hidden");
      return true;
    }

    watch(layout){
      this.clients.add(layout);
      layout(this.bounds());
      return ()=>this.clients.delete(layout);
    }
  }

  root.Pin2MapDialogViewport=DialogViewport;
  if(root.document)DialogViewport.for(root.document);
  if(typeof module!=="undefined"&&module.exports)module.exports=DialogViewport;
})(typeof window!=="undefined"?window:globalThis);
