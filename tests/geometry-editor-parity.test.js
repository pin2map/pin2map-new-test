"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
require("../domain/note-links.js");
require("../ui/pin-note-editor.js");
// The browser exercises ProseMirror itself. This fake covers geometry's
// shared note-surface ports without implementing a DOM editing engine.
globalThis.Pin2MapNoteRichText=class{
  constructor(field,{onChange}){this.field=field;this.onChange=onChange;}
  setContent(note){this.field.textContent=note;}
  isEmpty(){return !this.field.textContent;}
  focus(){this.field.focus();}
  insertText(note){this.onChange(note,[]);}
  active(){return false;}
  canUndo(){return false;}
};
require("../ui/pin-layer-picker.js");
require("../ui/search-type-menu.js");
require("../ui/object-dialog-core.js");
require("../ui/object-delete-dialog.js");
const GeometryEditor=require("../ui/geometry-editor.js");
class Element{
  constructor(tag="div"){
    this.tagName=tag;this.children=[];this.attrs={};this.listeners={};this.style={};this.dataset={};
    this.className="";this.textContent="";this.value="";this.hidden=false;
    this.offsetWidth=350;this.offsetHeight=280;this.scrollHeight=210;
    const cls=new Set();
    this.classList={
      add:c=>cls.add(c),remove:c=>cls.delete(c),contains:c=>cls.has(c),
      toggle:(c,force)=>{if(force===undefined?!cls.has(c):force)cls.add(c);else cls.delete(c);}
    };
  }
  append(...children){this.children.push(...children); children.forEach(child=>{child.parent=this;});}
  get parentNode(){return this.parent;}
  after(child){this.parent.children.splice(this.parent.children.indexOf(this)+1,0,child);}
  prepend(...children){this.children.unshift(...children);}
  insertBefore(child,reference){
    const index=this.children.indexOf(reference);
    if(index<0)throw new Error("insertBefore reference is not a child");
    this.children.splice(index,0,child);
    return child;
  }
  replaceChildren(...children){this.children=[...children];}
  addEventListener(type,fn){this.listeners[type]=fn;}
  setAttribute(k,v){this.attrs[k]=String(v);}
  getAttribute(k){return this.attrs[k];}
  getBoundingClientRect(){return {left:90,right:440,top:90,bottom:380,width:350,height:290};}
  focus(){this.focused=true;}
  blur(){this.focused=false;}
  setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;}
  click(){this.listeners.click?.({preventDefault(){},stopPropagation(){}});}
  querySelector(selector){return this.children.find(child=>child.className===""+selector.slice(1));}
  closest(){return null;}
}
function fixture(){
  const nodes=[],app=new Element("main");
  const doc={body:new Element("body"),createElement:t=>{const e=new Element(t);e.ownerDocument=doc;nodes.push(e);return e;},
    createTextNode:text=>({textContent:text}),createTreeWalker:()=>({nextNode:()=>null}),
    getSelection:()=>null,createRange:()=>({}),
    getElementById:id=>id==="app"?app:null,
    addEventListener(){},
    defaultView:{addEventListener(){},innerWidth:900,innerHeight:700,visualViewport:{width:900,height:700,
      offsetTop:0,offsetLeft:0,addEventListener(){}},
      matchMedia:()=>({matches:false})}
  };
  const item={id:"area-1",name:"Lüttich",note:"",url:"",layerId:"private"};
  const patches=[],deleted=[];
  const editor=new GeometryEditor({
    document:doc,icons:{svg:(name)=>{const el=new Element("svg");el.iconName=name;return el;}},
    onUpdate:(_type,_id,patch)=>{patches.push(patch);Object.assign(item,patch);
      if(Object.hasOwn(patch,"color")&&patch.color===null)delete item.color;
      return item;},
    onDelete:(type,id)=>deleted.push([type,id]),onWikipedia(){}
  });
  const layers=[{id:"private",name:"Privat",color:"#326cc2",visible:true},
    {id:"hidden",name:"Versteckt",color:"#ef8023",visible:false}];
  editor.show("area",item,layers,{x:200,y:200});
  return {editor,item,patches,deleted,layers,doc};
}
test("area editor uses the shared trash symbol and pin-style layer indicator",()=>{
  const {editor}=fixture();
  assert.equal(editor.removeButton.children[0].className,"object-delete-art");
  assert.equal(editor.removeButton.children[0].children[0].iconName,"trash");
  assert.equal(editor.layerButton.children[0].iconName,"layers");
  assert.equal(editor.layerDot.style.backgroundColor,"#326cc2");
  assert.equal(editor.colorButton.children[0].iconName,"palette");
  assert.equal(editor.notesInput.tabIndex,0);
});
test("area layer popover uses colored dot, eye, name, and persists only selection",()=>{
  const {editor,item,patches}=fixture();
  editor.layerButton.click();
  const menu=editor.layerMenu;
  assert.equal(menu.classList.contains("hidden"),false);
  const visible=menu.children[0],hidden=menu.children[1];
  assert.equal(visible.children[0].style.backgroundColor,"#326cc2");
  assert.equal(visible.children[1].children[0].iconName,"eye");
  assert.equal(hidden.children[1].children[0].iconName,"eye-off");
  assert.equal(hidden.classList.contains("is-invisible-layer"),true);
  assert.equal(patches.length,0);
  hidden.click();
  assert.equal(item.layerId,"hidden");
  assert.equal(editor.layerDot.style.backgroundColor,"#ef8023");
  assert.equal(menu.classList.contains("hidden"),true);
});
test("area enlarged notes reuse the mobile pin note editor and save on change",()=>{
  const {editor,item}=fixture();
  editor.notesInput.listeners.keydown({target:editor.notesInput,key:"Enter",preventDefault(){}});
  assert.equal(editor.noteEditor.open,true);
  assert.equal(editor.noteNodes.pinNoteEditorText.focused,true);
  assert.equal(editor.noteNodes.pinNoteEditorTitle.textContent,"Lüttich");
  editor.noteEditor.surface.insertText("Flächennotiz");
  assert.equal(item.note,"Flächennotiz");
  editor.noteNodes.pinNoteEditorDone.click();
  assert.equal(editor.noteEditor.open,false);
  assert.equal(editor.inlineNotes.note,"Flächennotiz");
});


test("geometry color menu is available even before any override is chosen",()=>{
 const {editor,item}=fixture();
 assert.equal(item.color,undefined);
 editor.colorButton.click();
 assert.equal(editor.colorMenu.classList.contains("hidden"),false);
 assert.equal(editor.noColorButton.getAttribute("aria-label"),"Standard-Farbe");
 assert.equal(editor.nativeColor.type,"color");
});
