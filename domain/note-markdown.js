"use strict";

(function(root){
  const syntax=root.Pin2MapMarkdownSyntax||require("../assets/note-editor/syntax.js");
  const links=root.Pin2MapNoteLinks||require("./note-links.js");
  const linkValue=href=>{
    const url=links.normalizeHref(href);
    return /^((view-source|filesystem|resource|chrome(-extension)?|moz-extension|safari(-web)?-extension|edge|intent):)/i.test(url||"")?null:url;
  };
  const readChildren=node=>{
    const children=[];
    for(let child=node.firstChild;child;child=child.nextSibling)children.push(child);
    return children;
  };
  const plain=(text,marks=[])=>({type:"text",text,...(marks.length?{marks}:{})});
  const codeText=value=>{
    const oneLine=value.replace(/\r\n?|\n/g," ");
    return oneLine.startsWith(" ")&&oneLine.endsWith(" ")&&/\S/.test(oneLine)?oneLine.slice(1,-1):oneLine;
  };
  const entities={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"};
  function decodeEntity(raw){
    const value=raw.slice(1,-1);
    if(value[0]!=="#")return entities[value];
    const code=/^#x/i.test(value)?parseInt(value.slice(2),16):Number(value.slice(1));
    return code>0&&code<=0x10ffff&&(code<0xd800||code>0xdfff)?String.fromCodePoint(code):undefined;
  }
  const literal=(raw,type="literal_inline")=>({type,attrs:{raw}});
  const mark=type=>({type});
  const link=href=>({type:"link",attrs:{href}});
  const withoutLink=marks=>marks.filter(item=>item.type!=="link");
  const child=(node,name)=>readChildren(node).find(candidate=>candidate.name===name);

  // Source metadata belongs to the live editor model only. It is never stored.
  function fingerprint(node){
    function part(value){
      const attrs=value.attrs||{};
      const marks=(value.marks||[]).map(m=>[m.type,m.attrs?.href]).sort((a,b)=>a[0].localeCompare(b[0]));
      const children=[];
      for(const item of value.content||[]){
        const current=part(item),previous=children.at(-1);
        if(current[0]==="text"&&previous?.[0]==="text"&&JSON.stringify(current[3])===JSON.stringify(previous[3]))
          previous[1]+=current[1];
        else children.push(current);
      }
      return [value.type,value.text||"",attrs.order??attrs.raw,marks,children];
    }
    return JSON.stringify(part(node));
  }

  function parse(note,noteLinks=[],owner="original",clipboard=false){
    const source=String(note??"");
    const ranges=links.normalizeRanges(source,noteLinks);
    const slice=(a,b)=>source.slice(a,b);
    const sourceOf=node=>slice(node.from,node.to);

    function textNodes(from,to,marks,indent){
      const nodes=[];
      const append=(a,b,styles)=>{
        const lines=slice(a,b).split(/\r\n?|\n/);
        lines.forEach((line,index)=>{
          if(index)nodes.push({type:"soft_break"});
          if(indent&&(index||/[\r\n]/.test(source[a-1]||"")))
            line=line.slice(Math.min(indent,/^ */.exec(line)[0].length));
          if(line)nodes.push(plain(line,styles));
        });
      };
      let pos=from;
      for(const range of ranges){
        if(range.end<=pos)continue;
        if(range.start>=to)break;
        const start=Math.max(pos,range.start),end=Math.min(to,range.end);
        if(start>pos)append(pos,start,marks);
        append(start,end,[...withoutLink(marks),link(range.href===null?null:linkValue(range.href))]);
        pos=end;
      }
      if(pos<to)append(pos,to,marks);
      return nodes;
    }

    function inline(from,to,children,marks=[],indent=0){
      const result=[];
      let pos=from;
      for(const node of children){
        if(node.from<pos||node.to>to)continue;
        result.push(...textNodes(pos,node.from,marks,indent));
        const pieces=readChildren(node),first=pieces[0],last=pieces.at(-1);
        const raw=sourceOf(node);
        if(ranges.some(range=>range.start<=node.from&&range.end>=node.to)){
          result.push(...textNodes(node.from,node.to,marks,indent));
        }else if(node.name==="StrongEmphasis"||node.name==="Emphasis"){
          const style=node.name==="StrongEmphasis"?"strong":"em";
          result.push(...inline(first.to,last.from,pieces.slice(1,-1),[...marks,mark(style)],indent));
        }else if(node.name==="InlineCode"){
          const value=codeText(slice(first.to,last.from));
          if(value)result.push(plain(value,[...marks,mark("code")]));
        }else if(node.name==="Link"){
          const url=child(node,"URL"),title=child(node,"LinkTitle");
          const href=url&&linkValue(sourceOf(url).replace(/^<|>$/g,"").replace(/\\([()])/g,"$1"));
          if(href&&pieces[1]?.name==="LinkMark"&&!title){
            result.push(...inline(first.to,pieces[1].from,pieces.slice(1),[...withoutLink(marks),link(href)],indent));
          }else{
            // The closing bracket can follow emphasis children.
            const labelEnd=pieces.find(part=>part.name==="LinkMark"&&sourceOf(part)==="]");
            if(href&&labelEnd&&!title)
              result.push(...inline(first.to,labelEnd.from,pieces,[...withoutLink(marks),link(href)],indent));
            else result.push(literal(raw));
          }
        }else if(node.name==="Escape")result.push(plain(raw.slice(1),marks));
        else if(node.name==="Entity"&&decodeEntity(raw)!==undefined)result.push(plain(decodeEntity(raw),marks));
        else if(node.name==="HardBreak")result.push({type:"soft_break"});
        else if(node.name==="URL"||node.name==="Autolink")result.push(...textNodes(node.from,node.to,marks,indent));
        else result.push(literal(raw));
        pos=node.to;
      }
      result.push(...textNodes(pos,to,marks,indent));
      return result;
    }

    function retain(value,from,to,before){
      const local=ranges.flatMap(range=>{
        if(range.start>=to||range.end<=from)return [];
        return [{start:Math.max(range.start,from)-from,end:Math.min(range.end,to)-from,href:range.href}];
      });
      return {...value,attrs:{...value.attrs,source:{id:owner+":"+from+":"+value.type,
        before,raw:slice(from,to),match:fingerprint(value),links:local}}};
    }

    function list(node){
      const items=readChildren(node);
      const ordered=node.name==="OrderedList";
      let pos=node.from;
      const type=ordered?"ordered_list":"bullet_list";
      const content=[];
      for(const item of items){
        const [marker,...paragraphs]=readChildren(item);
        if(marker?.name!=="ListMark")return literal(sourceOf(node),"literal_block");
        const gap=/^[ \t]+/.exec(slice(marker.to,item.to))?.[0].length??1;
        const indent=marker.to-item.from+gap;
        let current=[];
        const emit=()=>{
          const value={type:"list_item",content:current.length?current:[{type:"paragraph"}]};
          if(clipboard)content.push(value);
          else{
            const retained=retain(value,item.from,item.to,slice(pos,item.from));
            retained.attrs.source.listType=type;
            content.push(retained);
          }
          current=[];
        };
        for(const block of paragraphs){
          if(block.name==="Paragraph"){
            // Lezer keeps the carriage return in a CRLF-terminated paragraph.
            const end=block.to-Number(slice(block.to-1,block.to+1)==="\r\n");
            current.push({type:"paragraph",content:inline(block.from,end,readChildren(block),[],indent)});
          }
          else if(clipboard&&(block.name==="BulletList"||block.name==="OrderedList")){
            const nested=list(block);
            if(nested.type==="literal_block")return literal(sourceOf(node),"literal_block");
            if(current.length)emit();
            content.push(...nested.content);
          }else return literal(sourceOf(node),"literal_block");
        }
        if(current.length||!paragraphs.length)emit();
        pos=item.to;
      }
      if(!content.length)return literal(sourceOf(node),"literal_block");
      return {type,...(ordered?{attrs:{order:parseInt(sourceOf(child(items[0],"ListMark")),10)}}:{}),content};
    }

    function content(node){
      if(node.name==="BulletList"||node.name==="OrderedList")return list(node);
      if(node.name==="HorizontalRule")return {type:"horizontal_rule"};
      if(node.name==="Paragraph")return {type:"paragraph",content:inline(node.from,node.to,readChildren(node))};
      if(node.name==="ATXHeading2"){
        const delimiters=readChildren(node).filter(part=>part.name==="HeaderMark");
        const first=delimiters[0];
        const end=delimiters[1]?.from??node.to;
        let start=first.to;
        while(start<end&&/[ \t]/.test(source[start]))start++;
        return {type:"heading",content:inline(start,end,readChildren(node))};
      }
      return literal(sourceOf(node),"literal_block");
    }

    const blocks=[];
    let pos=0;
    // Obsidian YAML is opaque even when its first fence resembles a rule.
    const yaml=/^---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?=\r?$)/m.exec(source);
    if(yaml?.index===0){
      pos=yaml[0].length;
      blocks.push(retain(literal(yaml[0],"literal_block"),0,pos,""));
    }
    for(const node of readChildren(syntax.parse(source))){
      if(node.from<pos){
        if(node.to>pos){
          blocks.push(retain(literal(slice(pos,node.to),"literal_block"),pos,node.to,""));
          pos=node.to;
        }
        continue;
      }
      const value=content(node);
      blocks.push(clipboard&&["bullet_list","ordered_list"].includes(value.type)?
        value:retain(value,node.from,node.to,slice(pos,node.from)));
      pos=node.to;
    }
    if(!blocks.length)blocks.push({type:"paragraph"});
    return {type:"doc",attrs:{tail:slice(pos,source.length)},content:blocks};
  }

  // Escapes are added only to edited content. Unsupported atoms emit their
  // original source. The range for a deliberately unlinked URL remains a
  // legacy suppression range in an edited section.
  const escapeText=value=>value.replace(/[\\`*_\[\]<>#!|~]/g,"\\$&")
    .replace(/&(?=(?:#\d+|#x[0-9a-f]+|\w+);)/gi,"\\&")
    .replace(/^(\s*)([-+=])/gm,"$1\\$2")
    .replace(/^([ \t]*\d{1,9})([.)])(?=[ \t]|$)/gm,"$1\\$2")
    .replace(/^( {4,}|\t+)/gm,spaces=>[...spaces].map(c=>c===" "?"&#32;":"&#9;").join(""));
  const markOrder=["link","strong","em","code"];
  function writeInline(content=[],depth=0){
    const chunks=[];
    if(depth>=markOrder.length){
      return content.map(item=>{
        if(item.type==="literal_inline")return {text:item.attrs.raw};
        if(item.type==="soft_break")return {text:"\n"};
        return {text:escapeText(item.text)};
      });
    }
    const kind=markOrder[depth];
    for(let i=0;i<content.length;){
      const attribute=item=>item.marks?.find(m=>m.type===kind);
      const first=attribute(content[i]);
      const href=first?.attrs?.href;
      let end=i+1;
      while(end<content.length&&Boolean(attribute(content[end]))===Boolean(first)&&attribute(content[end])?.attrs?.href===href)end++;
      const run=content.slice(i,end);
      if(!first)chunks.push(...writeInline(run,depth+1));
      else if(kind==="code"){
        const text=run.map(item=>item.text).join("");
        const fence="`".repeat(1+Math.max(0,...Array.from(text.matchAll(/`+/g),match=>match[0].length)));
        const pad=/^`|`$/.test(text)||/^ .* $/.test(text)?" ":"";
        chunks.push({text:fence+pad+text+pad+fence});
      }else{
        const inside=writeInline(run,depth+1);
        if(kind==="link"&&href===null)chunks.push(...inside.map(part=>({...part,suppress:true})));
        else if(kind==="link")chunks.push({text:"["},...inside,{text:"](<"+href.replace(/>/g,"%3E") + ">)"});
        else{
          const marker=kind==="strong"?"**":"*";
          const left=/^\s*/.exec(inside[0]?.text||"")[0];
          const right=/\s*$/.exec(inside.at(-1)?.text||"")[0];
          if(inside.length===1)inside[0].text=inside[0].text.trim();
          else{
            inside[0].text=inside[0].text.slice(left.length);
            inside.at(-1).text=inside.at(-1).text.slice(0,inside.at(-1).text.length-right.length);
          }
          if(inside.every(part=>!part.text))chunks.push({text:left||right});
          else chunks.push({text:left+marker},...inside,{text:marker+right});
        }
      }
      i=end;
    }
    return chunks;
  }

  function serialize(doc){
    const consumed=new Set(),noteLinks=[];
    let note="";
    function add(text,ranges=[]){
      const offset=note.length;
      note+=text;
      for(const range of ranges)noteLinks.push({...range,start:offset+range.start,end:offset+range.end});
    }
    function original(node,separator,top,listType){
      const origin=node.attrs?.source;
      const first=origin&&!consumed.has(origin.id);
      if(first)consumed.add(origin.id);
      const before=first&&(note||top)?origin.before:"";
      add(before||separator);
      if(first&&origin.match===fingerprint(node)&&(!listType||origin.listType===listType)){
        add(origin.raw,origin.links);
        return true;
      }
      return false;
    }
    function appendInline(content,indent=""){
      for(const {text,suppress} of writeInline(content)){
        if(text){
          const value=indent?text.replaceAll("\n","\n"+indent):text;
          add(value,suppress?[{start:0,end:value.length,href:null}]:[]);
        }
      }
    }
    let previous=null;
    for(const block of doc.content||[]){
      const separator=previous?"\n\n":"";
      if(!original(block,separator,true)){
        if(block.type==="bullet_list"||block.type==="ordered_list"){
          const order=block.attrs?.order??1;
          const marker=block.content.find(item=>item.attrs?.source?.listType===block.type)
            ?.attrs.source.raw.match(/^ {0,3}(?:\d{1,9})?([-*+.)])(?:[ \t]|$)/)?.[1];
          for(const [index,item] of (block.content||[]).entries()){
            if(original(item,index?"\n":"",false,block.type))continue;
            const prefix=block.type==="ordered_list"?(order+index)+(marker||".")+" ":(marker||"-")+" ";
            const indent=" ".repeat(prefix.length);
            add(prefix);
            for(const [index,paragraph] of (item.content||[]).entries()){
              if(index)add("\n\n"+indent);
              appendInline(paragraph.content,indent);
            }
          }
        }else if(block.type==="literal_block")add(block.attrs.raw);
        else if(block.type==="horizontal_rule")add("***");
        else {
          if(block.type==="heading")add("## ");
          appendInline(block.content);
        }
      }
      previous=block;
    }
    add(doc.attrs?.tail||"");
    return {note,noteLinks:links.normalizeRanges(note,noteLinks)};
  }

  function visibleText(note,noteLinks){
    const text=node=>node.type==="text"?node.text:node.type==="soft_break"?"\n":
      node.attrs?.raw??(node.content||[]).map(text).join(node.type==="doc"||node.type.endsWith("_list")?"\n":"");
    return text(parse(note,noteLinks));
  }
  function hasExplicitLink(note,noteLinks){
    if(!String(note??"").includes("]("))return false;
    const has=node=>node.marks?.some(item=>item.type==="link"&&item.attrs.href)||
      node.content?.some(has);
    return Boolean(has(parse(note,noteLinks)));
  }
  const api={parse,serialize,visibleText,hasExplicitLink,linkValue};
  root.Pin2MapNoteMarkdown=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
