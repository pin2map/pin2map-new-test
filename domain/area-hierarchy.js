"use strict";
/* Display order for the map-tap result list. Provider eligibility and
 * the labels and identities used for selection remain independent. */
(function(root){
  const stages=[
    "continent","country","state province canton","region","state_district",
    "county district","municipal_district","municipality","city","town",
    "borough city_district","village","suburb","quarter","neighbourhood neighborhood",
    "hamlet","isolated_dwelling","farm","locality","city_block","square",
    "road street","building house","ocean sea","archipelago","island","peninsula",
    "islet","mountain_range","valley","landscape_region natural","national_park","nature_park",
    "nature_reserve","forest wood","wetland","glacier","lake","reservoir","pond",
    "military restricted_area","aerodrome","industrial","commercial","residential",
    "park","garden","cemetery","sports_centre pitch","camp_site","other_area","other_object"
  ];
  const ranks=new Map(stages.flatMap((stage,i)=>stage.split(" ").map(key=>[key,i+1])));
  // Use level alone only where the country provides useful context.
  // Explicit address/place types always take precedence.
  const levels={
    de:{4:"state",5:"state_district",6:"county",7:"municipal_district",8:"municipality"},
    at:{4:"state",6:"county",8:"municipality"},
    ch:{4:"state",6:"county",8:"municipality"},
    fr:{4:"region",6:"county",7:"district",8:"municipality"},
    no:{4:"county",7:"municipality"},
    us:{4:"state",6:"county",8:"municipality"},
    au:{4:"state",6:"municipality"}
  };
  const names=new Intl.Collator("de",{sensitivity:"base"});
  const token=value=>String(value??"").trim().toLowerCase();
  const exact=(a,b)=>a<b?-1:a>b?1:0;

  function category(row,countryCode){
    const t=row.sortTags||{};
    const kind=token(row.kind),boundary=token(t.boundary),place=token(t.place);
    const natural=token(t.natural),leisure=token(t.leisure),landuse=token(t.landuse);
    if(kind==="administrative"||["administrative","political"].includes(boundary)){
      const address=token(t.addressType);
      if(ranks.get(address)<=23)return address;
      if(ranks.get(place)<=23)return place;
      if(ranks.get(kind)<=23)return kind;
      const level=Number(t.admin_level);
      if(level===2||Number(t.addressRank)===4)return "country";
      return levels[token(countryCode)]?.[level]||"other_area";
    }
    if(boundary==="national_park")return "national_park";
    if(boundary==="nature_reserve"||leisure==="nature_reserve")return "nature_reserve";
    if(boundary==="protected_area"||kind==="protected_area"||t.protect_class){
      const designation=token(t.protection_title);
      if(/^(naturpark|nature park|parc naturel régional)$/.test(designation))return "nature_park";
      if(/^(nationalpark|national park|parc national)$/.test(designation))return "national_park";
      if(/^(naturschutzgebiet|nature reserve|réserve naturelle)$/.test(designation))return "nature_reserve";
      return "other_area";
    }
    if(t.military||["military","restricted_area"].includes(boundary)||landuse==="military"||
       ["military","restricted_area"].includes(kind))return "military";
    const water=token(t.water);
    if(["lake","reservoir","pond"].includes(water))return water;
    if(landuse==="reservoir")return "reservoir";
    if(kind==="region"&&(natural||place==="region"))return "landscape_region";
    for(const value of [place,natural,leisure,landuse,token(t.aeroway),token(t.tourism),kind]){
      if(ranks.has(value))return value;
    }
    return row.fromContainingArea||kind==="natural_area"?"other_area":"other_object";
  }
  function sort(rows,countryCode){
    return rows.map(row=>({row,rank:ranks.get(category(row,countryCode)),
      name:String(row.name??""),identity:[row.osmType,row.osmId,row.id,row.hierarchyKey,row.kind].join(":")}))
      .sort((a,b)=>a.rank-b.rank||names.compare(a.name,b.name)||
        exact(a.identity,b.identity)||exact(a.name,b.name))
      .map(entry=>entry.row);
  }
  function categoryId(row,countryCode){
    const rank=ranks.get(category(row,countryCode));
    return rank===24?"sea":stages[rank-1].split(" ")[0].replaceAll("_","-");
  }
  const ids=stages.map((stage,index)=>index===23?"sea":stage.split(" ")[0].replaceAll("_","-"));
  const labels=[
    "Kontinent","Land","Bundesland/Region","Region","Regierungsbezirk","Landkreis/Kreis",
    "Gemeindeverband","Gemeinde","Stadt","Kleinstadt","Stadtbezirk","Dorf","Stadtteil",
    "Stadtviertel","Nachbarschaft","Weiler","Siedlung","Gehöft","Ortslage","Häuserblock",
    "Platz","Straße","Gebäude","Meer","Inselgruppe","Insel","Halbinsel","Kleine Insel",
    "Gebirge","Tal","Landschaftsregion","Nationalpark","Naturpark","Naturschutzgebiet",
    "Wald","Feuchtgebiet","Gletscher","See","Stausee","Teich","Militärgebiet","Flughafen",
    "Industriegebiet","Gewerbegebiet","Wohngebiet","Park","Garten","Friedhof","Sportanlage",
    "Campingplatz","Sonstige Fläche","Sonstiges Objekt"
  ];
  function fromPlaceResult(result){
    const category=token(result.class||result.category),type=token(result.type);
    const addressType=token(result.addresstype);
    const classified={sortTags:{...result.extratags,[category]:type,addressType,
      addressRank:result.address_rank??result.place_rank},
      kind:category==="highway"?"road":category==="building"?"building":addressType||type};
    if(category==="natural"&&type==="water")classified.kind="lake";
    return categoryId(classified,result.address?.country_code);
  }
  const isGeographic=id=>ids.indexOf(id)>=23;
  const categoryLabel=id=>labels[ids.indexOf(id)]||"Gebiet";
  function iconPath(id,fallback="other-object"){
    if(!id)return null;
    const index=ids.indexOf(id);
    const resolved=index<0?ids.indexOf(fallback):index;
    return "./assets/area-categories/"+String(resolved+1).padStart(2,"0")+"-"+ids[resolved]+".svg";
  }
  const api=Object.freeze({sort,categoryId,categoryLabel,iconPath,isGeographic,fromPlaceResult});
  root.Pin2MapAreaHierarchy=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
