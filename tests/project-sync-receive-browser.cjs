"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { chromium, webkit, devices } = require("playwright");

const base = new URL(process.env.PIN2MAP_TEST_URL || "http://127.0.0.1:8765/preview/");
const pilot = new URL("?sync-test", base).href;
const host = "https://btdpjpxdgpfzrovdwyot.supabase.co";
const hosted = process.argv.includes("--hosted");
const projectId = randomUUID();
const credentials = hosted
  ? [process.env.PIN2MAP_PILOT_EMAIL_A, process.env.PIN2MAP_PILOT_PASSWORD_A,
    process.env.PIN2MAP_PILOT_PUBLISHABLE_KEY]
  : ["pilot@example.invalid", "synthetic-test-password", "sb_publishable_synthetic"];
const layer = { id: "private", name: "Privat", visible: true };
const pin = { id: "test-pin", name: "Empfangener Testpin", layerId: "private", lat: 0, lng: 0 };
const operations = [["layers", layer], ["pins", pin]].map(([collection, value]) => ({
  collection, type: "upsert", id: value.id, value, expectedVersion: 0
}));

async function run() {
  let send, prepared;
  if (hosted) {
    if (!credentials.every(Boolean)) throw Error("Set pilot account A and publishable key");
    const { createSupabasePilot } = require("../adapters/sync/supabase-pilot");
    const [email, password, publishableKey] = credentials;
    const remote = createSupabasePilot({ url: host + "/", publishableKey, fetch });
    const { token } = await remote.signIn(email, password);
    await remote.createProject(token, projectId);
    send = batch => remote.submit(token, projectId, batch.id, batch.operations);
    assert.equal(Number(await send({ id: randomUUID(), operations })), 1);
  }
  for (const [engine, device] of [[chromium, "iPhone 13"], [webkit, "iPad (gen 7)"]]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ ...devices[device], defaultBrowserType: undefined,
        serviceWorkers: "block", ignoreHTTPSErrors: true });
      let requests = 0;
      page.on("request", request => {
        if (new URL(request.url()).origin === host) requests++;
      });
      if (!hosted) {
        await page.exposeFunction("recordPilotRequest", () => { requests++; });
        await page.addInitScript(({ host, projectId, operations }) => {
          const fetch = window.fetch.bind(window);
          window.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            if (url.origin !== host) return fetch(input, options);
            await window.recordPilotRequest();
            if (url.pathname === "/auth/v1/token") {
              return Response.json({ access_token: "mock-token", user: { id: "test-user" } });
            }
            if (url.pathname === "/rest/v1/sync_batches" &&
                url.searchParams.get("project_id") === "eq." + projectId &&
                url.searchParams.get("cursor") === "gt.0" &&
                new Headers(options.headers).get("authorization") === "Bearer mock-token") {
              return Response.json([{ cursor: 1, operations }]);
            }
            return Response.json({}, { status: 400 });
          };
        }, { host, projectId, operations });
      }
      const navigate = url => page.goto(url, { waitUntil: "domcontentloaded" });
      const waitReady = () => page.locator("html[data-pin2map-ready=true]").waitFor();
      const form = async (target = projectId) => {
        await page.getByLabel("Projektcode").fill(target);
        await page.getByLabel("E-Mail des Testkontos").fill(credentials[0]);
        await page.getByLabel("Passwort", { exact: true }).fill(credentials[1]);
        await page.getByLabel("Supabase Publishable Key").fill(credentials[2]);
        await page.getByRole("button", { name: "Serverstand prüfen" }).click();
      };
      const stored = () => page.evaluate(async () => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try { return await store.loadProject(); }
        finally { store.close(); }
      });
      await navigate(base.href);
      await waitReady();
      assert.equal(await page.getByRole("dialog", { name: "Sync-Testprojekt abrufen" }).count(), 0);
      assert.equal(requests, 0);
      await navigate(pilot);
      await form();
      await page.getByText("Serverstand 1 · 1 Ebene · 1 Pin · 0 Flächen · 0 Flüsse", { exact: true }).waitFor();
      assert.equal(await page.getByLabel("Passwort", { exact: true }).inputValue(), "");
      assert.equal(await page.getByLabel("Supabase Publishable Key").inputValue(), "");
      assert.equal(await stored(), undefined);
      await page.getByRole("button", { name: "Schließen", exact: true }).click();
      assert.equal(await stored(), undefined);
      await navigate(pilot);
      await form();
      await page.getByRole("button", { name: "Projekt übernehmen" }).click();
      await page.waitForURL(base.href);
      await waitReady();
      assert.deepEqual((await stored()).pins, [pin]);
      const before = requests;
      await navigate(pilot);
      await form(randomUUID());
      await page.getByText("Dieses Browserprofil hat bereits einen lokalen oder anders gebundenen Projektstand.").waitFor();
      assert.equal(requests, before);
      assert.deepEqual((await stored()).pins, [pin]);
      const localPin = { ...pin, id: "local-pin", name: "Lokaler Testpin" };
      const localProject = { layers: [layer], pins: [localPin] };
      await page.evaluate(async project => {
        let store = await Pin2MapIndexedDBProjectStore.open();
        await store.reset();
        store.close();
        store = await Pin2MapIndexedDBProjectStore.open();
        try {
          await store.saveJournaledProject(project, {
            ...Pin2MapProjectChangeJournal, createId: () => crypto.randomUUID()
          });
          await store.saveViewport({ lat: 1, lng: 1, zoom: 8 });
        } finally { store.close(); }
      }, localProject);
      await navigate(pilot);
      await page.getByLabel("Vorhandenes lokales Testprojekt für die Übernahme sichern").check();
      await form();
      await page.getByRole("button", { name: "Sichern und Projekt übernehmen" }).waitFor();
      assert.deepEqual((await stored()).pins, [localPin]);
      await page.getByRole("button", { name: "Sichern und Projekt übernehmen" }).click();
      await page.waitForURL(base.href);
      await waitReady();
      assert.deepEqual((await stored()).pins, [pin]);
      const requestsBeforeRestore = requests;
      await navigate(pilot);
      await page.getByRole("button", { name: "Lokale Sicherung wiederherstellen" }).click();
      await page.waitForURL(base.href);
      await waitReady();
      assert.equal(requests, requestsBeforeRestore);
      const restored = await stored();
      assert.deepEqual(restored.pins, [localPin]);
      assert.equal(restored.viewport.zoom, 8);
      const journal = await page.evaluate(async () => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try {
          await store.saveJournaledProject(await store.loadProject(), {
            ...Pin2MapProjectChangeJournal, createId: () => crypto.randomUUID()
          });
          return { first: await store.loadJournalEntry(1), backup: await store.loadSyncBackup() };
        } finally { store.close(); }
      });
      assert.equal(journal.backup, false);
      assert.ok(journal.first.operations.some(op => op.id === localPin.id));
      await navigate(pilot);
      await page.getByLabel("Vorhandenes lokales Testprojekt für die Übernahme sichern").check();
      await form();
      await page.getByRole("button", { name: "Sichern und Projekt übernehmen" }).click();
      await page.waitForURL(base.href);
      await waitReady();
      await page.evaluate(async () => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try {
          const project = await store.loadProject();
          project.pins[0].name = "Änderung nach Übernahme";
          await store.saveProject(project);
        } finally { store.close(); }
      });
      const prepareSend = id => page.evaluate(async projectId => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try { return await Pin2MapProjectSyncReplay.prepareSend({ store, projectId }); }
        finally { store.close(); }
      }, id);
      const pending = await prepareSend(projectId);
      assert.match(pending.id, /^[0-9a-f-]{36}$/);
      assert.deepEqual(pending.operations, [{
        collection: "pins", id: pin.id, type: "upsert",
        value: { ...pin, name: "Änderung nach Übernahme" }, expectedVersion: 1
      }]);
      await page.reload();
      await waitReady();
      await page.evaluate(async () => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try {
          const project = await store.loadProject();
          project.pins[0].name = "Spätere lokale Änderung";
          await store.saveProject(project);
        } finally { store.close(); }
      });
      assert.deepEqual(await prepareSend(projectId), pending);
      prepared = pending;
      await navigate(pilot);
      await page.getByRole("button", { name: "Lokale Sicherung wiederherstellen" }).click();
      await page.getByText("Der aktuelle Projektstand wurde geändert. Die lokale Sicherung bleibt erhalten.").waitFor();
      assert.equal((await stored()).pins[0].name, "Spätere lokale Änderung");
      assert.ok(await page.evaluate(async () => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        try { return await store.loadSyncBackup(); }
        finally { store.close(); }
      }));
      console.log(engine.name(), "login, confirmation, occupied profile protection, backup, restoration and persistent outbox");
    } finally { await browser.close(); }
  }
  if (send) {
    assert.equal(Number(await send(prepared)), 2);
    assert.equal(Number(await send(prepared)), 2);
    console.log("Hosted retry returned the same receipt for the stored batch");
  }
}

run().catch(error => { console.error(hosted ? error.message.split("\n")[0] : error); process.exitCode = 1; });
