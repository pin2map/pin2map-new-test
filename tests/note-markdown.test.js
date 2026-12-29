"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const markdown=require("../domain/note-markdown.js");
const NoteRichText=require("../ui/note-rich-text.js");
const {EditorState,TextSelection}=require("../assets/note-editor/editing.js");
const schema=NoteRichText.schema;

test("opening through the real document model preserves original Markdown, Unicode, gaps and legacy URLs",()=>{
 const fixtures=[
  "\r\n  Alter Text mit ☕\r\n\r\n\r\nC:\\Karte\r\n",
  "##  Titel ##\n\n__wichtig__ und *kursiv*\n\n- eins\n- zwei\n\n3. eins\n4. zwei\n\n---\n\n[Frei](<obsidian://open?vault=Notizen>) und `x`\n",
  "---\nkey: value\n---\n# Fremder Titel\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- [ ] Task\n\n- Eltern\n  - Kind\n\n> Zitat\n\n```js\nalert(1)\n```\n\n<script>alert(2)</script>\n\n![[Bild]]\n",
  "Die Zeichen \\* und [Klammern] sowie 2 * 3\n\n<iframe src=\"https://example.org\"></iframe>\n",
  "  \r\n\r\n",
  ""
 ];
 for(const note of fixtures){
  const noteLinks=/Alter/.test(note)?[{start:4,end:9,href:"https://example.org/"}]:[];
  const doc=schema.nodeFromJSON(markdown.parse(note,noteLinks));
  assert.deepEqual(markdown.serialize(doc.toJSON()),{note,noteLinks});
 }
});
test("a changed line preserves verbatim source and explicit link metadata in other sections",()=>{
 const note="Abschnitt\n\n__Viel__ &amp; [Karte](<https://example.org/>)\r\n\r\n- [ ] Aufgabe\r\n\r\n![](https://invalid.example)\n\nAltlink";
 const noteLinks=[{start:note.length-7,end:note.length,href:"mailto:mail@example.org"}];
 const state=EditorState.create({schema,doc:schema.nodeFromJSON(markdown.parse(note,noteLinks))});
 const tr=state.tr.insertText("Neu ",1,1);
 assert.deepEqual(markdown.serialize(tr.doc.toJSON()),{note:"Neu "+note,noteLinks:noteLinks.map(range=>({
  ...range,start:range.start+4,end:range.end+4
 }))});
});
test("date and time insert at the actual caret or replace the chosen range",()=>{
 const state=EditorState.create({schema,doc:schema.nodeFromJSON(markdown.parse("Zeile eins\nZeile zwei"))});
 const tr=state.tr.setSelection(TextSelection.create(state.doc,7,11)).insertText("12.11.2026");
 assert.equal(markdown.serialize(tr.doc.toJSON()).note,"Zeile 12.11.2026\nZeile zwei");
 assert.equal(tr.selection.from,17);
});
test("Markdown link targets and original active HTML are separated from the renderable model",()=>{
 const hostile="[Test](javascript:alert%281%29) und ![Bild](https://example.org/img)\n\n<script>console.log(1)</script>";
 const doc=markdown.parse(hostile);
 assert.equal(doc.content[0].content.filter(i=>i.type==="literal_inline").length,2);
 assert.equal(doc.content[1].type,"literal_block");
 assert.equal(markdown.serialize(doc).note,hostile);
 for(const value of ["javascript:alert(1)","java\tscript:alert(1)","data:text/html,test","view-source:https://example.org/","file:///foo"])
  assert.equal(markdown.linkValue(value),null,value);
 assert.equal(markdown.linkValue("obsidian://open?vault=Notizen"),"obsidian://open?vault=Notizen");
 assert.equal(markdown.visibleText("Hier steht **ein fett** geschriebenes `Wort`."),"Hier steht ein fett geschriebenes Wort.");
});
