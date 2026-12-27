"use strict";

(function(root){
  const kinds=Object.freeze(["pins","areas","rivers"]);
  const collator=new Intl.Collator("de",{sensitivity:"base"});
  const normalized=name=>String(name??"").normalize("NFKC").trim().toLocaleLowerCase("de");
  const validId=id=>typeof id==="string"&&id.length>0&&id.length<=256;

  function objects(project){
    return kinds.flatMap(kind=>project[kind]||[]);
  }

  function displayName(value){
    const text=String(value??"").trim();
    if(!text||text.length>120)throw new RangeError("Schlagwort muss 1 bis 120 Zeichen enthalten.");
    return text;
  }

  function validate(project){
    const tags=project.tags??[];
    if(!Array.isArray(tags))throw new TypeError("Ungültige Schlagwortliste.");
    const ids=new Set(),names=new Set();
    for(const tag of tags){
      if(!validId(tag?.id)||typeof tag.name!=="string"||displayName(tag.name)!==tag.name||
        ids.has(tag.id)||names.has(normalized(tag.name)))
        throw new TypeError("Ungültiges oder doppeltes Schlagwort.");
      ids.add(tag.id);names.add(normalized(tag.name));
    }
    for(const item of objects(project)){
      if(item.tagIds===undefined)continue;
      if(!Array.isArray(item.tagIds)||new Set(item.tagIds).size!==item.tagIds.length||
        item.tagIds.some(id=>!ids.has(id)))
        throw new TypeError("Ungültige Schlagwortzuordnung.");
    }
  }

  function list(project,query="",{count=true}={}){
    const phrase=normalized(query);
    const counts=new Map();
    if(count)for(const kind of kinds){
      const seen=new Set();
      for(const item of project[kind]||[]){
        if(seen.has(item.id))continue;
        seen.add(item.id);
        for(const id of new Set(item.tagIds||[]))counts.set(id,(counts.get(id)||0)+1);
      }
    }
    return (project.tags||[]).filter(tag=>normalized(tag.name).includes(phrase))
      .map(tag=>({...tag,count:counts.get(tag.id)||0}))
      .sort((a,b)=>collator.compare(a.name,b.name)||a.id.localeCompare(b.id));
  }

  function hasName(project,name,omitId){
    return (project.tags||[]).some(tag=>tag.id!==omitId&&normalized(tag.name)===normalized(name));
  }

  function uniqueName(project,name,omitId){
    const text=displayName(name);
    if(hasName(project,text,omitId))
      throw new Error("Dieses Schlagwort gibt es bereits.");
    return text;
  }

  function create(project,id,name){
    if(!validId(id)||(project.tags||[]).some(tag=>tag.id===id))
      throw new TypeError("Doppelte Schlagwort-ID.");
    const tag={id,name:uniqueName(project,name)};
    (project.tags??=[]).push(tag);
    return tag;
  }

  function rename(project,id,name){
    const tag=project.tags?.find(candidate=>candidate.id===id);
    if(!tag)return null;
    tag.name=uniqueName(project,name,id);
    return tag;
  }

  function assign(project,object,ids){
    const allowed=new Set((project.tags||[]).map(tag=>tag.id));
    const selected=[...new Set(ids)];
    if(selected.some(id=>!allowed.has(id)))throw new Error("Schlagwort nicht mehr verfügbar.");
    if(selected.length)object.tagIds=selected;
    else delete object.tagIds;
    return object;
  }

  function remove(project,ids,{targetId=null}={}){
    const source=new Set(ids);
    if(targetId){
      if(!project.tags?.some(tag=>tag.id===targetId))throw new Error("Zielschlagwort nicht verfügbar.");
      source.delete(targetId);
    }
    if(!source.size)return 0;
    let affected=0;
    for(const item of objects(project)){
      if(!item.tagIds?.some(id=>source.has(id)))continue;
      const updated=item.tagIds.flatMap(id=>source.has(id)?(targetId?[targetId]:[]):[id]);
      if(updated.length)item.tagIds=[...new Set(updated)];
      else delete item.tagIds;
      affected++;
    }
    if(project.tags)project.tags=project.tags.filter(tag=>!source.has(tag.id));
    return affected;
  }

  function matches(object,ids,operator="and"){
    if(!ids.length)return true;
    const attached=new Set(object.tagIds||[]);
    return operator==="or"?ids.some(id=>attached.has(id)):ids.every(id=>attached.has(id));
  }

  function importTags(project,incoming){
    const existing=new Map((project.tags||[]).map(tag=>[tag.id,tag]));
    const names=new Map((project.tags||[]).map(tag=>[normalized(tag.name),tag]));
    const mapping=new Map();
    for(const tag of incoming.tags||[]){
      const previous=existing.get(tag.id)||names.get(normalized(tag.name));
      if(previous){mapping.set(tag.id,previous.id);continue;}
      const added=create(project,tag.id,tag.name);
      existing.set(added.id,added);
      names.set(normalized(added.name),added);
      mapping.set(tag.id,added.id);
    }
    return mapping;
  }

  const api=Object.freeze({validate,list,hasName,create,rename,assign,remove,matches,importTags});
  root.Pin2MapProjectTags=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
