"use strict";

(function(root){
  function normalizeHref(value){
    try{
      const input=String(value??"").trim();
      const address=/^www\./i.test(input)?"https://"+input:
        /^[^\s@/:]+@[^\s@]+\.[^\s@]+$/.test(input)?"mailto:"+input:input;
      const url=new URL(address);
      const blocked=["javascript:","data:","vbscript:","file:","blob:","about:"];
      return blocked.includes(url.protocol)?null:url.href;
    }catch{return null;}
  }

  // Offsets are UTF-16 indices, matching native browser selection offsets.
  // A null href suppresses automatic linking for an explicitly unlinked URL.
  function normalizeRanges(note,ranges){
    const candidates=[];
    for(const range of Array.isArray(ranges)?ranges:[]){
      if(!range)continue;
      const {start,end}=range;
      if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>note.length||start>=end)continue;
      const href=normalizeHref(range.href);
      if(href||range.href===null)candidates.push({start,end,href});
    }
    const result=[];
    for(const range of candidates.sort((a,b)=>a.start-b.start||a.end-b.end)){
      if(range.start>=(result.at(-1)?.end??0))result.push(range);
    }
    return result;
  }

  function getLinks(note,ranges){
    const explicit=normalizeRanges(note,ranges);
    const links=explicit.filter(range=>range.href);
    let next=0;
    for(const match of note.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'\u0000-\u001f]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu)){
      const start=match.index;
      let label=match[0].replace(/[.,!?;:]+$/u,"");
      for(const [open,close] of [["(",")"],["[","]"],["{","}"]]){
        const count=label.split(close).length-label.split(open).length;
        for(let i=0;i<count&&label.endsWith(close);i++)label=label.slice(0,-1);
      }
      const end=start+label.length;
      while(explicit[next]?.end<=start)next++;
      if(explicit[next]?.start<end)continue;
      const href=normalizeHref(label);
      if(href)links.push({start,end,href});
    }
    return links.sort((a,b)=>a.start-b.start);
  }

  function replaceText(note,ranges,{start,end,text}){
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>note.length)
      throw new RangeError("Invalid note edit range");
    const updated=note.slice(0,start)+text+note.slice(end);
    const delta=text.length-(end-start);
    const links=[];
    for(const range of normalizeRanges(note,ranges)){
      if(range.end<=start)links.push(range);
      else if(range.start>=end)links.push({...range,start:range.start+delta,end:range.end+delta});
      else if(range.start<=start&&end<=range.end&&range.end+delta>range.start)
        links.push({...range,end:range.end+delta});
      else if(range.start<start)links.push({...range,end:start});
      else if(range.end>end)links.push({...range,start:start+text.length,end:range.end+delta});
    }
    return {note:updated,noteLinks:links};
  }

  function setLink(note,ranges,{start,end,label,href}){
    if(start===end||!String(label).trim())throw new RangeError("Link text required");
    const target=href===null?null:normalizeHref(href);
    if(href!==null&&!target)throw new TypeError("Invalid link URL");
    const explicit=normalizeRanges(note,ranges);
    const retained=explicit.filter(range=>range.end<=start||range.start>=end);
    const result=replaceText(note,retained,{start,end,text:label});
    result.noteLinks.push({start,end:start+label.length,href:target});
    result.noteLinks=normalizeRanges(result.note,result.noteLinks);
    return result;
  }

  function updateNote(object,patch){
    if(Object.hasOwn(patch,"noteImages")){
      const images=root.Pin2MapNoteImageSlots||require("./note-image-slots.js");
      object.noteImages=images.validate(patch.noteImages).slice();
    }
    if(!Object.hasOwn(patch,"note"))return;
    const note=String(patch.note??"");
    const previous=String(object.note??"");
    if(Object.hasOwn(patch,"noteLinks")){
      object.noteLinks=normalizeRanges(note,patch.noteLinks);
    }else if(previous!==note&&Array.isArray(object.noteLinks)){
      let start=0,oldEnd=previous.length,newEnd=note.length;
      while(start<oldEnd&&start<newEnd&&previous[start]===note[start])start++;
      while(oldEnd>start&&newEnd>start&&previous[oldEnd-1]===note[newEnd-1]){
        oldEnd--;
        newEnd--;
      }
      object.noteLinks=replaceText(previous,object.noteLinks,{
        start,end:oldEnd,text:note.slice(start,newEnd)
      }).noteLinks;
    }
    object.note=note;
  }

  function hasLinks(object){
    const note=String(object?.note??"");
    const markdown=root.Pin2MapNoteMarkdown||
      (note.includes("](")&&typeof require==="function"?require("./note-markdown.js"):null);
    return getLinks(note,object?.noteLinks).length>0||Boolean(markdown?.hasExplicitLink(note,object?.noteLinks));
  }

  const api=Object.freeze({normalizeHref,normalizeRanges,getLinks,replaceText,setLink,updateNote,hasLinks});
  root.Pin2MapNoteLinks=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
