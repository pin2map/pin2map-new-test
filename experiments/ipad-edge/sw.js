"use strict";

const shell = "pin2map-ipad-edge-v1";
const assets = ["./", "./screen.css", "./screen.js", "./manifest.webmanifest"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(shell).then(cache => cache.addAll(assets)));
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(shell);
    return cache.match(request, {ignoreSearch: true});
  }));
});
