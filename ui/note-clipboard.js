"use strict";

(function(root){
  const markdown=root.Pin2MapNoteMarkdown||require("../domain/note-markdown.js");
  const skipped=new Set(["script","style","template","iframe","embed","noscript","head","meta","link","base"]);
  const blocks=new Set(["address","article","aside","blockquote","caption","dd","div","dl","dt","fieldset","figcaption",
    "figure","footer","header","main","nav","p","pre","section","summary","table","tbody","thead","tfoot","tr"]);
  const inline={strong:"strong",b:"strong",em:"em",i:"em",code:"code",a:"a",br:"br"};
  const listTag=tag=>tag==="ul"||tag==="ol";
  const allowed=node=>node.namespaceURI==="http://www.w3.org/1999/xhtml"&&
    !skipped.has(node.localName)&&!node.hasAttribute("hidden");

  // Only freshly created, attribute-free nodes reach the ProseMirror parser.
  // The original clipboard tree remains in its inert template.
  function normalizeHtml(doc,html){
    const template=doc.createElement("template");
    template.innerHTML=html;
    const output=doc.createElement("div");
    const text=(target,value)=>target.append(doc.createTextNode(value));
    function element(target,tag){
      const node=doc.createElement(tag);
      target.append(node);
      return node;
    }
    function appendList(input,target){
      for(const child of input.children){
        if(!allowed(child))continue;
        if(child.localName!=="li"){
          if(listTag(child.localName))appendList(child,target);
          continue;
        }
        let item=null;
        const append=node=>{
          if(node.nodeType===1&&!allowed(node))return;
          if(listTag(node.localName)){
            appendList(node,target);
            item=null;
          }else if(node.querySelector?.("ol,ul")){
            for(const part of node.childNodes)append(part);
          }else if(item||node.nodeType!==3||node.data.trim()){
            item??=element(target,"li");
            walk(node,item);
          }
        };
        for(const node of child.childNodes)append(node);
        if(!child.childNodes.length)element(target,"li");
      }
    }
    function walk(node,target){
      if(node.nodeType===3){text(target,node.data);return;}
      if(node.nodeType!==1||!allowed(node))return;
      const tag=node.localName;
      if(tag==="img"){text(target,node.getAttribute("alt")||"");return;}
      if(listTag(tag)){
        const list=element(target,tag);
        const start=node.getAttribute("start");
        if(tag==="ol"&&/^\d{1,9}$/.test(start||""))list.setAttribute("start",start);
        appendList(node,list);
        return;
      }
      if(tag==="hr"){element(target,tag);return;}
      const href=tag==="a"&&markdown.linkValue(node.getAttribute("href"));
      const heading=/^h[1-6]$/.test(tag);
      if(heading||blocks.has(tag)||Object.hasOwn(inline,tag)&&tag!=="a"||href){
        const clean=element(target,heading&&!target.closest("li")?"h2":inline[tag]||"p");
        if(href)clean.setAttribute("href",href);
        target=clean;
      }
      for(const child of node.childNodes)walk(child,target);
      if(tag==="td"||tag==="th")text(target," ");
    }
    for(const node of template.content.childNodes)walk(node,output);
    return output;
  }

  function normalizePlain(value){
    return value.replace(/^([ \t]*)[•◦▪‣●○][ \t]+(?=\S)/gm,"$1- ");
  }

  const api={normalizeHtml,normalizePlain};
  root.Pin2MapNoteClipboard=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
