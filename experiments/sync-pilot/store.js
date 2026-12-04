"use strict";

(function(root) {
  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("pin2map-device-sync-pilot-v1", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("pilot");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  async function access(mode, action) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("pilot", mode);
        const records = transaction.objectStore("pilot");
        const read = records.get("project");
        let value;
        read.onsuccess = () => {
          try { value = action(read.result, records); }
          catch (error) {
            reject(error);
            transaction.abort();
          }
        };
        transaction.oncomplete = () => resolve(value);
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? Error("Speichern fehlgeschlagen."));
      });
    } finally { db.close(); }
  }

  function load() { return access("readonly", current => current); }

  function save(expected, state) {
    return access("readwrite", (current, records) => {
      if (current?.revision !== expected?.revision) throw Error("Der Teststand wurde in einem anderen Tab geändert.");
      const next = { revision: (current?.revision ?? 0) + 1, state };
      records.put(next, "project");
      return next;
    });
  }

  root.Pin2MapDevicePilotStore = Object.freeze({ load, save });
})(window);
