"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { chromium, webkit, devices } = require("playwright");

const base = process.env.PIN2MAP_DEVICE_PILOT_URL || "http://127.0.0.1:8765/sync-pilot/";
const host = "https://btdpjpxdgpfzrovdwyot.supabase.co";
const shellOnly = process.argv.includes("--shell-only");

async function ready(page, url = base) {
  await page.goto(url);
  await page.getByText("Testseite für den Offline-Start gespeichert.").waitFor();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
  const overflowing = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflowing, false);
}

async function verifyWebKitOffline(browser, published) {
  // WebKit's inspector offline switch can abort navigation before the worker.
  // Serve the same published bytes locally, then actually shut the server down.
  const urls = await published.evaluate(async () => {
    const keys = await caches.keys();
    const name = keys.find(key => key.startsWith("pin2map-device-sync-pilot-"));
    const cache = await caches.open(name);
    return (await cache.keys()).map(request => request.url);
  });
  assert.equal(urls.length, 14);
  assert.ok(urls.includes(new URL("project-tags.js", base).href));
  urls.push(new URL("sw.js", base).href);
  const responses = new Map(await Promise.all(urls.map(async url => {
    const response = await fetch(url);
    assert.ok(response.ok);
    return [new URL(url).pathname, {
      type: response.headers.get("content-type"),
      bytes: Buffer.from(await response.arrayBuffer())
    }];
  })));
  const server = createServer((request, response) => {
    const asset = responses.get(new URL(request.url, base).pathname);
    if (!asset) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = "http://127.0.0.1:" + server.address().port + new URL(base).pathname;
  const page = await browser.newPage();
  try {
    await ready(page, address);
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
  await page.reload();
  await page.getByText("Testseite für den Offline-Start gespeichert.").waitFor();
  await page.close();
}

async function setup(context) {
  if (shellOnly || process.env.PIN2MAP_DEVICE_DIRECT === "1") return;
  await context.route(host + "/**", async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    delete headers.host;
    delete headers["content-length"];
    delete headers.connection;
    const response = await fetch(request.url(), {
      method: request.method(), headers, body: request.postDataBuffer() ?? undefined,
      redirect: "error", signal: AbortSignal.timeout(20000)
    });
    const output = {};
    for (const header of ["content-type", "access-control-allow-origin", "access-control-allow-headers",
      "access-control-allow-methods"]) {
      const value = response.headers.get(header);
      if (value) output[header] = value;
    }
    await route.fulfill({ status: response.status, headers: output, body: Buffer.from(await response.arrayBuffer()) });
  });
}

async function login(page) {
  const values = {
    "E-Mail": process.env.PIN2MAP_PILOT_EMAIL_A,
    Passwort: process.env.PIN2MAP_PILOT_PASSWORD_A,
    "Supabase Publishable Key": process.env.PIN2MAP_PILOT_PUBLISHABLE_KEY
  };
  if (Object.values(values).some(value => !value)) throw Error("Set pilot account A and publishable key");
  for (const [label, value] of Object.entries(values)) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await page.getByRole("button", { name: "Abmelden", exact: true }).waitFor();
}

async function saveName(page, name) {
  await page.getByLabel("Pinname").fill(name);
  await page.getByRole("button", { name: "Lokal speichern" }).click();
  await page.getByText("Lokal gespeichert · wartet auf Synchronisierung").waitFor();
}

async function send(page, cursor) {
  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
  await page.getByText("Server bestätigt · Stand " + cursor, { exact: true }).waitFor();
}

async function run() {
  const firstBrowser = await chromium.launch();
  let secondBrowser;
  try {
    secondBrowser = await webkit.launch();
    const first = await firstBrowser.newContext({ ...devices["iPhone 13"], defaultBrowserType: undefined,
      ignoreHTTPSErrors: true });
    const second = await secondBrowser.newContext({ ...devices["iPad (gen 7)"], defaultBrowserType: undefined,
      ignoreHTTPSErrors: true });
    await Promise.all([setup(first), setup(second)]);
    const [a, b] = await Promise.all([first.newPage(), second.newPage()]);
    await Promise.all([ready(a), ready(b)]);
    if (shellOnly) {
      await first.setOffline(true);
      await a.reload();
      await a.getByRole("heading", { name: "pin2map Sync-Pilot" }).waitFor();
      await a.getByText("Offline", { exact: true }).waitFor();
      await verifyWebKitOffline(secondBrowser, b);
      console.log("Published sync pilot shell: Chromium and WebKit offline reload");
      return;
    }

    await login(a);
    await a.getByRole("button", { name: "Testprojekt erstellen" }).click();
    await a.getByText("Server bestätigt · Stand 1").waitFor();
    const code = await a.getByLabel("Code für das zweite Gerät").inputValue();
    await login(b);
    await b.getByLabel("Projektcode", { exact: true }).fill(code);
    await b.getByRole("button", { name: "Testprojekt verbinden" }).click();
    await b.getByText("Server bestätigt · Stand 1").waitFor();

    await first.setOffline(true);
    await saveName(a, "Offline-Testpin");
    const gpxBackup = await a.evaluate(async () => {
      const { state } = await Pin2MapDevicePilotStore.load();
      const { encodeBackup, decodeBackup } = Pin2MapDevicePilot;
      const decoded = decodeBackup(encodeBackup(state));
      return { original: state.draft.pins[0].gpxAttachment, restored: decoded.draft.pins[0].gpxAttachment };
    });
    assert.ok(gpxBackup.original.sourceGpx);
    assert.deepEqual(gpxBackup.restored, gpxBackup.original);
    await a.reload();
    await a.getByText("Lokal gespeichert · wartet auf Synchronisierung").waitFor();
    assert.equal(await a.getByLabel("Pinname").inputValue(), "Offline-Testpin");
    await first.setOffline(false);
    await login(a);
    await a.getByText("Server bestätigt · Stand 2").waitFor();
    await send(b, 2);
    assert.equal(await b.getByLabel("Pinname").inputValue(), "Offline-Testpin");

    await saveName(a, "Fassung A");
    await saveName(b, "Fassung B");
    await send(b, 3);
    await a.getByRole("button", { name: "Jetzt synchronisieren" }).click();
    await a.getByRole("heading", { name: "Konflikt prüfen" }).waitFor();
    assert.match(await a.locator("#local-version").innerText(), /Fassung A/);
    assert.match(await a.locator("#remote-version").innerText(), /Fassung B/);
    await a.getByRole("button", { name: "Lokal behalten" }).click();
    await a.getByText("Server bestätigt · Stand 4").waitFor();
    await send(b, 4);
    assert.equal(await b.getByLabel("Pinname").inputValue(), "Fassung A");

    await a.getByRole("button", { name: "GPX ersetzen" }).click();
    await send(a, 5);
    await send(b, 5);
    await b.getByText("GPX-Anhang: Ersatzstrecke.gpx").waitFor();
    await a.getByRole("button", { name: "GPX entfernen" }).click();
    await send(a, 6);
    await send(b, 6);
    await b.getByText("Kein GPX-Anhang", { exact: true }).waitFor();
    await b.getByRole("button", { name: "Projekt wechseln", exact: true }).click();
    await b.getByRole("button", { name: "Neues Testprojekt vorbereiten" }).click();
    await b.getByRole("button", { name: "Wechsel bestätigen" }).click();
    await b.getByText("Server bestätigt · Stand 1").waitFor();
    const otherCode = await b.getByLabel("Code für das zweite Gerät").inputValue();
    assert.notEqual(otherCode, code);

    await b.getByRole("button", { name: "Projekt wechseln", exact: true }).click();
    await b.getByLabel("Gesichertes Projekt").selectOption(code);
    await b.getByRole("button", { name: "Wiederherstellung vorbereiten" }).click();
    await b.getByRole("button", { name: "Wechsel bestätigen" }).click();
    await b.getByText("Server bestätigt · Stand 6").waitFor();

    await saveName(a, "Gesicherter Entwurf");
    const pending = await a.evaluate(async () => (await Pin2MapDevicePilotStore.load()).state.pending.id);
    await a.getByRole("button", { name: "Projekt wechseln", exact: true }).click();
    await a.getByLabel("Anderes Projekt verbinden").fill("00000000-0000-4000-8000-000000000001");
    await a.getByRole("button", { name: "Verbindung vorbereiten" }).click();
    await a.getByText("Das Pilotprojekt ist nicht verfügbar.").waitFor();
    assert.equal(await a.getByLabel("Code für das zweite Gerät").inputValue(), code);
    await a.getByLabel("Anderes Projekt verbinden").fill(otherCode);
    await a.getByRole("button", { name: "Verbindung vorbereiten" }).click();
    await a.getByRole("button", { name: "Wechsel bestätigen" }).waitFor();
    await a.getByRole("button", { name: "Abbrechen" }).click();
    assert.equal(await a.getByLabel("Code für das zweite Gerät").inputValue(), code);
    assert.equal(await a.getByLabel("Pinname").inputValue(), "Gesicherter Entwurf");

    await a.getByRole("button", { name: "Projekt wechseln", exact: true }).click();
    await a.getByLabel("Anderes Projekt verbinden").fill(otherCode);
    await a.getByRole("button", { name: "Verbindung vorbereiten" }).click();
    await a.getByRole("button", { name: "Wechsel bestätigen" }).click();
    await a.getByText("Projekt gewechselt. Der vorherige Teststand ist lokal gesichert.").waitFor();
    assert.equal(await a.getByLabel("Code für das zweite Gerät").inputValue(), otherCode);

    await first.setOffline(true);
    await a.reload();
    await a.getByRole("button", { name: "Projekt wechseln", exact: true }).click();
    await a.getByLabel("Gesichertes Projekt").selectOption(code);
    await a.getByRole("button", { name: "Wiederherstellung vorbereiten" }).click();
    await a.getByRole("button", { name: "Wechsel bestätigen" }).click();
    await a.getByText("Lokal gespeichert · wartet auf Synchronisierung").waitFor();
    assert.equal(await a.getByLabel("Code für das zweite Gerät").inputValue(), code);
    assert.equal(await a.getByLabel("Pinname").inputValue(), "Gesicherter Entwurf");
    assert.equal(await a.evaluate(async () => (await Pin2MapDevicePilotStore.load()).state.pending.id), pending);
    await first.setOffline(false);
    await login(a);
    await a.getByText("Server bestätigt · Stand 7").waitFor();
    await send(b, 7);
    assert.equal(await b.getByLabel("Pinname").inputValue(), "Gesicherter Entwurf");

    await first.setOffline(true);
    await a.getByRole("button", { name: "Nach Norden verschieben" }).click();
    await a.getByText("Lokal gespeichert · wartet auf Synchronisierung").waitFor();
    await b.getByRole("button", { name: "Nach Osten verschieben" }).click();
    await send(b, 8);
    await first.setOffline(false);
    await a.getByRole("heading", { name: "Konflikt prüfen" }).waitFor();
    await a.locator("#position-comparison").waitFor();
    assert.match(await a.locator("#local-version").innerText(), /Breite 0,001000°, Länge 0,000000°/);
    assert.match(await a.locator("#remote-version").innerText(), /Breite 0,000000°, Länge 0,001000°/);
    const markers = await a.locator("#position-plot").evaluate(canvas => {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      const found = [false, false];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === 20 && pixels[i + 1] === 90 && pixels[i + 2] === 85 && pixels[i + 3] === 255) found[0] = true;
        if (pixels[i] === 142 && pixels[i + 1] === 49 && pixels[i + 2] === 28 && pixels[i + 3] === 255) found[1] = true;
      }
      return found;
    });
    assert.deepEqual(markers, [true, true]);
    await a.reload();
    await a.getByRole("heading", { name: "Konflikt prüfen" }).waitFor();
    await a.locator("#position-comparison").waitFor();
    await login(a);
    await a.getByRole("button", { name: "Serverstand übernehmen" }).click();
    await a.getByText("Server bestätigt · Stand 8", { exact: true }).waitFor();
    assert.equal(await a.locator("#pin-position").innerText(), await b.locator("#pin-position").innerText());

    await a.getByRole("button", { name: "Nach Norden verschieben" }).click();
    await b.getByRole("button", { name: "Nach Osten verschieben" }).click();
    await send(b, 9);
    await a.getByRole("button", { name: "Jetzt synchronisieren" }).click();
    await a.locator("#position-comparison").waitFor();
    await a.getByRole("button", { name: "Lokal behalten" }).click();
    await a.getByText("Server bestätigt · Stand 10", { exact: true }).waitFor();
    await send(b, 10);
    assert.match(await b.locator("#pin-position").innerText(), /Breite 0,001000°, Länge 0,001000°/);

    const automatic = page => page.getByLabel("Automatisch synchronisieren, solange diese Seite geöffnet ist");
    assert.equal(await automatic(a).isChecked(), false);
    assert.equal(await automatic(b).isChecked(), false);
    await automatic(a).check();
    await automatic(b).check();
    await first.setOffline(true);
    await saveName(a, "Automatischer Abgleich");
    await first.setOffline(false);
    await a.getByText("Server bestätigt · Stand 11", { exact: true }).waitFor();
    await b.getByText("Server bestätigt · Stand 11", { exact: true }).waitFor();
    assert.equal(await b.getByLabel("Pinname").inputValue(), "Automatischer Abgleich");
    await a.reload();
    await a.getByText("Server bestätigt · Stand 11", { exact: true }).waitFor();
    assert.equal(await automatic(a).isChecked(), true);
    await automatic(a).uncheck();
    await automatic(b).uncheck();
    await login(a);

    await first.setOffline(true);
    await saveName(a, "Entwurf aus Sicherung");
    const [download] = await Promise.all([
      a.waitForEvent("download"),
      a.getByRole("button", { name: "Sicherung herunterladen" }).click()
    ]);
    const backup = await readFile(await download.path());
    const backupText = backup.toString("utf8");
    for (const key of ["PIN2MAP_PILOT_EMAIL_A", "PIN2MAP_PILOT_PASSWORD_A", "PIN2MAP_PILOT_PUBLISHABLE_KEY"]) {
      assert.ok(!backupText.includes(process.env[key]));
    }
    const original = await a.evaluate(async () => (await Pin2MapDevicePilotStore.load()).state);
    assert.equal(JSON.parse(backupText).pendingId, original.pending.id);
    const fresh = await secondBrowser.newContext({ ignoreHTTPSErrors: true });
    await setup(fresh);
    const restored = await fresh.newPage();
    await ready(restored);
    const chooseFile = buffer => restored.getByLabel("Sicherungsdatei").setInputFiles({
      name: "pin2map-sync-pilot.json", mimeType: "application/json", buffer
    });
    const restore = restored.getByRole("button", { name: "Sicherung laden" });
    await chooseFile(Buffer.from("{}"));
    await restore.click();
    await restored.getByText("Diese Datei ist keine Sicherung des Sync-Piloten.").waitFor();
    assert.equal(await restored.evaluate(async () => Boolean(await Pin2MapDevicePilotStore.load())), false);
    await chooseFile(backup);
    await restore.click();
    await restored.getByText("Sicherung auf diesem Gerät geladen.").waitFor();
    await restored.getByText("Lokal gespeichert · wartet auf Synchronisierung").waitFor();
    const local = await restored.evaluate(async () => (await Pin2MapDevicePilotStore.load()).state);
    assert.equal(local.code, original.code);
    assert.deepEqual(local.checkpoint, original.checkpoint);
    assert.deepEqual(local.pending, original.pending);
    assert.equal(await restored.getByLabel("Pinname").inputValue(), "Entwurf aus Sicherung");
    await login(restored);
    await restored.getByText("Server bestätigt · Stand 12", { exact: true }).waitFor();
    await first.setOffline(false);
    await a.getByText("Server bestätigt · Stand 12", { exact: true }).waitFor();
    await send(b, 12);
    await fresh.close();

    await first.setOffline(true);
    await saveName(a, "Offline-Entwurf vor Löschung");
    await b.getByRole("button", { name: "Testpin löschen" }).click();
    await b.getByRole("button", { name: "Abbrechen" }).click();
    await b.getByLabel("Pinname").waitFor();
    await b.getByRole("button", { name: "Testpin löschen" }).click();
    await b.getByRole("button", { name: "Löschung lokal speichern" }).click();
    await b.getByText("Löschung lokal vorgemerkt.").waitFor();
    await send(b, 13);
    await first.setOffline(false);
    await a.getByRole("heading", { name: "Konflikt prüfen" }).waitFor();
    assert.match(await a.locator("#local-version").innerText(), /Offline-Entwurf vor Löschung/);
    assert.equal(await a.locator("#remote-version").innerText(), "Testpin gelöscht");
    assert.equal(await a.getByRole("button", { name: "Lokal behalten" }).count(), 0);

    await a.reload();
    await a.getByRole("heading", { name: "Konflikt prüfen" }).waitFor();
    await login(a);
    await a.getByRole("button", { name: "Serverstand übernehmen" }).click();
    await a.getByText("Server bestätigt · Stand 13", { exact: true }).waitFor();
    await a.getByRole("heading", { name: "Lokal gesicherter Entwurf" }).waitFor();
    assert.match(await a.locator("#recovery-description").innerText(), /Offline-Entwurf vor Löschung/);
    await send(b, 13);
    await b.getByLabel("Pinname").waitFor({ state: "hidden" });
    await a.reload();
    await a.getByRole("heading", { name: "Lokal gesicherter Entwurf" }).waitFor();
    await a.getByLabel("Pinname").waitFor({ state: "hidden" });

    const stored = await a.evaluate(async () => JSON.stringify(await Pin2MapDevicePilotStore.load()));
    assert.ok(!stored.includes(process.env.PIN2MAP_PILOT_PASSWORD_A));
    assert.ok(!stored.includes(process.env.PIN2MAP_PILOT_PUBLISHABLE_KEY));
    console.log("Hosted browser pilot: sync, conflict, GPX, project switch, offline draft restoration, position and deletion conflicts, automatic reconnect and portable backup");
  } finally {
    await secondBrowser?.close();
    await firstBrowser.close();
  }
}

run().catch(error => {
  // Browser locator errors can include the value passed to a failed fill.
  console.error(error instanceof assert.AssertionError ? error.code : error.message.split("\n")[0]);
  process.exitCode = 1;
});
