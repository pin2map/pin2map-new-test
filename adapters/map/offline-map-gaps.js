"use strict";
(function(root){
  // The overlay is in the basemap pane, below every project layer. Coordinates
  // are world pixels, including wrapped copies at the antimeridian.
  class OfflineMapGaps {
    constructor(map,pane,missing){
      this.map=map;this.pane=pane;this.missing=missing;
      this.redraw=()=>{
        if(this.frame)return;
        this.frame=root.requestAnimationFrame(()=>{this.frame=null;this.draw();});
      };
      this.status='<span class="offline-gap-status">Kartendetails fehlen</span>';
      this.credit='Übersicht · <a href="https://www.naturalearthdata.com/">Natural Earth</a>';
      map.on("move zoom resize",this.redraw);
    }
    attribution(show){
      if(show&&!this.credited)this.map.attributionControl?.addAttribution(this.credit);
      if(!show&&this.credited)this.map.attributionControl?.removeAttribution(this.credit);
      this.credited=show;
    }
    reset(){
      this.attribution(false);
      this.canvas?.remove();
      if(this.visible)this.map.attributionControl?.removeAttribution(this.status);
      this.visible=false;
    }
    clear(){
      this.closed=true;
      this.map.off("move zoom resize",this.redraw);
      root.cancelAnimationFrame(this.frame);
      this.reset();
    }
    draw(){
      if(!this.missing.size){this.reset();return;}
      const map=this.map,zoom=map.getZoom(),z=Math.min(14,Math.max(0,Math.floor(zoom-1)));
      const size=256*2**(zoom-z),n=2**z;
      const {x:width,y:height}=map.getSize();
      const {min:{x:left,y:top}}=map.getPixelBounds();
      const boxes=[],blank=[];
      for(let x=Math.floor(left/size);x<Math.ceil((left+width)/size);x++)
        for(let y=Math.max(0,Math.floor(top/size));y<Math.min(n,Math.ceil((top+height)/size));y++){
          const col=(x%n+n)%n;
          if(!this.missing.has("tile/"+z+"/"+col+"/"+y))continue;
          const box=[x*size-left,y*size-top,size,size];
          boxes.push(box);
          let parent=false;
          for(let depth=1;depth<=Math.min(z,10);depth++){
            const key="tile/"+(z-depth)+"/"+Math.floor(col/2**depth)+"/"+Math.floor(y/2**depth);
            if(this.keys?.has(key)&&!this.missing.has(key)){parent=true;break;}
          }
          if(!parent)blank.push(box);
        }
      if(this.missing.has("style")&&!this.keys)blank.push([0,0,width,height]);
      if(!boxes.length&&!blank.length){this.reset();return;}
      if(!this.visible)this.map.attributionControl?.addAttribution(this.status);
      this.visible=true;
      const canvas=this.canvas??=root.document.createElement("canvas");
      canvas.className="offline-gap-mask";
      if(!canvas.isConnected)map.getPane(this.pane).append(canvas);
      const origin=map.containerPointToLayerPoint([0,0]);
      canvas.style.left=origin.x+"px";canvas.style.top=origin.y+"px";
      const scale=Math.min(2,root.devicePixelRatio||1);
      canvas.style.width=width+"px";canvas.style.height=height+"px";
      canvas.width=width*scale;canvas.height=height*scale;
      const ctx=canvas.getContext("2d");
      ctx.scale(scale,scale);
      if(blank.length&&!this.requested){
        this.requested=true;
        root.Pin2MapOfflineMapOverview.load().then(data=>{
          if(this.closed)return;
          this.data=data;this.redraw();
        }).catch(()=>{this.requested=false;});
      }
      const show=!!(blank.length&&this.data);
      canvas.dataset.overview=String(show);
      this.attribution(show);
      if(show){
        ctx.save();ctx.beginPath();
        for(const box of blank)ctx.rect(...box);
        ctx.clip();
        root.Pin2MapOfflineMapOverview.paint(ctx,this.data,{width,height,left,top,zoom});
        ctx.restore();
      }
      ctx.fillStyle="rgba(64,81,98,.14)";
      for(const box of boxes)ctx.fillRect(...box);
    }
  }
  root.Pin2MapOfflineMapGaps=OfflineMapGaps;
})(globalThis);
