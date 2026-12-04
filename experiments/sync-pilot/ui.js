"use strict";

(async function(root) {
  const pilot = root.Pin2MapDevicePilot;
  const store = root.Pin2MapDevicePilotStore;
  const get = id => document.getElementById(id);
  const login = get("login");
  const join = get("join");
  const edit = get("edit");
  const replacement = '<gpx version="1.1" creator="pin2map pilot"><trk><name>Ersatzstrecke</name>' +
    '<trkseg><trkpt lat="0" lon="0"/><trkpt lat="0.002" lon="0.002"/></trkseg></trk></gpx>';
  let saved;
  let remote;
  let token;
  let busy = false;

  function render() {
    const state = saved?.state;
    const project = state?.draft ?? state?.project;
    const pin = project?.pins[0];
    const canEdit = Boolean(state?.project && !state.pending);
    get("connection").textContent = token
      ? (navigator.onLine ? "Angemeldet" : "Angemeldet · offline")
      : (navigator.onLine ? "Abgemeldet" : "Offline");
    login.hidden = Boolean(token);
    get("logout").hidden = !token;
    for (const control of login.elements) control.disabled = busy;
    get("setup").hidden = Boolean(state);
    get("create").disabled = busy || !token || !navigator.onLine;
    join.querySelector("button").disabled = get("create").disabled;
    get("project").hidden = !state;
    get("project-code").value = state?.code ?? "";
    get("state").textContent = state?.conflict ? "Konflikt · Entscheidung erforderlich"
      : state?.pending ? "Lokal gespeichert · wartet auf Synchronisierung"
      : state?.project ? "Server bestätigt · Stand " + state.checkpoint.cursor : "";
    get("sync").disabled = busy || !token || !navigator.onLine || Boolean(state?.conflict);
    get("editor").hidden = !pin;
    if (edit.elements.pinName !== document.activeElement) edit.elements.pinName.value = pin?.name ?? "";
    edit.elements.pinName.disabled = busy || !canEdit;
    edit.querySelector("button").disabled = busy || !canEdit;
    get("attachment").textContent = pin?.gpxAttachment
      ? "GPX-Anhang: " + pin.gpxAttachment.filename : "Kein GPX-Anhang";
    get("replace-gpx").disabled = busy || !canEdit;
    get("remove-gpx").disabled = busy || !canEdit || !pin?.gpxAttachment;
    get("conflict").hidden = !state?.conflict;
    if (state?.conflict) {
      const describe = pin => pin.name + " · " + (pin.gpxAttachment?.filename ?? "kein GPX-Anhang");
      get("local-version").textContent = describe(state.draft.pins[0]);
      get("remote-version").textContent = describe(state.conflict.project.pins[0]);
    }
    get("keep-local").disabled = get("keep-remote").disabled = busy || !token || !navigator.onLine;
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
  get("logout").addEventListener("click", () => { token = undefined; remote = undefined; render(); });
  get("create").addEventListener("click", () => void run(async () => {
    await save(pilot.createState());
    await sync();
  }));
  join.addEventListener("submit", event => {
    event.preventDefault();
    const code = join.elements.code.value.trim().toLowerCase();
    void run(async () => save(await pilot.sync(pilot.joinState(code), remote, token)));
  });
  get("sync").addEventListener("click", () => void run(sync));
  edit.addEventListener("submit", event => {
    event.preventDefault();
    const name = edit.elements.pinName.value.trim();
    if (name) void updatePin(pin => ({ ...pin, name }));
  });
  get("replace-gpx").addEventListener("click", () => void updatePin(pin => ({
    ...pin, gpxAttachment: pilot.parseAttachment(replacement, "Ersatzstrecke.gpx")
  })));
  get("remove-gpx").addEventListener("click", () => void updatePin(({ gpxAttachment, ...pin }) => pin));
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
  root.addEventListener("online", () => { render(); void run(sync); });
  root.addEventListener("offline", render);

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
