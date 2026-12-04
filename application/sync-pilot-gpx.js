"use strict";

(function(root) {
  async function digest(bytes) {
    const hash = new Uint8Array(await root.crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function parts(operations) {
    const layer = operations.find(op => op.collection === "layers" && op.type === "upsert");
    const order = operations.find(op => op.collection === "layers" && op.type === "order");
    const pin = operations.find(op => op.collection === "pins" && op.type === "upsert");
    if (operations.length !== 3 || layer?.id !== "private" || layer.value?.id !== layer.id ||
        order?.ids?.length !== 1 || order.ids[0] !== layer.id ||
        !pin?.id || pin.value?.id !== pin.id || pin.value.layerId !== layer.id) {
      throw new Error("GPX pilot requires a new private layer and one attached pin");
    }
    return { layer, pin };
  }

  async function prepareGpxBatch(entry, parseAttachment) {
    if (entry?.version !== 1 || !entry.id) throw new Error("Missing GPX pilot journal entry");
    const { pin } = parts(entry.operations);
    const { gpxAttachment, ...value } = pin.value;
    const { filename, name, summary, chains, sourceGpx } = gpxAttachment ?? {};
    if (!sourceGpx || typeof sourceGpx !== "string" || typeof filename !== "string") {
      throw new Error("GPX pilot requires the original attachment text");
    }
    const parsed = await parseAttachment(sourceGpx, filename);
    if (JSON.stringify(parsed.chains) !== JSON.stringify(chains)) {
      throw new Error("Original GPX differs from the local track");
    }
    const bytes = new TextEncoder().encode(sourceGpx);
    const sha256 = await digest(bytes);
    const reference = { sha256, filename, name, summary };
    const operations = entry.operations.map(op => ({
      ...(op === pin ? { ...op, value: { ...value, gpxReference: reference } } : op),
      expectedVersion: 0
    }));
    return { batch: { id: entry.id, operations }, sha256, bytes };
  }

  async function publishGpxBatch({ entry, parseAttachment, storeGpx, submit }) {
    const { batch, sha256, bytes } = await prepareGpxBatch(entry, parseAttachment);
    await storeGpx(sha256, bytes);
    return submit(batch);
  }

  async function restoreGpxProject({ batch, readGpx, parseAttachment }) {
    if (batch?.cursor !== 1 || batch.operations?.some(op => op.expectedVersion !== 0)) {
      throw new Error("Unsupported GPX pilot baseline");
    }
    const { layer, pin } = parts(batch.operations);
    const { gpxReference, ...value } = pin.value;
    const { sha256, filename, name, summary } = gpxReference ?? {};
    if (!/^[0-9a-f]{64}$/.test(sha256) || typeof filename !== "string" || value.gpxAttachment) {
      throw new Error("Invalid pilot GPX reference");
    }
    const bytes = await readGpx(sha256);
    if (await digest(bytes) !== sha256) throw new Error("GPX attachment integrity check failed");
    const sourceGpx = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const { chains } = await parseAttachment(sourceGpx, filename);
    return {
      layers: [layer.value],
      pins: [{ ...value, gpxAttachment: { filename, name, summary, chains, sourceGpx } }]
    };
  }

  const api = Object.freeze({ prepareGpxBatch, publishGpxBatch, restoreGpxProject });
  root.Pin2MapSyncPilotGpx = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
