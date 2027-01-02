"use strict";
(function(root){
  // Leaflet 1.9.4 keeps layer pixels north-up. Render the entire diagonal,
  // then map it into the clipped viewport. Controls stay in screen space.
  class Bearing {
    constructor(map){
      this.map=map;
      this.size=map.getSize;
      this.mouse=map.mouseEventToContainerPoint;
      this.drag=map.dragging._draggable;
      this.preDrag=()=>{
        const d=this.drag;
        d._newPos=d._startPos.add(this.rotate(d._newPos.subtract(d._startPos),1));
      };
      this.resize=()=>this.paint();
      this.shell=root.document.createElement("div");
      this.shell.style.cssText="position:absolute;left:50%;top:50%;transform-origin:0 0";
      this.pane=map.getPane("mapPane");
      this.labels=".leaflet-marker-icon,.leaflet-marker-shadow,.leaflet-tooltip,.leaflet-popup";
      this.observer=new MutationObserver(rows=>{
        for(const row of rows){
          if(row.type==="attributes")this.upright(row.target);
          else for(const child of row.addedNodes)if(child.nodeType===1){
            this.upright(child);
            for(const el of child.querySelectorAll(this.labels))this.upright(el);
          }
        }
      });
    }
    // Leaflet normally snaps both the projected point and the origin to
    // integer pixels. Their independent errors rotate into the cross-track
    // axis. Keep the pilot in projected CSS pixels until final composition.
    static precision(map){
      const origin=map._getNewPixelOrigin,project=map.latLngToLayerPoint;
      map._getNewPixelOrigin=function(center,zoom){
        return this.project(center,zoom).subtract(this.getSize().divideBy(2)).add(this._getMapPanePos());
      };
      map.latLngToLayerPoint=function(point){
        return this.project(root.L.latLng(point)).subtract(this.getPixelOrigin());
      };
      return ()=>{map._getNewPixelOrigin=origin;map.latLngToLayerPoint=project;};
    }
    static alignLayers(map,marker){
      // L.Marker.update and GridLayer._setZoomTransform each add a
      // final round() even with an exact origin. Use the same origin as SVG.
      if(marker)root.L.DomUtil.setPosition(marker.getElement(),map.latLngToLayerPoint(marker.getLatLng()));
      map.eachLayer(layer=>{
        // The vector binding throttles moves for 32 ms. During follow,
        // close only a pending centre gap, keeping its zoom and bearing.
        const gl=layer.getMaplibreMap?.();
        if(gl){
          const {lat,lng}=map.getCenter(),drawn=gl.getCenter();
          if(Math.abs(lat-drawn.lat)>1e-10||Math.abs(lng-drawn.lng)>1e-10)
            gl.jumpTo({center:[lng,lat]});
        }
        if(!(layer instanceof root.L.GridLayer))return;
        for(const level of Object.values(layer._levels||{})){
          const scale=map.getZoomScale(map.getZoom(),level.zoom);
          const offset=level.origin.multiplyBy(scale).subtract(map.getPixelOrigin());
          root.L.DomUtil.setTransform(level.el,offset,scale);
        }
      });
    }
    // Leaflet 1.9.4's flyTo finishes with _move / _moveEnd. Reuse
    // this lifecycle for an already interpolated camera. setView during
    // fractional zoom fires viewprereset and discards all loaded tiles.
    static frame(map,center,zoom){
      const changed=map.getZoom()!==zoom;
      map._moveStart(changed)._move(root.L.latLng(center),zoom)._moveEnd(changed);
      // The north-up/rotated viewport changed size without a zoom event.
      if(!changed)map.fire("viewreset");
    }
    viewport(){return this.size.call(this.map);}
    rotate(p,sign){
      const theta=this.angle*sign*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);
      return root.L.point(c*p.x-s*p.y,s*p.x+c*p.y);
    }
    screen(p){
      return this.rotate(p.subtract(this.map.getSize().divideBy(2)),-1).add(this.viewport().divideBy(2));
    }
    world(p){
      return this.rotate(root.L.point(p).subtract(this.viewport().divideBy(2)),1).add(this.map.getSize().divideBy(2));
    }
    upright(el){
      if(!el.matches(this.labels))return;
      const t=el.style.transform.replace(/ rotate\([^)]*\)$/,"");
      const next=t+(this.angle&&t?" rotate("+this.angle+"deg)":"");
      if(el.style.transform!==next)el.style.transform=next;
      const origin=!this.angle?"":el.matches(".leaflet-popup")?"50% 100%":
        el.matches(".leaflet-tooltip")?"50% 50%":
        (-(parseFloat(el.style.marginLeft)||0))+"px "+(-(parseFloat(el.style.marginTop)||0))+"px";
      if(el.style.transformOrigin!==origin)el.style.transformOrigin=origin;
    }
    paint(){
      const half=this.map.getSize().x/2;
      this.shell.style.transform="rotate("+(-this.angle)+"deg) translate("+(-half)+"px,"+(-half)+"px)";
      for(const el of this.pane.querySelectorAll(this.labels))this.upright(el);
    }
    set(angle){
      if(this.angle===angle)return;
      const map=this.map,first=!this.angle;
      const center=map.getCenter(),oldSize=map.getSize();
      this.angle=angle;
      if(angle){
        if(first){
          this.pane.before(this.shell);this.shell.append(this.pane);
          map.getSize=()=>{
            const {x,y}=this.viewport(),d=2*Math.ceil(Math.hypot(x,y)/2);
            return root.L.point(d,d);
          };
          map.mouseEventToContainerPoint=e=>this.world(this.mouse.call(map,e));
          this.drag.on("predrag",this.preDrag);
          map.on("resize",this.resize);
          this.observer.observe(this.pane,{subtree:true,childList:true,attributes:true,attributeFilter:["style"]});
        }
        this.paint();
      }else{
        this.observer.disconnect();this.paint();
        this.drag.off("predrag",this.preDrag);
        map.off("resize",this.resize);
        this.shell.replaceWith(this.pane);
        map.getSize=this.size;map.mouseEventToContainerPoint=this.mouse;
      }
      if(first||!angle){
        Bearing.frame(map,center,map.getZoom());
        map.fire("resize",{oldSize,newSize:map.getSize(),navigationSurface:true});
      }
    }
  }
  root.Pin2MapBearing=Bearing;
})(window);
