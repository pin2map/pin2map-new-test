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

  async function flushOutbox({ store, projectId, submit }) {
    let checkpoint = await store.loadPilotOutbox();
    if (!checkpoint || checkpoint.projectId !== projectId) throw new Error("Sync pilot project is not bound");
    while (true) {
      const { available, entry } = await store.readPilotJournalStep(checkpoint.revision + 1);
      if (!available) return checkpoint;
      let replica = checkpoint.replica;
      if (entry) {
        const batch = prepare(entry, replica);
        const cursor = await submit(batch);
        if (!Number.isSafeInteger(cursor) || cursor <= replica.cursor) {
          throw new Error("Invalid pilot receipt");
        }
        // The sender tracks its own accepted writes; the receiving replica
        // still reads the complete feed in cursor order.
        const applied = applyBatches(replica, [{ cursor: replica.cursor + 1, operations: batch.operations }]);
        replica = { ...applied, cursor };
      }
      await store.acknowledgePilotStep(checkpoint, replica);
      checkpoint = { ...checkpoint, revision: checkpoint.revision + 1, replica };
    }
  }

  const api = Object.freeze({ emptyReplica, prepare, applyBatches, flushOutbox });
  root.Pin2MapSyncPilot = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
