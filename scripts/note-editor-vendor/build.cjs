"use strict";
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const output = process.argv[2] || path.resolve(__dirname,"../../assets/note-editor");
fs.mkdirSync(output,{recursive:true});
const libraries = [
  { entry: "syntax", name: "Pin2MapMarkdownSyntax" },
  { entry: "editing", name: "Pin2MapEditing" }
];
const dependencies = new Set();
for (const {entry,name} of libraries) {
  const {metafile} = esbuild.buildSync({
    absWorkingDir:__dirname,
    entryPoints:[entry+".js"],outfile:path.join(output,entry+".js"),
    bundle:true,minify:true,format:"iife",globalName:name,
    target:["safari16","chrome110"],legalComments:"inline",metafile:true,
    banner:{js:"/* Rebuild with npm ci && npm run build in scripts/note-editor-vendor. Licenses: ./LICENSES.txt */"},
    footer:{js:`globalThis.${name} = ${name}; if (typeof module === "object") module.exports = ${name};`}
  });
  for (const input of Object.keys(metafile.inputs)) {
    if(/node_modules\/[^/]+\/node_modules\/prosemirror-/.test(input))
      throw new Error("ProseMirror editor modules must share a single installation: "+input);
    const match=input.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//);
    if(match)dependencies.add(match[1]);
  }
}
const licenses=[...dependencies].sort().map(name=>{
  const folder=path.join(__dirname,"node_modules",name);
  const {version}=JSON.parse(fs.readFileSync(path.join(folder,"package.json"),"utf8"));
  const file=fs.readdirSync(folder).find(name=>/^licen[sc]e(\.|$)/i.test(name));
  if(!file)throw new Error("Missing license for "+name);
  return name+" "+version+"\n\n"+fs.readFileSync(path.join(folder,file),"utf8").trim();
});
fs.writeFileSync(path.join(output,"LICENSES.txt"),licenses.join("\n\n---\n\n")+"\n");
