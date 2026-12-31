"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const images=require("../domain/note-image-slots.js");
const notes=require("../domain/note-links.js");
const model=require("../domain/project-model.js");
const journal=require("../domain/project-change-journal.js");
const sync=require("../domain/project-file-sync.js");
const files=require("../application/project-file-transfer.js");
const transfer=require("../application/project-note-transfer.js");
const remote=require("../application/project-sync-replay.js");
const features=require("../domain/project-features.js");
const at=n=>new Date(Date.UTC(2026,11,n)).toISOString();
const ref={href:"https://example.org/picture.jpg",label:"München --> 1"};
const id=()=>"test-project";
const pin=()=>({id:"p",name:"Beispiel",layerId:"private",lat:49,lng:8,note:"ABC",
  noteLinks:[{start:0,end:3,href:"https://example.org/alt.png"}]});
const write=(item,index,value=ref,n=2)=>notes.updateNote(item,{noteImages:images.change(item,index,value,at(n))});
const project=()=>sync.seed({...model.defaultProject(),pins:[pin()]},id);

test("C07: zero to five existing links have no effect on a missing gallery",()=>{
  for(let n=0;n<6;n++){
    const item=pin();
    item.noteLinks=[];
    item.note=Array.from({length:n},(_,i)=>"[Bild](https://example.org/"+i+".png)").join(" ");
    const before=structuredClone(item);
    assert.deepEqual(images.slots(item),[null,null,null]);
    assert.equal(images.occupied(item),false);
    assert.deepEqual(item,before);
    assert.equal(images.trailer(item),"");
  }
});
test("C05/C08: slot updates keep text, gaps and links independent, even when the clock goes backward",()=>{
  const item=pin(),original=structuredClone(item);
  for(const i of [2,0,1])write(item,i);
  const old=item.noteImages;
  write(item,1,null,1);
  assert.deepEqual(item.noteImages,[old[0],{at:"2026-12-02T00:00:00.001Z"},old[2]]);
  assert.equal(item.note,original.note);
  assert.deepEqual(item.noteLinks,original.noteLinks);
  const saved=structuredClone(item.noteImages);
  notes.updateNote(item,{note:"XYZ"});
  assert.deepEqual(item.noteImages,saved);
  assert.throws(()=>write(item,3),RangeError);
});
test("C05/C08: invalid URL, credentials, extra bytes and malformed imported references are rejected",()=>{
  for(const href of ["data:image/png;base64,xyz","javascript:alert(0)","http://example.org/","https://a:b@example.org/","x",""]){
    assert.throws(()=>images.reference(href));
    assert.throws(()=>transfer.safeProject({...project(),pins:[{...pin(),noteImages:[{at:at(1),href},null,null]}]}));
  }
  assert.throws(()=>images.validate([{...ref,at:at(1),bytes:[2]},null,null]));
  assert.throws(()=>images.validate([null,null]));
  assert.throws(()=>images.validate([null,null,{}]));
  assert.throws(()=>images.validate([null,null,{label:"bad",at:at(1)}]));
});
test("C08: the same field survives full version 2 files, version 1 and versioned remote replay",async()=>{
  const p=project();
  write(p.pins[0],2);
  const encoded=files.encode(p,p,{kind:"full"},id);
  const parsed=transfer.parseProject(encoded).project;
  assert.deepEqual(parsed.pins,p.pins);
  assert.deepEqual(transfer.parseProject(transfer.encodeProject(p)).project.pins,p.pins);
  const operations=journal.legacyChanges({},p).map(op=>({...op,expectedVersion:0}));
  const result=await remote.replay({batches:[{cursor:1,operations}]});
  assert.deepEqual(result.project.pins,p.pins);
  const stale=[{cursor:2,operations:operations.filter(x=>x.collection==="pins")}];
  await assert.rejects(remote.replay({...result,batches:stale}),/object version/);
  assert.deepEqual(result.project.pins,p.pins);
});
test("C08: geometry editors persist independent slot changes on areas, lakes, rivers and tracks",()=>{
  const p=project();
  for(const kind of ["area","lake","river","track"]){
    const type=["area","lake"].includes(kind)?"area":"river";
    const item={...pin(),id:kind,kind};
    if(type==="area")item.geometry={type:"Polygon",coordinates:[[[8,49],[9,49],[9,50],[8,49]]]};
    else item.chains=[[[49,8],[50,9]]];
    if(kind==="track")item.trackGaps=[];
    p[type+"s"].push(item);
    features.change(p,type,kind,{noteImages:images.change(item,1,ref,at(2))});
    assert.equal(item.noteImages[1].href,ref.href);
    assert.deepEqual(item.noteLinks,pin().noteLinks);
  }
  const copy=transfer.parseProject(transfer.encodeProject(p)).project;
  assert.deepEqual(copy.areas,p.areas);
  assert.deepEqual(copy.rivers,p.rivers);
});
test("C08: framed Obsidian notes preserve gallery indices and captions without interpreting ordinary links",()=>{
  const item=pin();
  write(item,2);
  const header="---\n#### Test\n49, 8\n31.12.2026 • 12:00\n<!-- pin2map-note-lines:1 -->\n";
  const text="[Bild](https://example.org/a.png)";
  const link="obsidian://open?vault=Test&file=Test";
  const parse=extra=>transfer.obsidianRead(header+text+extra,link).project.pins[0];
  assert.equal(parse("").noteImages,undefined);
  const trailer=images.trailer(item);
  assert.equal(trailer.split("-->").length,2);
  const imported=parse(trailer);
  assert.equal(imported.note,text+"\n\nObsidian-Quelle");
  assert.deepEqual(imported.noteLinks,parse("").noteLinks);
  assert.deepEqual(imported.noteImages,[null,null,{...ref,at:imported.noteImages[2].at}]);
  assert.throws(()=>parse(trailer.replace("https","http")));
});
test("C08: actual Obsidian export with duplicate headings, empty text, fences and nested fake headers",()=>{
  const window={Pin2MapNoteImageSlots:images};
  require("node:vm").runInNewContext(require("node:fs").readFileSync(require.resolve("../ui/pin-notes-export.js"),"utf8"),{window,Intl});
  const header={heading:"Karte",coords:"49, 8",created:"31.12.2026 • 12:00",form:{hidden:false}};
  const nested="#### Karte\n49, 8\n31.12.2026 • 12:00\n<!-- pin2map-note-lines:0 -->\n<!-- pin2map-images-v1:invalid -->";
  const rows=new Map([[0,{...header,note:nested}],[1,{...header,note:"",noteImages:images.change({},1,ref,at(2))}],
    [2,{...header,note:"Unverändert"}]]);
  const contents=window.Pin2MapPinNotesExport.prototype.text.call({rows},true);
  const md="~~~\n"+nested+"\n~~~\n"+contents;
  const pins=transfer.obsidianRead(md,"obsidian://open?vault=Test&file=Test").project.pins;
  assert.equal(pins.length,3);
  assert.deepEqual(pins.map(images.occupied),[false,true,false]);
  assert.equal(pins[0].note,nested+"\n\nObsidian-Quelle");
  assert.equal(pins[1].note,"Obsidian-Quelle");
  assert.equal(pins[1].noteImages[1].label,ref.label);
  assert.equal(pins[1].noteImages[1].href,ref.href);
  assert.equal(pins[2].note,"Unverändert\n\nObsidian-Quelle");
});

const branch=(base,n,edit)=>{
  const copy=structuredClone(base);
  edit(copy.pins[0],copy);
  return sync.track(base,copy,id,at(n));
};
test("C08: two-way file merge keeps all independent authors, including clears and older readers",()=>{
  const base=branch(project(),1,item=>write(item,1,ref,1));
  for(const [textDay,slotDay] of [[2,3],[3,2],[4,4]]){
    const text=branch(base,textDay,item=>notes.updateNote(item,{note:"Neuer Text"}));
    const slot=branch(base,slotDay,item=>{write(item,1,null,slotDay);write(item,2,ref,slotDay);});
    const first=branch(base,5,item=>write(item,0,ref,5));
    const merged=sync.combine(text,slot).project;
    assert.deepEqual(merged.pins,sync.combine(slot,text).project.pins);
    const complete=sync.combine(merged,first).project;
    assert.deepEqual(complete.pins,sync.combine(text,sync.combine(first,slot).project).project.pins);
    assert.deepEqual(complete.pins[0].noteImages,[{...ref,at:at(5)},{at:at(slotDay)},{...ref,at:at(slotDay)}]);
    assert.equal(complete.pins[0].note,"Neuer Text");
    assert.equal(sync.combine(complete,base).changed,false);
    const encoded=files.encode(complete,complete,{kind:"full"},id);
    assert.deepEqual(transfer.parseProject(encoded).project.pins,complete.pins);
    const old=branch(project(),8,item=>{item.note="Text ohne Galerie";});
    const legacy=sync.combine(complete,old).project.pins[0];
    assert.equal(legacy.note,old.pins[0].note);
    assert.deepEqual(legacy.noteImages,complete.pins[0].noteImages);
  }
});
test("C08: tie clears a slot, later object deletion still wins, legacy data remains sparse",()=>{
  const base=branch(project(),1,item=>write(item,0,ref,1));
  const clear=branch(base,2,item=>write(item,0,null,2));
  const replace=branch(base,2,item=>write(item,0,{...ref,label:"Neu"},2));
  for(const [a,b] of [[clear,replace],[replace,clear]]){
    const merged=sync.combine(a,b).project;
    assert.deepEqual(merged.pins[0].noteImages[0],{at:at(2)});
    const removed=branch(merged,3,(_,p)=>p.pins=[]);
    assert.deepEqual(sync.combine(removed,a).project.pins,[]);
    assert.deepEqual(sync.combine(b,removed).project.pins,[]);
  }
  assert.equal(Object.hasOwn(sync.combine(project(),project()).project.pins[0],"noteImages"),false);
});
test("C08: existing server review and version guard retain disjoint text and slot edits for either choice",async()=>{
  for(const localPicture of [false,true])for(const choice of ["server","local"]){
    const original=project();
    const text=branch(original,2,item=>notes.updateNote(item,{note:"Neuer Text"}));
    const picture=branch(original,3,item=>write(item,2));
    const [current,server]=localPicture?[picture,text]:[text,picture];
    const ops=p=>journal.legacyChanges(original,p).map(op=>({...op,expectedVersion:1}));
    const pending={id:"local",operations:ops(current)};
    const checkpoint={cursor:1,versions:{[sync.key("pins","p")]:1}};
    const read=async()=>[{cursor:2,batch_id:"other",operations:ops(server)}];
    let committed;
    const store={
      loadSyncSendBase:async()=>({checkpoint,baseProject:original,pending,localRevision:7}),
      resolveSyncPinConflict:async(_project,batch,next,revision,apply)=>{
        assert.equal(batch,"local");assert.equal(next.cursor,2);assert.equal(revision,7);
        committed=apply(current);
      }
    };
    const error=await remote.sendPending({store,projectId:"test",read,batchId:pending.id}).catch(e=>e);
    assert.equal(error.code,"SYNC_INTERVENING_CHANGES");
    assert.equal(committed,undefined);
    await error.resolve(choice);
    assert.equal(committed.project.pins[0].note,"Neuer Text");
    assert.equal(committed.project.pins[0].noteImages[2].href,ref.href);
    assert.equal(committed.baseProject.pins[0].note,server.pins[0].note);
  }
});
