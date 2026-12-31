"use strict";
(function(root){
  const coverage=root.Pin2MapOfflineMapCoverage||require("./offline-map-coverage.js");
  const host="https://tiles.openfreemap.org";
  const bounds=[-180,-85.05112878,180,85.05112878];
  const coordinate=(x,y,n)=>[Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI,x*360/n-180];
  function region([west,south,east,north]){
    const wrap=x=>((x+180)%360+360)%360-180;
    return {kind:"region",south:Math.max(-85.05112877,south),north:Math.min(85.05112877,north),
      west:east-west>=360?-180:wrap(west),east:east-west>=360?180:wrap(east)};
  }
  function sources(viewport,route,lines){
    const choices=[{name:"Kartenausschnitt",area:region(viewport.bounds)}];
    function append(name,chains,mode,gap){
      if(!chains.length)return;
      let length=0;
      for(const line of chains)for(let i=1;i<line.length;i++){
        const [a,b]=line[i-1],[c,d]=line[i],rad=Math.PI/180;
        length+=12742*Math.asin(Math.min(1,Math.sqrt(Math.sin((a-c)*rad/2)**2+
          Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((b-d)*rad/2)**2)));
      }
      choices.push({name,length,gap,area:{kind:"corridor",chains:structuredClone(chains),
        radiusMeters:mode==="car"?5000:mode==="bicycle"?3000:2000}});
    }
    const legs=route?.legs||[];
    const chains=legs.flatMap(({geometry:g})=>g?.type==="LineString"?[g.coordinates]:
      g?.type==="MultiLineString"?g.coordinates:[]).map(line=>line.map(([lng,lat])=>[lat,lng]));
    append("Berechnete Route",chains,route?.mode,legs.some(l=>l.geometryGaps?.length||!l.geometry));
    for(const track of lines||[])if(track.kind==="track")
      append(track.name,track.chains.filter((_,i)=>!track.trackGaps?.includes(i)),null,track.trackGaps?.length>0);
    return choices;
  }
  function metadata(data){
    const match=/^https:\/\/tiles\.openfreemap\.org\/planet\/(\d{8}_\d{6}_pt)\/\{z\}\/\{x\}\/\{y\}\.pbf$/.exec(data.tiles?.[0]);
    const {minzoom:min,maxzoom:max}=data;
    if(!match||data.tiles.length!==1||!Number.isInteger(min)||!Number.isInteger(max)||min<0||max<min||max>24)
      throw new Error("Unbekannter OpenFreeMap-Datenstand");
    return {revision:match[1],min,max,template:match[0]};
  }
  function stylePlan(style,min,max){
    const vector=style.sources?.openmaptiles,raster=style.sources?.ne2_shaded;
    if(style.version!==8||vector?.type!=="vector"||vector.url!==host+"/planet"||
      !/^https:\/\/tiles\.openfreemap\.org\/sprites\/ofm_[a-z0-9]+\/ofm$/.test(style.sprite)||
      style.glyphs!==host+"/fonts/{fontstack}/{range}.pbf"||style.imports||style.models)
      throw new Error("Unbekannte Stilquelle");
    const local={version:8,layers:[],sprite:"sprite",glyphs:"glyph/{fontstack}/{range}",
      sources:{openmaptiles:{type:"vector",tiles:["tile/{z}/{x}/{y}"],bounds,minzoom:min,maxzoom:max}}};
    const fonts=new Set();
    for(const layer of style.layers){
      if(layer.source==="ne2_shaded"){
        if(layer.type!=="raster"||layer.maxzoom!==7||raster?.maxzoom!==6||raster.tileSize!==256||
          raster.tiles?.[0]!==host+"/natural_earth/ne2sr/{z}/{x}/{y}.png")throw new Error("Unbekannte Reliefquelle");
        if(min>=7)continue;
        local.sources.ne2_shaded={type:"raster",tiles:["earth/{z}/{x}/{y}"],tileSize:256,minzoom:min,maxzoom:Math.min(6,max),bounds};
      }
      if(layer.layout?.["text-field"]){
        // The MVT reader covers these label attributes. Fail closed if a
        // new provider expression starts consulting another attribute.
        function checkExpression(expression){
          if(!Array.isArray(expression))return;
          if(expression[0]==="get"&&!["name","name_en","name:latin","name:nonlatin","ref"].includes(expression[1]))
            throw new Error("Unbekanntes Beschriftungsfeld");
          for(const term of expression)checkExpression(term);
        }
        checkExpression(layer.layout["text-field"]);
        const stack=layer.layout["text-font"];
        if(stack?.length!==1||!/^Noto Sans (Regular|Italic|Bold)$/.test(stack[0]))throw new Error("Unbekannte Schrift");
        fonts.add(stack[0]);
      }
      local.layers.push(layer);
    }
    if(!fonts.size)throw new Error("Schriftplan fehlt");
    return {local,fonts:[...fonts]};
  }
  function section(detail,min,earth){
    const tiles=new Set();
    const [max,x0]=detail[0].split("/").map(Number),n=2**max;
    let left=x0,right=x0,top=n,bottom=0;
    for(const key of detail){
      let [z,x,y]=key.split("/").map(Number);
      const unwrapped=x-n*Math.round((x-x0)/n);
      left=Math.min(left,unwrapped);right=Math.max(right,unwrapped);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
      while(z>=min){
        tiles.add("tile/"+z+"/"+x+"/"+y);
        if(earth&&z<=6)tiles.add("earth/"+z+"/"+x+"/"+y);
        x=Math.floor(x/2);y=Math.floor(y/2);z--;
      }
    }
    const corners=[coordinate(left,bottom+1,n),coordinate(right+1,top,n)];
    return {detail,min,max,tiles:[...tiles],corners,center:coordinate((left+right+1)/2,(top+bottom+1)/2,n)};
  }
  function sections(area,min,max,earth,chunk=96){
    if(!Number.isInteger(chunk)||chunk<1||chunk>96||!Number.isInteger(min)||min<0||min>max)
      throw new Error("Unzulässige Zoom- oder Abschnittsgröße");
    const detail=coverage.plan(area,max,max);
    const result=[];
    for(let i=0;i<detail.length;i+=chunk){
      const part=section(detail.slice(i,i+chunk),min,earth);
      if(part.tiles.length>3000)throw new Error("Kachelgrenze überschritten");
      result.push(part);
    }
    return result;
  }
  function viewportStatus(pkg,viewport){
    if(!pkg.detail)return "absent";
    const z=Math.min(pkg.max,Math.floor(viewport.zoom-1));
    if(z<pkg.min)return "absent";
    const keys=new Set(pkg.resources.filter(r=>r.kind==="tile").map(r=>r.key.slice(5)));
    try{return coverage.check(coverage.collect(region(viewport.bounds),z,z),keys).state;}
    catch{return "partial";}
  }
  const api={host,region,sources,metadata,stylePlan,section,sections,viewportStatus};
  root.Pin2MapOfflineMapPlan=api;
  if(typeof module!=="undefined")module.exports=api;
})(globalThis);
