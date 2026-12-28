"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require("playwright");

const base = process.env.PIN2MAP_TEST_URL || "http://127.0.0.1:8765/";
const output = process.env.PIN2MAP_VISUAL_ARTIFACTS || "settings-visual-artifacts";
const captureOnly = process.env.PIN2MAP_VISUAL_CAPTURE_ONLY === "1";
const profiles = [[320, 568], [390, 844], [768, 1024], [1180, 820], [1280, 800]];

async function seed(page) {
  await page.evaluate(async () => {
    const project = Pin2MapProjectModel.defaultProject();
    project.layers = project.layers.filter(layer => layer.id === "private");
    const names = ["hier geht was", "2009 - Michael-Müller - muenchner_ausflugsberge_wandern",
      "2026 - Provence - Naturzeit - Wandern mit Kindern 2. Auflage",
      "2026 - Uckermark - 02. Auflage 3802", "L".repeat(115),
      ...Array.from({ length: 11 }, (_, index) => "Ebenenbeispiel " + (index + 6))];
    const quantities = [7, 10, 76, 182, 1284, 1];
    for (const [index, name] of names.entries()) {
      const layerId = "fixture-" + index;
      project.layers.push({ id: layerId, name, visible: index < 2, color: "#345890" });
      for (let pin = 0; pin < (quantities[index] || 0); pin++) {
        project.pins.push({ id: layerId + ":" + pin, layerId, name: "Testpin " + pin,
          lat: 48.7 + pin * 0.00001, lng: 9.1, tagIds: index === 0 ? ["used"] : [] });
      }
    }
    project.tags = [{ id: "used", name: "Ausflüge" }, { id: "unused", name: "Unbenutzt" },
      ...Array.from({ length: 22 }, (_, index) => ({ id: "tag-" + index, name: "Tag " + index }))];
    project.rivers = [{ id: "fixture-track", layerId: "fixture-0", kind: "track",
      name: "Fixture Track", chains: [[[48.7, 9.1], [48.71, 9.12]]] }];
    const store = await Pin2MapIndexedDBProjectStore.open();
    try { await store.saveProject(project); } finally { store.close(); }
  });
}

function same(values, label) {
  assert.ok(Math.max(...values) - Math.min(...values) <= 1, label + ": " + values);
}

async function captureLayers(page) {
  return page.locator("#layersList .layer-card").evaluateAll(rows => rows.map(row => {
    const rect = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    const name = row.querySelector(".favorite-name");
    const title = name.querySelector(".layer-card-title") || name;
    const range = document.createRange();
    range.selectNodeContents(title);
    const titleRect = rect(title);
    const visibleLines = new Set(Array.from(range.getClientRects())
      .filter(fragment => fragment.width && fragment.y + fragment.height / 2 < titleRect.y + titleRect.height)
      .map(fragment => Math.round(fragment.y))).size;
    return {
      id: row.dataset.itemId,
      size: rect(row),
      title: titleRect,
      visibleLines,
      lineHeight: parseFloat(getComputedStyle(title).lineHeight),
      leading: [...row.querySelector(".layer-leading").children].map(rect),
      tiles: [...row.querySelectorAll(".layer-type-button")].map(tile => {
        const count = tile.querySelector(".layer-type-count");
        return { ...rect(tile), label: tile.getAttribute("aria-label"), count: count && rect(count),
          countWidth: count?.scrollWidth, background: getComputedStyle(tile).backgroundColor };
      })
    };
  }));
}

function assertLayerGeometry(rows) {
  assert.equal(rows.length, 17);
  same(rows.map(row => row.size.height), "Kartenhöhe");
  const tiles = rows.flatMap(row => row.tiles);
  same(tiles.map(tile => tile.width), "Typbreite");
  same(tiles.map(tile => tile.height), "Typhöhe");
  for (const column of [0, 1]) {
    same(rows.flatMap(row => [row.tiles[column].x, row.tiles[column + 2].x]), "Typenachse");
  }
  for (const row of rows) {
    assert.ok(row.visibleLines <= 2, row.id + ": " + row.visibleLines + " Titelzeilen");
    assert.ok(row.title.height <= 2 * row.lineHeight + 1, row.id + ": Titelhöhe");
    for (const leading of row.leading) {
      assert.equal(leading.width, 36, row.id + ": Breite der runden Ebenencontrols");
      assert.equal(leading.height, 36, row.id + ": Höhe der runden Ebenencontrols");
    }
    const circle = row.leading[1];
    assert.ok(row.title.x - circle.x - circle.width >= 5, row.id + ": Titelabstand zum Farbkreis");
    for (const tile of row.tiles) {
      assert.ok(tile.count, tile.label);
      assert.ok(tile.countWidth <= tile.count.width + 1, tile.label + ": Zahl abgeschnitten");
      assert.ok(tile.count.x + tile.count.width <= tile.x + tile.width, tile.label);
    }
  }
  assert.ok(tiles.some(tile => tile.label === "Pins: 1284"));
}

async function exercise(page, directory) {
  const screenshot = name => page.screenshot({ path: path.join(directory, name + ".png") });
  await page.goto(base);
  await page.waitForFunction(() => document.documentElement.dataset.pin2mapReady === "true");
  await seed(page);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.pin2mapReady === "true");
  const closeSettings = page.locator('#settingsPanel [data-close="settingsPanel"]');
  await page.locator("#settingsButton").click();
  await screenshot("Navigation");
  const settings = {};
  for (const [id, title] of [["Gps", "Live-GPS"], ["Tags", "Schlagwörter"],
    ["Obsidian", "Obsidian"], ["Services", "Dienste"]]) {
    await page.locator("#settings" + id + "Tab").click();
    assert.equal(await page.locator("#settingsTitle").textContent(), title);
    const detail = page.locator("#settings" + id + "Content");
    await screenshot(id);
    settings[id] = await detail.locator(".settings-band, .settings-field, input[type=checkbox]").evaluateAll(items =>
      items.map(item => {
        const rect = item.getBoundingClientRect(), style = getComputedStyle(item);
        return { x: rect.x, width: rect.width, height: rect.height, background: style.backgroundColor,
          size: style.fontSize, weight: style.fontWeight, text: item.textContent };
      }));
    if (id === "Gps") {
      const check = detail.locator("#settingsLiveGpsTrack");
      await check.check();
      await screenshot("Gps-aktiv");
      await check.uncheck();
      if (!captureOnly) {
        assert.equal(await detail.locator(".settings-gps-states li").count(), 3);
        assert.equal(await detail.locator('[data-gps-mode="free"]').evaluate(icon =>
          getComputedStyle(icon).backgroundColor), "rgb(144, 202, 249)");
        assert.equal(await detail.getByRole("button").count(), 0);
      }
    }
    if (id === "Tags") {
      assert.equal(await detail.locator('[data-tag-id="used"]').getAttribute("aria-label"), "Ausflüge · 7 Objekte");
      await detail.locator('[data-tag-id="used"]').click();
      await screenshot("Tags-bearbeiten");
      await detail.getByRole("button", { name: "Schließen" }).click();
      await detail.locator('[data-tag-id="unused"]').click();
      await screenshot("Tags-ungenutzt");
      await detail.getByRole("button", { name: "Nur „Unbenutzt“ löschen" }).click();
      assert.equal(await detail.locator('[data-tag-id="unused"]').count(), 0);
      await detail.getByRole("button", { name: "Rückgängig" }).click();
      assert.equal(await detail.locator('[data-tag-id="unused"]').count(), 1);
    }
    if (id === "Services") {
      assert.equal(await detail.locator("details").count(), 6);
      assert.equal(await detail.locator("details[open]").count(), 0);
      await detail.getByText("Externe Anwendungen", { exact: true }).click();
      assert.equal(await page.locator("#settingsTitle").textContent(), "Dienste");
      await screenshot("Dienste-geöffnet");
    }
    await page.locator("#settingsBack").click();
  }
  await closeSettings.click();
  await page.locator("#layersButton").click();
  await screenshot("Ebenen");
  const normal = await captureLayers(page);
  const row = id => page.locator('#layersList [data-item-id="' + id + '"]');
  const filter = row("fixture-0").getByRole("button", { name: "Tracks: 1", exact: true });
  await filter.click();
  assert.equal(await filter.getAttribute("aria-pressed"), "false");
  await screenshot("Ebenen-gefiltert");
  await page.locator("#layersUnite").click();
  const merge = await captureLayers(page);
  const add = page.locator("#addLayer");
  await row("fixture-0").getByRole("checkbox").check();
  await row("fixture-1").getByRole("checkbox").check();
  assert.equal(await add.isEnabled(), true);
  await screenshot("Zusammenführen-ohne-Ziel");
  await add.click();
  const targetDialog = page.locator("#layerMergeDialog");
  const finalMerge = targetDialog.getByRole("button", { name: "Zusammenführen", exact: true });
  assert.equal(await finalMerge.isDisabled(), true);
  await targetDialog.locator('input[value="fixture-1"]').check();
  assert.equal(await finalMerge.isEnabled(), true);
  await screenshot("Zusammenführen-mit-Ziel");
  await targetDialog.getByRole("button", { name: "Abbrechen" }).click();
  assert.equal(await row("fixture-1").getByRole("checkbox").isChecked(), true);
  await page.locator("#layersCloseBottom").click();
  assert.equal(await row("fixture-0").count(), 1);
  assert.equal(await filter.getAttribute("aria-pressed"), "false");
  const editor = page.locator("#layerEditor");
  await row("fixture-2").getByRole("button", { name: "Ebene bearbeiten" }).click();
  assert.match(await editor.locator("#layerNameDraft").inputValue(), /Wandern mit Kindern 2\. Auflage/);
  await screenshot("Ebene-bearbeiten");
  if (!captureOnly) {
    const buttons = await editor.locator(".layer-editor-actions > button").evaluateAll(nodes =>
      nodes.map(node => ({ width: node.offsetWidth, height: node.offsetHeight,
        background: getComputedStyle(node).backgroundColor, color: getComputedStyle(node).color })));
    same(buttons.map(button => button.width), "Editor-Fußbreite");
    same(buttons.map(button => button.height), "Editor-Fußhöhe");
    assert.equal(buttons[0].height, 42);
    assert.equal(buttons[0].background, "rgb(23, 100, 191)");
    assert.equal(buttons[0].color, "rgb(255, 255, 255)");
  }
  await editor.getByRole("button", { name: "Löschen …" }).click();
  assert.equal(await editor.getByRole("button", { name: "Nur die 76 Objekte" }).isVisible(), true);
  await screenshot("Ebene-löschen");
  await editor.getByRole("button", { name: "Abbrechen" }).click();
  await add.click();
  await screenshot("Ebene-anlegen");
  if (!captureOnly) {
    assert.equal(await editor.locator(".layer-palette-dot[aria-pressed=true] .layer-palette-check").isVisible(), true);
  }
  await editor.getByRole("button", { name: "Abbrechen" }).click();
  await rimChecks();
  fs.writeFileSync(path.join(directory, "geometry.json"), JSON.stringify({ settings, normal, merge }, null, 2));
  if (!captureOnly) {
    assertLayerGeometry(normal);
    assertLayerGeometry(merge);
    for (const [index, row] of normal.entries()) {
      same([row.size.height, merge[index].size.height], "Normal/Merge Kartenhöhe");
      same([row.leading[1].x, merge[index].leading[1].x], "Normal/Merge Farbkreis");
    }
    const bands = [...settings.Gps.slice(0, 1), ...settings.Services];
    same(bands.map(band => band.height), "GPS-/Dienstebänder");
    same(bands.map(band => band.x), "GPS-/Diensteachse");
    same(settings.Obsidian.map(field => field.width), "Obsidianfeldbreite");
    await page.locator("#layersUnite").click();
    await row("fixture-0").getByRole("checkbox").check();
    await row("fixture-1").getByRole("checkbox").check();
    await add.click();
    await targetDialog.locator('input[value="fixture-1"]').check();
    await finalMerge.click();
    assert.equal(await row("fixture-0").count(), 0);
    assert.equal(await row("fixture-1").getByRole("button", { name: "Pins: 17", exact: true }).count(), 1);
    assert.equal(await row("private").count(), 1);
    assert.equal(await page.locator("#layersUnite").getAttribute("aria-pressed"), "false");
    await screenshot("Ebenen-nach-Zusammenführen");
  }

  async function rimChecks() {
    const head = page.locator("#layersPanel .favorites-head");
    const footer = page.locator("#layersPanel .favorites-footer");
    const before = [await head.boundingBox(), await footer.boundingBox()];
    const last = row("fixture-15").locator(".favorite-name");
    await last.scrollIntoViewIfNeeded();
    assert.deepEqual([await head.boundingBox(), await footer.boundingBox()], before);
    assert.equal(await last.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), true);
    await screenshot("Ebenen-Listenende");
  }
}

(async () => {
  for (const type of [chromium, webkit]) {
    const browser = await type.launch();
    try {
      for (const [width, height] of profiles) {
        const directory = path.join(output, type.name() + "-" + width);
        fs.mkdirSync(directory, { recursive: true });
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1200,
          isMobile: width < 500, serviceWorkers: "block" });
        try {
          await context.route(/^https?:\/\//, route => {
            const url = route.request().url();
            return url.startsWith(base) || url.startsWith("https://unpkg.com/leaflet@") ?
              route.continue() : route.abort();
          });
          await exercise(await context.newPage(), directory);
          console.log(type.name(), width, height);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
