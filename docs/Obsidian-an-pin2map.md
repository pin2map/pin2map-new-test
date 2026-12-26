<%*
const file = tp.config.target_file;
if (!file || file.extension !== "md") {
  throw new Error("Bitte die Obsidian-Notiz öffnen, die du importieren möchtest.");
}
const vault = app.vault.getName();
const url = "obsidian://open?vault=" + encodeURIComponent(vault)
  + "&file=" + encodeURIComponent(file.path);
const payload = app.vault.cachedRead(file).then(markdown =>
  JSON.stringify({format: "pin2map-obsidian-v1", url, markdown})
);
if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": payload.then(text => new Blob([text], {type: "text/plain"}))
    })
  ]);
} else {
  await navigator.clipboard.writeText(await payload);
}
new tp.obsidian.Notice("Notiz für pin2map kopiert.");
-%>

### Eingang im Importdialog

„Obsidian-Notiz“ steht im Importdialog zur Verfügung, sobald unter Eigenschaften → Obsidian ein Vault-Name gespeichert ist. Das optionale Ordnerfeld beeinflusst die Sichtbarkeit nicht. Beim nächsten Öffnen greift die aktuelle Einstellung. [Projektvertrag zum Import](GRUNDENTSCHEIDUNGEN.md#gpx-import-und-importdialog)
