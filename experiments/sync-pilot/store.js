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

  function change(expected, update) {
    return access("readwrite", (current, records) => {
      if (current?.revision !== expected?.revision) throw Error("Der Teststand wurde in einem anderen Tab geändert.");
      const next = { ...update(current), revision: (current?.revision ?? 0) + 1 };
      records.put(next, "project");
      return next;
    });
  }

  function save(expected, state) {
    return change(expected, current => ({ ...current, state }));
  }

  function switchProject(expected, target) {
    return change(expected, current => {
      if (!current?.state) throw Error("Es ist kein aktives Testprojekt vorhanden.");
      const archived = { ...current.archived };
      const restore = typeof target === "string";
      if (restore && !Object.hasOwn(archived, target)) throw Error("Die Sicherung fehlt.");
      if (!restore && Object.hasOwn(archived, target.code)) {
        throw Error("Dieser Teststand ist bereits lokal gesichert. Öffne die Sicherung.");
      }
      const state = restore ? archived[target] : target;
      if (!state || state.code === current.state.code) throw Error("Wähle ein anderes Testprojekt.");
      archived[current.state.code] = current.state;
      delete archived[state.code];
      return { state, archived };
    });
  }

  root.Pin2MapDevicePilotStore = Object.freeze({ load, save, switchProject });
})(window);
