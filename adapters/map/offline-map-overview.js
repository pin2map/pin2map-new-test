"use strict";
(function(root){
  const script=new URL(root.document.currentScript.src);
  const asset=new URL("../../assets/offline-world.json",script);
  asset.search=script.search;
  let pending;
  function load(){
    pending??=root.fetch(asset,{mode:"same-origin"}).then(async response=>{
      if(!response.ok)throw new Error("Weltübersicht fehlt");
      const data=await response.blob();
      if(await root.Pin2MapOfflineMapLibrary.digest(data)!=="c6a02f69b22f2b8f08a234b3494c43dc1eb7ac81ce05cad330d3e697eee7a194")
        throw new Error("Weltübersicht beschädigt");
      return JSON.parse(await data.text());
    }).catch(error=>{pending=null;throw error;});
    return pending;
  }

  function paint(ctx,data,{width,height,left,top,zoom}){
    const world=256*2**zoom,scale=world/100000;
    const sea="#beddeb";
    ctx.fillStyle=sea;ctx.fillRect(0,0,width,height);
    const occupied=[];
    for(let copy=Math.floor(left/world);copy<Math.ceil((left+width)/world);copy++){
      const origin=copy*world-left;
      const polygons=(shapes,fill,line)=>{
        ctx.fillStyle=fill;ctx.strokeStyle=line;ctx.lineWidth=.85;ctx.lineJoin="round";
        for(const polygon of shapes){
          ctx.beginPath();
          for(const ring of polygon){
            ctx.moveTo(origin+ring[0]*scale,ring[1]*scale-top);
            for(let i=2;i<ring.length;i+=2)ctx.lineTo(origin+ring[i]*scale,ring[i+1]*scale-top);
            ctx.closePath();
          }
          ctx.fill("evenodd");ctx.stroke();
        }
      };
      polygons(data.land,"#e8ebd9","#94a891");
      polygons(data.lakes,sea,"#9cbecd");
      function labels(rows,city,rank){
        ctx.font=city?"12px system-ui":"600 13px system-ui";
        ctx.textAlign=city?"left":"center";ctx.textBaseline="middle";
        ctx.strokeStyle="#ffffffeb";ctx.lineWidth=3;
        ctx.fillStyle=city?"#31455b":"#41543e";
        for(const [importance,label,x,y] of rows){
          if(importance>rank)break;
          const cx=origin+x*scale,cy=y*scale-top;
          if(cx<0||cx>width||cy<6||cy>height-6)continue;
          const w=ctx.measureText(label).width;
          const start=city?cx-3:cx-w/2,end=city?cx+w+6:cx+w/2;
          if(start<2||end>width-2||occupied.some(([a,b,c])=>a<end+10&&b>start-10&&Math.abs(c-cy)<21))continue;
          occupied.push([start,end,cy]);
          if(city){
            ctx.beginPath();ctx.arc(cx,cy,2.4,0,Math.PI*2);ctx.stroke();ctx.fill();
          }
          ctx.strokeText(label,cx+(city?6:0),cy);ctx.fillText(label,cx+(city?6:0),cy);
        }
      }
      labels(data.countries,false,Math.max(1,zoom+1));
      if(zoom>=3)labels(data.cities,true,Math.min(10,zoom*2-5));
    }
  }
  root.Pin2MapOfflineMapOverview={load,paint};
})(globalThis);
