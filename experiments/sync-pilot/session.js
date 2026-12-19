"use strict";

(function(root) {
  const { publishGpxBatch, restoreGpxProject, applyGpxChange } = root.Pin2MapSyncPilotGpx;
  const { changes } = root.Pin2MapProjectChangeJournal;
  const { gpxRead, safeProject } = root.Pin2MapProjectTransfer;
  const codePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  const pinId = code => "pilot-" + code;
  const demo = '<gpx version="1.1" creator="pin2map pilot"><trk><name>Teststrecke</name>' +
    '<trkseg><trkpt lat="0" lon="0"/><trkpt lat="0.001" lon="0.001"/></trkseg></trk></gpx>';

  function parseAttachment(source, filename) {
    return gpxRead(source, root.DOMParser, { filename, startPinOnly: true }).project.pins[0].gpxAttachment;
  }

  function fixture(code) {
    const { project } = gpxRead(demo, root.DOMParser, { filename: "Teststrecke.gpx", startPinOnly: true });
    const [pin] = project.pins;
    return { ...project, pins: [{ ...pin, name: "Testpin", id: pinId(code) }] };
  }

  function legacyProject(project = {}) {
    const { tags, ...legacy } = project;
    for (const collection of ["pins", "areas", "rivers"]) {
      if (!legacy[collection]) continue;
      legacy[collection] = legacy[collection].map(({ tagIds, ...record }) => record);
    }
    return legacy;
  }

  function pending(before, after, id = root.crypto.randomUUID()) {
    return { id, version: 1, operations: changes(legacyProject(before ?? {}), legacyProject(after)) };
  }

  function createState() {
    const code = root.crypto.randomUUID();
    const draft = fixture(code);
    return { code, draft, pending: pending(null, draft), checkpoint: { cursor: 0, pinVersion: 0 },
      creating: true };
  }

  function joinState(code) {
    if (typeof code !== "string" || !codePattern.test(code)) throw Error("Der Projektcode ist ungültig.");
    return { code, checkpoint: { cursor: 0, pinVersion: 0 } };
  }

  const backupFormat = "pin2map-device-sync-pilot";
  const backupLimit = 1024 * 1024;

  function backupProject(project, code) {
    if (project?.layers?.length !== 1 || project.layers[0]?.id !== "private" ||
        !Array.isArray(project.pins) || project.pins.length > 1 ||
        project.pins.some(pin => pin?.id !== pinId(code))) {
      throw Error("Die Sicherung enthält kein unterstütztes Testprojekt.");
    }
    const clean = safeProject({ layers: project.layers, pins: project.pins });
    for (const layer of clean.layers) {
      if (layer.name !== "Privat" || Object.keys(layer).some(key => !["id", "name", "color", "visible"].includes(key))) {
        throw Error("Die Projektebene in der Sicherung ist ungültig.");
      }
    }
    for (const pin of clean.pins) {
      if (typeof pin.name !== "string" || (pin.updatedAt !== undefined && typeof pin.updatedAt !== "string") ||
          Object.keys(pin).some(key => !["id", "name", "lat", "lng", "layerId", "updatedAt", "gpxAttachment"].includes(key))) {
        throw Error("Der Testpin in der Sicherung ist ungültig.");
      }
      if (pin.gpxAttachment) {
        const { filename, name, summary, chains, sourceGpx } = pin.gpxAttachment;
        if (typeof filename !== "string" || typeof name !== "string" || typeof summary !== "string" ||
            typeof sourceGpx !== "string" ||
            Object.keys(pin.gpxAttachment).some(key => !["filename", "name", "summary", "chains", "sourceGpx"].includes(key)) ||
            JSON.stringify(parseAttachment(sourceGpx, filename).chains) !== JSON.stringify(chains)) {
          throw Error("Der GPX-Anhang in der Sicherung ist ungültig.");
        }
      }
    }
    return clean;
  }

  function backupCheckpoint(checkpoint) {
    const { cursor, pinVersion } = checkpoint ?? {};
    if (!Number.isSafeInteger(cursor) || cursor < 0 || pinVersion !== cursor) {
      throw Error("Der Synchronisierungsstand in der Sicherung ist ungültig.");
    }
    return { cursor, pinVersion };
  }

  function backupState(state, pendingId) {
    const { code, project, checkpoint, draft, creating, conflict, recoveryDraft } = state ?? {};
    joinState(code);
    const normalized = { code, checkpoint: backupCheckpoint(checkpoint) };
    if (normalized.checkpoint.cursor === 0) {
      if (creating !== true || project || !draft) throw Error("Der Startstand in der Sicherung ist ungültig.");
      normalized.creating = true;
    } else {
      normalized.project = backupProject(project, code);
    }
    if (draft || pendingId) {
      if (!draft || typeof pendingId !== "string" || !codePattern.test(pendingId)) throw Error("Der wartende Batch in der Sicherung ist ungültig.");
      normalized.draft = backupProject(draft, code);
      normalized.pending = pending(normalized.project, normalized.draft, pendingId);
      if (!normalized.pending.operations.length) throw Error("Der wartende Batch ist leer.");
    }
    if (conflict) {
      const remote = backupCheckpoint(conflict.checkpoint);
      if (!normalized.pending || remote.cursor <= normalized.checkpoint.cursor) {
        throw Error("Der Konfliktstand in der Sicherung ist ungültig.");
      }
      normalized.conflict = { project: backupProject(conflict.project, code), checkpoint: remote, accepted: false };
    }
    if (recoveryDraft) {
      if (normalized.project?.pins.length !== 0) throw Error("Der lokale Sicherungsentwurf ist ungültig.");
      normalized.recoveryDraft = backupProject({ layers: normalized.project.layers, pins: [recoveryDraft] }, code).pins[0];
    }
    return normalized;
  }

  function encodeBackup(state) {
    const normalized = backupState(state, state.pending?.id);
    if (state.pending && JSON.stringify(state.pending.operations) !== JSON.stringify(normalized.pending.operations)) {
      throw Error("Der wartende Batch kann nicht vollständig gesichert werden.");
    }
    const { pending: batch, ...snapshot } = normalized;
    const text = JSON.stringify({ format: backupFormat, version: 1, snapshot, pendingId: batch?.id });
    if (new TextEncoder().encode(text).length > backupLimit) throw Error("Die Sicherungsdatei ist zu groß.");
    return text;
  }

  function decodeBackup(text) {
    if (text.length > backupLimit) throw Error("Die Sicherungsdatei ist zu groß.");
    let file;
    try { file = JSON.parse(text); }
    catch { throw Error("Diese Datei ist keine Sicherung des Sync-Piloten."); }
    if (file?.format !== backupFormat || file.version !== 1 || !file.snapshot) {
      throw Error("Diese Datei ist keine Sicherung des Sync-Piloten.");
    }
    return backupState(file.snapshot, file.pendingId);
  }

  function edit(state, project) {
    if (!state?.project || state.pending) throw Error("Zuerst die wartende Änderung klären.");
    const entry = pending(state.project, project);
    return entry.operations.length ? { ...state, draft: project, pending: entry } : state;
  }

  function move(state, direction) {
    const project = structuredClone(state.project);
    const [pin] = project.pins;
    const offsets = { north: [0.001, 0], east: [0, 0.001] };
    const [lat, lng] = offsets[direction];
    root.Pin2MapPinOperations.movePin(project, pin.id,
      { lat: pin.lat + lat, lng: pin.lng + lng }, { validatePosition: root.Pin2MapProjectModel.position });
    return edit(state, project);
  }

  async function pull(state, remote, token) {
    const { code } = state;
    let { project, checkpoint } = state;
    let accepted = false;
    const batches = await remote.read(token, code, checkpoint.cursor);
    for (const batch of batches) {
      const transfer = { batch, readGpx: hash => remote.readGpx(token, code, hash), parseAttachment };
      if (!project) {
        const pin = batch.operations.find(op => op.collection === "pins");
        if (pin?.id !== pinId(code)) throw Error("Der Code gehört zu keinem Pilotprojekt.");
        project = await restoreGpxProject(transfer);
        checkpoint = { cursor: 1, pinVersion: 1 };
      } else {
        ({ project, checkpoint } = await applyGpxChange({ project, checkpoint, ...transfer }));
      }
      if (batch.batch_id === state.pending?.id) accepted = true;
    }
    return { project: project && safeProject(project), checkpoint, accepted };
  }

  function confirmed(state, { project, checkpoint }) {
    return { code: state.code, project, checkpoint,
      ...(state.recoveryDraft ? { recoveryDraft: state.recoveryDraft } : {}) };
  }

  async function sync(state, remote, token) {
    if (!state.pending) {
      if (state.conflict) return state;
      const server = await pull(state, remote, token);
      if (!server.project) throw Error("Das Pilotprojekt ist nicht verfügbar.");
      return server.checkpoint.cursor === state.checkpoint.cursor ? state : confirmed(state, server);
    }
    if (state.conflict) return state;
    if (state.creating) {
      try { await remote.createProject(token, state.code); }
      catch (error) { if (error.status !== 409) throw error; }
    }

    // Check an earlier receipt before transmitting from the stored base version.
    const before = await pull(state, remote, token);
    if (before.accepted) return confirmed(state, before);
    if (before.checkpoint.cursor !== state.checkpoint.cursor) return { ...state, conflict: before };

    try {
      await publishGpxBatch({
        entry: state.pending, expectedVersion: state.checkpoint.pinVersion, parseAttachment,
        storeGpx: (hash, bytes) => remote.storeGpx(token, state.code, hash, bytes),
        submit: batch => remote.submit(token, state.code, batch.id, batch.operations)
      });
    } catch (error) {
      if (error.status !== 409) throw error;
      const server = await pull(state, remote, token);
      if (server.accepted) return confirmed(state, server);
      if (server.checkpoint.cursor > state.checkpoint.cursor) return { ...state, conflict: server };
      throw error;
    }
    const server = await pull(state, remote, token);
    if (!server.accepted) throw Error("Die Sendebestätigung ist noch nicht abrufbar.");
    return confirmed(state, server);
  }

  async function resolve(state, choice, remote, token) {
    if (!state.conflict || !["remote", "local"].includes(choice)) throw Error("Keine Konfliktentscheidung.");
    const server = await pull(state, remote, token);
    if (server.accepted) return confirmed(state, server);
    if (server.checkpoint.cursor !== state.conflict.checkpoint.cursor) return { ...state, conflict: server };
    const next = confirmed(state, server);
    if (server.project.pins.length === 0) {
      if (choice === "local") throw Error("Der gelöschte Testpin kann nicht erneut gesendet werden.");
      const [draft] = state.draft.pins;
      return draft ? { ...next, recoveryDraft: draft } : next;
    }
    return choice === "local" ? edit(next, state.draft) : next;
  }

  root.Pin2MapDevicePilot = Object.freeze({ createState, joinState, parseAttachment, backupLimit, encodeBackup, decodeBackup, edit, move, sync, resolve });
})(window);
