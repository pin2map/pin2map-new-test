"use strict";

(function(root){
  const markdown=root.Pin2MapNoteMarkdown||require("../domain/note-markdown.js");
  const clipboard=root.Pin2MapNoteClipboard||require("./note-clipboard.js");
  const links=root.Pin2MapNoteLinks||require("../domain/note-links.js");
  const pm=root.Pin2MapEditing||require("../assets/note-editor/editing.js");
  const source={source:{default:null}};
  const spacing=node=>{
    const lines=(node.attrs.source?.before.match(/\r\n?|\n/g)||[]).length;
    return lines>1?{style:"margin-block-start:"+((lines-1)*0.7)+"em"}:{};
  };
  const block=(tag,extra={})=>({
    attrs:source,group:"block",content:"inline*",parseDOM:[{tag}],toDOM:node=>[tag,spacing(node),0],...extra
  });
  const opaque=inline=>({
    inline,group:inline?"inline":"block",atom:true,attrs:inline?{raw:{}}:{raw:{},...source},
    toDOM:node=>[inline?"span":"div",{...spacing(node),class:"note-original-markdown",contenteditable:"false"},node.attrs.raw]
  });
  const list=(tag,ordered)=>({
    attrs:ordered?{...source,order:{default:1}}:source,
    content:"list_item+",group:"block",parseDOM:[{tag,getAttrs:el=>ordered?{order:Number(el.getAttribute("start")??1)}:null}],
    toDOM:node=>[tag,{...spacing(node),...(ordered&&node.attrs.order!==1?{start:node.attrs.order}:{})},0]
  });
  const schema=new pm.Schema({
    nodes:{
      doc:{content:"block+",attrs:{tail:{default:""}}},
      paragraph:block("p"),
      heading:block("h2",{defining:true}),
      horizontal_rule:{group:"block",attrs:source,parseDOM:[{tag:"hr"}],toDOM:()=>["hr"]},
      bullet_list:list("ul",false),ordered_list:list("ol",true),
      list_item:{attrs:source,content:"paragraph+",defining:true,parseDOM:[{tag:"li"}],toDOM:()=>["li",0]},
      text:{group:"inline"},
      soft_break:{inline:true,group:"inline",selectable:false,parseDOM:[{tag:"br"}],toDOM:()=>["br"]},
      literal_inline:opaque(true),literal_block:opaque(false)
    },
    marks:{
      link:{attrs:{href:{}},inclusive:false,
        parseDOM:[{tag:"a[href]",getAttrs:el=>{
          const href=markdown.linkValue(el.getAttribute("href"));return href?{href}:false;
        }}],
        toDOM:mark=>{
          const href=markdown.linkValue(mark.attrs.href);
          return href?["a",{href,target:"_blank",rel:"noopener noreferrer"},0]:["span",0];
        }},
      strong:{parseDOM:[{tag:"strong"},{tag:"b"}],toDOM:()=>["strong",0]},
      em:{parseDOM:[{tag:"em"},{tag:"i"}],toDOM:()=>["em",0]},
      code:{parseDOM:[{tag:"code"}],toDOM:()=>["code",0]}
    }
  });

  const clipboardType="application/x-pin2map-note-markdown";
  const listNames=["bullet_list","ordered_list"];
  const isList=node=>listNames.includes(node.type.name);
  const inList=position=>{
    for(let depth=position.depth;depth>0;depth--){
      const node=position.node(depth);
      if(isList(node))return {node,position:position.before(depth)};
    }
    return null;
  };
  function typedBlockAt($pos,start){
    if($pos.parent.type!==schema.nodes.paragraph||$pos.pos!==$pos.end()||inList($pos))return false;
    const offset=start-$pos.start();
    return offset===0||$pos.parent.childBefore(offset).node?.type===schema.nodes.soft_break;
  }
  function replaceTypedLine(tr,start,nodes,caret){
    const {$from}=tr.selection,block=$from.before();
    const offset=start-$from.start();
    const prefix=offset?$from.parent.cut(0,offset-1):null;
    tr.replaceWith(block,$from.after(),prefix?[prefix,...nodes]:nodes);
    tr.setSelection(pm.TextSelection.create(tr.doc,block+(prefix?.nodeSize||0)+caret));
  }

  function noteLinks(doc){
    const automatic=[],marked=[];
    doc.descendants((node,pos)=>{
      if(!node.isTextblock)return;
      const text=node.textBetween(0,node.content.size," ","\ufffc"), explicit=[];
      node.forEach((part,offset)=>{
        const reserved=part.marks.some(m=>m.type===schema.marks.link||m.type===schema.marks.code);
        if(reserved)explicit.push({start:offset,end:offset+part.nodeSize,href:null});
        const href=part.marks.find(mark=>mark.type===schema.marks.link)?.attrs.href;
        if(!part.isText||!href||part.marks.some(mark=>mark.type===schema.marks.code))return;
        const start=pos+1+offset,end=start+part.nodeSize;
        const previous=marked.at(-1);
        if(previous?.href===href&&previous.end===start){
          previous.end=end;previous.label+=part.text;
        }else marked.push({start,end,href,label:part.text});
      });
      for(const {start,end,href} of links.getLinks(text,explicit)){
        if(!markdown.linkValue(href))continue;
        automatic.push({start:pos+1+start,end:pos+1+end,href,label:text.slice(start,end)});
      }
    });
    return {automatic,marked};
  }
  function autoLinks(doc){
    return pm.DecorationSet.create(doc,noteLinks(doc).automatic.map(({start,end,href})=>
      pm.Decoration.inline(start,end,{
        nodeName:"a",href,target:"_blank",rel:"noopener noreferrer","data-note-auto-link":""
      })));
  }

  class NoteRichText{
    constructor(field,{editable=()=>true,onChange,onSelection,onLinkEdit,dateShortcuts=false}){
      Object.assign(this,{field,editable,onChange,onSelection,onLinkEdit});
      this.doc=field.ownerDocument;
      this.pasteCount=0;
      this.images=root.Pin2MapNoteImages?new root.Pin2MapNoteImages(this):null;
      this.statePlugins=[
        pm.history(),
        pm.keymap({
          "Mod-z":pm.undo,"Shift-Mod-z":pm.redo,"Mod-y":pm.redo,
          "Mod-b":pm.toggleMark(schema.marks.strong),"Mod-i":pm.toggleMark(schema.marks.em),
          Enter:pm.chainCommands((state,dispatch,view)=>dateShortcuts&&this.finishRule(view),
            pm.splitListItem(schema.nodes.list_item),pm.liftListItem(schema.nodes.list_item)),
          "Shift-Enter":(state,dispatch)=>{
            if(dispatch)dispatch(state.tr.replaceSelectionWith(schema.nodes.soft_break.create()).scrollIntoView());
            return true;
          }
        }),pm.keymap(pm.baseKeymap),
        new pm.Plugin({
          state:{init:(_,state)=>autoLinks(state.doc),apply:(tr,previous)=>tr.docChanged?autoLinks(tr.doc):previous},
          props:{decorations(state){return this.getState(state);}}
        })
      ];
      this.view=new pm.EditorView({mount:field},{
        state:this.makeState("",[]),editable,
        decorations:state=>{
          if(!this.images)return null;
          const {automatic,marked}=noteLinks(state.doc);
          return this.images.decorations(state,[...marked,...automatic]);
        },
        dispatchTransaction:tr=>this.apply(tr),
        handleTextInput:(view,from,to,text,nativeChange)=>dateShortcuts&&
          (this.typeDateShortcut(view,from,to,text)||this.typeMarkdown(view,from,to,text,nativeChange)),
        clipboardTextSerializer:slice=>{
          const document=this.clipboardDocument(slice);
          return document.textBetween(0,document.content.size,"\n",node=>node.attrs.raw||"\n");
        },
        handleDOMEvents:{
          beforeinput:(view,event)=>{
            if(!dateShortcuts||!event.cancelable||event.isComposing||view.composing)return false;
            if(event.inputType==="insertParagraph"&&this.finishRule(view)){
              event.preventDefault();
              return true;
            }
            if(!this.typedShortcut?.prefix.endsWith(" "))return false;
            const space=(event.inputType==="insertText"&&/^[ \u00a0]$/.test(event.data))||
              (event.inputType==="insertReplacementText"&&event.data===". ");
            if(!space)return false;
            const {from,to}=view.state.selection;
            const handled=this.typeDateShortcut(view,from,to," ");
            if(handled)event.preventDefault();
            return handled;
          },
          compositionstart:()=>{this.resetTyping();return false;},
          paste:(_,event)=>this.paste(event),
          copy:(_,event)=>this.copy(event,false),
          cut:(_,event)=>this.copy(event,true),
          drop:(_,event)=>{event.preventDefault();return true;},
          pointerdown:(_,event)=>{this.resetTyping();this.startLinkGesture(event);return false;},
          pointerup:(_,event)=>{clearTimeout(this.hold);return this.linkRelease(event);},
          pointercancel:()=>{clearTimeout(this.hold);return false;},
          pointermove:(_,event)=>{
            if(this.press&&Math.hypot(this.press.x-event.clientX,this.press.y-event.clientY)>8){
              this.press.moved=true;clearTimeout(this.hold);
            }
            return false;
          },
          contextmenu:(_,event)=>{
            if(this.onLinkEdit&&event.target.closest("a")){
              event.preventDefault();
              return true;
            }
            return false;
          },
          click:(_,event)=>this.openLink(event)
        }
      });
    }
    makeState(note,noteLinks){
      return pm.EditorState.create({schema,doc:schema.nodeFromJSON(markdown.parse(note,noteLinks)),plugins:this.statePlugins});
    }
    setContent(note,noteLinks){
      this.resetTyping();
      this.current={note,noteLinks};
      this.view.updateState(this.makeState(note,noteLinks));
      this.refreshEmpty();
    }
    isEmpty(){
      const {doc}=this.view.state;
      return doc.childCount===1&&doc.firstChild.type===schema.nodes.paragraph&&!doc.firstChild.childCount;
    }
    focus(){this.view.focus();}
    canUndo(){return pm.undo(this.view.state);}
    undo(){
      return pm.undo(this.view.state,tr=>this.view.dispatch(tr),this.view);
    }
    resetTyping(){
      this.typedShortcut=null;
      this.typedMarkdown=null;
    }
    refreshEmpty(){
      const paragraph=this.field.querySelector("p");
      if(paragraph)paragraph.dataset.notePlaceholder=this.field.dataset.placeholder||"";
      this.field.toggleAttribute("data-note-empty",this.isEmpty());
    }
    apply(tr){
      if(tr.docChanged||tr.selectionSet){
        this.typedShortcut=tr.getMeta("typedDatePrefix")||null;
        this.typedMarkdown=tr.getMeta("typedMarkdown")||null;
      }
      const state=this.view.state.apply(tr);
      this.view.updateState(state);
      if(tr.docChanged&&!tr.getMeta("noteInputBeforeFormat")){
        const {note,noteLinks}=markdown.serialize(state.doc.toJSON());
        const current=this.current;
        if(note!==current?.note||JSON.stringify(noteLinks)!==JSON.stringify(current?.noteLinks)){
          this.current={note,noteLinks};this.onChange(note,noteLinks);
        }
        this.refreshEmpty();
      }
      this.onSelection?.();
    }
    command(run){
      const dispatch=tr=>this.view.dispatch(tr);
      const applied=run(this.view.state,dispatch,this.view);
      if(applied)this.view.focus();
      return applied;
    }
    active(kind){
      const {doc,selection,storedMarks}=this.view.state;
      const {$from,from,to,empty}=selection;
      if(kind==="heading")return $from.parent.type===schema.nodes.heading;
      if(listNames.includes(kind))return inList($from)?.node.type.name===kind;
      const type=schema.marks[kind];
      if(!type)return false;
      if(empty)return Boolean(type.isInSet(storedMarks||$from.marks()));
      let found=false,complete=true;
      doc.nodesBetween(from,to,node=>{
        if(node.isText){found=true;complete&&=Boolean(type.isInSet(node.marks));}
      });
      return found&&complete;
    }
    format(kind){
      if(["strong","em","code"].includes(kind))
        return this.command(pm.toggleMark(schema.marks[kind],null,{removeWhenPresent:false}));
      if(kind==="horizontal_rule"){
        return this.command((state,dispatch)=>{
          const tr=state.tr.replaceSelectionWith(schema.nodes.horizontal_rule.create());
          if(tr.doc.lastChild.type===schema.nodes.horizontal_rule){
            tr.insert(tr.doc.content.size,schema.nodes.paragraph.create());
            tr.setSelection(pm.TextSelection.atEnd(tr.doc));
          }
          dispatch(tr.scrollIntoView());return true;
        });
      }
      const container=inList(this.view.state.selection.$from);
      if(kind==="heading"){
        if(container)this.command(pm.liftListItem(schema.nodes.list_item));
        return this.command(pm.setBlockType(this.active(kind)?schema.nodes.paragraph:schema.nodes.heading));
      }
      if(!listNames.includes(kind))return false;
      if(container?.node.type.name===kind)return this.command(pm.liftListItem(schema.nodes.list_item));
      if(container){
        return this.command((state,dispatch)=>{
          dispatch(state.tr.setNodeMarkup(container.position,schema.nodes[kind]).scrollIntoView());
          return true;
        });
      }
      if(this.active("heading"))this.command(pm.setBlockType(schema.nodes.paragraph));
      return this.command(pm.wrapInList(schema.nodes[kind]));
    }
    clipboardDocument(slice){
      return schema.nodes.doc.createAndFill(null,slice.content)||
        schema.nodes.doc.create(null,[schema.nodes.paragraph.create(null,slice.content)]);
    }
    copy(event,cut){
      const {selection,doc}=this.view.state;
      if(selection.empty||!event.clipboardData)return false;
      const slice=selection.content();
      const {dom,text}=this.view.serializeForClipboard(slice);
      const model=this.clipboardDocument(slice).toJSON();
      function strip(node){
        if(node.attrs?.source)delete node.attrs.source;
        for(const child of node.content||[])strip(child);
      }
      strip(model);
      try{
        event.clipboardData.setData("text/html",dom.innerHTML);
        event.clipboardData.setData("text/plain",text||doc.textBetween(selection.from,selection.to,"\n"));
        event.clipboardData.setData(clipboardType,markdown.serialize(model).note);
      }catch{return false;}
      event.preventDefault();
      if(cut&&this.editable())this.view.dispatch(this.view.state.tr.deleteSelection().scrollIntoView());
      return true;
    }
    paste(event){
      if(!event.clipboardData||!this.editable())return false;
      const internal=event.clipboardData.getData(clipboardType);
      const html=event.clipboardData.getData("text/html");
      const plain=event.clipboardData.getData("text/plain");
      if(!internal&&!html&&!plain)return false;
      event.preventDefault();
      if(this.view.composing)return true;
      if(internal)this.insertMarkdown(internal);
      else if(html){
        const doc=pm.DOMParser.fromSchema(schema).parse(clipboard.normalizeHtml(this.doc,html));
        if(doc.textContent.trim()||doc.content.content.some(node=>
          ["bullet_list","ordered_list","horizontal_rule"].includes(node.type.name)))this.insertClipboard(doc);
        else if(plain)this.insertMarkdown(clipboard.normalizePlain(plain),true);
      }else this.insertMarkdown(clipboard.normalizePlain(plain),true);
      return true;
    }
    insertMarkdown(value,normalizeLists=false){
      const doc=schema.nodeFromJSON(markdown.parse(value,[],"paste"+ ++this.pasteCount,normalizeLists));
      this.insertClipboard(doc);
    }
    insertClipboard(doc){
      const paragraph=schema.nodes.paragraph;
      const slice=new pm.Slice(doc.content,Number(doc.firstChild.type===paragraph),Number(doc.lastChild.type===paragraph));
      this.view.dispatch(pm.closeHistory(this.view.state.tr.replaceSelection(slice)).setMeta("paste",true).scrollIntoView());
      this.view.dispatch(pm.closeHistory(this.view.state.tr));
    }
    typeMarkdown(view,from,to,text,nativeChange){
      if(view.composing||from!==to||/[\r\n]/.test(text))return false;
      const {state}=view,$pos=state.doc.resolve(from);
      if(!$pos.parent.isTextblock||(state.storedMarks||$pos.marks()).some(mark=>mark.type===schema.marks.code))return false;
      const prior=this.typedMarkdown;
      const start=prior?.end===from?prior.start:from;
      const value=(prior?.end===from?prior.value:"")+text;
      const typed=nativeChange();
      const rule={"# ":"heading","- ":"bullet_list","1. ":"ordered_list"}[value.replaceAll("\u00a0"," ")];
      if(rule&&typedBlockAt($pos,start)){
        return this.completeMarkdown(view,typed,tr=>{
          const heading=rule==="heading";
          const node=heading?schema.nodes.heading.create():
            schema.nodes[rule].create(null,schema.nodes.list_item.create(null,schema.nodes.paragraph.create()));
          replaceTypedLine(tr,start,[node],heading?1:3);
        });
      }
      const inlineRules=[
        ["strong",/(?<!\*)(\*\*[^*]+\*\*)$/u],["em",/(?<!\*)(\*[^*]+\*)$/u],
        ["code",/(?<!`)(`[^`]+`)$/u],["link",/(\[[^\]]+\]\(.+\))$/u]
      ];
      // Only a completed token entirely produced by the current typing sequence qualifies.
      for(const [type,pattern] of inlineRules){
        const match=pattern.exec(value);
        if(!match)continue;
        const beginning=start+match.index;
        const context=state.doc.textBetween($pos.start(),Math.min(beginning,from));
        if((/\\*$/.exec(context)[0].length%2)||beginning<from&&state.doc.rangeHasMark(beginning,from,schema.marks.code))continue;
        const [block]=markdown.parse(match[0]).content;
        if(block.type!=="paragraph"||!block.content.length||!block.content.every(node=>
          node.type==="text"&&node.marks?.some(mark=>mark.type===type)))continue;
        const nodes=block.content.map(node=>schema.nodeFromJSON(node));
        return this.completeMarkdown(view,typed,tr=>{
          tr.replaceWith(beginning,from+text.length,nodes);
          tr.setStoredMarks([]);
        });
      }
      const keep=value.slice(-4096);
      view.dispatch(typed.setMeta("typedMarkdown",{start:start+value.length-keep.length,value:keep,end:from+text.length}).scrollIntoView());
      return true;
    }
    completeMarkdown(view,typed,format){
      view.dispatch(typed.setMeta("noteInputBeforeFormat",true));
      const tr=pm.closeHistory(view.state.tr);
      format(tr);
      view.dispatch(tr.scrollIntoView());
      view.dispatch(pm.closeHistory(view.state.tr));
      return true;
    }
    finishRule(view){
      if(!view||view.composing)return false;
      const {state}=view,{selection}=state,{$from}=selection;
      const typed=this.typedMarkdown;
      if(!selection.empty||typed?.value!=="---"||typed.end!==selection.from||!typedBlockAt($from,typed.start))return false;
      const {horizontal_rule,paragraph}=schema.nodes;
      const tr=pm.closeHistory(state.tr);
      replaceTypedLine(tr,typed.start,[horizontal_rule.create(),paragraph.create()],2);
      view.dispatch(tr.scrollIntoView());
      view.dispatch(pm.closeHistory(view.state.tr));
      return true;
    }
    keepCaretVisible(){
      const box=this.field.getBoundingClientRect();
      const caret=this.view.coordsAtPos(this.view.state.selection.head);
      if(caret.bottom>box.bottom-8)this.field.scrollTop+=caret.bottom-box.bottom+8;
      else if(caret.top<box.top+8)this.field.scrollTop+=caret.top-box.top-8;
    }
    typeDateShortcut(view,from,to,text){
      if(view.composing||from!==to)return false;
      const {state}=view,$pos=state.doc.resolve(from);
      const previous=this.typedShortcut;
      const continuing=previous?.end===from;
      const atStart=$pos.parentOffset===0||$pos.nodeBefore?.type===schema.nodes.soft_break;
      const emptyLine=atStart&&(!$pos.nodeAfter||$pos.nodeAfter.type===schema.nodes.soft_break);
      if(!continuing&&!emptyLine)return false;
      const prefix=(continuing?previous.prefix:"")+text.replaceAll("\u00a0"," ").toLowerCase();
      const start=continuing?previous.start:from;
      if(prefix==="now  "||prefix==="date  "){
        const now=new Date();
        const pad=value=>String(value).padStart(2,"0");
        const day=pad(now.getDate())+"."+pad(now.getMonth()+1)+"."+now.getFullYear()+" - ";
        const time=prefix.startsWith("now")?pad(now.getHours())+":"+pad(now.getMinutes())+" - ":"";
        view.dispatch(state.tr.insertText(day+time,start,to).scrollIntoView());
        return true;
      }
      if(!["n","no","now","now ","d","da","dat","date","date "].includes(prefix))return false;
      view.dispatch(state.tr.insertText(text,from,to).setMeta("typedDatePrefix",{prefix,start,end:from+text.length}));
      return true;
    }
    linkAt(anchor){
      const start=this.view.posAtDOM(anchor,0);
      return {start,end:start+anchor.textContent.length,label:anchor.textContent,
        href:markdown.linkValue(anchor.getAttribute("href"))};
    }
    selectedLink(){
      const {selection,doc}=this.view.state;
      const anchor=this.doc.getSelection()?.anchorNode;
      const element=anchor?.nodeType===1?anchor:anchor?.parentElement;
      const current=element?.closest("a");
      if(selection.empty&&current&&this.field.contains(current))return this.linkAt(current);
      return {start:selection.from,end:selection.to,label:doc.textBetween(selection.from,selection.to," "),href:""};
    }
    applyLink({start,end},label,href){
      this.command((state,dispatch)=>{
        const type=schema.marks.link, mark=type.create({href});
        const tr=state.tr;
        if(start<end&&label===state.doc.textBetween(start,end," ")){
          tr.removeMark(start,end,type).addMark(start,end,mark);
        }else{
          const marks=state.doc.resolve(start).marks().filter(item=>item.type!==type);
          tr.replaceWith(start,end,schema.text(label,[...marks,mark]));
        }
        dispatch(tr.scrollIntoView());
        return true;
      });
    }
    startLinkGesture(event){
      clearTimeout(this.hold);
      const anchor=event.target.closest("a");
      this.press=null;
      if(!anchor||event.button!==0||event.shiftKey)return;
      this.press={x:event.clientX,y:event.clientY,moved:false,held:false};
      if(this.onLinkEdit)this.hold=setTimeout(()=>{
        if(!this.press||this.press.moved||!anchor.isConnected)return;
        this.press.held=true;
        this.onLinkEdit(this.linkAt(anchor));
      },550);
    }
    linkRelease(event){
      if(!this.press?.held)return false;
      event.preventDefault();
      return true;
    }
    openLink(event){
      const anchor=event.target.closest("a");
      if(!anchor)return false;
      event.preventDefault();
      if(event.detail!==0&&(event.shiftKey||event.detail>1||this.press?.moved||this.press?.held||
        !this.press&&!this.doc.getSelection()?.isCollapsed))return true;
      const href=markdown.linkValue(anchor.getAttribute("href"));
      if(href)this.doc.defaultView.open(href,"_blank","noopener,noreferrer");
      return true;
    }
  }

  NoteRichText.schema=schema;
  root.Pin2MapNoteRichText=NoteRichText;
  if(typeof module!=="undefined"&&module.exports)module.exports=NoteRichText;
})(typeof window!=="undefined"?window:globalThis);
