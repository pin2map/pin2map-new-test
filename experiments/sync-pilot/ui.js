"use strict";

(async function(root) {
  const pilot = root.Pin2MapDevicePilot;
  const store = root.Pin2MapDevicePilotStore;
  const get = id => document.getElementById(id);
  const login = get("login");
  const join = get("join");
  const edit = get("edit");
  const backupImport = get("backup-import");
  const switchForm = get("switch-form");
  const restoreForm = get("restore-form");
  const replacement = '<gpx version="1.1" creator="pin2map pilot"><trk><name>Ersatzstrecke</name>' +
    '<trkseg><trkpt lat="0" lon="0"/><trkpt lat="0.002" lon="0.002"/></trkseg></trk></gpx>';
  let saved;
  let remote;
  let token;
  let busy = false;
  let switching = false;
  let candidate;
  let deleteCode;
  const autoControl = get("auto-sync");
  const autoKey = "pin2map-device-sync-pilot:auto";
  let autoTimer;
  let autoSync = false;
  let editingName = false;
  try { autoSync = localStorage.getItem(autoKey) === "1"; } catch {}
  autoControl.checked = autoSync;

  function canAutoSync() {
    return autoSync && token && saved && navigator.onLine && !document.hidden &&
      !saved.state.conflict && !switching && !deleteCode && !editingName &&
      document.activeElement !== edit.elements.pinName;
  }

  function scheduleAutoSync(delay = 8000) {
    clearTimeout(autoTimer);
    if (!canAutoSync()) return;
    autoTimer = setTimeout(() => {
      if (canAutoSync()) void run(sync);
    }, delay);
  }
  autoControl.addEventListener("change", () => {
    autoSync = autoControl.checked;
    try { localStorage.setItem(autoKey, autoSync ? "1" : "0"); } catch {}
    scheduleAutoSync(0);
  });
  document.addEventListener("visibilitychange", () => scheduleAutoSync(0));
  edit.elements.pinName.addEventListener("input", () => { editingName = true; });
  edit.elements.pinName.addEventListener("blur", () => scheduleAutoSync());


  function closeSwitch() {
    switching = false;
    candidate = undefined;
    switchForm.reset();
  }

  function renderSwitch(state) {
    get("open-switch").disabled = busy || switching;
    get("open-switch").setAttribute("aria-expanded", String(switching));
    get("switch-project").hidden = !switching || !state;
    if (!switching) return;
    const archives = Object.values(saved.archived ?? {});
    const selection = restoreForm.elements.archive;
    const selected = selection.value;
    selection.replaceChildren(...archives.map(archive => {
      const pin = (archive.draft ?? archive.project).pins[0];
      return new Option((pin?.name ?? "Testpin gelöscht") + " · " + archive.code.slice(0, 8), archive.code);
    }));
    if (archives.some(archive => archive.code === selected)) selection.value = selected;
    restoreForm.hidden = archives.length === 0;
    for (const control of switchForm.elements) control.disabled = busy || !token || !navigator.onLine;
    get("switch-new").disabled = busy || !token || !navigator.onLine;
    for (const control of restoreForm.elements) control.disabled = busy;
    get("switch-confirmation").hidden = !candidate;
    get("switch-summary").textContent = candidate?.summary ?? "";
    get("confirm-switch").disabled = busy;
    get("cancel-switch").disabled = busy;
  }

  const coordinate = new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 6, maximumFractionDigits: 6
  });
  const positionText = pin => "Breite " + coordinate.format(pin.lat) + "°, Länge " + coordinate.format(pin.lng) + "°";

  const describePin = pin => pin
    ? pin.name + " · " + (pin.gpxAttachment?.filename ?? "kein GPX-Anhang") + " · " + positionText(pin)
    : "Testpin gelöscht";

  function renderConflict(state) {
    get("conflict").hidden = !state?.conflict;
    if (!state?.conflict) return;
    const local = state.draft.pins[0];
    const server = state.conflict.project.pins[0];
    get("local-version").textContent = describePin(local);
    get("remote-version").textContent = describePin(server);
    get("deletion-conflict").hidden = !local || Boolean(server);
    get("keep-local").hidden = !server;
    get("keep-local").textContent = local ? "Lokal behalten" : "Löschung übernehmen";

    const east = local && server ? local.lng - server.lng : 0;
    const north = local && server ? local.lat - server.lat : 0;
    const different = east !== 0 || north !== 0;
    get("position-comparison").hidden = !different;
    if (!different) return;
    const canvas = get("position-plot");
    const context = canvas.getContext("2d");
    const middle = [canvas.width / 2, canvas.height / 2];
    const scale = Math.min(256 / Math.max(Math.abs(east), 0.0001), 110 / Math.max(Math.abs(north), 0.0001));
    const locations = [
      { x: middle[0] + east * scale / 2, y: middle[1] - north * scale / 2, text: "L", color: "#145a55" },
      { x: middle[0] - east * scale / 2, y: middle[1] + north * scale / 2, text: "S", color: "#8e311c" }
    ];
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#738b89";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(locations[0].x, locations[0].y);
    context.lineTo(locations[1].x, locations[1].y);
    context.stroke();
    context.font = "bold 15px system-ui";
    context.textAlign = "center";
    context.textBaseline = "middle";
    for (const { x, y, text, color } of locations) {
      context.fillStyle = color;
      context.beginPath();
      context.arc(x, y, 14, 0, 2 * Math.PI);
      context.fill();
      context.fillStyle = "#fff";
      context.fillText(text, x, y);
    }
  }

  function render() {
    const state = saved?.state;
    const project = state?.draft ?? state?.project;
    const pin = project?.pins[0];
    const canEdit = Boolean(pin && state?.project && !state.pending);
    get("connection").textContent = token
      ? (navigator.onLine ? "Angemeldet" : "Angemeldet · offline")
      : (navigator.onLine ? "Abgemeldet" : "Offline");
    login.hidden = Boolean(token);
    get("logout").hidden = !token;
    for (const control of login.elements) control.disabled = busy;
    get("setup").hidden = Boolean(state);
    get("create").disabled = busy || !token || !navigator.onLine;
    join.querySelector("button").disabled = get("create").disabled;
    for (const control of backupImport.elements) control.disabled = busy || Boolean(state);
    get("backup-export").disabled = busy || !state;
    get("project").hidden = !state;
    get("project-code").value = state?.code ?? "";
    get("state").textContent = state?.conflict ? "Konflikt · Entscheidung erforderlich"
      : state?.pending ? "Lokal gespeichert · wartet auf Synchronisierung"
      : state?.project ? "Server bestätigt · Stand " + state.checkpoint.cursor : "";
    get("sync").disabled = busy || !token || !navigator.onLine || Boolean(state?.conflict);
    get("editor").hidden = !pin;
    get("no-pin").hidden = !project || Boolean(pin);
    get("no-pin").textContent = state?.pending ? "Löschung lokal vorgemerkt." : "Testpin gelöscht.";
    get("recovery-draft").hidden = !state?.recoveryDraft;
    get("recovery-description").textContent = state?.recoveryDraft ? describePin(state.recoveryDraft) : "";
    get("request-delete").disabled = busy || !canEdit;
    get("delete-confirmation").hidden = !canEdit || !deleteCode || deleteCode !== state?.code;
    get("confirm-delete").disabled = busy;
    if (!editingName && edit.elements.pinName !== document.activeElement) edit.elements.pinName.value = pin?.name ?? "";
    edit.elements.pinName.disabled = busy || !canEdit;
    edit.querySelector("button").disabled = busy || !canEdit;
    get("attachment").textContent = pin?.gpxAttachment
      ? "GPX-Anhang: " + pin.gpxAttachment.filename : "Kein GPX-Anhang";
    get("replace-gpx").disabled = busy || !canEdit;
    get("remove-gpx").disabled = busy || !canEdit || !pin?.gpxAttachment;
    get("pin-position").textContent = pin ? positionText(pin) : "";
    get("move-north").disabled = get("move-east").disabled = busy || !canEdit;
    renderConflict(state);
    get("keep-local").disabled = get("keep-remote").disabled = busy || !token || !navigator.onLine;
    renderSwitch(state);
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    get("message").textContent = "";
    render();
    try { await action(); }
    catch (error) {
      if (error.status === 401) token = undefined;
      get("message").textContent = error instanceof TypeError
        ? "Die Verbindung ist unterbrochen. Der lokale Stand bleibt erhalten."
        : error.message;
      saved = await store.load().catch(() => saved);
    } finally {
      busy = false;
      render();
      scheduleAutoSync();
    }
  }

  async function save(next) {
    if (next !== saved?.state) saved = await store.save(saved, next);
  }

  async function sync() {
    if (saved && token && navigator.onLine) await save(await pilot.sync(saved.state, remote, token));
  }

  function updatePin(update) {
    return run(async () => {
      const project = saved.state.project;
      await save(pilot.edit(saved.state, { ...project, pins: [update(project.pins[0])] }));
    });
  }

  login.addEventListener("submit", event => {
    event.preventDefault();
    const values = new FormData(login);
    login.elements.password.value = "";
    login.elements.key.value = "";
    void run(async () => {
      remote = root.Pin2MapSupabasePilot.createSupabasePilot({
        url: "https://btdpjpxdgpfzrovdwyot.supabase.co/",
        publishableKey: values.get("key").trim(), fetch: root.fetch.bind(root)
      });
      const session = await remote.signIn(values.get("email").trim(), values.get("password"));
      token = session.token;
      login.reset();
      await sync();
    });
  });
  get("logout").addEventListener("click", () => {
    token = undefined;
    remote = undefined;
    scheduleAutoSync();
    render();
  });
  get("create").addEventListener("click", () => void run(async () => {
    await save(pilot.createState());
    await sync();
  }));
  join.addEventListener("submit", event => {
    event.preventDefault();
    const code = join.elements.code.value.trim().toLowerCase();
    void run(async () => save(await pilot.sync(pilot.joinState(code), remote, token)));
  });
  backupImport.addEventListener("submit", event => {
    event.preventDefault();
    const file = backupImport.elements.backup.files[0];
    if (!file || saved) return;
    void run(async () => {
      if (file.size > pilot.backupLimit) throw Error("Die Sicherungsdatei ist zu groß.");
      const restored = pilot.decodeBackup(await file.text());
      saved = await store.save(undefined, restored);
      backupImport.reset();
      get("message").textContent = "Sicherung auf diesem Gerät geladen.";
    });
  });
  get("backup-export").addEventListener("click", () => void run(() => {
    const data = pilot.encodeBackup(saved.state);
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "pin2map-sync-pilot.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }));
  get("sync").addEventListener("click", () => void run(sync));
  get("open-switch").addEventListener("click", () => {
    switching = true;
    render();
    if (!switchForm.elements.code.disabled) switchForm.elements.code.focus();
    else if (!restoreForm.hidden) restoreForm.elements.archive.focus();
    else get("cancel-switch").focus();
  });
  get("cancel-switch").addEventListener("click", () => {
    closeSwitch();
    render();
    get("open-switch").focus();
    scheduleAutoSync();
  });
  get("switch-new").addEventListener("click", () => void run(async () => {
    const target = pilot.createState();
    candidate = { target, revision: saved.revision,
      summary: "Neues Testprojekt erstellen · " + target.code.slice(0, 8) };
  }));
  function clearCandidate() {
    if (candidate) {
      candidate = undefined;
      render();
    }
  }
  switchForm.elements.code.addEventListener("input", clearCandidate);
  restoreForm.elements.archive.addEventListener("change", clearCandidate);
  switchForm.addEventListener("submit", event => {
    event.preventDefault();
    const code = switchForm.elements.code.value.trim().toLowerCase();
    candidate = undefined;
    void run(async () => {
      if (code === saved.state.code) throw Error("Dieses Testprojekt ist bereits geöffnet.");
      if (Object.hasOwn(saved.archived ?? {}, code)) {
        throw Error("Dieser Teststand ist bereits lokal gesichert. Öffne die Sicherung.");
      }
      const target = await pilot.sync(pilot.joinState(code), remote, token);
      candidate = { target, revision: saved.revision,
        summary: "Verbinden: " + (target.project.pins[0]?.name ?? "Testpin gelöscht") + " · " + code.slice(0, 8) };
    });
  });
  restoreForm.addEventListener("submit", event => {
    event.preventDefault();
    const code = restoreForm.elements.archive.value;
    const archive = saved.archived?.[code];
    if (!archive) return;
    candidate = { target: code, revision: saved.revision,
      summary: "Wieder öffnen: " + ((archive.draft ?? archive.project).pins[0]?.name ?? "Testpin gelöscht") };
    render();
  });
  get("confirm-switch").addEventListener("click", () => void run(async () => {
    if (!candidate || candidate.revision !== saved.revision) {
      candidate = undefined;
      throw Error("Der Teststand hat sich geändert. Bereite den Wechsel erneut vor.");
    }
    const target = candidate.target;
    if (target.creating && (!token || !navigator.onLine)) throw Error("Zum Erstellen bitte online anmelden.");
    saved = await store.switchProject(saved, target);
    editingName = false;
    closeSwitch();
    get("message").textContent = "Projekt gewechselt. Der vorherige Teststand ist lokal gesichert.";
    if (target.creating) await sync();
  }));
  edit.addEventListener("submit", event => {
    event.preventDefault();
    const name = edit.elements.pinName.value.trim();
    if (name) {
      editingName = false;
      void updatePin(pin => ({ ...pin, name }));
    }
  });
  for (const direction of ["north", "east"]) {
    get("move-" + direction).addEventListener("click", () =>
      void run(async () => save(pilot.move(saved.state, direction))));
  }
  get("replace-gpx").addEventListener("click", () => void updatePin(pin => ({
    ...pin, gpxAttachment: pilot.parseAttachment(replacement, "Ersatzstrecke.gpx")
  })));
  get("remove-gpx").addEventListener("click", () => void updatePin(({ gpxAttachment, ...pin }) => pin));
  get("request-delete").addEventListener("click", () => {
    deleteCode = saved.state.code;
    render();
    get("cancel-delete").focus();
  });
  get("cancel-delete").addEventListener("click", () => {
    deleteCode = undefined;
    render();
    get("request-delete").focus();
    scheduleAutoSync();
  });
  get("confirm-delete").addEventListener("click", () => void run(async () => {
    if (deleteCode !== saved.state.code) return;
    deleteCode = undefined;
    const project = structuredClone(saved.state.project);
    root.Pin2MapPinOperations.deletePin(project, project.pins[0].id);
    await save(pilot.edit(saved.state, project));
  }));
  for (const choice of ["local", "remote"]) {
    get("keep-" + choice).addEventListener("click", () => void run(async () => {
      const before = saved.state.conflict.checkpoint.cursor;
      await save(await pilot.resolve(saved.state, choice, remote, token));
      if (saved.state.conflict?.checkpoint.cursor !== undefined &&
          saved.state.conflict.checkpoint.cursor !== before) {
        get("message").textContent = "Der Serverstand hat sich geändert. Bitte erneut vergleichen.";
      }
      await sync();
    }));
  }
  root.addEventListener("online", () => {
    render();
    if (autoSync) scheduleAutoSync(0);
    else void run(sync);
  });
  root.addEventListener("offline", () => { scheduleAutoSync(); render(); });

  await run(async () => { saved = await store.load(); });
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      get("offline-ready").textContent = "Testseite für den Offline-Start gespeichert.";
    } catch {
      get("offline-ready").textContent = "Der Offline-Start konnte nicht vorbereitet werden.";
    }
  }
})(window);
