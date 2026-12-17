"use strict";
// Offline only. Input supplied separately. Data © OpenStreetMap contributors, ODbL 1.0.
const fs=require("node:fs");
const crypto=require("node:crypto");
const {aliases,nominate,searchQueries}=require("../adapters/geocoding/osm-watercourse-finder");
const raw=fs.readFileSync(process.argv[2]);
const records=JSON.parse(raw).records;
const config={format:"jsonv2",limit:"40",dedupe:"1","accept-language":"de,int,en",
  addressdetails:"1",extratags:"1",namedetails:"1"};
const key=value=>String(value).trim().toLowerCase();
const groups=new Map(),observations=new Map();
const water=new Set(["river","stream","canal","drain","ditch","waterway","tidal_channel"]);
const plausible=(row,term)=>Boolean(nominate(row,aliases(term)));
for(const record of records){
  if(!Object.entries(config).every(([k,v])=>record.params[k]===v)||
    Object.keys(record.params).length!==Object.keys(config).length+1)continue;
  const term=key(record.term);
  if(!groups.has(term))groups.set(term,new Map());
  const queries=groups.get(term),query=key(record.q);
  if(!queries.has(query))queries.set(query,[]);
  queries.get(query).push(record);
  if(!observations.has(query))observations.set(query,[]);
  observations.get(query).push(record);
}
const strategies={
  shipped:t=>searchQueries(t,true),original:t=>[t],legacyAliasProxy:t=>aliases(t).slice(0,7),
  fluss:t=>[t,t+" Fluss"],bach:t=>[t,t+" Bach"],river:t=>[t,t+" River"],
  riverPrefix:t=>[t,"River "+t],riviere:t=>[t,t+" rivière"],
  three:t=>[t,t+" Fluss",t+" River"],four:t=>[t,t+" Bach",t+" rivière",t+" River"],
  staged:(t,original)=>original.some(r=>r.osm_type==="relation")
    ?[t,t+" River"]:[t,t+" Fluss",t+" Bach"]
};
const pick=rows=>rows?.filter(r=>r.status==="ok").sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt))[0];
function evaluate(terms,strategy){
 const result={planned:0,observed:0,missing:0,termsHit:0,relationTerms:0,bytes:0,unmatchedWater:0};
 const relations=new Set(),ways=new Set(),unmatched=new Set();
 const byTerm={};
 for(const term of terms){
   const queries=groups.get(term);
   const get=q=>pick(queries.get(key(q)))||pick(observations.get(key(q)));
   const intended=[...new Set(strategy(term,(get(term)?.raw||[]).filter(r=>plausible(r,term))).map(key))];
   const accepted=new Set();
   result.planned+=intended.length;
   for(const q of intended){
     const observation=get(q);
     if(!observation){result.missing++;continue;}
     result.observed++;result.bytes+=Buffer.byteLength(observation.rawText||JSON.stringify(observation.raw));
     for(const row of observation.raw){
       if(!["relation","way"].includes(row.osm_type)||!water.has(row.type))continue;
       const id=row.osm_type+":"+row.osm_id;
       if(!plausible(row,term)){unmatched.add(term+"|"+id);continue;}
       accepted.add(id);
       (row.osm_type==="relation"?relations:ways).add(id);
     }
   }
   byTerm[term]=[...accepted].sort();
   if(accepted.size)result.termsHit++;
   if([...accepted].some(id=>id.startsWith("relation:")))result.relationTerms++;
 }
 return {...result,relations:relations.size,ways:ways.size,unmatchedWater:unmatched.size,byTerm};
}
const terms=[...groups.keys()].sort();
const validation=terms.filter(t=>parseInt(crypto.createHash("sha256").update(t).digest("hex").slice(0,4),16)%4===0);
const cohorts={all:terms,training:terms.filter(t=>!validation.includes(t)),validation};
const out={records:records.length,attribution:"© OpenStreetMap contributors, ODbL 1.0",
 sha256:crypto.createHash("sha256").update(raw).digest("hex"),cohorts:{}};
for(const [cohort,list] of Object.entries(cohorts)){
 const baseline=evaluate(list,strategies.original);
 const toSet=result=>new Set(Object.values(result.byTerm).flat());
 const original=toSet(baseline);
 out.cohorts[cohort]={terms:list,strategies:{}};
 for(const [name,strategy] of Object.entries(strategies)){
  const result=evaluate(list,strategy),ids=toSet(result);
  out.cohorts[cohort].strategies[name]={...result,added:[...ids].filter(id=>!original.has(id)).length,
   lost:[...original].filter(id=>!ids.has(id)).length};
 }
}
out.parameterPairs={};
const searchKey=r=>JSON.stringify(Object.entries(r.params).sort(([a],[b])=>a.localeCompare(b)));
const exact=new Map(records.filter(r=>r.status==="ok").sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt))
 .map(record=>[searchKey(record),record]));
for(const [parameter,value] of [["limit","25"],["dedupe","0"],["accept-language",null]]){
 const paired={pairs:0,baselineRelations:0,variantRelations:0,baselineWays:0,variantWays:0};
 for(const standard of exact.values()){
  if(!Object.entries(config).every(([k,v])=>standard.params[k]===v))continue;
  const params={...standard.params};
  if(value===null)delete params[parameter];else params[parameter]=value;
  const variant=exact.get(searchKey({params}));
  if(!variant)continue;
  paired.pairs++;
  for(const [label,observation] of [["baseline",standard],["variant",variant]]){
    const hits=observation.raw.filter(row=>plausible(row,standard.term));
    paired[label+"Relations"]+=new Set(hits.filter(r=>r.osm_type==="relation").map(r=>r.osm_id)).size;
    paired[label+"Ways"]+=new Set(hits.filter(r=>r.osm_type==="way").map(r=>r.osm_id)).size;
  }
 }
 out.parameterPairs[parameter]=paired;
}
if(process.argv.includes("--verify")){
 const assert=require("node:assert/strict");
 const {shipped,original}=out.cohorts.all.strategies;
 for(const [term,minimum] of Object.entries({dordogne:2,po:1,main:3,saale:2,"rio salado":5,murray:4,
    colorado:4,irrawaddy:1,yukon:1,youkon:1,cooper:1,kongo:1,niger:1,senegal:1})){
   assert.ok(shipped.byTerm[term].filter(id=>id.startsWith("relation:")).length>=minimum,term);
 }
 for(const term of ["nam yawng","dumi"]){
   assert.ok(shipped.byTerm[term].length&&shipped.byTerm[term].every(id=>id.startsWith("way:")),term);
 }
 assert.deepEqual(shipped.byTerm["hua mae song"],[]);
 assert.equal(shipped.lost,0);
 assert.ok(original.relations<shipped.relations);
}
process.stdout.write(JSON.stringify(out,null,2)+"\n");
