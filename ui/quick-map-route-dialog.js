"use strict";
/* Presentation only. Target selection does not create or modify pins. */
(function(root){
 class QuickMapRouteDialog{
  constructor({document,getElement,searchPins}){
   this.doc=document;
   this.dialog=getElement("quickMapRouteTarget");
   this.list=getElement("quickMapRoutePins");
   this.search=getElement("quickMapRouteSearch");
   this.location=getElement("quickMapRouteLocation");
   this.title=getElement("quickMapRouteTitleText");
   this.searchLabel=getElement("quickMapRouteSearchLabel");
   this.currentPin=getElement("quickMapRouteCurrentPin");
   this.removeEndpoint=getElement("quickMapRouteRemoveEndpoint");
   this.closeButton=this.dialog.querySelector(".close");
   this.searchPins=searchPins;
   this.endDialog=getElement("quickMapRouteEnd");
  }
  confirmEnd(){
   if(this.endDialog.open)return null;
   this.endDialog.returnValue="";
   this.endDialog.showModal();
   return new Promise(resolve=>this.endDialog.addEventListener("close",()=>{
    const choice=this.endDialog.returnValue;
    resolve(choice==="pin"||choice==="route"?choice:null);
   },{once:true}));
  }
  render(pins){
   const query=this.search.value.trim();
   const matches=query?this.searchPins(pins,query):pins;
   this.list.replaceChildren();
   for(const pin of matches){
    const button=this.doc.createElement("button");
    button.type="button";
    button.className="secondary";
    button.textContent=pin.name||pin.address||"Pin ohne Namen";
    button.title=button.textContent;
    button.addEventListener("click",()=>this.select({pinId:pin.id}));
    this.list.append(button);
   }
   this.list.scrollTop=0;
  }
  choose(pins,position,{kind,currentPinId,canRemove=false,otherEndpoint=false,allowLocation=true}={}){
   if(this.dialog.open)return Promise.resolve(null);
   const endpoint=kind==="start"?"Start":"Ziel";
   const title=kind?endpoint+(otherEndpoint?" festlegen":""):"Sofortnavigation nach:";
   this.title.textContent=title;
   this.dialog.classList.toggle("choose-route-target",otherEndpoint&&kind==="target");
   this.closeButton.setAttribute("aria-label",title+" schließen");
   this.searchLabel.textContent=endpoint+"-Pin suchen";
   this.list.setAttribute("aria-label",endpoint+"-Pins");
   this.currentPin.hidden=!kind||otherEndpoint;
   this.currentPin.textContent="Aktueller Pin als "+endpoint;
   this.removeEndpoint.hidden=!canRemove||otherEndpoint;
   this.removeEndpoint.textContent=endpoint+" entfernen";
   this.search.value="";
   this.location.hidden=true;
   this.location.classList.toggle("object-context-action",otherEndpoint);
   this.location.classList.toggle("p2m-icon-control",otherEndpoint);
   this.location.dataset.actionRole="neutral";
   this.location.replaceChildren(root.Pin2MapIcons.svg("locate-fixed",this.doc));
   this.location.setAttribute("aria-label","Aktueller Standort");
   this.location.title="Aktueller Standort";
   if(!otherEndpoint)this.location.append(" Aktueller Standort");
   this.closeButton.classList.toggle("p2m-icon-control",otherEndpoint);
   this.closeButton.classList.toggle("object-context-action",otherEndpoint);
   this.closeButton.dataset.actionRole="neutral";
   this.closeButton.title=title+" schließen";
   this.render(pins);
   return new Promise(resolve=>{
    let selection=null,open=true;
    const onInput=()=>this.render(pins);
    const onLocation=()=>this.select({useLocation:true});
    const onCurrentPin=()=>this.select({pinId:currentPinId});
    const onRemove=()=>this.select({removeEndpoint:true});
    this.select=value=>{selection=value;this.dialog.close();};
    this.search.addEventListener("input",onInput);
    this.location.addEventListener("click",onLocation);
    this.currentPin.addEventListener("click",onCurrentPin);
    this.removeEndpoint.addEventListener("click",onRemove);
    this.dialog.addEventListener("close",()=>{
     open=false;
     this.search.removeEventListener("input",onInput);
     this.location.removeEventListener("click",onLocation);
     this.currentPin.removeEventListener("click",onCurrentPin);
     this.removeEndpoint.removeEventListener("click",onRemove);
     resolve(selection);
    },{once:true});
    this.dialog.showModal();
    if(allowLocation)position.then(point=>{if(open&&this.dialog.open)this.location.hidden=!point;});
   });
  }
 }
 root.Pin2MapQuickMapRouteDialog=QuickMapRouteDialog;
})(typeof window!=="undefined"?window:globalThis);
