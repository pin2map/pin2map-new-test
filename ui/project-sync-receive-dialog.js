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
  const review = get("syncReceiveReview");
  const conflictActions = get("syncPinConflictActions");
  const keepLocal = get("syncKeepLocalPin");
  const merge = get("syncMergePins");
  const takeServer = get("syncTakeServerPin");
  const showDrafts = get("syncPinDrafts");
  const draftSummary = get("syncPinDraftSummary");
  const exportDrafts = get("syncPinDraftDownload");
  let drafts = [];
  const confirm = get("syncReceiveConfirm");
  const cancel = get("syncReceiveCancel");
  const restore = get("syncReceiveRestore");
  const codePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  let store;
  let prepared;
  let resolveConflict;
  let busy = false;
  const retryOption = get("syncRetryOnReconnect");
  let reconnect = 0;
  let waiting;
  const autoNotice = get("syncAutoSendNotice");
  const autoStatus = get("syncAutoSendStatus");
  const autoReview = get("syncReviewAutoReceive");
  let auto;
  let autoCandidate = false;

  function stopAuto(message) {
    const session = auto;
    auto = undefined;
    root.clearInterval(session?.timer);
    autoReview.hidden = true;
    if (session && !session.running) session.store.close();
    autoNotice.hidden = !message;
    if (message) autoStatus.textContent = message;
  }

  const pinName = get("pinName");

  function canSendSavedChanges() {
    return document.activeElement !== pinName && !root.Pin2MapSyncTestAutoSend.hasPendingProject?.();
  }

  async function sendAutomatically() {
    const session = auto;
    if (!session || session.running || session.waiting || !session.dirty || !canSendSavedChanges()) return;
    if (!root.navigator.onLine) {
      autoStatus.textContent = "Offline. Änderungen bleiben lokal gespeichert.";
      return;
    }
    session.running = true;
    try {
      while (auto === session && session.dirty && canSendSavedChanges()) {
        session.dirty = false;
        const connection = reconnect;
        try {
          const confirmed = await session.send();
          if (auto !== session) return;
          if (confirmed) {
            session.confirmed = confirmed.cursor;
            session.dirty = true;
          }
          autoStatus.textContent = session.confirmed
            ? "Automatischer Testversand · Server bestätigt · Stand " + session.confirmed
            : session.activeMessage;
        } catch (error) {
          if (auto !== session) return;
          if (error instanceof TypeError || error.name === "TimeoutError") {
            session.dirty = true;
            session.waiting = connection === reconnect;
            autoStatus.textContent = "Lokal gespeichert · wartet auf Wiederverbindung.";
          } else {
            if (error.code === "SYNC_TEST_SIGN_IN_AGAIN" || error.status === 401) {
              stopAuto("Testsitzung beendet. Melde dich im Sync-Testdialog erneut an.");
              return;
            }
            stopAuto(error.code === "SYNC_INTERVENING_CHANGES"
              ? "Testversand pausiert. Prüfe die Änderungen im Sync-Testdialog."
              : "Testversand beendet. Änderungen bleiben lokal gespeichert.");
            return;
          }
          if (session.waiting) return;
        }
      }
    } finally {
      session.running = false;
      if (auto !== session) session.store.close();
    }
  }

  async function checkAutomatically() {
    const session = auto;
    if (!session?.check || session.running || session.candidate || session.dirty ||
        document.visibilityState !== "visible" || !root.navigator.onLine) return;
    session.running = true;
    try {
      const candidate = await session.check();
      if (auto !== session || session.dirty || !candidate) return;
      if (session.send && await root.Pin2MapSyncTestAutoSend.applyPinChanges?.(candidate)) {
        if (auto === session) autoStatus.textContent = "Serveränderungen übernommen · Stand " + candidate.cursor;
        return;
      }
      if (auto !== session || session.dirty) return;
      session.candidate = candidate;
      autoStatus.textContent = "Neuer Testprojektstand · Stand " + candidate.cursor;
      autoReview.hidden = false;
    } catch (error) {
      if (auto !== session) return;
      if (error.code === "PROJECT_REVISION_CONFLICT") {
        autoStatus.textContent = "Lokale Änderungen vorhanden. Prüfe den Projektstand im Sync-Testdialog.";
      } else if (error instanceof TypeError || error.name === "TimeoutError") {
        autoStatus.textContent = "Serverstand derzeit nicht erreichbar.";
      } else {
        stopAuto(error.code === "SYNC_TEST_SIGN_IN_AGAIN" || error.status === 401
          ? "Testsitzung beendet. Melde dich im Sync-Testdialog erneut an."
          : "Automatische Prüfung beendet. Prüfe den Projektstand im Sync-Testdialog.");
      }
    } finally {
      session.running = false;
      if (auto !== session) session.store.close();
      else if (session.dirty) void sendAutomatically();
    }
  }

  autoReview.addEventListener("click", () => {
    const session = auto;
    if (!session?.candidate || dialog.open || session.running) return;
    auto = undefined;
    root.clearInterval(session.timer);
    autoNotice.hidden = autoReview.hidden = true;
    store = session.store;
    prepared = session.candidate;
    autoCandidate = true;
    form.hidden = true;
    showPrepared();
    dialog.showModal();
  });

  root.Pin2MapSyncTestAutoSend = {
    projectSaved() {
      if (!auto?.send) return;
      auto.candidate = undefined;
      autoReview.hidden = true;
      auto.dirty = true;
      void sendAutomatically();
    }
  };
  pinName.addEventListener("blur", () => root.setTimeout(() => void sendAutomatically(), 0));
  get("syncStopAutoSend").addEventListener("click", () => stopAuto());
  root.addEventListener("pagehide", () => stopAuto());


  function setBusy(value) {
    busy = value;
    fields.disabled = value;
    confirm.disabled = value;
    cancel.disabled = value;
    restore.disabled = value;
    showDrafts.disabled = value;
    exportDrafts.disabled = value;
  }

  function areaConflictFigure(local, server) {
    const rings = geometry => {
      if (geometry?.type === "Polygon") return geometry.coordinates;
      if (geometry?.type === "MultiPolygon") return geometry.coordinates?.flat();
      return undefined;
    };
    const localRings = rings(local.geometry);
    const serverRings = rings(server.geometry);
    if (!Array.isArray(localRings) || !Array.isArray(serverRings) ||
        !localRings.length || !serverRings.length) return null;
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const ring of [...localRings, ...serverRings]) {
      if (!Array.isArray(ring) || ring.length < 4) return null;
      for (const point of ring) {
        if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
        west = Math.min(west, point[0]);
        east = Math.max(east, point[0]);
        south = Math.min(south, point[1]);
        north = Math.max(north, point[1]);
      }
    }
    const longitudeScale = Math.cos((south + north) * Math.PI / 360);
    const width = (east - west) * longitudeScale;
    const height = north - south;
    if (width <= 0 || height <= 0) return null;
    const scale = Math.min(288 / width, 144 / height);
    const x = lng => ((320 - width * scale) / 2 + (lng - west) * longitudeScale * scale).toFixed(2);
    const y = lat => ((176 - height * scale) / 2 + (north - lat) * scale).toFixed(2);
    const svgNS = "http://www.w3.org/2000/svg";
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = "Flächenumrisse · " + (local.name || server.name || "Fläche");
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 320 176");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Lokaler Umriss gestrichelt, Serverumriss durchgezogen");
    for (const [outline, kind] of [[serverRings, "server"], [localRings, "local"]]) {
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("class", "sync-area-outline-" + kind);
      path.setAttribute("d", outline.map(ring =>
        ring.map(([lng, lat], index) => (index ? "L" : "M") + x(lng) + " " + y(lat)).join(" ") + " Z"
      ).join(" "));
      svg.append(path);
    }
    const legend = document.createElement("p");
    legend.textContent = "Lokal gestrichelt · Server durchgezogen";
    figure.append(caption, svg, legend);
    return figure;
  }

  function renderReview(details) {
    const labels = {
      layers: "Ebene", pins: "Pin", areas: "Fläche", rivers: "Fluss",
      favorites: "Favorit", routingSets: "Gespeicherte Route", activeRouting: "Aktiver Routingplan"
    };
    const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 });
    const describe = change => {
      const label = labels[change.collection] ?? change.collection;
      const name = change.name || change.id;
      const position = change.collection === "pins" && Number.isFinite(change.lat) && Number.isFinite(change.lng)
        ? " · Breite " + number.format(change.lat) + "°, Länge " + number.format(change.lng) + "°" : "";
      const action = change.type === "order" ? " · Reihenfolge geändert"
        : change.type === "delete" ? " · gelöscht" : " · gespeichert";
      return label + (name && change.collection !== "activeRouting" ? " „" + name + "“" : "") +
        action + position + (change.overlaps ? " · auf beiden Seiten geändert" : "");
    };
    const rows = changes => changes.map(change => {
      const item = document.createElement("li");
      item.textContent = describe(change);
      return item;
    });
    get("syncReceiveLocalChanges").replaceChildren(...rows(details.local));
    get("syncReceiveServerChanges").replaceChildren(...rows(details.server));
    const serverAreas = new Map(details.server.filter(change => change.geometry).map(change => [change.id, change]));
    const figures = details.local.filter(change => change.geometry && serverAreas.has(change.id))
      .map(change => areaConflictFigure(change, serverAreas.get(change.id))).filter(Boolean);
    get("syncAreaConflictShapes").replaceChildren(...figures);
    const sameObject = details.local.some(change => change.overlaps);
    const summary = details.alreadySent ? "Dein Batch ist bereits in der Serverhistorie enthalten."
      : sameObject ? "Mindestens ein Eintrag wurde auf beiden Seiten geändert."
        : "Die Änderungen betreffen unterschiedliche Einträge.";
    get("syncReceiveReviewSummary").textContent =
      (details.cursor ? "Serverstand " + details.cursor + ". " : "") + summary;
    review.hidden = false;
  }

  async function run(action) {
    if (busy) return;
    setBusy(true);
    review.hidden = true;
    conflictActions.hidden = true;
    resolveConflict = undefined;
    try {
      await action();
    } catch (error) {
      const messages = {
        PROJECT_REVISION_CONFLICT: "Der lokale Projektstand hat sich geändert. Die Übernahme wurde abgebrochen.",
        SYNC_PROJECT_NOT_BOUND: "Übernimm dieses Testprojekt zuerst in die Karten-App.",
        SYNC_GPX_SOURCE_MISSING: "Der ursprüngliche GPX-Text fehlt. Die Änderungen bleiben lokal gespeichert.",
        SYNC_REVIEW_CHANGED: "Der lokale oder der Serverstand hat sich geändert. Prüfe die Fassungen erneut.",
        SYNC_INTERVENING_CHANGES: "Der Serverstand hat sich inzwischen geändert. Deine Änderungen bleiben lokal gespeichert."
      };
      status.textContent = messages[error?.code] ||
        "Aktion nicht abgeschlossen. Prüfe Testkonto, Projektcode und Verbindung.";
      if (error?.review) {
        renderReview(error.review);
        resolveConflict = error.resolve;
        conflictActions.hidden = !resolveConflict;
        merge.hidden = !error.review.canMerge;
        keepLocal.hidden = error.review.serverDeleted || error.review.canMerge;
        takeServer.hidden = error.review.canMerge;
        takeServer.textContent = error.review.serverDeleted
          ? "Löschung übernehmen und Entwurf sichern" : "Serverfassung übernehmen";
      }
    } finally {
      setBusy(false);
      retryAfterReconnect();
    }
  }

  async function deliver(send) {
    const attempt = reconnect;
    status.textContent = "Lokale Änderungen werden gesendet …";
    try {
      const confirmed = await send();
      status.textContent = "Server bestätigt · Stand " + confirmed.cursor;
    } catch (error) {
      if (!retryOption.checked || !(error instanceof TypeError || error.name === "TimeoutError")) throw error;
      waiting = { send, attempt };
      status.textContent = "Lokal gespeichert · wartet auf Wiederverbindung.";
    }
  }

  function retryAfterReconnect() {
    if (!waiting || busy || !dialog.open || !retryOption.checked || reconnect <= waiting.attempt) return;
    const { send } = waiting;
    waiting = undefined;
    void run(() => deliver(send));
  }

  root.addEventListener("online", () => {
    reconnect++;
    retryAfterReconnect();
    if (auto) {
      auto.waiting = false;
      void sendAutomatically();
      void checkAutomatically();
    }
  });
  document.addEventListener("visibilitychange", () => void checkAutomatically());
  function cancelRetry() {
    if (!waiting) return;
    waiting = undefined;
    status.textContent = "Automatische Wiederholung aus. Der Batch bleibt lokal gespeichert.";
  }

  retryOption.addEventListener("change", () => {
    if (!retryOption.checked) cancelRetry();
  });
  form.elements.projectCode.addEventListener("input", cancelRetry);

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy) return;
    const sending = event.submitter?.id === "syncSendLocal";
    const startingWatcher = event.submitter?.id === "syncStartAutoReceive";
    const startingBoth = event.submitter?.id === "syncStartAutoBoth";
    const startingAuto = startingWatcher || startingBoth || event.submitter?.id === "syncStartAutoSend";
    waiting = undefined;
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

      status.textContent = sending ? "Lokale Änderungen werden geprüft …" : "Serverstand wird geprüft …";
      store ??= await Store.open();
      const sync = root.Pin2MapProjectSyncReplay;
      let pending;
      if (sending) {
        pending = await sync.prepareSend({ store, projectId });
        if (!pending) {
          status.textContent = "Keine lokalen Änderungen zum Senden.";
          return;
        }
      } else if (startingAuto) {
        if (!await store.hasSyncBinding(projectId)) {
          status.textContent = "Übernimm dieses Testprojekt zuerst in die Karten-App.";
          return;
        }
      } else {
        try {
          await store.loadSyncReceiveBase(projectId, { allowReplacement: replaceLocal });
        } catch {
          status.textContent = "Dieses Browserprofil hat bereits einen lokalen oder anders gebundenen Projektstand.";
          return;
        }
      }

      const remote = root.Pin2MapSupabasePilot.createSupabasePilot({
        url: "https://btdpjpxdgpfzrovdwyot.supabase.co/",
        publishableKey,
        fetch: root.fetch.bind(root)
      });
      let { token, refreshToken, userId } = await remote.signIn(emailAddress, secret);
      await store.saveSyncTestForm({ projectId, publishableKey }).catch(() => {});
      const read = (id, cursor) => remote.read(token, id, cursor);
      const readGpx = digest => remote.readGpx(token, projectId, digest);
      const parseAttachment = (source, filename) => root.Pin2MapProjectTransfer
        .gpxRead(source, root.DOMParser, { filename, startPinOnly: true }).project.pins[0].gpxAttachment;
      const receive = { store, projectId, read, readGpx, parseAttachment };
      if (sending || startingAuto) {
        const delivery = {
          ...receive,
          storeGpx: (digest, bytes) => remote.storeGpx(token, projectId, digest, bytes),
          submit: (id, batchId, operations) => remote.submit(token, id, batchId, operations)
        };
        if (sending) await deliver(() => sync.sendPending({ ...delivery, batchId: pending.id }));
        else {
          const session = { store };
          const withSession = async action => {
            try {
              return await action();
            } catch (error) {
              if (error.status !== 401 || !refreshToken || auto !== session) throw error;
              const renewed = await remote.refreshSession(refreshToken).catch(refreshError => {
                if ([400, 401, 403].includes(refreshError.status)) {
                  refreshError.code = "SYNC_TEST_SIGN_IN_AGAIN";
                }
                throw refreshError;
              });
              if (renewed.userId !== userId || !renewed.refreshToken) {
                throw Object.assign(new Error("Test session could not be renewed"), { code: "SYNC_TEST_SIGN_IN_AGAIN" });
              }
              if (auto !== session) return;
              ({ token, refreshToken } = renewed);
              return action();
            }
          };
          auto = session;
          if (startingWatcher || startingBoth) {
            session.check = () => withSession(() => sync.prepareReceive(receive));
            session.timer = root.setInterval(() => void checkAutomatically(), 8000);
          }
          if (!startingWatcher) {
            session.send = () => withSession(() => sync.sendPending(delivery));
            session.dirty = true;
          }
          session.activeMessage = startingBoth ? "Automatische Testsynchronisierung aktiv"
            : startingWatcher ? "Automatische Serverprüfung aktiv" : "Automatischer Testversand aktiv";
          autoStatus.textContent = session.activeMessage;
          autoNotice.hidden = false;
          dialog.close();
          if (startingWatcher) void checkAutomatically();
          else void sendAutomatically();
        }
        return;
      }
      prepared = await sync.prepareReceive({
        store,
        projectId,
        allowReplacement: replaceLocal,
        read,
        readGpx,
        parseAttachment
      });
      if (!prepared) {
        status.textContent = "Kein abrufbarer neuer Serverstand gefunden.";
        return;
      }
      showPrepared();
    });
  });
  function showPrepared() {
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
  }
  confirm.addEventListener("click", () => void run(async () => {
    const candidate = prepared;
    prepared = undefined;
    confirm.hidden = true;
    if (!candidate) return;
    if (autoCandidate && root.Pin2MapSyncTestAutoSend.hasPendingProject?.() !== false) {
      status.textContent = "Lokale Änderungen vorhanden. Prüfe den Projektstand im Sync-Testdialog erneut.";
      return;
    }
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

  for (const [button, choice] of [["syncMergePins", "merge"], ["syncKeepLocalPin", "local"], ["syncTakeServerPin", "server"]]) {
    get(button).addEventListener("click", () => {
      const resolve = resolveConflict;
      if (!resolve) return;
      void run(async () => {
        await resolve(choice);
        reopenMap();
      });
    });
  }

  showDrafts.addEventListener("click", () => void run(async () => {
    store ??= await Store.open();
    drafts = await store.loadSyncPinDrafts();
    draftSummary.textContent = drafts.length
      ? "Lokal gesicherte Entwürfe · " + drafts.map(({ pin, area }) => {
        const object = pin ?? area;
        return object.name || object.id;
      }).join(" · ")
      : "Keine lokalen Konfliktentwürfe vorhanden.";
    draftSummary.hidden = false;
    exportDrafts.hidden = !drafts.length;
  }));

  exportDrafts.addEventListener("click", () => {
    const data = JSON.stringify({ format: "pin2map-sync-conflict-drafts", version: 1, drafts }, null, 2);
    const objectUrl = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = "pin2map-konfliktentwuerfe.json";
    document.body.append(link);
    link.click();
    link.remove();
    root.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  });

  function reopenMap() {
    url.searchParams.delete("sync-test");
    root.location.replace(url.href);
  }

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    waiting = undefined;
    prepared = undefined;
    resolveConflict = undefined;
    drafts = [];
    form.reset();
    form.hidden = false;
    autoCandidate = false;
    if (store !== auto?.store) store?.close();
    store = undefined;
    url.searchParams.delete("sync-test");
    root.history.replaceState(root.history.state, "", url.href);
  });
  async function fillTestForm() {
    const settingsStore = await Store.open();
    try {
      const { projectId, publishableKey } = await settingsStore.loadSyncTestForm();
      if (!dialog.open || busy) return;
      const { projectCode, key } = form.elements;
      if (!projectCode.value && codePattern.test(projectId)) projectCode.value = projectId;
      if (!key.value && /^sb_publishable_[\w-]+$/.test(publishableKey)) key.value = publishableKey;
    } finally {
      settingsStore.close();
    }
  }

  dialog.showModal();
  void fillTestForm().catch(() => {});
})(window);
