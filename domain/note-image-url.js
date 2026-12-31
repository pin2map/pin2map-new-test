"use strict";
(function(root){
  function noteImageUrl(value){
    if(typeof value!=="string"||value.length>8192)return null;
    try{
      const url=new URL(value);
      if(url.protocol!=="https:"||url.username||url.password)return null;
      url.hash="";
      return url.href;
    }catch{return null;}
  }
  root.Pin2MapNoteImageUrl=noteImageUrl;
  if(typeof module!=="undefined"&&module.exports)module.exports=noteImageUrl;
})(globalThis);
