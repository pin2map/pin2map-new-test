"use strict";
/* Three independent reference registers. Missing data is read-only empty.
   A cleared slot retains just its clock so old files cannot resurrect it. */
(function(root){
  const address=root.Pin2MapNoteImageUrl||(typeof require==="function"?require("./note-image-url.js"):null);
  const empty=Object.freeze([null,null,null]);
  const slots=item=>Array.isArray(item?.noteImages)&&item.noteImages.length===3?item.noteImages:empty;
  const occupied=item=>slots(item).some(row=>Boolean(row?.href));
  function reference(href,label=""){
    const url=address(href);
    if(!url||url.length>8192||typeof label!=="string"||label.length>512||/[\u0000-\u001f]/.test(label))
      throw Error("Bitte eine gültige HTTPS-Bildadresse und einen kurzen Anzeigetext eingeben.");
    return label.trim()?{href:url,label:label.trim()}:{href:url};
  }
  function validate(rows){
    if(!Array.isArray(rows)||rows.length!==3)throw Error("Drei Bildplätze erforderlich.");
    for(const row of rows){
      if(row===null)continue;
      if(typeof row!=="object"||Array.isArray(row)||typeof row.at!=="string"||
         !Number.isFinite(Date.parse(row.at))||new Date(row.at).toISOString()!==row.at||
         row.at.length!==24||Object.keys(row).some(k=>!["at","href","label"].includes(k)))
        throw Error("Ungültiger Bildplatz.");
      if(Object.hasOwn(row,"href")){
        const ref=reference(row.href,row.label);
        if(ref.href!==row.href||ref.label!==row.label)throw Error("Ungültiger Bildverweis.");
      }else if(Object.hasOwn(row,"label"))throw Error("Bildadresse fehlt.");
    }
    return rows;
  }
  function change(item,index,value,now){
    if(!Number.isInteger(index)||index<0||index>=3)throw RangeError("Ungültiger Bildplatz.");
    const rows=slots(item),old=rows[index];
    const ref=value===null?null:reference(value.href,value.label);
    if(old?.href===ref?.href&&old?.label===ref?.label)return rows;
    const at=new Date(Math.max(Date.parse(now),old?Date.parse(old.at)+1:0)).toISOString();
    const next=rows.slice();
    next[index]={...ref,at};
    return validate(next);
  }
  // Equal timestamps must converge in both import directions. Clearing wins
  // a tie, then the canonical URL and label order provide a stable result.
  function merge(left,right){
    const other=slots(right);
    return slots(left).map((a,i)=>{
      const b=other[i];
      if(!a||!b)return a||b;
      if(a.at!==b.at)return a.at>b.at?a:b;
      if(!a.href||!b.href)return a.href?b:a;
      if(a.href!==b.href)return a.href>b.href?a:b;
      return (a.label||"")>=(b.label||"")?a:b;
    });
  }
  function withoutImages(item){
    const {noteImages,...rest}=item;
    return rest;
  }
  // An optional trailer after the framed Markdown keeps the previous reader's
  // line count and the entire note unchanged. Never parse unframed text for URLs.
  function trailer(item){
    if(!occupied(item))return "";
    const refs=slots(item).map(row=>row?.href?reference(row.href,row.label):null);
    const encoded=encodeURIComponent(JSON.stringify(refs)).replaceAll("-","%2D");
    return "\n<!-- pin2map-images-v1:"+encoded+" -->";
  }
  function parseTrailer(line,now){
    const match=/^<!-- pin2map-images-v1:([^\s]+) -->$/.exec(line||"");
    if(!match)return;
    const refs=JSON.parse(decodeURIComponent(match[1]));
    if(!Array.isArray(refs)||refs.length!==3)throw Error("Ungültige Bildplätze.");
    return validate(refs.map(row=>{
      if(row===null)return null;
      if(!row?.href||Object.hasOwn(row,"at"))throw Error("Ungültiger Bildverweis.");
      return {...row,at:now};
    }));
  }
  const api=Object.freeze({slots,occupied,reference,validate,change,merge,withoutImages,trailer,parseTrailer});
  root.Pin2MapNoteImageSlots=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
