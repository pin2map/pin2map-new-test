"use strict";

(function(root) {
  const url = new URL(root.location.href);
  const Store = root.Pin2MapIndexedDBProjectStore;
  if (!url.searchParams.has("sync-test") || Store?.cacheScope !== "pin2map-preview") return;

  const get = id => document.getElementById(id);
  const dialog = get("syncReceiveDialog");
  const form = get("syncReceiveForm");
  const fields = form.querySelector("fieldset");
  const status = get("syncReceiveStatus");
  const confirm = get("syncReceiveConfirm");
  const cancel = get("syncReceiveCancel");
  const restore = get("syncReceiveRestore");
  const codePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  let store;
  let prepared;
  let busy = false;

  function setBusy(value) {
    busy = value;
    fields.disabled = value;
    confirm.disabled = value;
    cancel.disabled = value;
    restore.disabled = value;
  }

  async function run(action) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      status.textContent = error?.code === "PROJECT_REVISION_CONFLICT"
        ? "Der lokale Projektstand hat sich geändert. Die Übernahme wurde abgebrochen."
        : "Abruf oder Übernahme fehlgeschlagen. Prüfe Testkonto, Projektcode und Verbindung.";
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy) return;
    void run(async () => {
      prepared = undefined;
      confirm.hidden = true;
      const { projectCode, email, password, key, allowReplacement } = form.elements;
      const replaceLocal = allowReplacement.checked;
      const projectId = projectCode.value.trim().toLowerCase();
      const emailAddress = email.value.trim();
      const secret = password.value;
      const publishableKey = key.value.trim();
      password.value = "";
      key.value = "";
      if (!codePattern.test(projectId)) {
        status.textContent = "Der Projektcode ist ungültig.";
        return;
      }

      status.textContent = "Serverstand wird geprüft …";
      store ??= await Store.open();
      try {
        await store.loadSyncReceiveBase(projectId, { allowReplacement: replaceLocal });
      } catch {
        status.textContent = "Dieses Browserprofil hat bereits einen lokalen oder anders gebundenen Projektstand.";
        return;
      }

      const remote = root.Pin2MapSupabasePilot.createSupabasePilot({
        url: "https://btdpjpxdgpfzrovdwyot.supabase.co/",
        publishableKey,
        fetch: root.fetch.bind(root)
      });
      const { token } = await remote.signIn(emailAddress, secret);
      prepared = await root.Pin2MapProjectSyncReplay.prepareReceive({
        store,
        projectId,
        allowReplacement: replaceLocal,
        read: (id, cursor) => remote.read(token, id, cursor),
        readGpx: digest => remote.readGpx(token, projectId, digest),
        parseAttachment: (source, filename) => root.Pin2MapProjectTransfer
          .gpxRead(source, root.DOMParser, { filename, startPinOnly: true }).project.pins[0].gpxAttachment
      });
      if (!prepared) {
        status.textContent = "Kein abrufbarer neuer Serverstand gefunden.";
        return;
      }
      const { counts, cursor } = prepared;
      const count = (value, singular, plural) => value + " " + (value === 1 ? singular : plural);
      status.textContent = [
        "Serverstand " + cursor,
        count(counts.layers, "Ebene", "Ebenen"),
        count(counts.pins, "Pin", "Pins"),
        count(counts.areas, "Fläche", "Flächen"),
        count(counts.rivers, "Fluss", "Flüsse")
      ].join(" · ");
      confirm.textContent = prepared.replacesLocalProject ? "Sichern und Projekt übernehmen" : "Projekt übernehmen";
      confirm.hidden = false;
    });
  });
  confirm.addEventListener("click", () => void run(async () => {
    const candidate = prepared;
    prepared = undefined;
    confirm.hidden = true;
    if (!candidate) return;
    await candidate.confirm();
    reopenMap();
  }));
  restore.addEventListener("click", () => void run(async () => {
    store ??= await Store.open();
    if (!await store.loadSyncBackup()) {
      status.textContent = "Auf diesem Gerät ist keine Projektsicherung vorhanden.";
      return;
    }
    try {
      await store.restoreSyncBackup();
    } catch (error) {
      if (error?.code !== "PROJECT_REVISION_CONFLICT") throw error;
      status.textContent = "Der aktuelle Projektstand wurde geändert. Die lokale Sicherung bleibt erhalten.";
      return;
    }
    reopenMap();
  }));

  function reopenMap() {
    url.searchParams.delete("sync-test");
    root.location.replace(url.href);
  }

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    prepared = undefined;
    form.reset();
    store?.close();
    store = undefined;
    url.searchParams.delete("sync-test");
    root.history.replaceState(root.history.state, "", url.href);
  });
  dialog.showModal();
})(window);
