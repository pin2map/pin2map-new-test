"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const waitForProject = require("./fixtures/wait-for-project.cjs");

const base = process.env.PIN2MAP_TEST_URL || "http://127.0.0.1:8765/";
const artifacts = process.env.PIN2MAP_VISUAL_ARTIFACTS || "settings-corrections-artifacts";
const profiles = [[320, 568], [390, 844], [768, 1024], [1180, 820], [1280, 800]];

async function seed(page) {
  await page.evaluate(async () => {
    const project = Pin2MapProjectModel.defaultProject();
    project.layers.push(
      { id: "blue", name: "Dunkelblau", color: "#002D72", visible: true },
      { id: "long", name: "2026 – Provence – Wandern mit Kindern, zweite Auflage", color: "#008B8B", visible: false },
      { id: "hidden", name: "Ausgeblendete Ebene", color: "#FF8C00", visible: false, objectVisibility: [] }
    );
    project.tags = [{ id: "target", name: "Urlaub" }, { id: "used", name: "Küste" },
      ...Array.from({ length: 68 }, (_, index) => ({ id: "tag-" + index, name: "Prüf-Schlagwort " + index }))];
    project.pins = [{ id: "pin-fixture", name: "Datensatz der privaten Ebene", lat: 48.51, lng: 9.11,
      layerId: "private", notes: "Notiz bleibt erhalten", tagIds: ["target", "used"] }];
    const shape = { type: "Polygon", coordinates: [[[9, 48], [9, 49], [10, 49], [9, 48]]] };
    const chains = [[[48, 9.05], [48.3, 9.4]]];
    project.areas = [
      { id: "area", name: "Fläche", layerId: "long", geometry: shape },
      { id: "lake", name: "See", kind: "lake", layerId: "private", geometry: shape }
    ];
    project.rivers = [
      { id: "river", name: "Fluss", layerId: "blue", chains },
      { id: "track", name: "Track", kind: "track", layerId: "private", chains }
    ];
    const store = await Pin2MapIndexedDBProjectStore.open();
    try { await store.saveProject(project); } finally { store.close(); }
  });
  await page.reload();
  await ready(page);
}
function ready(page) {
  return page.waitForFunction(() => document.documentElement.dataset.pin2mapReady === "true");
}

async function exercise(page, width, directory) {
  const shot = name => page.screenshot({ path: path.join(directory, name + ".png") });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base);
  await ready(page);
  await seed(page);
  const panel = page.locator("#settingsPanel");
  const heading = panel.locator(".settings-header");
  const closeSettings = panel.getByRole("button", { name: "Schließen", exact: true });
  const openSettings = page.getByRole("button", { name: "Einstellungen", exact: true });
  const back = panel.getByRole("button", { name: "Zurück", exact: true });
  const dimensions = () => panel.evaluate(node => {
    const body = node.querySelector(".settings-body");
    const detail = body.querySelector(".settings-detail:not(.hidden)");
    const header = node.querySelector(".settings-header");
    return { top: node.getBoundingClientRect().top, height: node.offsetHeight, head: header.offsetHeight,
      viewport: visualViewport.height + visualViewport.offsetTop, body: body.clientHeight,
      content: detail?.offsetHeight, scroll: body.scrollHeight };
  });
  await openSettings.click();
  const start = await panel.boundingBox();
  assert.equal(await panel.locator("#settingsTitle").textContent(), "Einstellungen");
  await panel.locator("#settingsObsidianTab").click();
  const obsidian = await dimensions();
  assert.ok(Math.abs(obsidian.height - obsidian.head - obsidian.content - 2) <= 1, JSON.stringify(obsidian));
  await shot("Obsidian");
  await back.click();
  assert.deepEqual(await panel.boundingBox(), start);
  await panel.locator("#settingsTagsTab").click();
  const full = await dimensions();
  await panel.locator("#projectTagSearch").fill("Urlaub");
  const short = await dimensions();
  assert.ok(full.height > short.height && short.scroll <= short.body + 1);
  assert.ok(Math.abs(short.height - short.head - short.content - 2) <= 1, JSON.stringify(short));
  await shot("Tags-kurz");
  await panel.locator("#projectTagSearch").clear();
  const tagDialog = panel.locator("#projectTagAction");
  const example = panel.locator('#projectTagSettingsList [data-tag-id="used"]');
  const before = await example.boundingBox();
  await panel.locator('#projectTagSettingsList [data-tag-id="target"]').click();
  await tagDialog.getByRole("button", { name: "Zusammenführen", exact: true }).click();
  const confirmTags = tagDialog.getByRole("button", { name: "Zusammenführen", exact: true });
  assert.equal(await confirmTags.isDisabled(), true);
  assert.equal(await tagDialog.locator('[data-tag-id="target"]').count(), 0);
  const option = tagDialog.locator('[data-tag-id="used"]');
  const box = await option.boundingBox();
  assert.ok(Math.abs(before.width - box.width) <= 1 && Math.abs(before.height - box.height) <= 1,
    "Quellchip verwendet das Maß der Verwaltung");
  await option.click();
  assert.equal(await option.getAttribute("aria-pressed"), "true");
  assert.equal(await option.evaluate(node => getComputedStyle(node).backgroundColor), "rgb(251, 224, 226)");
  const search = tagDialog.getByRole("searchbox", { name: "Quell-Schlagwörter suchen" });
  await search.fill("Prüf-Schlagwort 67");
  await tagDialog.locator('[data-tag-id="tag-67"]').click();
  await search.clear();
  assert.equal(await option.getAttribute("aria-pressed"), "true");
  await shot("Tags-Quellen");
  await option.click();
  assert.equal(await option.evaluate(node => getComputedStyle(node).backgroundColor), "rgb(220, 234, 253)");
  assert.equal(await confirmTags.isEnabled(), true);
  await tagDialog.getByRole("button", { name: "Schließen" }).click();
  assert.equal(await example.count(), 1);
  await back.click();
  await panel.locator("#settingsServicesTab").click();
  const serviceStart = await dimensions();
  await panel.getByText("Karten", { exact: true }).click();
  assert.ok((await dimensions()).height > serviceStart.height);
  await panel.getByText("Karten", { exact: true }).click();
  assert.ok(Math.abs((await dimensions()).height - serviceStart.height) <= 1);
  if (width <= 768) {
    await back.click();
    await panel.locator("#settingsObsidianTab").click();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: 235 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    const constrained = await dimensions();
    assert.ok(constrained.top + constrained.height <= 228);
    assert.ok(constrained.scroll > constrained.body);
    const last = panel.locator("#obsidianFolder");
    await last.scrollIntoViewIfNeeded();
    assert.ok(await last.evaluate(node => {
      const r = node.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === node;
    }));
    assert.equal((await heading.boundingBox()).y, constrained.top + 1);
    await shot("Obsidian-sichtbare-Höhe");
    await page.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    });
    assert.ok(Math.abs((await dimensions()).height - obsidian.height) <= 1);
  }
  await closeSettings.click();

  const toggle = page.locator("#mapObjectFilter");
  const warning = () => toggle.evaluate(node => {
    const style = getComputedStyle(node, "::after");
    return { content: style.content, background: style.backgroundColor, ink: style.color,
      pointer: style.pointerEvents };
  });
  assert.equal((await warning()).content, "none", "Unsichtbare Ebene liefert keine Warnung");
  const toggleBox = await toggle.boundingBox();
  const openLayers = page.locator("#layersButton");
  const row = id => page.locator('#layersList [data-item-id="' + id + '"]');
  const layers = page.locator("#layersPanel");
  await openLayers.click();
  await row("blue").getByRole("button", { name: "Gewässer: 1", exact: true }).click();
  assert.deepEqual(await warning(), { content: '"!"', background: "rgb(201, 35, 57)", ink: "rgb(255, 255, 255)", pointer: "none" });
  assert.deepEqual(await toggle.boundingBox(), toggleBox);
  assert.match(await toggle.getAttribute("aria-label"), /Sichtbare Ebenen/);
  await layers.locator("#layersCloseBottom").click();
  await shot("Kartenwarnung-Alle");
  for (const expected of [false, false, true, false, true]) {
    await toggle.click();
    assert.equal((await warning()).content !== "none", expected);
  }
  await openLayers.click();
  await row("blue").locator(".layer-eye").click();
  assert.equal((await warning()).content, "none");
  await row("blue").locator(".layer-eye").click();
  assert.equal((await warning()).content, '"!"');

  const edit = row("blue").locator(".layer-edit");
  const ink = () => edit.evaluate(button => [getComputedStyle(button).backgroundColor,
    getComputedStyle(button.querySelector("svg")).stroke]);
  assert.deepEqual(await ink(), ["rgb(0, 45, 114)", "rgb(255, 255, 255)"]);
  await edit.hover();
  const mouseHover = await page.evaluate(() => matchMedia("(hover:hover) and (pointer:fine)").matches);
  assert.deepEqual(await ink(), [mouseHover ? "rgb(0, 31, 80)" : "rgb(0, 45, 114)", "rgb(255, 255, 255)"]);
  const hit = await edit.boundingBox();
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2);
  await page.mouse.down();
  if(mouseHover)assert.deepEqual(await ink(), ["rgb(255, 255, 255)", "rgb(0, 31, 80)"]);
  assert.deepEqual(await edit.boundingBox(),hit);
  await page.mouse.up();
  const editor = page.locator("#layerEditor");
  const palette = editor.locator(".layer-palette-dot");
  const boxes = () => editor.locator(".layer-palette-dot,.layer-editor-delete,.layer-editor-actions > button").evaluateAll(items =>
    items.map(item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return [x, y, width, height];
    }));
  const initial = await boxes();
  assert.equal(initial.slice(0, 9).every(rect => rect[3] === 36 && Math.abs(rect[2] - initial[0][2]) <= 1), true);
  for (const index of [0, 4, 8]) {
    await palette.nth(index).click();
    assert.deepEqual(await boxes(), initial);
    assert.equal(await palette.nth(index).locator(".layer-palette-check").isVisible(), true);
  }
  await shot("Palette");
  await editor.getByRole("button", { name: "Abbrechen" }).click();

  const moved = row("long").locator(".favorite-name");
  await moved.scrollIntoViewIfNeeded();
  const grab = await moved.boundingBox();
  const x = grab.x + grab.width / 2, y = grab.y + grab.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForFunction(() => document.querySelector(".layer-dragging .layer-eye"));
  await page.mouse.move(x, y - 10);
  const eye = row("long").locator(".layer-eye");
  assert.deepEqual(await eye.evaluate(button => [getComputedStyle(button).backgroundColor,
    getComputedStyle(button.querySelector("svg")).stroke, button.offsetWidth, button.offsetHeight]),
  ["rgb(23, 100, 191)", "rgb(255, 255, 255)", 36, 36]);
  await shot("Drag-unsichtbar");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await layers.isVisible(), true);
  assert.equal(await eye.evaluate(button => getComputedStyle(button.querySelector("svg")).stroke), "rgb(195, 35, 57)");

  const merge = page.locator("#addLayer");
  const targetDialog = page.locator("#layerMergeDialog");
  const finalMerge = targetDialog.getByRole("button", { name: "Zusammenführen", exact: true });
  await page.locator("#layersUnite").click();
  assert.equal(await merge.isDisabled(), true);
  await row("private").getByRole("checkbox").check();
  assert.equal(await merge.isDisabled(), true);
  await row("blue").getByRole("checkbox").check();
  assert.equal(await merge.isEnabled(), true);
  await merge.click();
  assert.equal(await targetDialog.getByRole("radio").count(), 1);
  assert.equal(await finalMerge.isDisabled(), true);
  assert.deepEqual(await finalMerge.evaluate(button=>{
    const style=getComputedStyle(button);
    return [style.backgroundColor,style.color,style.borderTopColor];
  }),["rgb(228, 231, 235)","rgb(132, 144, 154)","rgb(204, 210, 218)"]);

  await targetDialog.getByRole("radio", { name: "Dunkelblau" }).check();
  await page.keyboard.press("Escape");
  assert.equal(await targetDialog.isVisible(), false);
  assert.equal(await row("private").getByRole("checkbox").isChecked(), true);
  await row("long").getByRole("checkbox").check();
  await merge.click();
  assert.equal(await targetDialog.getByRole("radio").count(), 2);
  await shot("Merge-Zielwahl-ohne-Auswahl");
  await targetDialog.getByRole("radio", { name: "Dunkelblau" }).check();
  assert.equal(await row("long").count(), 1);
  await shot("Merge-Zielwahl");
  await finalMerge.click();
  const result = await waitForProject(page, project => project?.layers && !project.layers.some(layer => layer.id === "long"),
    "Beteiligte Ebenen zusammengeführt");
  assert.equal(result.layers.find(layer => layer.id === "blue").name, "Dunkelblau");
  assert.equal(result.layers.find(layer => layer.id === "blue").color.toUpperCase(), "#002D72");
  assert.equal(result.layers.some(layer => layer.id === "private"), true);
  assert.equal(result.layers.some(layer => layer.id === "hidden"), true);
  const objects = [...result.pins, ...result.areas, ...result.rivers];
  for (const id of ["pin-fixture", "area", "lake", "river", "track"]) {
    assert.equal(objects.find(item => item.id === id).layerId, "blue");
  }
  assert.deepEqual(result.pins.find(pin => pin.id === "pin-fixture").tagIds, ["target", "used"]);
  await row("blue").locator(".favorite-name").click();
  assert.equal(await layers.isVisible(), false);
  await page.reload();
  await ready(page);
  assert.equal((await warning()).content, '"!"');
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(directory, "settings.json"), JSON.stringify({ start, obsidian, full, short }, null, 2));
}

(async () => {
  for (const type of [chromium, webkit]) {
    const browser = await type.launch();
    try {
      for (const [width, height] of profiles) {
        const directory = path.join(artifacts, type.name() + "-" + width);
        fs.mkdirSync(directory, { recursive: true });
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 500,
          isMobile: width < 500, serviceWorkers: "block", ignoreHTTPSErrors: true });
        try {
          await context.route(/^https?:\/\//, route => {
            const url = route.request().url();
            return url.startsWith(base) || url.startsWith("https://unpkg.com/leaflet@") ?
              route.continue() : route.abort();
          });
          await exercise(await context.newPage(), width, directory);
          console.log(type.name(), width, height, "K02–K06 und K08–K11");
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
