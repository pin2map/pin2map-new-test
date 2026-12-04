"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { chromium, webkit } = require("playwright");
const { createSupabasePilot } = require("../adapters/sync/supabase-pilot");
const { emptyReplica, applyBatches, prepare } = require("../application/sync-pilot");

const origin = "http://localhost:8765";
const files = [
  "domain/project-change-journal.js",
  "adapters/storage/indexeddb-project-store.js",
  "application/sync-pilot.js"
];

async function openReplica(context) {
  const page = await context.newPage();
  await page.route(origin + "/**", async route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (files.includes(file)) {
      return route.fulfill({ contentType: "text/javascript", body: await readFile(path.join(__dirname, "..", file)) });
    }
    return route.fulfill({ contentType: "text/html",
      body: files.map(script => '<script src="/' + script + '"></script>').join("") });
  });
  await page.goto(origin);
  return page;
}

async function journal(page, visible) {
  return page.evaluate(async visible => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      await store.saveJournaledProject({ layers: [{ id: "private", name: "Privat", visible }] },
        { ...Pin2MapProjectChangeJournal, createId: () => crypto.randomUUID() });
      return store.loadJournalEntry(store.revision);
    } finally { store.close(); }
  }, visible);
}

async function receive(page, batches) {
  await page.evaluate(async batches => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      const current = (await store.loadProject())?.pilotReplica ?? Pin2MapSyncPilot.emptyReplica();
      const next = Pin2MapSyncPilot.applyBatches(current, batches);
      await store.saveProject({ pilotReplica: next, layers: next.layers });
    } finally { store.close(); }
  }, batches);
}

async function outbox(page, projectId, bind = false) {
  return page.evaluate(async ({ projectId, bind }) => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      if (bind) await store.bindPilotOutbox(projectId);
      return await store.loadPilotOutbox();
    } finally { store.close(); }
  }, { projectId, bind });
}

async function flush(page, projectId) {
  return page.evaluate(async projectId => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      return await Pin2MapSyncPilot.flushOutbox({ store, projectId, submit: async batch => {
        const { cursor, status } = await window.submitPilotBatch(batch);
        if (status) throw Object.assign(Error("Pilot submit failed (HTTP " + status + ")"), { status });
        return cursor;
      } });
    } finally { store.close(); }
  }, projectId);
}

async function reviewOrResolve(page, projectId, decision) {
  return page.evaluate(async ({ projectId, decision }) => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      const options = { store, projectId, read: window.readPilotBatches };
      if (!decision) return await Pin2MapSyncPilot.reviewConflict(options);
      await Pin2MapSyncPilot.resolveConflict({ ...options, ...decision, createId: () => crypto.randomUUID() });
    } finally { store.close(); }
  }, { projectId, decision });
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const store = await Pin2MapIndexedDBProjectStore.open();
    try { return await store.loadProject(); }
    finally { store.close(); }
  });
}

async function run() {
  const url = process.env.PIN2MAP_PILOT_URL;
  const { PIN2MAP_PILOT_EMAIL_A: email, PIN2MAP_PILOT_PASSWORD_A: password,
    PIN2MAP_PILOT_PUBLISHABLE_KEY: publishableKey } = process.env;
  if (!url || !publishableKey || !email || !password) throw Error("Set pilot project and account A variables");

  const remote = createSupabasePilot({ url, publishableKey, fetch });
  const first = await remote.signIn(email, password);
  const second = await remote.signIn(email, password);
  assert.equal(first.userId, second.userId);
  const projectId = randomUUID();
  await remote.createProject(first.token, projectId);
  const profile = await mkdtemp(path.join(tmpdir(), "pin2map-sync-pilot-"));
  let browserA;
  let browserB;
  let fail = null;
  let lostBatch;
  let submissions = 0;
  const submit = batch => remote.submit(first.token, projectId, batch.id, batch.operations);

  async function startSender() {
    browserA = await chromium.launchPersistentContext(profile, { serviceWorkers: "block" });
    const page = await openReplica(browserA);
    await page.exposeFunction("readPilotBatches", cursor => remote.read(first.token, projectId, cursor));
    await page.exposeFunction("submitPilotBatch", async batch => {
      if (fail === "offline") throw Error("Pilot transport offline");
      submissions += 1;
      let cursor;
      try { cursor = await submit(batch); }
      catch (error) {
        if (error.status) return { status: error.status };
        throw error;
      }
      if (fail === "receipt") {
        lostBatch = batch;
        throw Error("Pilot receipt lost");
      }
      if (lostBatch) assert.deepEqual(batch, lostBatch);
      return { cursor };
    });
    return page;
  }

  try {
    let sender = await startSender();
    browserB = await webkit.launch();
    const contextB = await browserB.newContext({ serviceWorkers: "block" });
    const receiver = await openReplica(contextB);
    assert.equal(await snapshot(receiver), undefined);

    await outbox(sender, projectId, true);
    await journal(sender, true);
    assert.equal((await flush(sender, projectId)).replica.cursor, 1);
    const baseline = await remote.read(second.token, projectId, 0);
    await receive(receiver, baseline);
    const checkpoint = applyBatches(emptyReplica(), baseline);
    assert.equal(checkpoint.layers[0].visible, true);

    await browserA.setOffline(true);
    fail = "offline";
    const edit = await journal(sender, false);
    assert.equal(await journal(sender, false), undefined);
    await assert.rejects(flush(sender, projectId), /Pilot transport offline/);
    assert.equal((await outbox(sender, projectId)).revision, 1);
    assert.deepEqual(await remote.read(second.token, projectId, 1), []);

    await browserA.close();
    browserA = null;
    sender = await startSender();
    assert.equal((await snapshot(sender)).layers[0].visible, false);
    assert.equal((await outbox(sender, projectId)).revision, 1);
    fail = "receipt";
    await assert.rejects(flush(sender, projectId), /Pilot receipt lost/);
    assert.equal(lostBatch.id, edit.id);
    assert.equal(lostBatch.operations[0].expectedVersion, 1);
    assert.equal((await outbox(sender, projectId)).revision, 1);
    const update = await remote.read(second.token, projectId, 1);
    assert.deepEqual(update.map(batch => batch.batch_id), [edit.id]);

    await browserA.close();
    browserA = null;
    sender = await startSender();
    fail = null;
    const sent = await flush(sender, projectId);
    assert.equal(sent.replica.cursor, 2);
    assert.equal(sent.revision, 3);
    assert.deepEqual(await flush(sender, projectId), sent);
    assert.equal(submissions, 3);
    const stale = prepare({ ...edit, id: randomUUID() }, checkpoint);
    await assert.rejects(submit(stale), { status: 409 });

    await receive(receiver, update);
    await receiver.reload();
    const persisted = await snapshot(receiver);
    assert.equal(persisted.pilotReplica.cursor, 2);
    assert.equal(persisted.pilotReplica.versions.upsert, 2);
    assert.equal(persisted.layers[0].visible, false);
    assert.deepEqual(await remote.read(second.token, projectId, 2), []);
    lostBatch = null;

    let receiverReplica = persisted.pilotReplica;
    async function editOnReceiver(visible) {
      const batch = prepare({ ...edit, id: randomUUID(), operations: edit.operations.map(op => ({
        ...op, value: { ...op.value, visible }
      })) }, receiverReplica);
      assert.equal(await remote.submit(second.token, projectId, batch.id, batch.operations),
        receiverReplica.cursor + 1);
      const incoming = await remote.read(second.token, projectId, receiverReplica.cursor);
      await receive(receiver, incoming);
      receiverReplica = applyBatches(receiverReplica, incoming);
    }

    await journal(sender, true);
    await editOnReceiver(true);
    await editOnReceiver(false);
    await assert.rejects(flush(sender, projectId), /HTTP 409/);
    const review = await reviewOrResolve(sender, projectId);
    assert.equal(review.localLayer.visible, true);
    assert.equal(review.remoteLayer.visible, false);
    await editOnReceiver(false);
    await assert.rejects(reviewOrResolve(sender, projectId, { review, choice: "local" }), /review it again/);
    const refreshed = await reviewOrResolve(sender, projectId);
    await reviewOrResolve(sender, projectId, { review: refreshed, choice: "local" });
    const staged = (await outbox(sender, projectId)).resolution;
    assert.notEqual(staged.batch.id, refreshed.entryId);
    await browserA.close();
    browserA = null;
    sender = await startSender();
    fail = "receipt";
    await assert.rejects(flush(sender, projectId), /Pilot receipt lost/);
    assert.deepEqual(lostBatch, staged.batch);
    fail = null;
    const kept = await flush(sender, projectId);
    const localResolution = await remote.read(second.token, projectId, refreshed.remoteCursor);
    assert.deepEqual(localResolution.map(batch => batch.batch_id), [staged.batch.id]);
    assert.equal(kept.replica.layers[0].visible, true);
    await receive(receiver, localResolution);
    receiverReplica = applyBatches(receiverReplica, localResolution);
    lostBatch = null;

    await journal(sender, false);
    await editOnReceiver(false);
    await editOnReceiver(true);
    await assert.rejects(flush(sender, projectId), /HTTP 409/);
    const takeRemote = await reviewOrResolve(sender, projectId);
    assert.equal(takeRemote.localLayer.visible, false);
    assert.equal(takeRemote.remoteLayer.visible, true);
    await reviewOrResolve(sender, projectId, { review: takeRemote, choice: "remote" });
    await sender.reload();
    assert.equal((await snapshot(sender)).layers[0].visible, true);
    assert.equal((await outbox(sender, projectId)).replica.cursor, takeRemote.remoteCursor);
    assert.deepEqual(await remote.read(second.token, projectId, takeRemote.remoteCursor), []);
    await journal(sender, false);
    assert.equal((await flush(sender, projectId)).replica.cursor, takeRemote.remoteCursor + 1);
    console.log("Hosted sync pilot passed: offline retry, stale conflict review, explicit local and remote resolution");
  } finally {
    try {
      await browserB?.close();
      await browserA?.close();
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
