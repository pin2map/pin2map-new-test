"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { publishGpxBatch, restoreGpxProject, applyGpxChange } = require("../application/sync-pilot-gpx");
const { replay } = require("../application/project-sync-replay");

test("GPX pilot publishes a reference only after upload and verifies the downloaded content", async () => {
  const attachment = { filename: "Track.gpx", name: "Track", summary: "(1 km)",
    chains: [[[0, 0], [0, 0.001]]], sourceGpx: "<gpx>synthetic</gpx>" };
  const layer = { id: "private", name: "Privat", visible: true };
  const pin = { id: "pin", layerId: layer.id, lat: 0, lng: 0, gpxAttachment: attachment };
  const entry = { version: 1, id: "batch", operations: [
    { type: "upsert", collection: "layers", id: layer.id, value: layer },
    { type: "order", collection: "layers", ids: [layer.id] },
    { type: "upsert", collection: "pins", id: pin.id, value: pin }
  ] };
  const parseAttachment = () => ({ chains: attachment.chains });
  let published;
  let stored;
  const submit = async batch => {
    published = { cursor: 1, operations: batch.operations };
  };

  await assert.rejects(publishGpxBatch({ entry, parseAttachment, submit,
    storeGpx: async () => { throw Error("Upload interrupted"); }
  }), /Upload interrupted/);
  assert.equal(published, undefined);

  await publishGpxBatch({ entry, parseAttachment, submit,
    storeGpx: async (hash, bytes) => { stored = { hash, bytes }; }
  });
  const reference = published.operations.at(-1).value.gpxReference;
  assert.equal(reference.sha256, stored.hash);
  assert.equal(published.operations.at(-1).value.gpxAttachment, undefined);

  const corrupt = new Uint8Array(stored.bytes);
  corrupt[0] ^= 1;
  await assert.rejects(restoreGpxProject({ batch: published, parseAttachment,
    readGpx: async () => corrupt }), /integrity check failed/);
  const restored = await restoreGpxProject({ batch: published, parseAttachment,
    readGpx: async () => stored.bytes });
  assert.deepEqual(restored, { layers: [layer], pins: [pin] });
  await assert.rejects(replay({ batches: [published], parseAttachment,
    readGpx: async () => corrupt }), /integrity check failed/);
  const received = await replay({ batches: [published], parseAttachment, readGpx: async () => stored.bytes });
  assert.deepEqual(received.project.pins, [pin]);
  assert.equal(received.checkpoint.cursor, 1);

});

test("GPX removal preserves pin identity and rejects cursor or version gaps", async () => {
  const pin = { id: "pin", layerId: "private", lat: 0, lng: 0 };
  const project = { layers: [{ id: pin.layerId }], pins: [{ ...pin, gpxAttachment: {} }] };
  const checkpoint = { cursor: 2, pinVersion: 2 };
  const entry = { version: 1, id: "remove", operations: [
    { type: "upsert", collection: "pins", id: pin.id, value: pin }
  ] };
  let batch;
  await publishGpxBatch({ entry, expectedVersion: 2,
    storeGpx: async () => assert.fail("Removal must not upload"),
    submit: async prepared => { batch = { cursor: 3, operations: prepared.operations }; }
  });
  const apply = change => applyGpxChange({ project, checkpoint, batch: change,
    readGpx: async () => assert.fail("Removal must not download")
  });
  await assert.rejects(apply({ ...batch, cursor: 4 }), /does not follow/);
  await assert.rejects(apply({ ...batch, operations: [{ ...batch.operations[0], expectedVersion: 1 }] }),
    /does not follow/);
  const updated = await apply(batch);
  assert.deepEqual(updated, { project: { ...project, pins: [pin] },
    checkpoint: { cursor: 3, pinVersion: 3 } });
  assert.deepEqual(project.pins[0].gpxAttachment, {});
});

test("pilot accepts a versioned pin deletion and rejects a later update to the deleted pin", async () => {
  const pin = { id: "pin", layerId: "private", lat: 0, lng: 0 };
  const project = { layers: [{ id: pin.layerId }], pins: [pin] };
  const checkpoint = { cursor: 1, pinVersion: 1 };
  const entry = { version: 1, id: "delete", operations: [
    { type: "delete", collection: "pins", id: pin.id }
  ] };
  let batch;
  await publishGpxBatch({ entry, expectedVersion: 1,
    storeGpx: async () => assert.fail("Pin deletion must not upload"),
    submit: async prepared => { batch = { cursor: 2, operations: prepared.operations }; }
  });
  const deleted = await applyGpxChange({ project, checkpoint, batch,
    readGpx: async () => assert.fail("Pin deletion must not download") });
  assert.deepEqual(deleted, { project: { ...project, pins: [] },
    checkpoint: { cursor: 2, pinVersion: 2 } });
  await assert.rejects(applyGpxChange({ ...deleted, batch: { cursor: 3, operations: [
    { type: "upsert", collection: "pins", id: pin.id, value: pin, expectedVersion: 2 }
  ] } }), /does not follow/);
});
