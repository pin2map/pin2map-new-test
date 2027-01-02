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
      const y=top+(bottom-top)*5/6;
      return {y,anchor:y/rect.height,width:rect.width,pixels:y-top-12,rear:bottom-y,top,bottom,height:rect.height};
    }
    align(){
      // Panel height is layout, not motion. Apply its new anchor in the
      // same render even when parked or waiting for the next GPS sample.
      if(!this.current||!this.pilot.follow||this.pilot.session.hidden)return;
      const {anchor}=this.layout();
      if(this.anchor===anchor)return;
      this.anchor=anchor;
      this.paint(this.current);
    }
    cancel(){
      root.cancelAnimationFrame(this.frame);this.frame=null;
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
      this.anchor=layout.anchor;
      const dest={...target,zoom:target.zoom??this.overviewZoom??map.getViewport().zoom};
      this.overviewZoom=null;this.target=target;
      const from=this.current;
      this.cancel();
      if(!from||force&&!reflow||frozen||geo.distance(from.point,dest.point)>200){
        this.paint(dest);return;
      }
      // One finite interpolation, retargeted from the last painted frame.
      // Centre and marker always share the very same interpolated position.
      // Match the sampling cadence, regardless of the location source.
      const interval=fix.time-old.time;
      const duration=interval>0?geo.clamp(interval*.9,240,380):380;
      const start=root.performance.now();
      let last=-Infinity;
      const draw=now=>{
        this.frame=null;
        if(!s.record||!p.follow||s.hidden)return;
        const t=geo.clamp((now-start)/duration,0,1);
        if(t===1){this.paint(dest);return;}
        if(now-last>=32){
          last=now;
          const k=t*t*(3-2*t);
          const lng=from.point[1]+geo.wrap(dest.point[1]-from.point[1])*k;
          this.paint({point:[blend(from.point[0],dest.point[0],k),geo.wrap(lng)],
            zoom:blend(from.zoom,dest.zoom,k),angle:from.angle+geo.wrap((dest.angle-from.angle)%360)*k});
        }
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
        map.followLivePosition(point,frame.zoom,this.anchor);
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
