"use strict";
/* Coordinates the confirmed map-pin and route workflow through existing ports. */
(function(root){
 const {distance}=root.Pin2MapActiveCarRoute||
  (typeof module!=="undefined"?require("../domain/active-car-route.js"):{});

 class QuickMapRoute{
  constructor({chooseTarget,locate,listPins,createMapPin,createGpsPin,startFast,onError}){
   Object.assign(this,{chooseTarget,locate,listPins,createMapPin,createGpsPin,startFast,onError});
   this.running=false;
  }
  static recentPins(pins){
   return [...pins].reverse().sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
  }
  static nearbyPin(pins,point){
   let target=null,nearest=20+1e-7; // Inclusive even at the floating-point boundary.
   for(const pin of pins){
    const meters=distance(point,pin);
    if(meters<=nearest){target=pin;nearest=meters;}
   }
   return target;
  }
  async run(point,{gpsStart=false}={}){
   if(this.running)return;
   this.running=true;
   try{
    const position=gpsStart?Promise.resolve(null):this.locate();
    const recent=QuickMapRoute.recentPins(this.listPins());
    const choice=await this.chooseTarget(recent,position,{allowLocation:!gpsStart});
    if(!choice)return;
    let gps=null,target=null;
    if(choice.useLocation&&!gpsStart){
     gps=await position;
     if(!gps)return;
     target=QuickMapRoute.nearbyPin(this.listPins(),gps);
    }else{
     target=this.listPins().find(pin=>pin.id===choice.pinId);
     if(!target)return;
    }
    const start=gpsStart?this.createGpsPin(point):this.createMapPin(point);
    if(!start)return;
    target??=this.createGpsPin(gps);
    if(target)await this.startFast(start.id,target.id);
   }catch(error){this.onError(error);}
   finally{this.running=false;}
  }
 }
 root.Pin2MapQuickMapRoute=QuickMapRoute;
 if(typeof module!=="undefined"&&module.exports)module.exports=QuickMapRoute;
})(typeof window!=="undefined"?window:globalThis);
