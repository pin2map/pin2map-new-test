import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
globalThis.Pin2MapIcons={mount(){},svg:()=>element("svg")};
const LayerView=require("../ui/layer-view.js");
const Shared=require("../ui/list-dialog-core.js");
function element(tag){
 const listeners=new Map(),classes=new Set();
 return {
  tagName:tag,children:[],value:"",checked:false,disabled:false,style:{setProperty(key,value){this[key]=value;}},
  dataset:{},textContent:"",title:"",className:"",attrs:{},scrollTop:0,
  classList:{add:v=>classes.add(v),remove:v=>classes.delete(v),
   toggle:(v,on)=>{if(on===false)classes.delete(v);else classes.add(v);},
   contains:v=>classes.has(v)},
  setAttribute(name,value){this.attrs[name]=String(value);},
  getAttribute(name){return this.attrs[name]??null;},
  addEventListener(name,cb){listeners.set(name,cb);},
  trigger(name){listeners.get(name)?.({target:this,preventDefault(){}});},
  replaceChildren(...children){this.children=[...children];},
  append(...children){this.children.push(...children);for(const child of children)if(typeof child==="object")child.parent=this;},
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);},
  querySelector(selector){
   for(const node of this.children){
    if(typeof node==="string")continue;
    if(selector.startsWith(".")&&node.className.split(" ").includes(selector.slice(1)))return node;
    const desc=node.querySelector(selector);if(desc)return desc;
   }
   return null;
  },
  showModal(){this.open=true;},close(){this.open=false;this.trigger("close");},
  focus(){this.focused=true;}
 };
}
const els={
 layerEditor:element("dialog"),layerMergeDialog:element("dialog"),layersPanel:element("aside"),layersList:element("div"),pinLayer:element("select"),
 layersSearch:element("input"),layersSearchClear:element("button"),
 layersUnite:element("button"),layersHelpers:element("div"),layersReorderHelp:element("span"),
 layersVisibilityCycle:element("button"),addLayer:element("button"),
 layersCloseBottom:element("button")
};
const changed=[],deleted=[],removed=[],merged=[];
const view=new LayerView({
 getElement:id=>els[id],
 document:{createElement:element,defaultView:{matchMedia:()=>({matches:true})}},
 onVisibility:(id,value)=>changed.push([id,value]),
 onDelete:id=>deleted.push(id),
 onDeleteContents:id=>removed.push(id),
 onMergeRequest:(ids,target)=>{merged.push({ids,target});return true;}
});
assert.ok(view instanceof Shared);
const layers=[
 {id:"private",name:"Privat",color:"#808080",visible:true},
 {id:"a",name:"Arbeit",color:"#555555",visible:false}
];
view.render({layers,counts:{private:0,a:2},selectedLayerId:"a"});
assert.equal(els.layersList.children.length,2);
assert.equal(els.pinLayer.children.length,2);
assert.equal(els.pinLayer.value,"a");
assert.equal(els.layersUnite.classList.contains("hidden"),false,
 "Merge button remains rendered before any selection");
assert.equal(els.layersUnite.disabled,false,"Explicit merge mode is available with two layers");
const privateRow=els.layersList.children[0],workRow=els.layersList.children[1];
assert.equal(privateRow.querySelector(".layer-merge-check"),null);
assert.equal(workRow.querySelector(".layer-type-grid").children.length,4);
assert.equal(workRow.querySelector(".layer-type-grid").children[0].attrs["aria-pressed"],"true");
assert.equal(workRow.querySelector(".layer-type-grid").children[3].disabled,true);
workRow.querySelector(".layer-eye").trigger("click");
assert.deepEqual(changed,[["a",true]]);
workRow.querySelector(".favorite-name").trigger("click");
assert.deepEqual(changed,[["a",true]],"A layer name does not change visibility");
view.start("delete",1);
assert.equal(els.layerEditor.open,true);
const actions=els.layerEditor.children.at(-1);
assert.equal(actions.children.length,3);
assert.deepEqual(removed,[]);
actions.children[0].trigger("click");
assert.deepEqual(removed,["a"]);
assert.deepEqual(deleted,[]);
const reordered=[layers[1],layers[0]];
view.render({layers:reordered,counts:{private:0,a:2},selectedLayerId:"a"});
assert.equal(els.layersList.children[0].dataset.itemId,"private");
assert.equal(reordered[0].id,"a","UI sorting must never rewrite stored layer order");
view.beginMerge();
assert.equal(view.mergeMode,true);
assert.equal(els.addLayer.textContent,"Zusammenführen");
assert.equal(els.addLayer.disabled,true);
assert.equal(els.layersCloseBottom.textContent,"Abbrechen");
assert.equal(els.layersVisibilityCycle.disabled,true);
assert.match(els.layersReorderHelp.textContent,/Mindestens zwei Ebenen/,"Only the merge instructions appear in the fixed header");
assert.equal(els.layersList.children.length,2,"Merge instructions do not shift any layer card");
assert.ok(els.layersList.children[0].querySelector(".layer-merge-check"));
view.footerCancel();
assert.equal(view.mergeMode,false);
assert.equal(els.addLayer.textContent,"+ Ebene hinzufügen");
assert.equal(els.layersPanel.classList.contains("hidden"),false);
assert.deepEqual(merged,[]);
view.beginMerge();
for(const row of els.layersList.children){
 const checkbox=row.querySelector(".layer-merge-check");
 checkbox.checked=true;checkbox.trigger("change");
}
assert.equal(els.addLayer.disabled,false,"Two participants enable the target step");
assert.equal(view.confirmMerge("private"),false,"Private cannot become the target");
assert.equal(view.footerAction(),true);
assert.equal(els.layerMergeDialog.open,true);
assert.deepEqual(merged,[],"Opening the target dialog does not merge");
assert.equal(els.layerMergeDialog.children[1].children[0].children.length,2,"Only the regular marked layer is eligible");
assert.equal(view.confirmMerge("a"),true);
assert.deepEqual(merged,[{ids:["private","a"],target:"a"}]);
assert.equal(view.mergeMode,false);
console.log("Layer view: visibility controls, explicit merge selection and safe deletion pass.");
