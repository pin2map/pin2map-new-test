"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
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
const pin = { id: "test-pin", name: "Empfangener Testpin", layerId: "private", lat: 48.7758, lng: 9.1829 };
const track = '<gpx version="1.1" creator="pin2map pilot"><trk><name>Testtrack</name><trkseg>' +
  '<trkpt lat="48.7758" lon="9.1829"/><trkpt lat="48.7768" lon="9.1839"/></trkseg></trk></gpx>';
const operations = [["layers", layer], ["pins", pin]].map(([collection, value]) => ({
  collection, type: "upsert", id: value.id, value, expectedVersion: 0
}));

async function run() {
  let send, readRemote, prepared;
  if (hosted) {
    if (!credentials.every(Boolean)) throw Error("Set pilot account A and publishable key");
    const { createSupabasePilot } = require("../adapters/sync/supabase-pilot");
    const [email, password, publishableKey] = credentials;
    const remote = createSupabasePilot({ url: host + "/", publishableKey, fetch });
    const { token } = await remote.signIn(email, password);
    await remote.createProject(token, projectId);
    send = batch => remote.submit(token, projectId, batch.id, batch.operations);
    readRemote = cursor => remote.read(token, projectId, cursor);
    assert.equal(Number(await send({ id: randomUUID(), operations })), 1);
  }
  for (const [engine, device] of [[chromium, "iPhone 13"], [webkit, "iPad (gen 7)"]]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ ...devices[device], defaultBrowserType: undefined,
        serviceWorkers: "block", ignoreHTTPSErrors: true });
      let requests = 0;
      let sentBatch;
      const serverChanges = [];
      let gpxText;
      let failUpload = true;
      let manualSend = false;
      page.on("request", request => {
        if (new URL(request.url()).origin === host) requests++;
      });
      if (!hosted) {
        await page.exposeFunction("pilotFixture", (path, params, authorization, body) => {
          requests++;
          if (path === "/auth/v1/token") {
            return { access_token: "mock-token", refresh_token: "mock-refresh", user: { id: "test-user" } };
          }
          if (authorization !== "Bearer mock-token") return undefined;
          if (path === "/rest/v1/rpc/apply_sync_batch" && manualSend && body.p_project === projectId) {
            const cursor = Math.max(sentBatch?.cursor ?? 3, serverChanges.at(-1)?.cursor ?? 0) + 1;
            const attachment = body.p_operations.find(op => op.value?.gpxReference);
            if (attachment && !gpxText) return undefined;
            sentBatch = { cursor, batch_id: body.p_batch, operations: body.p_operations };
            return cursor;
          }
          if (path === "/rest/v1/sync_batches" && params.project_id === "eq." + projectId) {
            if (params.cursor === "gt.0") return [{ cursor: 1, operations }];
            if (manualSend) return [sentBatch, ...serverChanges].filter(batch =>
              batch && batch.cursor > Number(params.cursor.slice(3))).sort((a, b) => a.cursor - b.cursor);
          }
          if (path.startsWith("/storage/v1/object/")) {
            if (typeof body === "string") {
              if (failUpload) return undefined;
              gpxText = body;
              return {};
            }
            if (gpxText) return { gpxText };
          }
        });
        await page.addInitScript(host => {
          const fetch = window.fetch.bind(window);
          window.fetch = async (input, options) => {
            const url = new URL(input, location.href);
            if (url.origin !== host) return fetch(input, options);
            const data = await window.pilotFixture(url.pathname, Object.fromEntries(url.searchParams),
              new Headers(options.headers).get("authorization"),
              typeof options.body === "string" ? JSON.parse(options.body)
                : options.body ? new TextDecoder().decode(options.body) : null);
            if (data?.gpxText) return new Response(data.gpxText);
            return data === undefined ? Response.json({}, { status: 400 }) : Response.json(data);
          };
        }, host);
      }
      const navigate = url => page.goto(url, { waitUntil: "domcontentloaded" });
      const waitReady = () => page.locator("html[data-pin2map-ready=true]").waitFor();
      const form = async (target = projectId, action = "Serverstand prüfen", tab = page) => {
        await tab.getByLabel("Projektcode").fill(target);
        await tab.getByLabel("E-Mail des Testkontos").fill(credentials[0]);
        await tab.getByLabel("Passwort", { exact: true }).fill(credentials[1]);
        await tab.getByLabel("Supabase Publishable Key").fill(credentials[2]);
        await tab.getByRole("button", { name: action }).click();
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
          await store.saveViewport({ lat: 48.7758, lng: 9.1829, zoom: 8 });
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
      const liveReceipt = hosted && engine === webkit;
      if (liveReceipt) {
        await page.exposeFunction("readPilotTestFeed", readRemote);
        await page.exposeFunction("submitPilotTestBatch", send);
      }
      const acknowledged = await page.evaluate(async ({ projectId, pending, liveReceipt }) => {
        const store = await Pin2MapIndexedDBProjectStore.open();
        const { sendPending, prepareSend } = Pin2MapProjectSyncReplay;
        let feed = [];
        let submits = 0;
        let useRemote = false;
        const read = async (_id, cursor) => useRemote
          ? window.readPilotTestFeed(cursor)
          : feed.filter(batch => batch.cursor > cursor);
        const accepted = { cursor: 2, batch_id: pending.id, operations: pending.operations };
        const send = () => sendPending({ store, projectId, read, submit: async () => {
          submits++;
          if (useRemote) await window.submitPilotTestBatch(pending);
          else feed = [accepted];
          throw Error("Lost receipt");
        }});
        try {
          feed = [{ ...accepted, batch_id: "unrelated" }];
          try { await send(); throw Error("Expected intervening change"); }
          catch (error) { if (!error.message.includes("intervening changes")) throw error; }
          if (submits) throw Error("Sent over an intervening change");
          feed = [];
          useRemote = liveReceipt;
          try { await send(); throw Error("Expected a lost receipt"); }
          catch (error) { if (error.message !== "Lost receipt") throw error; }
          const stillPending = await prepareSend({ store, projectId });
          const confirmed = await send();
          const next = await prepareSend({ store, projectId });
          if (liveReceipt) await window.submitPilotTestBatch(next);
          useRemote = false;
          feed = [{ cursor: 3, batch_id: next.id, operations: next.operations }];
          await send();
          return { confirmed, stillPending, submits, next,
            clean: await store.loadSyncReceiveBase(projectId),
            queued: await prepareSend({ store, projectId }) };
        } finally { store.close(); }
      }, { projectId, pending, liveReceipt });
      assert.deepEqual(acknowledged.stillPending, pending);
      assert.equal(acknowledged.submits, 1);
      assert.equal(acknowledged.confirmed.cursor, 2);
      assert.equal(acknowledged.clean.checkpoint.cursor, 3);
      assert.equal(acknowledged.queued, undefined);
      assert.notEqual(acknowledged.next.id, pending.id);
      assert.deepEqual(acknowledged.next.operations, [{
        ...pending.operations[0], expectedVersion: 2,
        value: { ...pin, name: "Spätere lokale Änderung" }
      }]);
      assert.equal((await stored()).pins[0].name, "Spätere lokale Änderung");
      if (!hosted || liveReceipt) {
        manualSend = true;
        await page.getByRole("button", { name: "Schließen", exact: true }).click();
        await navigate(base.href);
        await waitReady();
        const marker = page.locator("#map .leaflet-marker-icon.pin-icon");
        await marker.first().click();
        await page.locator("#pinName").fill("Manuell gesendet");
        await page.locator("#pinName").blur();
        let savedName;
        for (let attempt = 0; attempt < 30; attempt++) {
          savedName = (await stored()).pins[0].name;
          if (savedName === "Manuell gesendet") break;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.equal(savedName, "Manuell gesendet");
        await navigate(pilot);
        const beforeWrongProject = requests;
        await form(randomUUID(), "Lokale Änderungen senden");
        await page.getByText("Übernimm dieses Testprojekt zuerst in die Karten-App.").waitFor();
        assert.equal(requests, beforeWrongProject);
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Server bestätigt · Stand 4", { exact: true }).waitFor();
        const transmitted = hosted ? (await readRemote(3))[0] : sentBatch;
        assert.ok(transmitted.operations.some(op =>
          op.id === pin.id && op.value?.name === "Manuell gesendet" && op.expectedVersion === 3));
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Keine lokalen Änderungen zum Senden.", { exact: true }).waitFor();
        await page.evaluate(async track => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            const { gpxAttachment } = Pin2MapProjectTransfer.gpxRead(track, DOMParser, {
              filename: "Testtrack.gpx", startPinOnly: true
            }).project.pins[0];
            project.pins[0].gpxAttachment = gpxAttachment;
            await store.saveProject(project);
          } finally { store.close(); }
        }, track);
        if (!hosted) {
          await form(projectId, "Lokale Änderungen senden");
          await page.getByText("Aktion nicht abgeschlossen. Prüfe Testkonto, Projektcode und Verbindung.").waitFor();
          assert.equal(sentBatch.cursor, 4);
          failUpload = false;
        }
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Server bestätigt · Stand 5", { exact: true }).waitFor();
        const withAttachment = hosted ? (await readRemote(4))[0] : sentBatch;
        const attached = withAttachment.operations.find(op => op.id === pin.id).value;
        assert.match(attached.gpxReference.sha256, /^[0-9a-f]{64}$/);
        assert.equal(attached.gpxAttachment, undefined);
        assert.equal((await stored()).pins[0].gpxAttachment.sourceGpx, track);
        if (!hosted) assert.equal(gpxText, track);
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Keine lokalen Änderungen zum Senden.", { exact: true }).waitFor();
        await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            project.pins[0].name = "Lokale Fassung";
            project.pins[0].lat = 48.7768;
            await store.saveProject(project);
          } finally { store.close(); }
        });
        const addRemote = async (operations, cursor) => {
          const id = randomUUID();
          if (hosted) assert.equal(Number(await send({ id, operations })), cursor);
          else serverChanges.push({ cursor, batch_id: id, operations });
        };
        const independent = { ...pin, id: "another-pin", name: "Anderer Serverpin" };
        await addRemote([{ collection: "pins", id: independent.id, type: "upsert",
          value: independent, expectedVersion: 0 }], 6);
        await form(projectId, "Lokale Änderungen senden");
        const comparison = page.getByRole("region", { name: "Änderungen vergleichen" });
        await comparison.getByText("Serverstand 6. Die Änderungen betreffen unterschiedliche Einträge.").waitFor();
        await comparison.getByText(/Anderer Serverpin/).waitFor();
        const conflicted = { ...attached, name: "Serverfassung", lng: 9.1839 };
        await addRemote([{ collection: "pins", id: pin.id, type: "upsert",
          value: conflicted, expectedVersion: 5 }], 7);
        await form(projectId, "Lokale Änderungen senden");
        await comparison.getByText("Serverstand 7. Mindestens ein Eintrag wurde auf beiden Seiten geändert.").waitFor();
        assert.match(await comparison.locator("#syncReceiveLocalChanges").innerText(), /Lokale Fassung.*48,7768.*auf beiden Seiten geändert/);
        assert.match(await comparison.locator("#syncReceiveServerChanges").innerText(), /Serverfassung.*9,1839.*auf beiden Seiten geändert/);
        assert.equal((await stored()).pins[0].name, "Lokale Fassung");
        if (hosted) assert.deepEqual(await readRemote(7), []);
        else assert.equal(sentBatch.cursor, 5);
        const laterServer = { ...conflicted, name: "Neuere Serverfassung" };
        await addRemote([{ collection: "pins", id: pin.id, type: "upsert",
          value: laterServer, expectedVersion: 6 }], 8);
        await comparison.getByRole("button", { name: "Serverfassung übernehmen" }).click();
        await page.getByText("Der lokale oder der Serverstand hat sich geändert. Prüfe die Fassungen erneut.").waitFor();
        assert.equal((await stored()).pins[0].name, "Lokale Fassung");
        await form(projectId, "Lokale Änderungen senden");
        await comparison.getByText(/Neuere Serverfassung/).waitFor();
        await comparison.getByRole("button", { name: "Lokale Fassung weiterbearbeiten" }).click();
        await page.waitForURL(base.href);
        await waitReady();
        const rebased = await stored();
        assert.equal(rebased.pins.find(item => item.id === pin.id).name, "Lokale Fassung");
        assert.ok(rebased.pins.some(item => item.id === independent.id));
        await navigate(pilot);
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Server bestätigt · Stand 9", { exact: true }).waitFor();
        const resent = hosted ? (await readRemote(8))[0] : sentBatch;
        assert.equal(resent.operations.find(op => op.id === pin.id).expectedVersion, 7);

        await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            project.pins.find(pin => pin.id === "test-pin").name = "Weitere lokale Fassung";
            await store.saveProject(project);
          } finally { store.close(); }
        });
        await addRemote([{ collection: "pins", id: pin.id, type: "upsert",
          value: { ...laterServer, name: "Übernommene Serverfassung" }, expectedVersion: 8 }], 10);
        await form(projectId, "Lokale Änderungen senden");
        await comparison.getByText(/Übernommene Serverfassung/).waitFor();
        await comparison.getByRole("button", { name: "Serverfassung übernehmen" }).click();
        await page.waitForURL(base.href);
        await waitReady();
        assert.equal((await stored()).pins.find(item => item.id === pin.id).name, "Übernommene Serverfassung");
        assert.equal((await stored()).pins.find(item => item.id === pin.id).gpxAttachment.sourceGpx, track);
        if (hosted) assert.deepEqual(await readRemote(10), []);
        else assert.equal(sentBatch.cursor, 9);
        await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            project.pins.find(pin => pin.id === "test-pin").name = "Entwurf vor Serverlöschung";
            await store.saveProject(project);
          } finally { store.close(); }
        });
        await addRemote([{ collection: "pins", id: pin.id, type: "delete", expectedVersion: 9 }], 11);
        await navigate(pilot);
        await form(projectId, "Lokale Änderungen senden");
        await comparison.getByText(/Entwurf vor Serverlöschung/).waitFor();
        await comparison.getByText(/gelöscht/).waitFor();
        assert.equal(await comparison.getByRole("button", { name: "Lokale Fassung weiterbearbeiten" }).count(), 0);
        await comparison.getByRole("button", { name: "Löschung übernehmen und Entwurf sichern" }).click();
        await page.waitForURL(base.href);
        await waitReady();
        assert.deepEqual((await stored()).pins, [independent]);
        const beforeDrafts = requests;
        await navigate(pilot);
        await page.getByRole("button", { name: "Lokale Konfliktentwürfe ansehen" }).click();
        await page.getByText("Lokal gesicherte Entwürfe · Entwurf vor Serverlöschung").waitFor();
        assert.equal(requests, beforeDrafts);
        const drafts = await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try { return await store.loadSyncPinDrafts(); }
          finally { store.close(); }
        });
        assert.equal(drafts.length, 1);
        assert.equal(drafts[0].cursor, 11);
        assert.equal(drafts[0].pin.gpxAttachment.sourceGpx, track);
        if (engine === chromium) {
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Konfliktentwürfe herunterladen" }).click()
          ]);
          const backup = JSON.parse(await readFile(await download.path(), "utf8"));
          assert.deepEqual(backup, { format: "pin2map-sync-conflict-drafts", version: 1, drafts });
        }
        if (hosted) assert.deepEqual(await readRemote(11), []);
        else assert.equal(sentBatch.cursor, 9);
        await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            project.pins[0].name = "Unabhängig lokal geändert";
            await store.saveProject(project);
          } finally { store.close(); }
        });
        const remoteAddition = { ...pin, id: "remote-addition", name: "Unabhängig hinzugefügt", lat: 49.8, lng: 10.1 };
        await addRemote([{ collection: "pins", id: remoteAddition.id, type: "upsert",
          value: remoteAddition, expectedVersion: 0 }], 12);
        await form(projectId, "Lokale Änderungen senden");
        await comparison.getByText("Serverstand 12. Die Änderungen betreffen unterschiedliche Einträge.").waitFor();
        await comparison.getByRole("button", { name: "Änderungen zusammenführen" }).click();
        await page.waitForURL(base.href);
        await waitReady();
        const merged = await stored();
        assert.deepEqual(merged.pins, [{ ...independent, name: "Unabhängig lokal geändert" }, remoteAddition]);
        if (hosted) assert.deepEqual(await readRemote(12), []);
        else assert.equal(sentBatch.cursor, 9);
        await navigate(pilot);
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Server bestätigt · Stand 13", { exact: true }).waitFor();
        const mergedSend = hosted ? (await readRemote(12))[0] : sentBatch;
        assert.deepEqual(mergedSend.operations.map(({ id, expectedVersion }) => [id, expectedVersion]),
          [[independent.id, 1]]);
        await page.evaluate(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try {
            const project = await store.loadProject();
            project.pins[0].name = "Nach Wiederverbindung bestätigt";
            await store.saveProject(project);
          } finally { store.close(); }
          const fetch = window.fetch.bind(window);
          window.retryTestSubmits = 0;
          window.fetch = async (input, options) => {
            const response = await fetch(input, options);
            if (new URL(input, location.href).pathname === "/rest/v1/rpc/apply_sync_batch" &&
                ++window.retryTestSubmits === 1) {
              await response.body?.cancel();
              throw new TypeError("Simulated connection loss after server commit");
            }
            return response;
          };
        });
        await page.getByLabel("Bei Wiederverbindung erneut senden, solange dieser Dialog offen ist").check();
        await form(projectId, "Lokale Änderungen senden");
        await page.getByText("Lokal gespeichert · wartet auf Wiederverbindung.").waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await page.getByText("Server bestätigt · Stand 14", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.retryTestSubmits), 1);
        await navigate(pilot);
        await page.evaluate(() => {
          const fetch = window.fetch.bind(window);
          window.autoRefreshAttempts = 0;
          window.autoSubmitAttempts = 0;
          window.rejectAutoHistory = false;
          window.fetch = (input, options) => {
            const url = new URL(input, location.href);
            if (url.pathname === "/rest/v1/rpc/apply_sync_batch") window.autoSubmitAttempts++;
            if (url.pathname === "/rest/v1/sync_batches" && window.rejectAutoHistory) {
              window.rejectAutoHistory = false;
              return Promise.resolve(new Response(null, { status: 401 }));
            }
            if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
              window.autoRefreshAttempts++;
            }
            return fetch(input, options);
          };
        });
        await page.waitForFunction(() => {
          const { projectCode, key } = document.querySelector("#syncReceiveForm").elements;
          return Boolean(projectCode.value && key.value);
        });
        assert.equal(await page.getByLabel("Projektcode").inputValue(), projectId);
        assert.equal(await page.getByLabel("Supabase Publishable Key").evaluate(
          (field, expected) => field.value === expected, credentials[2]), true);
        assert.equal(await page.getByLabel("Passwort", { exact: true }).inputValue(), "");
        await form(projectId, "Automatische Testsynchronisierung starten");
        const autoStatus = page.locator("#syncAutoSendStatus");
        await autoStatus.getByText("Automatische Testsynchronisierung aktiv").waitFor();
        await waitReady();
        await page.locator("#map .leaflet-marker-icon.pin-icon").first().click();
        await page.locator("#pinName").fill("Vorläufiger Testname");
        await page.waitForFunction(async () => {
          const store = await Pin2MapIndexedDBProjectStore.open();
          try { return (await store.loadProject()).pins.some(pin => pin.name === "Vorläufiger Testname"); }
          finally { store.close(); }
        });
        // A typing pause is longer than the local autosave delay.
        await page.waitForTimeout(800);
        assert.equal(await page.evaluate(() => window.autoSubmitAttempts), 0);
        assert.equal(await autoStatus.textContent(), "Automatische Testsynchronisierung aktiv");
        const previousRequests = requests;
        await page.evaluate(() => {
          Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
        });
        await page.locator("#pinName").fill("Automatisch aus der Karte");
        await page.locator("#pinName").blur();
        await autoStatus.getByText("Offline. Änderungen bleiben lokal gespeichert.").waitFor();
        assert.equal(requests, previousRequests);
        await page.evaluate(() => {
          delete navigator.onLine;
          window.rejectAutoHistory = true;
          window.dispatchEvent(new Event("online"));
        });
        await autoStatus.getByText("Automatischer Testversand · Server bestätigt · Stand 15").waitFor();
        assert.equal(await page.evaluate(() => window.autoRefreshAttempts), 1);
        assert.equal(await page.evaluate(() => window.autoSubmitAttempts), 1);
        const automatic = hosted ? (await readRemote(14))[0] : sentBatch;
        assert.ok(automatic.operations.some(op => op.value?.name === "Automatisch aus der Karte"));
        await page.locator("#closePin").click();
        const renamedPin = (await stored()).pins.find(item => item.name !== "Automatisch aus der Karte");
        assert.ok(renamedPin);
        const versions = hosted ? await readRemote(0) : [...serverChanges, sentBatch];
        const writes = versions.flatMap(batch => batch.operations).filter(op => op.id === renamedPin.id);
        const remoteName = { ...renamedPin, name: "Direkt übernommen" };
        await addRemote([{ collection: "pins", id: remoteName.id, type: "upsert",
          value: remoteName, expectedVersion: writes.at(-1).expectedVersion + 1 }], 16);
        await autoStatus.getByText("Serveränderungen übernommen · Stand 16").waitFor();
        assert.equal(await page.evaluate(() => window.autoSubmitAttempts), 1);
        assert.equal((await stored()).pins.find(item => item.id === remoteName.id).name, remoteName.name);
        await page.getByText(remoteName.name, { exact: false }).first().waitFor();
        const watchedPin = { ...pin, id: "watched-server-pin", name: "Von der Serverprüfung erkannt", lat: 48.5 };
        await addRemote([{ collection: "pins", id: watchedPin.id, type: "upsert",
          value: watchedPin, expectedVersion: 0 }], 17);
        await autoStatus.getByText("Serveränderungen übernommen · Stand 17").waitFor();
        assert.equal(await page.evaluate(() => window.autoSubmitAttempts), 1);
        assert.deepEqual((await stored()).pins.find(item => item.id === watchedPin.id), watchedPin);
        const movedPin = { ...watchedPin, lat: watchedPin.lat + 0.1, lng: watchedPin.lng + 0.1 };
        await addRemote([{ collection: "pins", id: movedPin.id, type: "upsert",
          value: movedPin, expectedVersion: 1 }], 18);
        await autoStatus.getByText("Serveränderungen übernommen · Stand 18").waitFor();
        assert.equal(await page.evaluate(() => window.autoSubmitAttempts), 1);
        assert.deepEqual((await stored()).pins.find(item => item.id === movedPin.id), movedPin);
        const visibleMarker = await page.locator("#map .leaflet-marker-icon.pin-icon").evaluateAll(markers =>
          markers.flatMap(marker => {
            const rect = marker.getBoundingClientRect();
            const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            return marker.contains(document.elementFromPoint(x, y)) ? [{ x, y }] : [];
          })[0]);
        assert.ok(visibleMarker, "Expected a pin outside the map controls");
        await page.mouse.click(visibleMarker.x, visibleMarker.y);
        await page.locator("#pinName").waitFor();
        const editorName = await page.locator("#pinName").inputValue();
        const deferredPin = { ...movedPin, lat: movedPin.lat + 0.1 };
        await addRemote([{ collection: "pins", id: deferredPin.id, type: "upsert",
          value: deferredPin, expectedVersion: 2 }], 19);
        await autoStatus.getByText("Neuer Testprojektstand · Stand 19").waitFor();
        assert.equal(await page.locator("#pinName").inputValue(), editorName);
        assert.deepEqual((await stored()).pins.find(item => item.id === movedPin.id), movedPin);
        if (hosted) {
          await page.getByRole("button", { name: "Serverstand ansehen" }).click();
          await Promise.all([
            page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
            page.getByRole("button", { name: "Projekt übernehmen", exact: true }).click()
          ]);
          await waitReady();
          const area = {
            id: "synthetic-polygon", name: "Synthetische Sync-Fläche", layerId: "private", kind: "area",
            geometry: { type: "Polygon", coordinates: [[[9.15, 48.75], [9.25, 48.75], [9.25, 48.85], [9.15, 48.75]]] }
          };
          // Seed the same local persistence boundary used by the geometry editor.
          await page.evaluate(async area => {
            const store = await Pin2MapIndexedDBProjectStore.open();
            try {
              const project = await store.loadProject();
              project.areas.push(area);
              await store.saveProject(project);
            } finally { store.close(); }
          }, area);
          await navigate(pilot);
          await form(projectId, "Lokale Änderungen senden");
          await page.getByText("Server bestätigt · Stand 20", { exact: true }).waitFor();
          const [batch] = await readRemote(19);
          assert.deepEqual(batch.operations, [{
            collection: "areas", type: "upsert", id: area.id, value: area, expectedVersion: 0
          }]);

          const receiver = await browser.newPage({ ...devices[device], defaultBrowserType: undefined,
            serviceWorkers: "block", ignoreHTTPSErrors: true });
          try {
            await receiver.goto(pilot, { waitUntil: "domcontentloaded" });
            await form(projectId, "Serverstand prüfen", receiver);
            await receiver.getByText("Serverstand 20 · 1 Ebene · 3 Pins · 1 Fläche · 0 Flüsse").waitFor();
            await receiver.getByRole("button", { name: "Projekt übernehmen", exact: true }).click();
            await receiver.waitForURL(base.href);
            await receiver.locator("#map .leaflet-overlay-pane path").first().waitFor();
            await receiver.locator(".p2m-area-name-label").filter({ hasText: area.name }).waitFor();
            const received = await receiver.evaluate(async () => {
              const store = await Pin2MapIndexedDBProjectStore.open();
              try { return (await store.loadProject()).areas[0]; }
              finally { store.close(); }
            });
            assert.deepEqual(received.geometry, area.geometry);
            assert.equal(received.layerId, area.layerId);
            console.log("Hosted polygon send, takeover in a separate profile and map rendering");

            const localArea = { ...area, name: "Flächenfassung lokal",
              geometry: { type: "Polygon", coordinates: [[[9.15, 48.75], [9.28, 48.75], [9.25, 48.85], [9.15, 48.75]]] } };
            const serverArea = { ...area, name: "Flächenfassung Server",
              geometry: { type: "Polygon", coordinates: [[[9.15, 48.75], [9.25, 48.75], [9.25, 48.89], [9.15, 48.75]]] } };
            const saveArea = (tab, version) => tab.evaluate(async value => {
              const store = await Pin2MapIndexedDBProjectStore.open();
              try {
                const project = await store.loadProject();
                const index = project.areas.findIndex(item => item.id === value.id);
                if (index < 0) throw new Error("Missing synthetic area");
                project.areas[index] = value;
                await store.saveProject(project);
              } finally { store.close(); }
            }, version);
            await saveArea(receiver, localArea);
            await saveArea(page, serverArea);
            await navigate(pilot);
            await form(projectId, "Lokale Änderungen senden");
            await page.getByText("Server bestätigt · Stand 21", { exact: true }).waitFor();
            await receiver.goto(pilot, { waitUntil: "domcontentloaded" });
            await form(projectId, "Lokale Änderungen senden", receiver);
            const areaConflict = receiver.getByRole("region", { name: "Änderungen vergleichen" });
            await areaConflict.getByText(/Flächenfassung lokal.*auf beiden Seiten geändert/).waitFor();
            await areaConflict.getByText(/Flächenfassung Server.*auf beiden Seiten geändert/).waitFor();
            const outlines = areaConflict.getByRole("img", { name: "Lokaler Umriss gestrichelt, Serverumriss durchgezogen" });
            await outlines.waitFor();
            const paths = await outlines.locator("path").evaluateAll(nodes => nodes.map(node => ({
              d: node.getAttribute("d"), dash: getComputedStyle(node).strokeDasharray
            })));
            assert.equal(paths.length, 2);
            assert.notEqual(paths[0].d, paths[1].d);
            assert.equal(paths[0].dash, "none");
            assert.notEqual(paths[1].dash, "none");

            const savedDraft = await receiver.evaluate(async () => {
              const store = await Pin2MapIndexedDBProjectStore.open();
              try { return (await store.loadProject()).areas[0]; }
              finally { store.close(); }
            });
            assert.deepEqual(savedDraft, localArea);
            const serverBatches = await readRemote(20);
            assert.equal(serverBatches.length, 1);
            assert.deepEqual(serverBatches[0].operations, [{
              collection: "areas", type: "upsert", id: area.id, value: serverArea, expectedVersion: 1
            }]);
            console.log("Hosted polygon conflict preserves both distinct geometries");
            await Promise.all([
              receiver.waitForURL(base.href),
              receiver.getByRole("button", { name: "Lokale Fassung weiterbearbeiten" }).click()
            ]);
            await receiver.locator(".p2m-area-name-label").filter({ hasText: localArea.name }).waitFor();
            assert.deepEqual(await readRemote(21), []);
            await receiver.goto(pilot, { waitUntil: "domcontentloaded" });
            await form(projectId, "Lokale Änderungen senden", receiver);
            await receiver.getByText("Server bestätigt · Stand 22", { exact: true }).waitFor();
            const [resolvedBatch] = await readRemote(21);
            assert.deepEqual(resolvedBatch.operations, [{
              collection: "areas", type: "upsert", id: area.id, value: localArea, expectedVersion: 2
            }]);

            await navigate(base.href);
            await waitReady();
            await saveArea(page, { ...serverArea, name: "Zweiter lokaler Entwurf" });
            await navigate(pilot);
            await form(projectId, "Lokale Änderungen senden");
            await page.getByRole("region", { name: "Änderungen vergleichen" })
              .getByText(/Zweiter lokaler Entwurf.*auf beiden Seiten geändert/).waitFor();
            await Promise.all([
              page.waitForURL(base.href),
              page.getByRole("button", { name: "Serverfassung übernehmen" }).click()
            ]);
            await waitReady();
            assert.deepEqual((await stored()).areas[0], localArea);
            assert.deepEqual(await readRemote(22), []);
            console.log("Hosted polygon conflict resolves either choice without an implicit send");

            const deletionDraft = { ...serverArea, name: "Gesicherter Flächenentwurf" };
            await receiver.goto(base.href, { waitUntil: "domcontentloaded" });
            await receiver.locator("#map .leaflet-overlay-pane path").first().waitFor();
            await saveArea(receiver, deletionDraft);
            await addRemote([{ collection: "areas", type: "delete", id: area.id, expectedVersion: 3 }], 23);
            await receiver.goto(pilot, { waitUntil: "domcontentloaded" });
            await form(projectId, "Lokale Änderungen senden", receiver);
            await Promise.all([
              receiver.waitForURL(base.href),
              receiver.getByRole("button", { name: "Löschung übernehmen und Entwurf sichern" }).click()
            ]);
            await receiver.locator("html[data-pin2map-ready=true]").waitFor();
            const deletionResult = await receiver.evaluate(async () => {
              const store = await Pin2MapIndexedDBProjectStore.open();
              try { return { areas: (await store.loadProject()).areas, drafts: await store.loadSyncPinDrafts() }; }
              finally { store.close(); }
            });
            assert.deepEqual(deletionResult.areas, []);
            assert.deepEqual(deletionResult.drafts.find(entry => entry.area?.id === area.id)?.area, deletionDraft);
            await receiver.goto(pilot, { waitUntil: "domcontentloaded" });
            await receiver.getByRole("button", { name: "Lokale Konfliktentwürfe ansehen" }).click();
            await receiver.getByText("Lokal gesicherte Entwürfe · Gesicherter Flächenentwurf").waitFor();
            assert.deepEqual(await readRemote(23), []);
            console.log("Hosted polygon deletion preserves the full local draft without reviving the area");
          } finally { await receiver.close(); }
        }
      }
      console.log(engine.name(), "takeover, recovery, durable send and receipt reconciliation");
    } finally { await browser.close(); }
  }
  if (send) {
    assert.equal(Number(await send(prepared)), 2);
    assert.equal(Number(await send(prepared)), 2);
    console.log("Hosted retry returned the same receipt for the stored batch");
  }
}

run().catch(error => { console.error(hosted ? error.message.split("\n")[0] : error); process.exitCode = 1; });
