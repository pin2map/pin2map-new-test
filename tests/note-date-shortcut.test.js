"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const Editor=require("../ui/note-rich-text.js");

function edit(note=""){
 const editor=Object.create(Editor.prototype);
 editor.statePlugins=[];
 const view={
  composing:false,state:editor.makeState(note,[]),
  dispatch(tr){
   editor.typedShortcut=tr.getMeta("typedDatePrefix")||null;
   this.state=this.state.apply(tr);
  }
 };
 return {view,text:()=>view.state.doc.textContent,
  type(data){
   const {from,to}=view.state.selection;
   if(!editor.typeDateShortcut(view,from,to,data))view.dispatch(view.state.tr.insertText(data,from,to));
  }};
}

test("note shortcut uses local time and case-insensitive typed prefixes at the second space",t=>{
 t.mock.timers.enable({apis:["Date"],now:new Date(2026,11,30,5,31)});
 for(const [prefix,suffix] of [
  ["now","05:31 - "],["Now","05:31 - "],["NOW","05:31 - "],["nOw","05:31 - "],
  ["date",""],["Date",""],["DATE",""],["dAtE",""]
 ]){
  const editor=edit();
  for(const char of prefix+" ")editor.type(char);
  assert.equal(editor.text(),prefix+" ");
  editor.type("\u00a0");
  assert.equal(editor.text(),"30.12.2026 - "+suffix);
  assert.equal(editor.view.state.selection.from,editor.text().length+1);
 }
});

test("insertion, loaded content, mid-line text and active composition bypass shortcuts",()=>{
 assert.equal(edit("Date  Saved").text(),"Date  Saved");
 for(const [prefix,compose] of [["x Date",false],["Now",true]]){
  const editor=edit();editor.view.composing=compose;
  for(const char of prefix+"  ")editor.type(char);
  assert.equal(editor.text(),prefix+"  ");
 }
});
