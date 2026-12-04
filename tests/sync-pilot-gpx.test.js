"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { publishGpxBatch, restoreGpxProject } = require("../application/sync-pilot-gpx");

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
});
