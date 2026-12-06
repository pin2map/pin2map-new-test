"use strict";

(function(root) {
  const commonJS = typeof module !== "undefined" && module.exports;
  const { collections, changes, equal } = commonJS ? require("../domain/project-change-journal.js") : root.Pin2MapProjectChangeJournal;
  const { safeProject } = commonJS ? require("./project-transfer.js") : root.Pin2MapProjectTransfer;
  const { prepareAttachment, restorePin } = commonJS ? require("./sync-pilot-gpx.js") : root.Pin2MapSyncPilotGpx;
  const ordered = new Set(["layers", "favorites"]);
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
        const key = JSON.stringify([collection, isOrder ? null : id]);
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
        next[collection] = orders.has(collection) ? applyOrder(items, orders.get(collection)) : [...items.values()];
      }
      validateActiveRoute(next);
      next = safeProject(next);
      cursor = batch.cursor;
    }
    return { project: cursor ? next : undefined, checkpoint: { cursor, versions } };
  }

  async function prepareSend({ store, projectId, createId = () => root.crypto.randomUUID() }) {
    return store.stageSyncSend(projectId, (before, project, checkpoint) => {
      const operations = changes(before, project).map(operation => {
        if (operation.type === "upsert" && operation.collection === "pins" &&
            operation.value.gpxAttachment &&
            (!operation.value.gpxAttachment.sourceGpx || typeof operation.value.gpxAttachment.filename !== "string")) {
          throw Object.assign(Error("GPX attachment source is missing"), { code: "SYNC_GPX_SOURCE_MISSING" });
        }
        const id = operation.type === "order" ? null : operation.id;
        const expectedVersion = checkpoint.versions[JSON.stringify([operation.collection, id])] ?? 0;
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

  async function sendPending({ store, projectId, submit, read, storeGpx, readGpx, parseAttachment }) {
    const pending = await prepareSend({ store, projectId });
    if (!pending) return undefined;
    const base = await store.loadSyncSendBase(projectId, pending.id);
    const after = base.checkpoint.cursor;
    let [accepted] = await read(projectId, after);
    if (accepted && accepted.batch_id !== pending.id) {
      throw Object.assign(Error("Server has intervening changes; the local batch is retained"),
        { code: "SYNC_INTERVENING_CHANGES" });
    }
    const { operations, attachments } = await prepareWireOperations(pending.operations, parseAttachment);
    if (!accepted) {
      for (const [digest, bytes] of attachments) await storeGpx(digest, bytes);
      const cursor = Number(await submit(projectId, pending.id, operations));
      if (cursor !== after + 1) {
        throw Object.assign(Error("Server has intervening changes; the local batch is retained"),
        { code: "SYNC_INTERVENING_CHANGES" });
      }
      [accepted] = await read(projectId, after);
    }
    if (accepted?.cursor !== after + 1 || accepted.batch_id !== pending.id ||
        !equal(accepted.operations, operations)) {
      throw Error("Pending batch was not confirmed in the server history");
    }
    const confirmed = await replay({
      project: base.baseProject, checkpoint: base.checkpoint, batches: [accepted], readGpx, parseAttachment
    });
    await store.acknowledgeSyncSend(projectId, pending.id, confirmed,
      (before, project) => changes(before, project).length > 0);
    return confirmed.checkpoint;
  }

  async function prepareReceive({ store, projectId, read, readGpx, parseAttachment, allowReplacement = false }) {
    const base = await store.loadSyncReceiveBase(projectId, { allowReplacement });
    const cursor = base.checkpoint?.cursor ?? 0;
    const batches = await read(projectId, cursor);
    if (Array.isArray(batches) && batches.length === 0) return null;
    const next = await replay({ project: base.project, checkpoint: base.checkpoint, batches, readGpx, parseAttachment });
    const counts = Object.freeze(Object.fromEntries(collections.map(collection => [
      collection, next.project[collection].length
    ])));
    return Object.freeze({
      projectId,
      cursor: next.checkpoint.cursor,
      counts,
      replacesLocalProject: base.replacing,
      async confirm() {
        await store.saveSyncReceive(projectId, base, next);
        return next;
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
