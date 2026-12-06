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

  function pinUpdate(operations) {
    const [pin] = operations;
    if (operations.length !== 1 || pin?.collection !== "pins" || !pin.id) {
      throw new Error("GPX pilot requires one update to a private pin");
    }
    const remove = pin.type === "delete" && !Object.hasOwn(pin, "value");
    const upsert = pin.type === "upsert" && pin.value?.id === pin.id && pin.value.layerId === "private";
    if (!remove && !upsert) throw new Error("Invalid GPX pilot pin operation");
    return pin;
  }

  async function prepareAttachment(attachment, parseAttachment) {
    const { filename, name, summary, chains, sourceGpx } = attachment ?? {};
    if (!sourceGpx || typeof sourceGpx !== "string" || typeof filename !== "string") {
      throw new Error("GPX pilot requires the original attachment text");
    }
    const parsed = await parseAttachment(sourceGpx, filename);
    if (JSON.stringify(parsed.chains) !== JSON.stringify(chains)) {
      throw new Error("Original GPX differs from the local track");
    }
    const bytes = new TextEncoder().encode(sourceGpx);
    const sha256 = await digest(bytes);
    return { reference: { sha256, filename, name, summary }, bytes };
  }

  async function prepareGpxBatch(entry, parseAttachment, expectedVersion = 0) {
    if (entry?.version !== 1 || !entry.id) throw new Error("Missing GPX pilot journal entry");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new Error("Invalid GPX pilot pin version");
    }
    const { operations } = entry;
    const pin = expectedVersion === 0 ? parts(operations).pin : pinUpdate(operations);
    if (pin.type === "delete") {
      return { batch: { id: entry.id, operations: [{ ...pin, expectedVersion }] } };
    }
    const { gpxAttachment, ...value } = pin.value;
    if (Object.hasOwn(value, "gpxReference")) throw new Error("Unexpected local GPX reference");
    if (expectedVersion > 0 && gpxAttachment === undefined) {
      return { batch: { id: entry.id, operations: [{ ...pin, expectedVersion }] } };
    }
    const { reference, bytes } = await prepareAttachment(gpxAttachment, parseAttachment);
    const prepared = operations.map(op => ({
      ...(op === pin ? { ...op, value: { ...value, gpxReference: reference } } : op),
      expectedVersion
    }));
    return { batch: { id: entry.id, operations: prepared }, sha256: reference.sha256, bytes };
  }

  async function publishGpxBatch({ entry, expectedVersion, parseAttachment, storeGpx, submit }) {
    const { batch, sha256, bytes } = await prepareGpxBatch(entry, parseAttachment, expectedVersion);
    if (bytes) await storeGpx(sha256, bytes);
    return submit(batch);
  }

  async function restorePin(pin, { readGpx, parseAttachment, attachmentRequired = false }) {
    const { gpxReference, ...value } = pin.value;
    if (Object.hasOwn(value, "gpxAttachment")) throw new Error("Unexpected inline GPX attachment");
    if (!attachmentRequired && gpxReference === undefined) return value;
    const { sha256, filename, name, summary } = gpxReference ?? {};
    if (!/^[0-9a-f]{64}$/.test(sha256) || typeof filename !== "string") {
      throw new Error("Invalid pilot GPX reference");
    }
    const bytes = await readGpx(sha256);
    if (await digest(bytes) !== sha256) throw new Error("GPX attachment integrity check failed");
    const sourceGpx = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const { chains } = await parseAttachment(sourceGpx, filename);
    return { ...value, gpxAttachment: { filename, name, summary, chains, sourceGpx } };
  }

  async function restoreGpxProject({ batch, readGpx, parseAttachment }) {
    if (batch?.cursor !== 1 || batch.operations?.some(op => op.expectedVersion !== 0)) {
      throw new Error("Unsupported GPX pilot baseline");
    }
    const { layer, pin } = parts(batch.operations);
    const restored = await restorePin(pin, { readGpx, parseAttachment, attachmentRequired: true });
    return { layers: [layer.value], pins: [restored] };
  }

  async function applyGpxChange({ project, checkpoint, batch, readGpx, parseAttachment }) {
    const pin = pinUpdate(batch.operations);
    if (batch.cursor !== checkpoint.cursor + 1 || pin.expectedVersion !== checkpoint.pinVersion ||
        project.pins.length !== 1 || project.pins[0].id !== pin.id ||
        (pin.type === "upsert" && project.pins[0].layerId !== pin.value.layerId)) {
      throw new Error("GPX pilot change does not follow the saved pin version");
    }
    const pins = pin.type === "delete" ? [] : [await restorePin(pin, { readGpx, parseAttachment })];
    return {
      project: { ...project, pins },
      checkpoint: { cursor: batch.cursor, pinVersion: checkpoint.pinVersion + 1 }
    };
  }

  const api = Object.freeze({ prepareAttachment, prepareGpxBatch, publishGpxBatch, restorePin, restoreGpxProject, applyGpxChange });
  root.Pin2MapSyncPilotGpx = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
