"use strict";

(function(root) {
  // The initial pilot accepts only the private layer of a synthetic project.
  function validate(operations) {
    if (!Array.isArray(operations) || operations.length === 0 || operations.length > 2) {
      throw new Error("Unsupported pilot batch");
    }
    const types = new Set();
    for (const op of operations) {
      if (op?.collection !== "layers" || types.has(op.type)) throw new Error("Unsupported pilot operation");
      if (op.type === "upsert" && op.id === "private" && op.value?.id === "private" &&
          op.value.name === "Privat" && typeof op.value.visible === "boolean" &&
          Object.keys(op.value).length === 3) {
        types.add(op.type);
      } else if (op.type === "order" && Array.isArray(op.ids) &&
                 op.ids.length === 1 && op.ids[0] === "private") {
        types.add(op.type);
      } else {
        throw new Error("Unsupported pilot operation");
      }
    }
  }

  function prepare(entry, replica) {
    if (entry?.version !== 1 || !entry.id) throw new Error("Missing pilot journal entry");
    validate(entry.operations);
    return {
      id: entry.id,
      operations: entry.operations.map(op => ({
        ...op, expectedVersion: replica.versions[op.type] ?? 0
      }))
    };
  }

  function emptyReplica() {
    return { cursor: 0, versions: {}, layers: [] };
  }

  function applyBatches(replica, batches) {
    let next = { ...replica, versions: { ...replica.versions } };
    for (const batch of batches) {
      if (!Number.isSafeInteger(batch.cursor) || batch.cursor !== next.cursor + 1) {
        throw new Error("Pilot feed cursor gap");
      }
      validate(batch.operations);
      for (const op of batch.operations) {
        const previous = next.versions[op.type] ?? 0;
        if (op.expectedVersion !== previous) throw new Error("Pilot feed version gap");
        next.versions[op.type] = previous + 1;
        if (op.type === "upsert") next.layers = [structuredClone(op.value)];
      }
      next = { ...next, cursor: batch.cursor };
    }
    return next;
  }

  async function boundOutbox(store, projectId) {
    const checkpoint = await store.loadPilotOutbox();
    if (!checkpoint || checkpoint.projectId !== projectId) throw new Error("Sync pilot project is not bound");
    return checkpoint;
  }

  async function inspectConflict({ store, projectId, read }) {
    const checkpoint = await boundOutbox(store, projectId);
    if (checkpoint.resolution) throw new Error("An earlier resolution is awaiting a receipt");
    const revision = checkpoint.revision + 1;
    const { entry } = await store.readPilotJournalStep(revision);
    const later = await store.readPilotJournalStep(revision + 1);
    if (!entry || later.available) throw new Error("Conflict review requires one final pending revision");

    const batch = prepare(entry, checkpoint.replica);
    const batches = await read(0);
    if (batches.some(item => item.batch_id === batch.id)) throw new Error("Retry the already accepted batch");
    const remote = applyBatches(emptyReplica(), batches);
    const conflicting = batch.operations.filter(op =>
      op.expectedVersion !== (remote.versions[op.type] ?? 0));
    if (conflicting.length === 0) throw new Error("There is no conflicting server version");

    return {
      checkpoint,
      entry,
      remote,
      review: {
        projectId, revision, entryId: entry.id, remoteCursor: remote.cursor,
        localLayer: batch.operations.find(op => op.type === "upsert")?.value,
        remoteLayer: remote.layers[0]
      }
    };
  }

  async function reviewConflict(options) {
    return (await inspectConflict(options)).review;
  }

  async function resolveConflict({ store, projectId, read, review, choice, createId }) {
    if (choice !== "local" && choice !== "remote") throw new Error("Select the local or server version");
    const inspected = await inspectConflict({ store, projectId, read });
    const current = inspected.review;
    if (review?.projectId !== projectId || review.revision !== current.revision ||
        review.entryId !== current.entryId || review.remoteCursor !== current.remoteCursor) {
      throw new Error("Sync conflict changed; review it again");
    }
    const { checkpoint, entry, remote } = inspected;
    if (choice === "remote") {
      const project = await store.loadProject();
      await store.acceptPilotRemote(checkpoint, remote, { ...project, layers: remote.layers });
      return;
    }
    const id = createId();
    if (!id || id === entry.id) throw new Error("A conflict resolution requires a new batch ID");
    const batch = prepare({ ...entry, id }, remote);
    await store.stagePilotResolution(checkpoint, { batch, replica: remote });
  }

  async function flushOutbox({ store, projectId, submit }) {
    let checkpoint = await boundOutbox(store, projectId);
    while (true) {
      const { available, entry } = await store.readPilotJournalStep(checkpoint.revision + 1);
      if (!available) return checkpoint;
      let replica = checkpoint.resolution?.replica ?? checkpoint.replica;
      if (entry) {
        const batch = checkpoint.resolution?.batch ?? prepare(entry, replica);
        let cursor;
        try {
          cursor = await submit(batch);
        } catch (error) {
          if (error.status === 409 && checkpoint.resolution) await store.clearPilotResolution(checkpoint);
          throw error;
        }
        if (!Number.isSafeInteger(cursor) || cursor <= replica.cursor) {
          throw new Error("Invalid pilot receipt");
        }
        // The sender tracks its own accepted writes; the receiving replica
        // still reads the complete feed in cursor order.
        const applied = applyBatches(replica, [{ cursor: replica.cursor + 1, operations: batch.operations }]);
        replica = { ...applied, cursor };
      }
      await store.acknowledgePilotStep(checkpoint, replica);
      checkpoint = { projectId, revision: checkpoint.revision + 1, replica };
    }
  }

  const api = Object.freeze({ emptyReplica, prepare, applyBatches, flushOutbox, reviewConflict, resolveConflict });
  root.Pin2MapSyncPilot = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
