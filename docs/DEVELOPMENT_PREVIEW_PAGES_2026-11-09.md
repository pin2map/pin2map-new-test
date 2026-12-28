# Eigene Oberflächen-Testadresse für die modulare Entwicklung

**Stand:** 2026-11-09 · Quelle: `feature/leaflet-modular-core`

## Adressen

- **Bestehende veröffentlichte PWA (aus main):** `https://pin2map.github.io/pin2map-new-test/`
- **Neue modulare Entwicklungsvorschau:** `https://pin2map.github.io/pin2map-new-test/preview/` (erst nach erfolgreichem GitHub-Pages-Workflow als aktiv betrachten).
- **Entwicklungsquellcode:** `https://github.com/pin2map/pin2map-new-test/tree/feature/leaflet-modular-core`
- **Unveränderter modularer Referenzpunkt:** `reference/modular-core-2026-11-09`.
- **Ältere Leaflet-Referenz:** `reference/leaflet-v18-2026-11-09`.

## So funktioniert die Veröffentlichung

`.github/workflows/preview-pages.yml` startet bei Pushes auf `feature/leaflet-modular-core` außer reinen Änderungen an `docs/**` und `AGENTS.md`. Er ist auf diesem Branch auch manuell auslösbar. Workflow und Git-Checkout binden alle Kandidatenjobs an die Ausführungs-SHA.

1. `webkit-geometry-preflight` führt lokale Chromium-/WebKit- und visuelle Pflichtprüfungen aus.
2. `build` prüft Syntax, Node und Architektur. Er pinnt Stable/main und die historische v388-Quelle und verpackt den Kandidaten als isolierte Preview. Er erzeugt die Liste der Paket-Prüfsummen mit Kandidat, Stable, v388, Run, Build-Versuch und Workerkennung. Das Prüfsummenmanifest `preview/release-evidence.json` liegt außerhalb des App-Shell-Precaches. Sein SHA-256 und der Name des in demselben Job archivierten Pages-Pakets werden als Job-Outputs weitergegeben.
3. `deploy` veröffentlicht genau dieses Paket über GitHub Pages. Vor dem Deploy prüft er den aktuellen Feature- und Stable-Ref gegen die festgehaltenen SHA. Der Preview-Concurrency-Schlüssel serialisiert Feature-Releases und bricht überholte Läufe ab. Der unveränderte Main-Workflow hat eine eigene Concurrency-Gruppe.
4. `chromium-postpublish` und `webkit-geometry-postpublish` prüfen nach Deploy die ausgelieferte Identität sowie die bestehenden Live-, Isolations- und visuellen Gates. `routing-postpublish` hängt ebenfalls von Build und erfolgreichem Deploy ab. Jede Live-Nachprüfung vergleicht das Manifest mit dem Digest ihres Build-Jobs und die benötigten Auslieferungsbytes mit dem Manifest. Am Ende wird der ausgelieferte Manifeststand erneut geprüft.
5. `release-check` erfordert Erfolg aller Pages-Pflichtjobs. Bei einem reinen Live-Fehler kann der betroffene Job auf derselben Auslieferung wiederholt werden. Ändert sich der Inhalt oder fehlt der Build-/Deploynachweis, muss das Gate fehlschlagen. Kompakte Schritte und vollständige Protokolle stehen getrennt zur Verfügung.

Weder `main` noch die Referenzen noch die Entwicklungs-App selbst müssen dafür umgeschrieben werden. Vorhandene Pins im bisherigen Website-Pfad liegen in der Datenbank `pin2map-new-v1` und werden durch die Vorschau nicht überschrieben.

## Grenzen und Vorsicht

GitHub Pages kennt pro Repository nur eine Website. Die zwei URLs sind also **unterschiedliche Pfade derselben Domain**, keine komplett getrennten Web-Ursprünge. Daher sind getrennte IndexedDB- und Cache-Namen zwingend.

**Bei späteren Pushes nach main** startet dessen bestehender Pages-Workflow und veröffentlicht ausschließlich `main`; dabei würde `/preview/` vorübergehend verschwinden. In diesem Fall genügt ein erneuter manueller Lauf von **Deploy modular development preview alongside stable site**, der die Vorschau wieder neben main veröffentlicht. Ein dauerhafterer Doppel-Publishing-Workflow auf main kann später unabhängig geprüft werden; main wird jetzt bewusst nicht geändert.

Das separate Chromium-Gate `Modular core checks` bleibt als eigener Bestandteil von FULL erforderlich. [Arbeitsablaufvertrag](ENTWICKLUNGSARBEITSABLAUF_2026-11-15.md#7-verbindliche-prüfstufen-und-wiederholungen-ab-t02)

Ein erfolgreicher Workflowlauf und ein echter HTTPS-Aufruf der Vorschau müssen vor der ersten Mobilgeräteprüfung nachgewiesen werden. **Bis dahin ist die URL eine vorgesehene Adresse, keine bestätigte Live-Adresse.**

## Danach

Für die Oberflächenentwicklung ausschließlich `feature/leaflet-modular-core` ändern, mobil mit `/preview/` testen, das stabile `main` unangetastet lassen. Zuerst Sichtprüfung (Pin-Dialoge, Ebenenbutton, Marker und Labels, Kartensteuerung, Mobil-Viewport), dann gestufte Wiederherstellung der gewünschten Vorgänger-App-Funktionen.

## Verbindliches Abschluss-Gate (ergänzt 2026-11-10)

Maßgeblich ist die Arbeitsregel in docs/GRUNDENTSCHEIDUNGEN.md („Ein Auftrag endet erst mit nachgewiesener Veröffentlichung und Prüfung“).

- Änderung eingecheckt und bei auslieferungsrelevanten PWA-Änderungen Cache-/Versionskennung fortgeschrieben.
- Syntax, betroffene Modul- und Regressionstests erfolgreich.
- GitHub-Actions-Workflow .github/workflows/preview-pages.yml nachweislich erfolgreich, nicht nur ausgelöst.
- Die HTTPS-Adresse /preview/ liefert die erwartete Version und aktualisierten Assets; Reload, Service Worker und Aktualisierung werden geprüft.
- Die konkrete Funktion auf der **veröffentlichten Preview** in einem echten Browser getestet, mit relevantem mobilem und weitem Viewport sowie Regression bestehender Funktionen.
- Abschlussmeldung mit Version, Commit, URL, tatsächlichen Tests und nicht nachgewiesenen Geräteprüfungen. Bei fehlendem Deployment-/Live-Nachweis bleibt der Auftrag offen.

Der Chromium-Browserstarttest `tests/preview-live-smoke.cjs` läuft nach dem Deployment. Ein UI-Auftrag erfordert zusätzlich den passenden konkreten Interaktions-/Geometrietest.

**Umgebungen:** Stable/main unter /, modulare Entwicklung aus feature/leaflet-modular-core unter /preview/, unveränderliche reference/*-Branches als Rücksetzpunkte. Ein Preview-Deploy ist keine Main-Freigabe. Leere PR-Workflow-Ergebnisse belegen weder Erfolg noch Fehlschlag eines Push-Deployments.

## Historische Vergleichsfassung v388

Der Entwicklungs-Workflow baut bei jeder Veröffentlichung zusätzlich `/historical/v388/` aus dem fest eingetragenen Commit `09a8df3a1bd78104e8796fa8487003db2531409c`. Der Build prüft den Commit, die v388-Kennung und die Integrität der unveränderten Leaflet-Distribution. Die veröffentlichten Kopien erhalten einen eigenen IndexedDB-Namen, eigene Worker- und Cache-Namen, eine eigene Installationsidentität und eigene Schlüssel für lokale Einstellungen und Startwiederherstellung. Der Root-Worker in der Pages-Kopie leitet historische Ressourcen am Root-Cache vorbei. Die Anwendungsdateien auf `main` und der bestehende Entwicklungs-Worker bleiben im Repository unverändert.

Der gemeinsame Entwicklungs-Deploy liefert Stable, Preview und die historische Fassung zusammen aus. Ein eigenständiger Deploy des unveränderten Main-Workflows ersetzt weiterhin das vollständige Pages-Artefakt und benötigt anschließend einen erneuten Entwicklungs-Deploy, um beide Zusatzpfade wiederherzustellen.


## Visueller Preflight

Bei UI-Änderungen sperrt ein fehlender oder fehlgeschlagener visueller Nachweis den Deploy. Der Nachweis verbindet echte Chromium- und WebKit-Aufnahmen, Messungen und geprüfte Referenzvergleiche nach dem Browser-Regressionsvertrag. Die vereinbarte Pilot-Zwischenabnahme muss vor dem Weiterbau und der regulären Veröffentlichung abgeschlossen sein. Geänderte UI-Zustände werden auch auf der ausgelieferten HTTPS-Preview geprüft.
