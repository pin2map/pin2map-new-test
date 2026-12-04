"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const { createSupabasePilot } = require("../adapters/sync/supabase-pilot");
const { emptyReplica, applyBatches, prepare } = require("../application/sync-pilot");

const origin = "http://localhost:8765";
const files = [
  "domain/project-change-journal.js",
  "adapters/storage/indexeddb-project-store.js",
  "application/sync-pilot.js"
];

async function openReplica(browser) {
  const page = await browser.newPage({ serviceWorkers: "block" });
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
  const browserA = await chromium.launch();
  try {
    const browserB = await webkit.launch();
    try {
      const sender = await openReplica(browserA);
      const receiver = await openReplica(browserB);
      assert.equal(await snapshot(receiver), undefined);

      const projectId = randomUUID();
      await remote.createProject(first.token, projectId);
      const initial = prepare(await journal(sender, true), emptyReplica());
      const submit = batch => remote.submit(first.token, projectId, batch.id, batch.operations);
      assert.equal(await submit(initial), 1);

      const baseline = await remote.read(second.token, projectId, 0);
      await receive(receiver, baseline);
      const checkpoint = applyBatches(emptyReplica(), baseline);
      assert.equal(checkpoint.layers[0].visible, true);

      const edit = prepare(await journal(sender, false), checkpoint);
      assert.equal(edit.operations.length, 1);
      assert.equal(edit.operations[0].expectedVersion, 1);
      assert.equal(await submit(edit), 2);
      assert.equal(await submit(edit), 2);
      const stale = prepare(await journal(sender, true), checkpoint);
      await assert.rejects(submit(stale), { status: 409 });

      const update = await remote.read(second.token, projectId, checkpoint.cursor);
      assert.equal(update.length, 1);
      await receive(receiver, update);
      await receiver.reload();
      const persisted = await snapshot(receiver);
      assert.equal(persisted.pilotReplica.cursor, 2);
      assert.equal(persisted.pilotReplica.versions.upsert, 2);
      assert.equal(persisted.layers[0].visible, false);
      assert.deepEqual(await remote.read(second.token, projectId, 2), []);
      console.log("Hosted sync pilot passed: Chromium journal to Supabase HTTPS to WebKit IndexedDB");
    } finally { await browserB.close(); }
  } finally { await browserA.close(); }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
