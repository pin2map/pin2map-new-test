"use strict";

(function(root) {
  const commonJS = typeof module !== "undefined" && module.exports;
  const { collections, legacyChanges, equal } = commonJS ? require("../domain/project-change-journal.js") : root.Pin2MapProjectChangeJournal;
  const { safeProject } = commonJS ? require("./project-note-transfer.js") : root.Pin2MapProjectNoteTransfer || root.Pin2MapProjectTransfer;
  const { prepareAttachment, restorePin } = commonJS ? require("./sync-pilot-gpx.js") : root.Pin2MapSyncPilotGpx;
  const images = commonJS ? require("../domain/note-image-slots.js") : root.Pin2MapNoteImageSlots;
  const ordered = new Set(["layers", "favorites"]);
  const operationKey = ({ collection, type, id }) => JSON.stringify([collection, type === "order" ? null : id]);
  const validId = id => typeof id === "string" && id.length > 0 && id.length <= 256;

  function applyOrder(records, ids) {
    if (!Array.isArray(ids) || ids.length !== records.size ||
        new Set(ids).size !== ids.length || ids.some(id => !records.has(id))) {
      throw Error("Server order does not match the project records");
    }
    return ids.map(id => records.get(id));
  }

  function validateActiveRoute(project) {
    if (project.activeRouting === null) return;
    const plan = project.activeRouting?.plan;
    if (!plan || !Array.isArray(plan.waypointIds)) throw Error("Invalid active routing plan");
    const pins = new Set(project.pins.map(pin => pin.id));
    const endpoints = [plan.startId, plan.targetId].filter(id => id !== "" && id != null);
    if ([...endpoints, ...plan.waypointIds].some(id => !pins.has(id))) {
      throw Error("Active routing plan refers to a missing pin");
    }
  }

  async function replay({ project, checkpoint = { cursor: 0, versions: {} }, batches, readGpx, parseAttachment }) {
    if (!Number.isSafeInteger(checkpoint.cursor) || checkpoint.cursor < 0 ||
        Boolean(project) !== (checkpoint.cursor > 0) || !Array.isArray(batches)) {
      throw Error("Invalid project sync checkpoint");
    }
    let cursor = checkpoint.cursor;
    const versions = { ...checkpoint.versions };
    let next = { ...project, activeRouting: project?.activeRouting ?? null };
    for (const batch of batches) {
      if (batch?.cursor !== cursor + 1 || !Array.isArray(batch.operations) || !batch.operations.length) {
        throw Error("Server batch does not follow the saved cursor");
      }
      const records = new Map(collections.map(collection => [
        collection, new Map((next[collection] ?? []).map(item => [item.id, item]))
      ]));
      const orders = new Map();

      for (const op of batch.operations) {
        const { collection, type, id, expectedVersion, value } = op ?? {};
        const isOrder = type === "order";
        const isRoute = collection === "activeRouting";
        if (isOrder ? !ordered.has(collection) :
          ((!records.has(collection) && !isRoute) || !["upsert", "delete"].includes(type) ||
           !validId(id) || (isRoute && id !== "active"))) {
          throw Error("Invalid server operation");
        }
        const key = operationKey(op);
        const version = versions[key] ?? 0;
        if (expectedVersion !== version || !Number.isSafeInteger(version + 1) || version < 0) {
          throw Error("Server operation does not follow the saved object version");
        }
        versions[key] = version + 1;

        if (isOrder) {
          orders.set(collection, op.ids);
        } else if (type === "delete") {
          if (isRoute) next.activeRouting = null;
          else records.get(collection).delete(id);
        } else {
          if (!value || typeof value !== "object" || Array.isArray(value) || (!isRoute && value.id !== id)) {
            throw Error("Invalid server record");
          }
          if (isRoute) next.activeRouting = value;
          else {
            const item = collection === "pins" ? await restorePin(op, { readGpx, parseAttachment }) : value;
            records.get(collection).set(id, item);
          }
        }
      }

      for (const [collection, items] of records) {
        if (collection === "tags" && !items.size && next.tags === undefined) continue;
        next[collection] = orders.has(collection) ? applyOrder(items, orders.get(collection)) : [...items.values()];
      }
      validateActiveRoute(next);
      next = safeProject(next);
      cursor = batch.cursor;
    }
    return { project: cursor ? next : undefined, checkpoint: { cursor, versions } };
  }

  function restoreLocalTags(project, local) {
    if (!local?.tags) return project;
    const merged = { ...project, tags: local.tags };
    for (const collection of ["pins", "areas", "rivers"]) {
      const byId = new Map((local[collection] ?? []).map(item => [item.id, item.tagIds]));
      merged[collection] = project[collection].map(item => {
        const tagIds = byId.get(item.id);
        return tagIds ? { ...item, tagIds } : item;
      });
    }
    return safeProject(merged);
  }

  async function prepareSend({ store, projectId, createId = () => root.crypto.randomUUID() }) {
    return store.stageSyncSend(projectId, (before, project, checkpoint) => {
      const operations = legacyChanges(before, project).map(operation => {
        if (operation.type === "upsert" && operation.collection === "pins" &&
            operation.value.gpxAttachment &&
            (!operation.value.gpxAttachment.sourceGpx || typeof operation.value.gpxAttachment.filename !== "string")) {
          throw Object.assign(Error("GPX attachment source is missing"), { code: "SYNC_GPX_SOURCE_MISSING" });
        }
        const expectedVersion = checkpoint.versions[operationKey(operation)] ?? 0;
        return { ...operation, expectedVersion };
      });
      return operations.length ? { id: createId(), operations: JSON.parse(JSON.stringify(operations)) } : undefined;
    });
  }

  async function prepareWireOperations(operations, parseAttachment) {
    const attachments = new Map();
    const wire = [];
    for (const operation of operations) {
      if (operation.collection !== "pins" || operation.type !== "upsert") {
        wire.push(operation);
        continue;
      }
      const { gpxAttachment, ...value } = operation.value;
      if (Object.hasOwn(value, "gpxReference")) throw Error("Unexpected local GPX reference");
      if (gpxAttachment) {
        const { reference, bytes } = await prepareAttachment(gpxAttachment, parseAttachment);
        value.gpxReference = reference;
        attachments.set(reference.sha256, bytes);
      }
      wire.push({ ...operation, value });
    }
    return { operations: wire, attachments };
  }

  function interveningChanges(pending, batches, resolve) {
    const remote = new Map();
    for (const batch of batches) {
      if (batch.batch_id === pending.id) continue;
      for (const operation of batch.operations) remote.set(operationKey(operation), operation);
    }
    const localKeys = new Set(pending.operations.map(operationKey));
    const describe = (operation, overlaps) => ({
      collection: operation.collection,
      type: operation.type,
      id: operation.id,
      name: operation.value?.name,
      lat: operation.value?.lat,
      lng: operation.value?.lng,
      geometry: overlaps && operation.collection === "areas" ? operation.value?.geometry : undefined,
      overlaps
    });
    const alreadySent = batches.some(batch => batch.batch_id === pending.id);
    const [entry] = pending.operations;
    const competing = remote.get(operationKey(entry));
    const serverDeleted = competing?.type === "delete";
    const canResolve = !alreadySent && pending.operations.length === 1 && entry.type === "upsert" &&
      (entry.collection === "pins" || entry.collection === "areas") &&
      (competing?.type === "upsert" || serverDeleted);
    const isPinUpsert = op => op.collection === "pins" && op.type === "upsert";
    const canMerge = !alreadySent && pending.operations.every(op => isPinUpsert(op) && !remote.has(operationKey(op))) &&
      batches.every(batch => batch.operations.every(isPinUpsert));
    return Object.assign(Error("Server has intervening changes; the local batch is retained"), {
      code: "SYNC_INTERVENING_CHANGES",
      resolve: canMerge ? () => resolve("merge", entry, batches, false)
        : canResolve ? choice => resolve(choice, entry, batches, serverDeleted) : undefined,
      review: {
        cursor: batches.at(-1)?.cursor,
        alreadySent,
        canMerge,
        serverDeleted: canResolve && serverDeleted,
        local: pending.operations.map(op => describe(op, remote.has(operationKey(op)))),
        server: [...remote].map(([key, op]) => describe(op, localKeys.has(key)))
      }
    });
  }

  async function sendPending({ store, projectId, submit, read, storeGpx, readGpx, parseAttachment, batchId }) {
    const id = batchId ?? (await prepareSend({ store, projectId }))?.id;
    if (!id) return undefined;
    const base = await store.loadSyncSendBase(projectId, id);
    const pending = base.pending;
    const after = base.checkpoint.cursor;
    const resolve = async (choice, entry, reviewed, serverDeleted) => {
      if (choice !== "merge" && choice !== "server" && (choice !== "local" || serverDeleted)) throw Error("Invalid conflict choice");
      const latest = await read(projectId, after);
      const changed = () => Object.assign(Error("Sync conflict changed"), { code: "SYNC_REVIEW_CHANGED" });
      if (!equal(latest, reviewed)) throw changed();
      const confirmed = await replay({
        project: base.baseProject, checkpoint: base.checkpoint, batches: latest, readGpx, parseAttachment
      });
      const { project: server, checkpoint } = confirmed;
      const reviewedOperations = pending.operations.map(({ expectedVersion, ...operation }) => operation);
      await store.resolveSyncPinConflict(projectId, pending.id, checkpoint, base.localRevision, current => {
        const localChanges = JSON.parse(JSON.stringify(legacyChanges(base.baseProject, current)));
        if (!equal(localChanges, reviewedOperations)) throw changed();
        const project = { ...current, activeRouting: server.activeRouting };
        for (const collection of collections) project[collection] = server[collection];
        if (choice === "local" || choice === "merge") {
          const collection = entry.collection;
          const items = new Map(server[collection].map(item => [item.id, item]));
          for (const { id, value } of reviewedOperations) items.set(id, value);
          project[collection] = [...items.values()];
        }
        // Respect the existing reviewed conflict choice for competing text.
        // If only one side touched non-image fields it is the sole text author.
        if (!serverDeleted && choice !== "merge") {
          const { collection, id, value: local } = entry;
          const remote = server[collection].find(item => item.id === id);
          const original = base.baseProject[collection].find(item => item.id === id);
          if (remote && (local.noteImages || remote.noteImages)) {
            const nonImageFields = ({ tagIds, noteImages, ...fields }) => fields;
            const unchanged = item => original && equal(nonImageFields(item), nonImageFields(original));
            const chosen = unchanged(local) ? remote : unchanged(remote) ? local : choice === "local" ? local : remote;
            const combined = { ...chosen, noteImages: images.merge(local, remote) };
            project[collection] = project[collection].map(item => item.id === id ? combined : item);
          }
        }
        validateActiveRoute(project);
        const checked = restoreLocalTags(safeProject(project), current);
        return {
          project: checked,
          baseProject: legacyChanges(server, checked).length ? server : undefined,
          draft: serverDeleted ? {
            [entry.collection === "areas" ? "area" : "pin"]: current[entry.collection].find(item => item.id === entry.id)
          } : undefined
        };
      });
    };
    let batches = await read(projectId, after);
    let [accepted] = batches;
    if (accepted && accepted.batch_id !== pending.id) throw interveningChanges(pending, batches, resolve);
    const { operations, attachments } = await prepareWireOperations(pending.operations, parseAttachment);
    if (!accepted) {
      for (const [digest, bytes] of attachments) await storeGpx(digest, bytes);
      let cursor;
      try {
        cursor = Number(await submit(projectId, pending.id, operations));
      } catch (error) {
        if (error.status !== 409) throw error;
        batches = await read(projectId, after);
        if (!batches.length) throw error;
        throw interveningChanges(pending, batches, resolve);
      }
      batches = await read(projectId, after);
      [accepted] = batches;
      if (cursor !== after + 1) throw interveningChanges(pending, batches, resolve);
    }
    if (accepted?.cursor !== after + 1 || accepted.batch_id !== pending.id ||
        !equal(accepted.operations, operations)) {
      throw Error("Pending batch was not confirmed in the server history");
    }
    const confirmed = await replay({
      project: base.baseProject, checkpoint: base.checkpoint, batches: [accepted], readGpx, parseAttachment
    });
    await store.acknowledgeSyncSend(projectId, pending.id, confirmed,
      (before, project) => legacyChanges(before, project).length > 0);
    return confirmed.checkpoint;
  }

  function automaticPinChanges(before, after) {
    if (!before) return [];
    const operations = legacyChanges(before, after);
    const previous = new Map(before.pins.map(pin => [pin.id, pin]));
    const moved = (old, pin) => old.lat !== pin.lat || old.lng !== pin.lng;
    const otherFields = ({ name, updatedAt, lat, lng, ...fields }, positionChanged) => {
      if (positionChanged) delete fields.address;
      return fields;
    };
    if (operations.some(({ collection, type, id, value }) => {
      if (collection !== "pins" || type !== "upsert") return true;
      const old = previous.get(id);
      if (!old) return false;
      const positionChanged = moved(old, value);
      return (!positionChanged && old.name === value.name) ||
        !equal(otherFields(old, positionChanged), otherFields(value, positionChanged));
    })) return [];
    return operations.map(({ id, value }) => {
      const old = previous.get(id);
      return {
        id,
        previous: old ? { name: old.name, lat: old.lat, lng: old.lng } : null,
        pin: structuredClone(value),
        positionChanged: Boolean(old && moved(old, value))
      };
    });
  }

  async function prepareReceive({ store, projectId, read, readGpx, parseAttachment, allowReplacement = false }) {
    const base = await store.loadSyncReceiveBase(projectId, { allowReplacement });
    const cursor = base.checkpoint?.cursor ?? 0;
    const batches = await read(projectId, cursor);
    if (Array.isArray(batches) && batches.length === 0) return null;
    const next = await replay({ project: base.project, checkpoint: base.checkpoint, batches, readGpx, parseAttachment });
    const counts = Object.freeze(Object.fromEntries(collections.map(collection => [
      collection, (next.project[collection] ?? []).length
    ])));
    return Object.freeze({
      projectId,
      cursor: next.checkpoint.cursor,
      counts,
      replacesLocalProject: base.replacing,
      pinChanges: Object.freeze(automaticPinChanges(base.project, next.project).map(Object.freeze)),
      async confirm(target = store) {
        const local = { ...next, project: restoreLocalTags(next.project, base.project) };
        await target.saveSyncReceive(projectId, base, local);
        return local;
      }
    });
  }

  async function receive(options) {
    const prepared = await prepareReceive(options);
    if (prepared) return prepared.confirm();
    return options.store.loadSyncReceiveBase(options.projectId);
  }

  const api = Object.freeze({ replay, receive, prepareReceive, prepareSend, sendPending });
  root.Pin2MapProjectSyncReplay = api;
  if (commonJS) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
