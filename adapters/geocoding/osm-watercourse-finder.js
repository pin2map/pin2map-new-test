"use strict";
/* Port of predecessor river953Find, river955 scoring, river956 aliases.
 * Network, candidate scoring and geometry resolution stay outside UI/Leaflet.
 * Nominatim requests are serialized; failures are surfaced, never silently
 * converted into saved partial geometry.
 */
(function(root){
  function norm(v){return String(v||"").trim().toLocaleLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"").replace(/[łŁ]/g,"l").replace(/[-_’']/g," ").replace(/\s+/g," ");}
  const knownAliases={
      amazonas:["Rio Amazonas","Amazon River","Amazon","Río Amazonas","Rio Solimões"],
      amazon:["Amazon River","Rio Amazonas","Amazonas"],
      yukon:["Yukon River","Yukon"],youkon:["Yukon","Yukon River"],
      "gelber fluss":["黄河","Huang He","Huanghe","Yellow River"],
      dordogne:["La Dordogne","Dordogne"],
      moldau:["Vltava","Moldau"],vltava:["Moldau","Vltava"],
      "rio tinto":["Río Tinto","Rio Tinto"],
      dnjeper:["Dnipro","Dnieper","Дніпро","Dnepr","Dnjepr"],
      dnjepr:["Dnipro","Dnieper","Дніпро","Dnepr","Dnjeper"],
      dnieper:["Dnipro","Дніпро","Dnieper"],dnipro:["Дніпро","Dnipro","Dnieper"],
      jangtse:["Yangtze","Yangtze River","Chang Jiang","长江"],
      yangtse:["Yangtze","Yangtze River","Chang Jiang","长江"],
      mississippi:["Mississippi River","Mississippi"],
      missisippi:["Mississippi River","Mississippi"],
      mississipi:["Mississippi River","Mississippi"],
      rhein:["Rhine","Rhin","Rijn"],rhine:["Rhein","Rhin","Rijn"],
      weser:["Weser"],wisla:["Wisła","Vistula","Weichsel"],
      weichsel:["Wisła","Vistula"],vistula:["Wisła","Weichsel"]
  };
  function aliases(name){
    let n=String(name||"").trim(),a=[n];
    a.push(...(knownAliases[norm(n)]||[]));
    if(n.includes(" "))a.push(n.replace(/\s+/g,"-"));
    if(n.includes("-"))a.push(n.replace(/-/g," "));
    if(/^l['’]/i.test(n))a.push(n.replace(/^l['’]/i,""));
    if(!/^(la|le|les) /i.test(n)&&!/^l['’]/i.test(n))
      a.push("La "+n,"Le "+n,"Les "+n,"L'"+n);
    if(/^l['’]/i.test(n))a.push("L’"+n.slice(2));
    if(n)a.push("Rio "+n,"Río "+n,n+" River",n+" å",n+" älv",n+" rivière");
    return a.filter((v,i)=>v&&a.findIndex(x=>norm(x)===norm(v))===i);
  }
  let countries;
  function countryQualifiedName(input){
    const words=input.trim().split(/\s+/);
    if(words.length<2)return {name:input,countryCode:""};
    if(!countries){
      countries=new Map();
      const names=["de","en","es","pt"].map(language=>new Intl.DisplayNames([language],{
        type:"region",fallback:"none"
      }));
      for(let a=65;a<=90;a++)for(let b=65;b<=90;b++){
        const code=String.fromCharCode(a,b);
        for(const locale of names){
          const label=locale.of(code);
          if(label)countries.set(norm(label),code);
        }
      }
    }
    for(let i=1;i<words.length;i++){
      const code=countries.get(norm(words.slice(i).join(" ")));
      if(code)return {name:words.slice(0,i).join(" ").replace(/,$/,""),countryCode:code};
    }
    return {name:input,countryCode:""};
  }
  function tagNames(tags){
    const names=[];
    for(const key of Object.keys(tags||{})){
      if(key==="name"||["alt_name","official_name","int_name","short_name","old_name","loc_name"].includes(key)||key.startsWith("name:")){
        for(const raw of String(tags[key]).split(/[;,/]/)){
          const name=raw.trim();if(name&&!names.includes(name))names.push(name);
        }
      }
    }
    return names;
  }
  function nameScore(tags,names){
    let score=0;
    for(let i=0;i<names.length;i++){
      const needle=norm(names[i]);
      for(const name of tagNames(tags)){
        const a=norm(name);
        if(a===needle)score=Math.max(score,i===0?140:120);
        else if(a.includes(needle)&&needle.length>3)score=Math.max(score,70);
        else if(needle.includes(a)&&a.length>3)score=Math.max(score,55);
      }
    }
    return score;
  }
  function kindScore(tags){
    const w=String(tags?.waterway||"").toLowerCase();
    if(w==="river")return 25;
    if(w==="stream")return 18;
    if(w==="canal")return -35;
    return 0;
  }
  const flowing=new Set(["river","stream","canal","drain","ditch","waterway","tidal_channel"]);
  const bare=name=>norm(name).replace(/^(?:(?:river|rio|riviere|la|le|les|l) )+| (?:river|fluss|bach|riviere|stream|creek|canal|kanal)$/g,"");
  const validId=id=>/^\d+$/.test(String(id))&&Number(id)>0;
  const identity=({osmType,id})=>osmType+":"+id;
  function searchQueries(name,specialized){
    const alias=(knownAliases[norm(name)]||[]).find(value=>bare(value)!==bare(name));
    const base=norm(name)==="youkon"?"Yukon":name;
    const variants=[base+" River"];
    if(specialized)variants.unshift(name);
    if(specialized)variants.push(base+" Fluss",alias);
    return [...new Set(variants.filter(Boolean))];
  }
  function matchesName(tags,names){
    const expected=new Set(names.map(bare).filter(Boolean));
    return tagNames(tags).some(value=>expected.has(bare(value)));
  }
  function nominate(row,names){
    if(!row||typeof row!=="object")return null;
    const {osm_type:osmType,osm_id:id,name,namedetails,address,display_name:display}=row;
    const category=row.category||row.class;
    if(!["relation","way"].includes(osmType)||!validId(id)||category!=="waterway"||!flowing.has(row.type))return null;
    const tags={...namedetails,name:name||namedetails?.name,waterway:row.type};
    if(!matchesName(tags,names))return null;
    return {id,osmType,tags,address,display,lat:Number(row.lat),lon:Number(row.lon),
      length:row.extratags?.length,source:"Nominatim"};
  }
  function parentFor(relation,way){
    return relation.type==="relation"&&validId(relation.id)&&relation.tags?.type==="waterway"&&
      (!relation.tags.waterway||flowing.has(relation.tags.waterway))&&
      Array.isArray(relation.members)&&relation.members.some(member=>member.type==="way"&&String(member.ref)===String(way.id)&&
        (!member.role||member.role==="main_stream"))&&matchesName(relation.tags,tagNames(way.tags));
  }
  class OsmWatercourseFinder{
    constructor({fetchImpl,now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),
      minimumNominatimIntervalMs=1100}={}){
      if(typeof fetchImpl!=="function")throw new TypeError("Fetch transport required");
      this.fetch=fetchImpl;this.now=now;this.sleep=sleep;
      this.minimumNominatimIntervalMs=minimumNominatimIntervalMs;this.lastNominatim=-Infinity;
      this.cache=new Map();
    }
    async json(url,{signal,label="Abfrage",timeoutMs=6500}={}){
      if(url.startsWith("https://nominatim.openstreetmap.org/")){
        const wait=this.minimumNominatimIntervalMs-(this.now()-this.lastNominatim);
        if(wait>0)await this.sleep(wait);
        this.lastNominatim=this.now();
      }
      if(signal?.aborted)throw Object.assign(new Error("Aborted"),{name:"AbortError"});
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      signal?.addEventListener("abort",cancel,{once:true});
      const timer=setTimeout(cancel,timeoutMs);
      try{
        const response=await this.fetch(url,{headers:{Accept:"application/json"},signal:controller.signal});
        if(!response.ok)throw Error(label+" – HTTP "+response.status);
        return await response.json();
      }finally{
        clearTimeout(timer);
        signal?.removeEventListener("abort",cancel);
      }
    }
    async lookup(url,options){
      const cached=this.cache.get(url);
      if(cached&&this.now()-cached.at<20*60000)return cached.value;
      const value=await this.json(url,options);
      if(!options.validate(value))throw Error("Ungültige Suchantwort");
      if(!options.signal?.aborted){
        this.cache.delete(url);
        this.cache.set(url,{at:this.now(),value});
        if(this.cache.size>96)this.cache.delete(this.cache.keys().next().value);
      }
      return value;
    }
    async discover(input,{signal,onProgress=()=>{},seed=[],specialized=false}={}){
      const scope=countryQualifiedName(input);
      const names=aliases(scope.name);
      const candidates=new Map(),coveredWays=new Set();
      const rhineId=1236597;
      const rhineSearch=specialized&&!scope.countryCode&&["rhein","rhine"].includes(norm(scope.name));
      const isRhine=element=>element?.type==="relation"&&element.tags?.wikidata==="Q584"&&
        element.tags.type==="waterway"&&validId(element.id)&&matchesName(element.tags,names);
      const addRhine=relation=>add({id:relation.id,osmType:"relation",tags:relation.tags,
        length:relation.tags.length,source:"OSM"});
      const add=candidate=>{
        if(candidate&&!candidates.has(identity(candidate)))candidates.set(identity(candidate),candidate);
      };
      for(const row of seed)add(nominate(row,names));
      const queries=searchQueries(scope.name,specialized);
      let error;
      for(let i=0;i<queries.length;i++){
        if(signal?.aborted)throw signal.reason;
        onProgress({phase:"names",step:i+1,total:queries.length});
        const params=new URLSearchParams({q:queries[i],format:"jsonv2",limit:"40",
          "accept-language":"de,int,en",dedupe:"1",addressdetails:"1",extratags:"1",namedetails:"1"});
        if(scope.countryCode)params.set("countrycodes",scope.countryCode.toLowerCase());
        try{
          const rows=await this.lookup("https://nominatim.openstreetmap.org/search?"+params,{signal,label:"Namenssuche",validate:Array.isArray});
          for(const row of rows)add(nominate(row,names));
        }catch(failure){
          if(signal?.aborted)throw failure;
          error=failure;
          break;
        }
      }
      const ways=[...candidates.values()].filter(candidate=>candidate.osmType==="way").slice(0,20);
      if(ways.length){
        // Bounded metadata lookup by exact member IDs. No name search or geometry.
        const parents='way(id:'+ways.map(w=>w.id).join(",")+');rel(bw)["type"="waterway"];';
        const q='[out:json][timeout:5];'+(rhineSearch?'('+parents+'rel["wikidata"="Q584"];);':parents)+'out body 50;';
        try{
          const {elements}=await this.lookup("https://overpass-api.de/api/interpreter?data="+encodeURIComponent(q),
            {signal,label:"Gewässerrelationen",validate:body=>Array.isArray(body?.elements)&&!body.remark});
          if(rhineSearch)for(const relation of elements.filter(isRhine))addRhine(relation);
          for(const way of ways){
            const parents=(elements||[]).filter(relation=>parentFor(relation,way));
            for(const parent of parents)add({...way,id:parent.id,osmType:"relation",tags:parent.tags,length:parent.tags.length,
              // The member coordinate is evidence of location, not the relation centroid.
              source:"OSM-Mitgliedschaft"});
            if(parents.length)coveredWays.add(String(way.id));
          }
        }catch(failure){if(signal?.aborted)throw failure;}
      }
      if(rhineSearch&&![...candidates.values()].some(candidate=>candidate.osmType==="relation"&&
          (Number(candidate.id)===rhineId||candidate.tags?.wikidata==="Q584"))){
        // OSM's Rhine relation can be absent from the Nominatim index.
        // Fetch its metadata only and validate the Wikidata identity.
        try{
          const {elements}=await this.lookup("https://api.openstreetmap.org/api/0.6/relation/"+rhineId+".json",{
            signal,label:"Rhein-Relation",validate:body=>Array.isArray(body?.elements)
          });
          const relation=elements.find(element=>Number(element?.id)===rhineId&&isRhine(element));
          if(relation)addRhine(relation);
        }catch(failure){if(signal?.aborted)throw failure;}
      }
      if(signal?.aborted)throw signal.reason;
      const list=[...candidates.values()].filter(c=>c.osmType==="relation"||!coveredWays.has(String(c.id)));
      list.sort((a,b)=>Number(b.osmType==="relation")-Number(a.osmType==="relation")||
        nameScore(b.tags,names)-nameScore(a.tags,names));
      if(!list.length&&error)throw error;
      return {candidates:list,coveredWays};
    }
    async find(name,options={}){
      const {candidates}=await this.discover(name,{...options,specialized:true});
      if(!candidates.length)throw Error("Kein passendes Gewässer gefunden");
      return candidates;
    }
    findCandidates(name,options={}){
      return this.discover(name,options);
    }
    async resolve(candidate,{query,signal,onProgress=()=>{}}={}){
      let selected=candidate;
      if(candidate.osmType==="way"){
        try{
          onProgress({phase:"parent"});
          const parents=await this.json("https://api.openstreetmap.org/api/0.6/way/"+encodeURIComponent(candidate.id)+"/relations.json",{signal,label:"Übergeordnete Flussrelation"});
          const names=aliases(query||candidate.tags?.name||"");
          const related=(parents.elements||[]).filter(e=>parentFor(e,candidate)&&matchesName(e.tags,names));
          related.sort((a,b)=>nameScore(b.tags,names)-nameScore(a.tags,names));
          if(related.length>1)return {choices:related.map(entry=>({
            id:entry.id,osmType:"relation",tags:entry.tags,length:entry.tags.length
          }))};
          if(related.length===1)selected={id:related[0].id,osmType:"relation",tags:related[0].tags};
        }catch(err){if(signal?.aborted)throw err;}
      }
      onProgress({phase:"geometry"});
      const type=selected.osmType==="way"?"way":"relation";
      const url="https://api.openstreetmap.org/api/0.6/"+type+"/"+encodeURIComponent(selected.id)+"/full.json";
      return {match:selected,data:await this.json(url,{signal,label:"Flussverlauf",timeoutMs:25000})};
    }
  }
  const api=Object.freeze({OsmWatercourseFinder,aliases,tagNames,nameScore,kindScore,norm,bare,searchQueries,nominate});
  root.Pin2MapOsmWatercourseFinder=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
