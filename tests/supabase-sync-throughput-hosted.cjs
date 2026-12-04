"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { chromium, webkit } = require("playwright");
const { createSupabasePilot } = require("../adapters/sync/supabase-pilot");
const { emptyReplica, applyBatches, prepare } = require("../application/sync-pilot");
const { publishGpxBatch } = require("../application/sync-pilot-gpx");

const origin = "http://localhost:8765";
const files = [
  "domain/project-change-journal.js",
  "adapters/storage/indexeddb-project-store.js",
  "application/sync-pilot.js",
  "application/sync-pilot-gpx.js",
  "application/project-transfer.js"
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

async function verifyGpx({ sender, receiver, delayedReceiver, remote, owner, reader, foreign }) {
  const projectId = randomUUID();
  await remote.createProject(owner.token, projectId);
  const source = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="pin2map pilot" xmlns="http://www.topografix.com/GPX/1/1">',
    '<trk><name>Teststrecke ä</name><trkseg>',
    '<trkpt lat="0" lon="0"><ele>4</ele></trkpt>',
    '<trkpt lat="0.001" lon="0.001"><ele>9</ele></trkpt>',
    '</trkseg></trk></gpx>'
  ].join("\r\n");
  const { entry, pin } = await sender.evaluate(async source => {
    const { project } = Pin2MapProjectTransfer.gpxRead(source, DOMParser, {
      filename: "Teststrecke ä.gpx", startPinOnly: true
    });
    const store = await Pin2MapIndexedDBProjectStore.open();
    try {
      await store.saveJournaledProject(project, {
        ...Pin2MapProjectChangeJournal, createId: () => crypto.randomUUID()
      });
      return { entry: await store.loadJournalEntry(store.revision), pin: project.pins[0] };
    } finally { store.close(); }
  }, source);

  const parseAttachment = (source, filename) => sender.evaluate(({ source, filename }) =>
    Pin2MapProjectTransfer.gpxRead(source, DOMParser, { filename, startPinOnly: true })
      .project.pins[0].gpxAttachment, { source, filename });
  let loseUploadReceipt = true;
  const options = {
    entry, parseAttachment,
    async storeGpx(hash, bytes) {
      await remote.storeGpx(owner.token, projectId, hash, bytes);
      if (loseUploadReceipt) throw Error("Pilot GPX upload receipt lost");
    },
    submit: batch => remote.submit(owner.token, projectId, batch.id, batch.operations)
  };
  await assert.rejects(publishGpxBatch(options), /upload receipt lost/);
  assert.deepEqual(await remote.read(reader.token, projectId, 0), []);
  loseUploadReceipt = false;
  assert.equal(await publishGpxBatch(options), 1);
  assert.equal(await publishGpxBatch(options), 1);

  const batches = await remote.read(reader.token, projectId, 0);
  assert.equal(batches.length, 1);
  const attachmentPin = batches[0].operations.find(op => op.collection === "pins").value;
  const reference = attachmentPin.gpxReference;
  assert.equal(reference.filename, pin.gpxAttachment.filename);
  assert.equal(attachmentPin.gpxAttachment, undefined);
  assert.ok(!JSON.stringify(batches).includes("<trk"));
  const bytes = await remote.readGpx(reader.token, projectId, reference.sha256);
  assert.deepEqual(Buffer.from(bytes), Buffer.from(source, "utf8"));
  assert.deepEqual(await remote.read(foreign.token, projectId, 0), []);
  const denied = error => [400, 401, 403, 404].includes(error.status);
  await assert.rejects(remote.readGpx(foreign.token, projectId, reference.sha256), denied);
  await assert.rejects(remote.storeGpx(foreign.token, projectId, "0".repeat(64), bytes), denied);

  async function restore(page, batch, { rejectDownload = false, corrupt = false } = {}) {
    const hash = batch.operations.find(op => op.collection === "pins").value.gpxReference?.sha256;
    const bytes = hash && !rejectDownload ? await remote.readGpx(reader.token, projectId, hash) : [];
    await page.evaluate(async ({ batch, bytes, rejectDownload, corrupt }) => {
      const transfer = {
        batch,
        readGpx: async () => {
          if (rejectDownload) throw Error("Pilot GPX download interrupted");
          const downloaded = Uint8Array.from(bytes);
          if (corrupt) downloaded[0] ^= 1;
          return downloaded;
        },
        parseAttachment: (source, filename) => Pin2MapProjectTransfer.gpxRead(source, DOMParser, {
          filename, startPinOnly: true
        }).project.pins[0].gpxAttachment
      };
      const store = await Pin2MapIndexedDBProjectStore.open();
      try {
        const previous = await store.loadProject();
        const { project, checkpoint } = previous
          ? await Pin2MapSyncPilotGpx.applyGpxChange({
            ...transfer, project: previous, checkpoint: previous.gpxPilotCheckpoint
          })
          : { project: await Pin2MapSyncPilotGpx.restoreGpxProject(transfer),
            checkpoint: { cursor: 1, pinVersion: 1 } };
        await store.saveProject(Pin2MapProjectTransfer.safeProject({ ...project, gpxPilotCheckpoint: checkpoint }));
      } finally { store.close(); }
    }, { batch, bytes: Array.from(bytes), rejectDownload, corrupt });
  }

  await assert.rejects(restore(receiver, batches[0], { rejectDownload: true }), /download interrupted/);
  await assert.rejects(restore(receiver, batches[0], { corrupt: true }), /integrity check failed/);
  assert.equal(await snapshot(receiver), undefined);
  await restore(receiver, batches[0]);
  await receiver.reload();
  const original = await snapshot(receiver);
  assert.equal(original.pins[0].id, pin.id);
  assert.deepEqual(original.pins[0].gpxAttachment, pin.gpxAttachment);

  async function editAttachment(attachment) {
    return sender.evaluate(async attachment => {
      const store = await Pin2MapIndexedDBProjectStore.open();
      try {
        const project = await store.loadProject();
        const { gpxAttachment, ...previous } = project.pins[0];
        const pin = attachment ? { ...previous, gpxAttachment: attachment } : previous;
        await store.saveJournaledProject({ ...project, pins: [pin] }, {
          ...Pin2MapProjectChangeJournal, createId: () => crypto.randomUUID()
        });
        return await store.loadJournalEntry(store.revision);
      } finally { store.close(); }
    }, attachment);
  }

  const replacementSource = source.replace("Teststrecke ä", "Neue Teststrecke").replaceAll("0.001", "0.002");
  const replacement = await parseAttachment(replacementSource, "Neue Teststrecke.gpx");
  const replaced = { ...options, entry: await editAttachment(replacement), expectedVersion: 1 };
  assert.equal(await publishGpxBatch(replaced), 2);
  assert.equal(await publishGpxBatch(replaced), 2);
  const [change] = await remote.read(reader.token, projectId, 1);
  const newReference = change.operations[0].value.gpxReference;
  assert.notEqual(newReference.sha256, reference.sha256);
  await assert.rejects(restore(receiver, change, { corrupt: true }), /integrity check failed/);
  assert.deepEqual(await snapshot(receiver), original);
  await restore(receiver, change);
  assert.equal((await snapshot(receiver)).pins[0].id, pin.id);
  assert.deepEqual((await snapshot(receiver)).pins[0].gpxAttachment, replacement);

  const removed = { ...options, entry: await editAttachment(null), expectedVersion: 2,
    storeGpx: async () => assert.fail("Removing a reference must not upload a file") };
  assert.equal(await publishGpxBatch(removed), 3);
  assert.equal(await publishGpxBatch(removed), 3);
  await assert.rejects(publishGpxBatch({ ...replaced, entry: { ...replaced.entry, id: randomUUID() } }), { status: 409 });

  const history = await remote.read(reader.token, projectId, 0);
  assert.deepEqual(history.map(batch => batch.cursor), [1, 2, 3]);
  await restore(receiver, history[2]);
  await assert.rejects(restore(receiver, history[1]), /does not follow the saved pin version/);
  await receiver.reload();
  const final = await snapshot(receiver);
  assert.equal(final.pins[0].id, pin.id);
  assert.equal(final.pins[0].gpxAttachment, undefined);
  assert.equal(final.gpxPilotCheckpoint.cursor, 3);

  for (const batch of history) await restore(delayedReceiver, batch);
  assert.deepEqual(await snapshot(delayedReceiver), final);
  assert.deepEqual(Buffer.from(await remote.readGpx(reader.token, projectId, reference.sha256)), Buffer.from(source));
  assert.deepEqual(Buffer.from(await remote.readGpx(reader.token, projectId, newReference.sha256)),
    Buffer.from(replacementSource));
  await assert.rejects(remote.readGpx(foreign.token, projectId, newReference.sha256), denied);
  assert.deepEqual(await remote.read(foreign.token, projectId, 0), []);

}

async function run() {
  const url = process.env.PIN2MAP_PILOT_URL;
  const { PIN2MAP_PILOT_EMAIL_A: email, PIN2MAP_PILOT_PASSWORD_A: password,
    PIN2MAP_PILOT_EMAIL_B: otherEmail, PIN2MAP_PILOT_PASSWORD_B: otherPassword,
    PIN2MAP_PILOT_PUBLISHABLE_KEY: publishableKey } = process.env;
  if (!url || !publishableKey || !email || !password || !otherEmail || !otherPassword) {
    throw Error("Set the pilot project and both test accounts");
  }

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

    const foreign = await remote.signIn(otherEmail, otherPassword);
    assert.notEqual(foreign.userId, first.userId);
    const gpxBrowser = await chromium.launch();
    try {
      const gpxSender = await gpxBrowser.newContext({ serviceWorkers: "block" });
      const gpxReceiver = await browserB.newContext({ serviceWorkers: "block" });
      const delayed = await browserB.newContext({ serviceWorkers: "block" });
      await verifyGpx({ sender: await openReplica(gpxSender), receiver: await openReplica(gpxReceiver),
        delayedReceiver: await openReplica(delayed), remote, owner: first, reader: second, foreign });
    } finally { await gpxBrowser.close(); }
    console.log("Hosted GPX pilot passed: upload retry, versioned replacement and removal, delayed replay and foreign account denial");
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
