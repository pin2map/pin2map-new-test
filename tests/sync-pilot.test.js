"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { emptyReplica, flushOutbox } = require("../application/sync-pilot");

test("pilot outbox retries the same batch and advances through an empty revision", async () => {
  const projectId = "test-project";
  const entry = {
    version: 1, id: "batch",
    operations: [{ collection: "layers", type: "upsert", id: "private",
      value: { id: "private", name: "Privat", visible: true } }]
  };
  let checkpoint = { projectId, revision: 0, replica: emptyReplica() };
  const store = {
    loadPilotOutbox: async () => checkpoint,
    readPilotJournalStep: async revision => ({
      available: revision <= 2, entry: revision === 1 ? entry : undefined
    }),
    async acknowledgePilotStep(previous, replica) {
      assert.deepEqual(previous, checkpoint);
      checkpoint = { ...previous, revision: previous.revision + 1, replica };
    }
  };
  const attempted = [];
  const submit = async batch => {
    attempted.push(batch);
    if (attempted.length === 1) throw Error("Receipt lost");
    return 1;
  };

  await assert.rejects(flushOutbox({ store, projectId: "other", submit }), /not bound/);
  assert.equal(attempted.length, 0);
  await assert.rejects(flushOutbox({ store, projectId, submit }), /Receipt lost/);
  assert.equal(checkpoint.revision, 0);
  const sent = await flushOutbox({ store, projectId, submit });
  assert.equal(sent.revision, 2);
  assert.equal(sent.replica.cursor, 1);
  assert.equal(sent.replica.versions.upsert, 1);
  assert.equal(attempted.length, 2);
  assert.deepEqual(attempted[0], attempted[1]);
});
