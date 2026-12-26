"use strict";
/* Pure search-domain helpers: no HTTP, DOM, storage or map dependencies. */
(function(root){
  function localizedName(names={}){
    return [names["name:de"],names.int_name,names["name:en"],names.name]
      .find(value=>typeof value==="string"&&value.trim())?.trim()||"";
  }
  // Preserve the predecessor's place-result display contract, not its DOM.
  function title(result){
    return String(localizedName(result?.namedetails||{})||result?.name||String(result?.display_name||"").split(",")[0]||"").trim();
  }
  function detail(result){return String(result?.display_name||"").trim();}
  function locationSummary(result){
    const address=result?.address||{};
    const normalize=value=>String(value??"").trim().toLocaleLowerCase("de");
    const names=new Set([title(result),result?.name,address.postcode].map(normalize));
    const fallback=["country","state","province","region","state_district","county",
      "municipal_district","municipality","city","town","village","hamlet","locality",
      "borough","city_district","suburb","quarter","neighbourhood","road","street"];
    const uniqueHierarchy=values=>{
      const seen=new Set(names);
      return values.map(value=>String(value??"").trim()).filter(value=>{
        const key=normalize(value);
        if(!key||seen.has(key))return false;
        seen.add(key);
        return true;
      }).join(", ");
    };
    return uniqueHierarchy(detail(result).split(",").reverse())||
      uniqueHierarchy(fallback.map(key=>address[key]));
  }
  function pinName(result,query){
    if(typeof query==="string"&&query.trim())return query.trim();
    const address=result?.address||{};
    const road=String(address.road||address.pedestrian||address.residential||
      address.footway||address.path||address.street||"").trim();
    const number=String(address.house_number||"").trim();
    // Nominatim may set "name" to just the house number. Prefer the full
    // street address for new pin names; keep settlement-only names intact.
    if(road&&number)return road+" "+number;
    if(road)return road;
    const name=title(result);
    if(number&&name===number){
      const parts=String(result?.display_name||"").split(",").map(s=>s.trim()).filter(Boolean);
      // Fallback for provider records lacking a structured road field:
      // "49, Bilser Str., Hamburg, ..." -> "Bilser Str. 49".
      const locality=String(address.city||address.town||address.village||address.municipality||"").trim();
      if(parts[0]===number&&parts.length>=3&&parts[1]&&parts[1]!==locality)
        return parts[1]+" "+number;
    }
    return name;
  }
  // Original click scale; raster labels cannot be read from a tile.
  // Nominatim zoom 10=city, 13=village/suburb, 15=settlement.
  function reversePlaceZoom(mapZoom){
    return !Number.isFinite(mapZoom)||mapZoom<12?10:mapZoom<15?13:15;
  }
  function groundDistanceMeters(a,b){
    const lat1=Number(a?.lat),lon1=Number(a?.lng),
      lat2=Number(b?.lat),lon2=Number(b?.lon);
    if(![lat1,lon1,lat2,lon2].every(Number.isFinite))return null;
    const rad=Math.PI/180,dLat=(lat2-lat1)*rad,dLon=(lon2-lon1)*rad;
    const h=Math.sin(dLat/2)**2+
      Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLon/2)**2;
    return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
  }
  function sortPinResults(results,center,containsPoint=()=>false){
    const normalize=value=>String(value??"").trim().toLocaleLowerCase("de");
    const codesByName=new Map();
    for(const {address} of results){
      const name=normalize(address?.country),code=normalize(address?.country_code);
      if(name&&code)codesByName.set(name,code);
    }
    const groups=new Map();
    const nearby=(a,b)=>Number(b.visible)-Number(a.visible)||
      (a.distance-b.distance)||a.index-b.index;
    results.forEach((result,index)=>{
      const address=result.address;
      const country=normalize(address?.country);
      const key=normalize(address?.country_code)||codesByName.get(country)||country;
      const point={lat:Number(result.lat),lng:Number(result.lon)};
      const located=result.lat!=null&&result.lon!=null&&
        Math.abs(point.lat)<=90&&Math.abs(point.lng)<=180;
      const entry={result,index,region:normalize(address?.state||address?.province||address?.region),
        visible:located&&containsPoint(point),
        distance:located?(groundDistanceMeters(center,result)??Infinity):Infinity};
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(entry);
    });
    const countries=[...groups].map(([key,entries])=>({key,entries:entries.sort(nearby)}));
    countries.sort((a,b)=>Number(!a.key)-Number(!b.key)||nearby(a.entries[0],b.entries[0]));
    // A visible, nearby hit supplies regional context without a reverse lookup.
    const local=countries[0];
    const localRegion=local?.key&&local.entries[0].visible&&local.entries[0].region;
    if(localRegion)
      local.entries.sort((a,b)=>Number(b.region===localRegion)-Number(a.region===localRegion)||nearby(a,b));
    return countries.flatMap(({key,entries})=>{
      const seenRivers=new Map();
      const riverName=result=>cacheKey(title(result)).normalize("NFD").replace(/\p{M}/gu,"");
      const confirmed=entries.filter(({result})=>result.watercourse&&result.osm_type==="relation");
      const close=(a,b)=>{
        const distance=groundDistanceMeters({lat:Number(a.lat),lng:Number(a.lon)},b);
        return a.lat!=null&&a.lon!=null&&distance!==null&&distance<=150000;
      };
      return entries.flatMap(({result,distance})=>{
        const name=riverName(result);
        if(result.watercourse&&!result.riverIdentity&&key&&name){
          const seen=seenRivers.get(name)||[];
          if(result.riverGroup){
            // During a provider failure, coalesce nearby unlabeled segments only.
            // Separate relations, even with identical names, stay independent.
            const parentNearby=confirmed.some(({result:parent})=>riverName(parent)===name&&close(parent,result));
            if(parentNearby||seen.some(other=>close(other,result)))return [];
          }else if(seen.length)return [];
          seen.push(result);
          seenRivers.set(name,seen);
        }
        return [{...result,distanceKm:Number.isFinite(distance)?Math.ceil(distance/1000):null}];
      });
    });
  }
  // A named, directly resolved OSM settlement is stronger evidence than an
  // address component which may belong to a neighbouring administrative area.
  // Do NOT prefer arbitrary suburb/district tags over main-city names.
  function nearbyLocalityName(result,{mapZoom=10,point=null}={}){
    const address=result?.address||{};
    const read=key=>{
      const name=String(address[key]||"").trim();
      return name&&name.length<=120?name:"";
    };
    const kind=String(result?.addresstype||result?.type||"").toLowerCase();
    const direct=title(result);
    const city=read("city")||read("town");
    const village=read("village")||read("hamlet")||read("locality");
    if(reversePlaceZoom(mapZoom)>=13){
      const isSettlement=["village","hamlet","locality"].includes(kind);
      const isDirect=isSettlement&&direct&&direct.length<=120&&
        (!village||direct===village);
      if(isDirect){
        const distance=groundDistanceMeters(point,result);
        const limit=mapZoom>=15?1100:1800;
        if(distance===null||distance<=limit)return direct;
      }
      // Some reverse responses provide a village in the address hierarchy,
      // but name only the surrounding administration. Use it only when no
      // distinct city/town is given, never override a known main city.
      if(!city&&village)return village;
    }
    if(city)return city;
    const municipality=read("municipality");
    if(reversePlaceZoom(mapZoom)===10&&municipality)return municipality;
    if(village)return village;
    if(municipality)return municipality;
    if(["city","town","village","hamlet","suburb","city_district","borough","quarter","neighbourhood","municipality","locality"].includes(kind)&&
      direct&&direct.length<=120)return direct;
    return read("suburb")||read("city_district")||read("borough")||read("quarter")||read("neighbourhood");
  }
  function fullAddress(result){
    const raw=detail(result);
    if(raw)return raw.slice(0,1000);
    const address=result?.address||{};
    const street=address.road||address.pedestrian||address.residential||address.street||address.footway;
    const line=[street,address.house_number].filter(Boolean).join(" ");
    return [...new Set([line,address.neighbourhood,address.quarter,address.suburb,address.city_district,address.borough,
      address.city||address.town||address.village||
      address.hamlet||address.municipality,address.postcode,address.county,address.state,address.country]
      .map(value=>String(value||"").trim()).filter(Boolean))].join(", ").slice(0,1000);
  }
  function pinLocalityName(result,options){
    const place=nearbyLocalityName(result,options);
    const address=result?.address||{};
    const city=address.city||address.town;
    const district=String(address.suburb||address.city_district||address.borough||address.quarter||address.neighbourhood||"").trim();
    if(!place||place!==city||!district||place.toLocaleLowerCase()===district.toLocaleLowerCase())return place;
    return (district.toLocaleLowerCase().startsWith(place.toLocaleLowerCase()+" ")?district:place+" "+district).slice(0,120);
  }
  function isWatercourse(result){
    const category=String(result?.class||result?.category||"").toLowerCase();
    const types=[result?.type,result?.addresstype,result?.extratags?.water,result?.extratags?.waterway]
      .map(value=>String(value||"").toLowerCase());
    const flowing=["river","stream","canal","drain","ditch","waterway","riverbank","tidal_channel"];
    return types.some(type=>flowing.includes(type))||
      category==="waterway"&&!["dam","weir","lock_gate","waterfall","boatyard","dock"].includes(types[0]);
  }
  function featureType(result){
    if(!["way","relation"].includes(result?.osm_type))return null;
    const category=String(result.class||result.category||"").toLowerCase();
    const type=String(result.type||"").toLowerCase();
    const addressType=String(result.addresstype||"").toLowerCase();
    const water=String(result.extratags?.water||"").toLowerCase();
    const flowing=["river","stream","canal","drain","ditch","waterway"];
    if(flowing.includes(type||addressType)&&(category==="waterway"||type==="waterway"||!category))
      return "river";
    if(flowing.includes(water)||type==="riverbank")return null;
    if(["lake","reservoir","pond"].some(value=>[water,type,addressType].includes(value))||
       category==="natural"&&type==="water")return "lake";
    const polygon=["Polygon","MultiPolygon"].includes(result.geojson?.type);
    if(category==="boundary"||category==="landuse"||["island","islet","archipelago","mountain_range","forest","wood","wetland","nature_reserve","national_park","park"].includes(type)||
       polygon&&!["building","highway","amenity","shop","railway","tourism"].includes(category))return "area";
    return null;
  }
  function kind(result){
    const type=String(result?.addresstype||result?.type||"").toLowerCase();
    const category=String(result?.class||result?.category||"").toLowerCase();
    const names={city:"Stadt",town:"Stadt",village:"Dorf",hamlet:"Weiler",
      suburb:"Stadtteil",quarter:"Stadtviertel",neighbourhood:"Wohngebiet",
      locality:"Ortslage",municipality:"Gemeinde",county:"Landkreis",
      state:"Bundesland",country:"Land",borough:"Stadtbezirk",
      district:"Bezirk",administrative:"Verwaltungsgebiet",
      postcode:"Postleitzahl",road:"Straße",residential:"Wohnstraße",
      house:"Gebäude",building:"Gebäude",island:"Insel",peak:"Gipfel",
      river:"Fluss",lake:"See",park:"Park",forest:"Wald",station:"Bahnhof"};
    let label=names[type]||"";
    if(category==="boundary"&&type==="administrative")label="Verwaltungsgebiet";
    if(!label&&category==="place")label="Ort";
    if(!label&&category==="highway")label="Straße";
    if(!label&&category==="building")label="Gebäude";
    if(!label)label="Ort / Objekt";
    const point=result?.osm_type==="node";
    if(point&&/^(Stadt|Dorf|Weiler|Gemeinde|Stadtteil|Stadtviertel|Ortslage|Ort)$/.test(label))
      label+=" · Ortsmittelpunkt";
    else if(!point&&/^(Stadt|Dorf|Gemeinde|Stadtteil|Ort)$/.test(label))
      label+=" · Gebiet";
    return {label,symbol:category==="boundary"?"▧":point?"●":"▱"};
  }
  function duplicateCoordinates(results){
    const counts=new Map();
    for(const result of results){
      const key=title(result)+"|"+detail(result);
      counts.set(key,(counts.get(key)||0)+1);
    }
    return results.map(result=>{
      const key=title(result)+"|"+detail(result);
      const lat=Number(result?.lat),lon=Number(result?.lon);
      return counts.get(key)>1&&Number.isFinite(lat)&&Number.isFinite(lon)
        ? "Position: "+lat.toFixed(5)+", "+lon.toFixed(5):"";
    });
  }
  function parseCoordinates(query){
    const input=String(query||"").trim();
    const decimal=/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/.exec(input);
    if(decimal){
      const lat=Number(decimal[1]),lng=Number(decimal[2]);
      return Math.abs(lat)<=90&&Math.abs(lng)<=180?{lat,lng}:null;
    }
    const dms=/^([NS])\s*(\d{1,2})\s+(\d{1,2})\s+(\d{1,2}(?:\.\d+)?)\s*([EWO])\s*(\d{1,3})\s+(\d{1,2})\s+(\d{1,2}(?:\.\d+)?)$/i.exec(input);
    if(!dms)return null;
    const [,ns,a,b,c,ew,d,e,f]=dms;
    const value=(degrees,minutes,seconds,limit)=>{
      const dd=Number(degrees),mm=Number(minutes),ss=Number(seconds);
      const total=dd+mm/60+ss/3600;
      return mm<60&&ss<60&&total<=limit?total:NaN;
    };
    const lat=value(a,b,c,90)*(/^s$/i.test(ns)?-1:1);
    const lng=value(d,e,f,180)*(/^w$/i.test(ew)?-1:1);
    return Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:null;
  }
  function postalQuery(input){
    let code=String(input??"").trim().toUpperCase().replace(/\s+/g," ");
    const prefix=code.match(/^(DE|AT|CH|NO|PL|NL|GB|UK|CA|PT|US|FR|IT|ES|BE|DK|SE|FI|AU|NZ)-(.*)$/);
    if(prefix)code=prefix[2].trim();
    if(/^\d{4}[A-Z]{2}$/.test(code))code=code.replace(/^(\d{4})/,"$1 ");
    if(/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code))code=code.replace(/^(.{3})/,"$1 ");
    if(/^(?:[A-Z]{1,2}\d[A-Z0-9]?|GIR)\d[A-Z]{2}$/.test(code))
      code=code.replace(/(\d[A-Z]{2})$/," $1");
    const format=/^(?:\d{4,6}|\d{2}-\d{3}|\d{4}-\d{3}|\d{5}-\d{4}|\d{4} [A-Z]{2}|[A-Z]\d[A-Z] \d[A-Z]\d|(?:[A-Z]{1,2}\d[A-Z0-9]?|GIR) \d[A-Z]{2})$/;
    if(!format.test(code))return null;
    const country=prefix?.[1];
    return {code,countryCode:country==="UK"?"gb":country?.toLowerCase()||""};
  }
  function countryFlag(countryCode){
    const code=String(countryCode||"").toUpperCase();
    return /^[A-Z]{2}$/.test(code)?String.fromCodePoint(...[...code].map(char=>127397+char.charCodeAt(0))):"";
  }
  function postalResults(results,postal,center,preferredCountry=""){
    const normalize=value=>String(value??"").toUpperCase().replace(/[\s-]/g,"");
    return results.flatMap(result=>{
      const address=result.address||{},country=String(address.country_code||"").toLowerCase();
      const code=address.postcode||result.name;
      if(normalize(code)!==normalize(postal.code)||postal.countryCode&&country!==postal.countryCode)return [];
      if(!["postcode","postal_code"].includes(result.type)&&!["postcode","postal_code"].includes(result.addresstype))
        return [];
      const locality=address.city||address.town||address.village||address.municipality||address.hamlet;
      const label=[countryFlag(country),postal.code,locality].filter(Boolean).join(" ");
      const distance=groundDistanceMeters(center,result);
      return [{...result,name:label,namedetails:null,postalCode:postal.code,
        location:locationSummary(result),distanceKm:distance===null?null:Math.ceil(distance/1000),
        distance,country}];
    }).sort((a,b)=>Number(b.country===preferredCountry&&!!preferredCountry)-
      Number(a.country===preferredCountry&&!!preferredCountry)||
      (a.distance??Infinity)-(b.distance??Infinity)||a.name.localeCompare(b.name,"de"));
  }
  function cacheKey(query){return String(query).trim().replace(/\s+/g," ").toLocaleLowerCase("de");}
  function cleanCache(cache,now,ttlMs=24*3600000,limit=100){
    return Object.fromEntries(Object.entries(cache||{}).filter(([,v])=>
      v&&typeof v.time==="number"&&Number.isFinite(v.time)&&
      now-v.time>=0&&now-v.time<ttlMs&&Array.isArray(v.results)
    ).slice(-limit));
  }
  const api=Object.freeze({groundDistanceMeters,featureType,isWatercourse,postalQuery,postalResults,parseCoordinates,localizedName,title,detail,locationSummary,sortPinResults,pinName,fullAddress,pinLocalityName,reversePlaceZoom,nearbyLocalityName,kind,duplicateCoordinates,cacheKey,cleanCache});
  root.Pin2MapPlaceSearch=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
