"use strict";
/* Frame-coalesced overlay layout and map viewport event orchestration.
 * Pin panel geometry and relocation preview stay in their existing views.
 * Map engine, storage and gesture state are supplied exclusively as ports. */
(function(root){
  class MapOverlayLayoutCoordinator{
    constructor({mapPort,windowPort,getPin,isMoving,isMarkerPressActive,
      panelPositioner,movePreview,onPersistViewport,onRenderMarkers,
      onGeometryLayout=()=>{},stableFrame=null,
      requestFrame=callback=>root.requestAnimationFrame(callback),
      cancelFrame=id=>root.cancelAnimationFrame(id)}){
      if(!mapPort||typeof mapPort.on!=="function"||
        !panelPositioner||typeof panelPositioner.layout!=="function"||
        typeof panelPositioner.keepVisibleAtOpen!=="function"||
        !movePreview||typeof movePreview.positionBar!=="function"||
        !windowPort||typeof windowPort.addEventListener!=="function"||
        [getPin,isMoving,isMarkerPressActive,onPersistViewport,onRenderMarkers,
         requestFrame,cancelFrame].some(fn=>typeof fn!=="function"))
        throw new TypeError("Map overlay layout ports required");
      this.map=mapPort;this.window=windowPort;
      this.getPin=getPin;this.isMoving=isMoving;
      this.isMarkerPressActive=isMarkerPressActive;
      this.panel=panelPositioner;this.preview=movePreview;
      this.onPersistViewport=onPersistViewport;this.onRenderMarkers=onRenderMarkers;
      this.onGeometryLayout=onGeometryLayout;
      this.stableFrame=stableFrame;
      this.frameSize=null;this.focusTimer=null;
      this.onFocusOut=()=>{
        this.window.clearTimeout(this.focusTimer);
        this.focusTimer=this.window.setTimeout(()=>{
          this.focusTimer=null;
          this.onResize();
        },250);
      };
      this.requestFrame=requestFrame;this.cancelFrame=cancelFrame;
      this.frame=null;this.bound=false;
      this.onMove=()=>this.schedule();
      this.onMoveEnd=()=>{
        this.onPersistViewport();
        if(!this.isMarkerPressActive())this.onRenderMarkers();
        this.schedule();
      };
      this.onZoomEnd=()=>{
        if(!this.isMarkerPressActive())this.onRenderMarkers();
        this.schedule();
      };
      this.onViewportResize=()=>{
        if(this.stableFrame&&this.syncFrame())this.refreshMap();
        this.schedule();
      };
      this.onResize=()=>{
        if(!this.stableFrame||this.syncFrame())this.refreshMap();
        this.schedule();
      };
    }
    syncFrame(){
      const viewport=this.window.visualViewport;
      const width=Math.round(viewport?.width||this.window.innerWidth);
      const height=Math.round(viewport?.height||this.window.innerHeight);
      const active=this.window.document.activeElement;
      const editing=/^(INPUT|TEXTAREA)$/.test(active?.tagName)||active?.isContentEditable;
      const previous=this.frameSize;
      // The note editor uses the smaller keyboard viewport. The map uses the
      // last full viewport until iPadOS restores it or rotates the screen.
      if(previous&&(editing||viewport?.scale>1||
        (height<previous.height-90&&Math.abs(width-previous.width)<=80)))return false;
      this.frameSize={width,height};
      this.stableFrame.style.setProperty("--p2m-stable-frame-width",width+"px");
      this.stableFrame.style.setProperty("--p2m-stable-frame-height",height+"px");
      return true;
    }
    refreshMap(){
      this.map.invalidateSize();
      this.onRenderMarkers();
    }
    layout(){
      this.panel.layout({pin:this.getPin(),moving:this.isMoving()});
      this.onGeometryLayout();
    }
    keepVisibleAtOpen(){
      // This may pan only on initial opening, never during move/zoom frames.
      this.panel.keepVisibleAtOpen({pin:this.getPin(),moving:this.isMoving()});
    }
    schedule(){
      if(this.frame!==null)return;
      this.frame=this.requestFrame(()=>{
        this.frame=null;
        this.layout();
        this.preview.positionBar();
      });
    }
    bind(){
      if(this.bound)return;
      this.bound=true;
      this.map.on("move",this.onMove);
      this.map.on("moveend",this.onMoveEnd);
      this.map.on("zoomend",this.onZoomEnd);
      if(this.stableFrame){
        this.syncFrame();
        this.window.document.addEventListener("focusout",this.onFocusOut,true);
      }
      this.window.addEventListener("resize",this.onResize);
      this.window.visualViewport?.addEventListener?.("resize",this.onViewportResize);
      this.window.visualViewport?.addEventListener?.("scroll",this.onViewportResize);
    }
    dispose(){
      if(this.bound){
        this.bound=false;
        if(typeof this.map.off==="function"){
          this.map.off("move",this.onMove);
          this.map.off("moveend",this.onMoveEnd);
          this.map.off("zoomend",this.onZoomEnd);
        }
        if(this.stableFrame){
          this.window.document.removeEventListener("focusout",this.onFocusOut,true);
          this.window.clearTimeout(this.focusTimer);
          this.focusTimer=null;this.frameSize=null;
          this.stableFrame.style.removeProperty("--p2m-stable-frame-width");
          this.stableFrame.style.removeProperty("--p2m-stable-frame-height");
        }
        this.window.removeEventListener("resize",this.onResize);
        this.window.visualViewport?.removeEventListener?.("resize",this.onViewportResize);
        this.window.visualViewport?.removeEventListener?.("scroll",this.onViewportResize);
      }
      if(this.frame!==null){this.cancelFrame(this.frame);this.frame=null;}
    }
  }
  root.Pin2MapMapOverlayLayoutCoordinator=MapOverlayLayoutCoordinator;
  if(typeof module!=="undefined"&&module.exports)module.exports=MapOverlayLayoutCoordinator;
})(typeof window!=="undefined"?window:globalThis);
