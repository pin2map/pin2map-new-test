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
  async run(point){
   if(this.running)return;
   this.running=true;
   try{
    const position=this.locate();
    const recent=[...this.listPins()].reverse().sort((a,b)=>
     (Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
    const choice=await this.chooseTarget(recent,position);
    if(!choice)return;
    let gps=null,target=null;
    if(choice.useLocation){
     gps=await position;
     if(!gps)return;
     let nearest=20+1e-7; // Preserve the inclusive boundary despite floating-point rounding.
     for(const pin of this.listPins()){
      const meters=distance(gps,pin);
      if(meters<=nearest){target=pin;nearest=meters;}
     }
    }else{
     target=this.listPins().find(pin=>pin.id===choice.pinId);
     if(!target)return;
    }
    const start=this.createMapPin(point);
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
