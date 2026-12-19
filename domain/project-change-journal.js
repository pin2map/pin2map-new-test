"use strict";
/* Local synchronization preparation. Inputs are project records and injected IDs. */
(function(root){
  const collections=Object.freeze(["layers","pins","areas","rivers","favorites","routingSets","tags"]);

  function migrateFavoriteIds(project,createId){
    const favorites=project.favorites||[];
    const reserved=new Set(favorites.map(entry=>entry.id).filter(validId));
    const seen=new Set();
    return {...project,favorites:favorites.map(entry=>{
      let id=entry.id;
      if(!validId(id)||seen.has(id)){
        id=createId();
        if(!validId(id)||reserved.has(id))throw new Error("Favorite ID must be unique");
        reserved.add(id);
      }
      seen.add(id);
      return id===entry.id?entry:{...entry,id};
    })};
  }

  function validId(id){return typeof id==="string"&&id.length>0;}

  function records(collection,project){
    const byId=new Map();
    for(const entry of project[collection]||[]){
      if(!validId(entry?.id)||byId.has(entry.id))
        throw new Error("Missing or duplicate ID in "+collection);
      byId.set(entry.id,entry);
    }
    return byId;
  }

  function equal(left,right){
    if(left===right)return true;
    if(!left||!right||typeof left!=="object"||typeof right!=="object"||
        Array.isArray(left)!==Array.isArray(right))return false;
    const keys=Object.keys(left);
    return keys.length===Object.keys(right).length&&
      keys.every(key=>Object.hasOwn(right,key)&&equal(left[key],right[key]));
  }

  function changes(before,after){
    const operations=[];
    for(const collection of collections){
      const previous=records(collection,before),next=records(collection,after);
      for(const id of previous.keys()){
        if(!next.has(id))operations.push({collection,id,type:"delete"});
      }
      for(const [id,value] of next){
        if(!equal(previous.get(id),value))operations.push({collection,id,type:"upsert",value});
      }
      if(collection==="layers"||collection==="favorites"){
        const order=[...next.keys()];
        if(!equal([...previous.keys()],order))operations.push({collection,type:"order",ids:order});
      }
    }
    const previousRoute=before.activeRouting??null,nextRoute=after.activeRouting??null;
    if(!equal(previousRoute,nextRoute)){
      operations.push(nextRoute===null
        ?{collection:"activeRouting",id:"active",type:"delete"}
        :{collection:"activeRouting",id:"active",type:"upsert",value:nextRoute});
    }
    return operations;
  }

  function legacyProject(project = {}){
    const {tags,...legacy}=project;
    for(const collection of ["pins","areas","rivers"]){
      if(!legacy[collection])continue;
      legacy[collection]=legacy[collection].map(({tagIds,...record})=>record);
    }
    return legacy;
  }

  const legacyChanges=(before,after)=>changes(legacyProject(before),legacyProject(after));
  const api=Object.freeze({collections,equal,migrateFavoriteIds,changes,legacyChanges});
  root.Pin2MapProjectChangeJournal=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
