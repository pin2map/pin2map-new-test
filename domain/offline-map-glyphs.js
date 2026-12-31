"use strict";
(function(root){
  // Read only the feature tag table and its UTF-8 string values (MVT 2.1).
  function reader(data){
    let pos=0;
    function number(){
      let n=0,factor=1;
      for(let i=0;i<10&&pos<data.length;i++){
        const b=data[pos++];n+=(b&127)*factor;factor*=128;
        if(b<128)return n;
      }
      throw new Error("Ungültige Vektorkachel");
    }
    function fields(visit){
      while(pos<data.length){
        const tag=number(),type=tag%8;
        if(tag<8)throw new Error("Defektes MVT-Feld");
        if(type===0)number();
        else if(type===1)pos+=8;
        else if(type===5)pos+=4;
        else if(type===2){
          const size=number(),start=pos;pos+=size;
          if(pos<=data.length)visit(Math.floor(tag/8),data.subarray(start,pos));
        }else throw new Error("Unbekanntes MVT-Feld");
        if(pos>data.length)throw new Error("Unvollständige Vektorkachel");
      }
    }
    return {number,fields,more:()=>pos<data.length};
  }
  const utf8=new TextDecoder("utf-8",{fatal:true});
  function ranges(data,into=new Set([0])){
    let layers=0;
    reader(data).fields((tag,layer)=>{
      if(tag!==3)return;
      layers++;
      const keys=[],values=[],features=[];
      reader(layer).fields((id,bytes)=>{
        if(id===2)features.push(bytes);
        if(id===3)keys.push(utf8.decode(bytes));
        if(id===4){
          let value="";
          reader(bytes).fields((type,b)=>{if(type===1)value=utf8.decode(b);});
          values.push(value);
        }
      });
      const used=new Set();
      for(const feature of features)reader(feature).fields((id,bytes)=>{
        if(id!==2)return;
        const tags=reader(bytes);
        while(tags.more()){
          const key=keys[tags.number()],index=tags.number();
          if(!key||index>=values.length)throw new Error("Ungültige MVT-Attribute");
          if(["ref","name","name_en","name:latin","name:nonlatin"].includes(key))used.add(values[index]);
        }
      });
      for(const text of used)for(const c of text+text.toUpperCase()+text.toLowerCase()){
        const code=c.codePointAt(0);
        if(code<=65535)into.add(code&0xff00);
        if(code>=0x600&&code<=0x6ff){into.add(0xfb00);into.add(0xfc00);into.add(0xfd00);into.add(0xfe00);}
      }
    });
    if(!layers)throw new Error("Leere Vektorkachel");
    return into;
  }
  const api={ranges};
  root.Pin2MapOfflineMapGlyphs=api;
  if(typeof module!=="undefined")module.exports=api;
})(globalThis);
