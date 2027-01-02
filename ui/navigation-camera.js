"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry;
  const blend=(a,b,t)=>a+(b-a)*t;
  class NavigationCamera {
    constructor(pilot){this.pilot=pilot;}
    layout(){
      const {view,map}=this.pilot;
      const rect=map.getContainer().getBoundingClientRect();
      const top=view.head.getBoundingClientRect().bottom-rect.top;
      const bottom=view.bottom.getBoundingClientRect().top-rect.top;
      const y=top+(bottom-top)*(this.pilot.session.options.course?5/6:1/2);
      return {y,anchor:y/rect.height,width:rect.width,pixels:y-top-12,rear:bottom-y,top,bottom,height:rect.height};
    }
    align(){
      // Panel height is layout, not motion. Apply its new anchor in the
      // same render even when parked or waiting for the next GPS sample.
      if(!this.current||!this.pilot.follow||this.pilot.session.hidden)return;
      if(this.frame!=null&&!this.switching&&this.pilot.session.state.state==="paused"){
        this.update(true);
        return;
      }
      const {anchor}=this.layout();
      if(this.anchor===anchor||this.switching)return;
      this.anchor=anchor;
      this.paint(this.current);
    }
    cancel(){
      root.cancelAnimationFrame(this.frame);this.frame=null;this.switching=false;
    }
    reset(direction){
      this.cancel();this.current=null;
      // An explicit position choice also selects its outgoing segment,
      // including when the user has set replay speed to zero.
      this.target=Number.isFinite(direction)?{direction:geo.wrap(direction)}:null;
    }
    update(force=false,reflow=false){
      const p=this.pilot,{session:s,map}=p;
      if(p.moving||!p.follow||!s.record||s.hidden)return;
      const sim=s.record.simulation;
      if(!sim&&p.gps.mode!=="follow")return;
      const fix=s.lastReliable||(sim?s.fix:null);
      if(!fix||s.state.state!=="paused"&&s.now()-fix.time>15000)return;
      const layout=this.layout();
      const old=this.target||{};
      const state=s.state;
      const frozen=state.state==="paused"||state.state==="gap"||state.state==="arrived";
      const sample=frozen?{...state,previous:[fix.lat,fix.lng],state:"active",sampleTime:fix.time,recover:false}:state;
      const target=root.Pin2MapNavigationGuidance.camera(s.stage,sample,fix,old,
        {...s.options,...layout,force});
      if(!target.point||target===old&&!force)return;
      // Take the starting anchor from the last painted frame, including
      // when a fix retargets the animation during a compass change.
      const switching=this.switching||(this.mode!==undefined&&this.mode!==s.options.course);
      this.mode=s.options.course;
      const startAnchor=this.anchor;
      if(!switching)this.anchor=layout.anchor;
      const dest={...target,zoom:target.zoom??this.overviewZoom??map.getViewport().zoom};
      this.overviewZoom=null;this.target=target;
      const from=this.current;
      this.cancel();
      if(!from||(!switching&&(force&&!reflow||frozen))||geo.distance(from.point,dest.point)>200){
        this.anchor=layout.anchor;
        this.paint(dest);return;
      }
      // One finite interpolation, retargeted from the last painted frame.
      // Centre and marker always share the very same interpolated position.
      // Match the sampling cadence, regardless of the location source.
      this.switching=switching;
      const interval=fix.time-old.time;
      // Do not ease each metre of travel in and out at every fix. Use
      // the observed cadence for translation, without extrapolating
      // across an outage. Keep turns, zoom and layout changes responsive.
      const duration=interval>0?geo.clamp(interval,100,1000):380;
      const transition=Math.min(duration,380);
      const start=root.performance.now();
      const draw=now=>{
        this.frame=null;
        if(!s.record||!p.follow||s.hidden)return;
        const t=geo.clamp((now-start)/duration,0,1);
        if(t===1){
          // A panel resize may already have aligned a newer anchor.
          // Only the compass transition owns that coordinate here.
          if(switching)this.anchor=this.layout().anchor;
          this.switching=false;this.paint(dest);return;
        }
        const u=geo.clamp((now-start)/transition,0,1);
        const k=u*u*(3-2*u);
        if(switching)this.anchor=blend(startAnchor,layout.anchor,k);
        const lng=from.point[1]+geo.wrap(dest.point[1]-from.point[1])*t;
        this.paint({point:[blend(from.point[0],dest.point[0],t),geo.wrap(lng)],
          zoom:blend(from.zoom,dest.zoom,k),angle:from.angle+geo.wrap((dest.angle-from.angle)%360)*k});
        this.frame=root.requestAnimationFrame(draw);
      };
      this.frame=root.requestAnimationFrame(draw);
    }
    paint(frame){
      const p=this.pilot,{map,session}=p;
      const point={lat:frame.point[0],lng:frame.point[1]};
      this.current=frame;
      p.moving=true;
      try{
        p.orient(frame.angle);
        if(session.record.simulation)map.setMarkerPosition(p.marker,point);
        else map.showLivePosition({...point,accuracy:session.lastReliable.accuracy});
        map.followLivePosition(point,frame.zoom,this.anchor,session.record.simulation?p.marker:null);
      }finally{p.moving=false;}
    }
    overview(){
      const p=this.pilot;
      if(p.follow)this.overviewZoom=p.map.getViewport().zoom;
      p.free();p.orient(0);
      const {top,bottom,height,width}=this.layout();
      const left=Math.max(65,p.view.meter.getBoundingClientRect().right+8);
      p.map.fitBounds(p.lines.flat(),{animate:false,fractionalZoom:true,maxZoom:19,
        paddingTopLeft:[Math.min(width*.33,left),top+10],
        paddingBottomRight:[height<=610?114:69,height-bottom+34]});
    }
  }
  root.Pin2MapNavigationCamera=NavigationCamera;
})(window);
