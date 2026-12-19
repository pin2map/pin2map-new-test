"use strict";

const prefix = "pin2map-device-sync-pilot-";
const cacheName = prefix + "v8";
const shell = ["./", "./styles.css", "./icon.png", "./manifest.webmanifest", "./project-change-journal.js",
  "./project-model.js", "./project-tags.js", "./pin-operations.js", "./project-transfer.js", "./sync-pilot-gpx.js", "./supabase-pilot.js", "./session.js", "./store.js", "./ui.js"];
const assets = new Set(shell.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const scope = self.registration.scope;
  const document = request.mode === "navigate" &&
    (url.origin + url.pathname === scope || url.origin + url.pathname === scope + "index.html");
  if (document || assets.has(url.href)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(document ? scope : request) ?? fetch(request)));
  }
});
