"use strict";
/* The shared transfer reader is also shipped verbatim in the isolated pilot.
   Only the main application knows about explicit note image references. */
(function(root){
  const base=root.Pin2MapProjectTransfer||require("./project-transfer.js");
  const images=root.Pin2MapNoteImageSlots||require("../domain/note-image-slots.js");

  function checked(project){
    const validate=item=>{
      if(item&&Object.hasOwn(item,"noteImages"))images.validate(item.noteImages);
    };
    for(const group of ["pins","areas","rivers"])project[group]?.forEach(validate);
    Object.values(project.fileSync?.authored||{}).forEach(validate);
    return project;
  }

  function parseProject(...args){
    const result=base.parseProject(...args);
    checked(result.project);
    return result;
  }

  function obsidianRead(markdown,link){
    const result=base.obsidianRead(markdown,link);
    if(!markdown.includes("<!-- pin2map-images-v1:"))return result;
    const lines=markdown.replace(/^\uFEFF/,"").split(/\r\n?|\n/);
    // Let the same parser locate accepted headings, including fenced-code
    // and framed-text exclusions. Only the unmodified read supplies note data.
    const indexed=lines.map((line,i)=>line.replace(/^####[ \t]+(?=\S)/,"#### "+i+" ")).join("\n");
    const headings=base.obsidianRead(indexed,link).project.pins;
    const now=new Date().toISOString();
    result.project.pins.forEach((pin,i)=>{
      const start=parseInt(headings[i].name,10);
      if(headings[i].name!==start+" "+pin.name)throw Error("Bildzuordnung ist nicht eindeutig.");
      const frame=/^<!-- pin2map-note-lines:(\d+) -->$/.exec(lines[start+3]);
      if(!frame)return;
      const rows=images.parseTrailer(lines[start+4+Number(frame[1])],now);
      if(rows)pin.noteImages=rows;
    });
    return result;
  }
  const api=Object.freeze({...base,safeProject:data=>checked(base.safeProject(data)),parseProject,obsidianRead});
  root.Pin2MapProjectNoteTransfer=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
