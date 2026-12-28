# pin2map NEW – verbindlicher Entwicklungs- und GitHub-Arbeitsablauf

**Beschlossen:** 2026-11-15 · **Geltung:** Alle weiteren pin2map-NEW-Entwicklungs-, Test-, Dokumentations- und Veröffentlichungsaufträge auf `pin2map/pin2map-new-test`, `feature/leaflet-modular-core`.

**Vorrang und Schutz:** Dieser Vertrag ergänzt `AGENTS.md`, `docs/GRUNDENTSCHEIDUNGEN.md` und `docs/DEVELOPMENT_PREVIEW_PAGES_2026-11-09.md`; er ersetzt **nicht** den Grundsatz „erst implementiert, erfolgreich getestet, veröffentlicht und live überprüft = fertig“. `main`, `reference/*`, IndexedDB, Nutzerdaten und bisherige PWA-Caches bleiben ohne Freigabe geschützt. Keine Änderung der Produkt- oder Modularchitektur.

## 1. Ausgangsbefund und Abgrenzung

Bei v190 schlug **ein Code-Mode-Ausführungsschritt** wegen `Code Mode exceeded the maximum number of tool calls` fehl. Dies ist eine Begrenzung eines einzelnen Werkzeug-Orchestrierungsschritts, **keine nachgewiesene Grenze für GitHub-Commits, Repositorygröße oder den GitHub-Account**. Beim anschließenden dateiweisen Einchecken starteten zahlreiche CI-/Preview-Läufe; alte Deploy-Runs wurden durch die vorhandene `cancel-in-progress`-Regel abgebrochen. Außerdem traten **eigenständige** GPS-Browser-/Persistenz-Testfehler auf, die nichts mit der Werkzeugaufrufgrenze bewiesen. Diese Fälle künftig strikt unterscheiden.

## 2. Vorbereitung vor GitHub-Schreibzugriff

1. Zu Beginn aktuellen Branch-Head, maßgebliche Verträge und zuletzt geänderte Quelldateien direkt im Repository prüfen; nicht von einer früheren Chat-Zusammenfassung ausgehen.
2. Den Auftrag in **kleine fachlich sinnvoll getrennte, ausführbare Inkremente** gliedern und die betroffenen Ports, Daten-/Offline-Verträge, Tests und einen Rückweg identifizieren.
3. Alle zu einem Inkrement gehörenden Code-/Test-/Asset-/SW-Dateien **möglichst vor dem ersten Push** vorbereiten. Soweit verfügbar, Syntax, Modul- und fokussierte Regressionstests auf der vorbereiteten Gesamtänderung ausführen; Tests dürfen nicht nur zur Grünfärbung entschärft werden.
4. Nutzerabnahmen und nachweisbare maschinelle Gates separat planen; keine weiteren Rückfragen bei bereits beschlossenen Anforderungen.

## 3. Änderungen bündeln und atomar übertragen

1. **Standard:** Ein inhaltlich zusammengehörendes, getestetes Inkrement wird möglichst als **ein Commit** übertragen, statt jeder Datei einen eigenen Commit zu geben. Dafür nach Möglichkeit Git-Blobs und einen Tree auf dem geprüften Basis-Tree erzeugen, einen Commit mit dessen aktuellem Eltern-SHA erstellen und den Feature-Ref mit erwarteter Ausgangs-SHA (optimistische Konkurrenzkontrolle, keine erzwungene Überschreibung) fortschreiben. Alternativ Git-CLI für einen lokalen zusammenhängenden Commit nutzen, wenn tatsächlich verfügbar.
2. **Keine riskante Einmal-Orchestrierung:** GitHub-Aufrufe in begrenzten Blöcken durchführen. Große Dateien/Anzahlen in kontrollierten Blöcken vorbereiten; Transaktionen erst nach vollständiger Vorbereitung abschließen. Werkzeuglimit pro Ausführungsschritt ist nicht durch blindes Wiederholen eines übergroßen Aufrufs zu umgehen.
3. **Konfliktfall:** Vor jedem Ref-Update Branch-Head erneut bestätigen; hat sich der Head verändert, Änderungen gegen den neuen Stand prüfen und nicht mit Force-Push über fremde Änderungen schreiben.
4. **Ausnahmen:** Kleinere, begründete Zwischencommits sind zulässig bei dringendem Hotfix, tatsächlicher Blockade, einem unabhängigen sauberen Teilinkrement oder einer nach einer echten CI-Diagnose nötigen Korrektur. Nicht funktionierende Zwischenstände nicht als freigegebene Version deklarieren. Ein Test-/Fix-Commit soll den konkreten Befund nennen. Fehlgeschlagene/abgebrochene Runs nie als erfolgreiche Abnahme verbuchen.

## 4. Tests und Veröffentlichung in Stufen

1. **Vorprüfung:** Syntax, betroffene Unit-/Node-Verträge, gezielte Browser-Smokes und ggf. Architektur-/CSS-Verträge prüfen, soweit in der Umgebung ausführbar. Wenn das nur in CI möglich ist, ausdrücklich als zunächst offen markieren.
2. **Integrationsgate:** Nach einem konsistenten Feature-Commit GitHub-Actions-Node- und Chromium-Regressionslauf **für den exakten Commit** verfolgen; Fehlermeldungen am tatsächlichen Job-Log diagnostizieren. Fremdprovider-/Flaky-/Testannahmen-Probleme getrennt von echten App-Fehlern bewerten. Keine nicht belegte grüne Aussage.
3. **Architekturgate:** Modulgrenzen, Datenhaltung und bestehende Regressionstests für den identischen Funktionsstand bestehen lassen.
4. **Veröffentlichungsgate:** Pages-Preview mit isolierter Datenhaltung erfolgreich deployen; anschließend **HTTPS-Live-Auslieferung der erwarteten Worker-Version und Assets** sowie konkrete Browserinteraktion auf der veröffentlichten Preview bestätigen. Ein gestarteter, grüner Teiljob oder GitHub-Commit genügt nicht.
5. **Gerätegate:** Automatisierte iPhone-/iPad-Emulation als solche kennzeichnen, reale Safari-/GPS-/Touchabnahmen nur bei tatsächlicher manueller Prüfung als bestanden melden.
6. **Korrekturschleife:** Wenn CI scheitert, zuerst Logs und Ursache feststellen, gezielt korrigieren und dann die vom Fix betroffenen bzw. vorgeschriebenen Gesamttests erneut laufen lassen; vermeidbare zusätzliche Commits und neue Workflow-Kaskaden verhindern.

**Wichtig:** `.github/workflows/preview-pages.yml` deployt aus dem Feature-Branch und startet bei anwendungs- beziehungsweise workflowrelevanten Pushes; `concurrency.cancel-in-progress` kann vorherige Läufe abbrechen. **Präzisierung vom 2026-11-15:** Die `paths-ignore`-Regel umfasst nun ausdrücklich `docs/**` **und `AGENTS.md`**, damit reine Dokumentations- und Arbeitsanweisungs-Commits keinen Pages-Deploy auslösen. Das war nötig, weil ein anfänglicher Dokumentations-Commit mit geänderter `AGENTS.md` trotz `docs/**`-Ausschluss einen Deploy anstieß. Ein Commit, der zugleich Anwendungs- oder Workflowdateien ändert, bleibt deploypflichtig. Diese punktuelle Trigger-Korrektur verändert keinen Test- oder Freigabeschritt; zukünftige Pipeline-Änderungen benötigen weiterhin eine eigene Begründung. Nicht allein wegen geringer Kosten die Pflicht-Tests überspringen.

## 5. Dokumentation, Freigabe und Chatwechsel

- In `docs/PROJEKTSTATUS.md` pro abgeschlossenem Inkrement: Version, maßgeblicher Funktionscommit, tatsächliche Test- und Deploy-Run-Links, konkret verifizierte Live-Funktion, offene Geräteprüfungen und neue verbindliche Regeln festhalten.
- Produkt-/UX-Entscheidungen in zuständigen Fachverträgen dokumentieren; keine mehrfachen, widersprüchlichen Regelsammlungen anlegen. Dieses Dokument ist allein der operative **Arbeitsablaufvertrag**, keine neue fachliche Architektur.
- **Reine Dokumentation**: keine künstliche App-/Cache-Versionserhöhung, keine unbeauftragten PWA-Dateiänderungen oder Preview-Neuveröffentlichung; automatisch ausgelöste Node-/Architekturprüfungen nur als zusätzliche Information kennzeichnen.
- Nach Chatwechsel auf aktuellem Feature-Branch `AGENTS.md`, `docs/PROJEKTSTATUS.md` und diesen Ablauf lesen. Auftrag wird weiterhin im aktuellen Arbeitsgang so weit wie möglich vollständig ausgeführt; technische Hindernisse konkret benennen, nicht als stillschweigend erledigt ausgeben.

## 5a. Verpflichtende Störfallbehandlung GitHub/Actions/Pages (Ergänzung 23.11.2026)

Nutzerbeschluss: **Nicht bei einem GitHub-Fehler aufhören und nicht darauf warten, dass der Auftraggeber zu weiterer Fehlersuche auffordert.** Der Assistent trägt die Verantwortung, mit verfügbaren Mitteln eigenständig nach einer Lösung zu suchen und bei Erfolg den ursprünglichen Auftrag bis zu sämtlichen Abschlussgates fortzusetzen. `AGENTS.md` enthält den vollumfänglichen Vertrag.

**Operativer Ablauf:** (a) Fehler und betroffene Operation nachweisen; (b) Ursachen und Grenzen klassifizieren; (c) kontrollierte Wiederholungen und technisch andere, zulässige Zugriffspfade im selben Auftrag einsetzen; (d) bei Actions-/Pages-Fehlern gezielt Runs, Job-Logs, tatsächliche Artefakte und HTTPS-Response prüfen; (e) nach erfolgreicher Wiederherstellung selbstständig implementieren/testen/deployen/verifizieren; (f) erst wenn die verfügbaren Zugriffsmöglichkeiten nachvollziehbar ausgeschöpft sind, präzisen Blocker und offene Arbeit dokumentieren. Keine Endlosschleife identischer Aufrufe, kein erzwungener Branchüberschreibzugriff und kein ungefragtes Ändern von Sicherheits-/Qualitätsanforderungen.

Insbesondere bedeutet ein `fetch_commit_workflow_runs`-Ergebnis ohne PR-Runs **nicht**, dass keine Push-Runs existieren: die Connector-Funktion ist auf PR-ausgelöste Läufe beschränkt. Dann eigenständig alternative Run-Ermittlung suchen, statt leere Ergebnisse als Deployment-Ausfall zu deuten. Ein bestätigter Commit ist niemals ein Live-Auslieferungsnachweis. Wenn ein externer Berechtigungs- oder Infrastrukturausfall trotz verfügbarer Alternativen nicht lösbar ist, keine fiktive Fertigmeldung abgeben; der offene Task bleibt im Projektstatus für den Wiedereinstieg.

## 6. Mindestabschlussbericht

- **Implementiert:** kurz die tatsächlichen Änderungen und Versionskennung.
- **Git:** Commit-SHA, unveränderte Schutzbranches, ggf. begründete Zwischencommits.
- **Verifiziert:** getrennt lokale/CI-/Architektur-/HTTPS-/Browser-/reale Geräteprüfungen mit tatsächlichen Nachweisen.
- **Offen:** alles, was nicht nachweisbar abgeschlossen ist. Bei reinem Dokumentationsauftrag nur Dokumentspeicherort, Commit und Dokumentationsstatus; keinen App-Deploy als nötig behaupten.

**Ziel:** Weniger redundante GitHub-Actions-Läufe und eine verständlichere Git-Historie bei unverändert strengen Qualitäts- und Sicherheitsgates.

## 7. Verbindliche Prüfstufen und Wiederholungen ab T02

**QUICK** ist die Entwicklungsprüfung für laufende Änderungen und Zwischenkorrekturen. Sie umfasst risikogerecht Syntax, betroffene Node- und Architekturtests, gezielte lokale Browserprüfungen und bei Korrekturen die Reproduktion vor sowie den Positivnachweis nach der Änderung. Die 16 T01-Szenarien dienen als Orientierung. Bei unklarer Tragweite, zentraler Änderung oder Pflicht aus einem Fachvertrag wird der Prüfumfang bis FULL ausgeweitet. Die vollständige Node-Suite bleibt als einfacher Vorprüfungsaufruf verfügbar. Optionale fachliche Gruppen sind zulässig. Zwei verbindliche Stufen genügen.

```bash
python3 scripts/check-result.py --purpose "Syntax" -- node --check ui/pin-note-editor.js
python3 scripts/check-result.py --purpose "Notizlinks" --tap -- node --test --test-reporter=tap tests/note-links.test.js
python3 scripts/check-result.py --purpose "Node suite" --tap -- node --test --test-reporter=tap tests/*.test.js
python3 scripts/check-result.py --purpose "Architektur" -- node tests/check-architecture.mjs
PIN2MAP_TEST_URL=http://127.0.0.1:8765/ python3 scripts/check-result.py \
  --purpose "Mobile Notizen" -- node tests/pin-mobile-note-browser.cjs
```

Der Browseraufruf setzt den lokal gestarteten Kandidatenserver und die vorhandene Projekt-Playwright-Installation voraus. Bei QUICK kennzeichnet der Ergebnisdatensatz Änderungen an getrackten Dateien am lokalen Prüfstand. `PIN2MAP_CHECK_LOGS` kann auf ein dauerhaftes Verzeichnis außerhalb des Checkouts gesetzt werden.

**FULL** gilt vor jeder technischen Freigabe. Modul-/Node-, Architektur-, Chromium-, WebKit-, visuelle und fachliche Gates, Packaging, Veröffentlichung und HTTPS einschließlich Worker, Cache, Offline und Isolation von Stable, Preview und v388 sind Pflicht wie bisher. Die getrennten GitHub-Workflows `modular-core.yml`, `leaflet-modular.yml`, `geometry-layer-webkit-gate.yml`, `car-routing-preview.yml` und `preview-pages.yml` müssen für den tatsächlichen Kandidaten erfolgreich belegt sein. Fachvertraglich erforderliche Sondergates kommen hinzu. Bei manuellen Läufen den Branch wählen und anschließend in sämtlichen Runs die identische SHA kontrollieren. Aktivierungsbedingungen für reine Dokumentationsänderungen stehen in den jeweiligen YAML-Dateien. Die persönliche Pilot- und physische Geräteabnahme bleiben eigenständig.

**Ergebnisformat.** `scripts/check-result.py` schreibt standardmäßig je Prüfschritt eine JSON-Zeile mit Stufe, Zweck, Soll-/Ist-Commit, Umfang, vorhandenen Fallzahlen, Wandzeit, Werkzeugprofil, Exitcode und Fundort des Rohprotokolls. Beim Fehler folgen höchstens 48 relevante Protokollzeilen. Vollständiges `output.log`, `result.json` und bei gebündelten Prüfungen `command.sh` stehen in `check-logs-<job>-<attempt>`. Playwright-Skripte mit direktem Einstieg haben keinen gemeinsamen Fallreporter. Ihre Fallzahlen werden als unbekannt ausgegeben. Node-TAP mit fehlendem Abschluss, Nullfällen, Fehlern, Abbrüchen oder unerwarteten Skips/TODOs ist ein Fehlschlag. Abgebrochene Jobs können kein lokales Abschlussprotokoll schreiben. Maßgeblich bleiben GitHub-Jobstatus und vertragliche Belege.

**Fehler und Wiederholung.** Zuerst exakten Run, Versuch, fehlgeschlagenen Job und Schritt ermitteln. Den kompakten Fehlerauszug auswerten. Bei zusätzlichem Diagnosebedarf das Rohlog dieses Jobs abrufen, etwa über `gh run view RUN_ID --attempt VERSUCH --job JOB_ID --log-failed` oder das zugehörige Artefakt. Danach bei unverändert gültigem Prüfeingang `gh run rerun RUN_ID --job JOB_ID` nutzen. GitHub startet auch erforderliche Nachfolger. Erfolgreiche Vorgänger bleiben erhalten. Bei neuem Quellstand, falschem/ersetztem Artefakt, abgelaufenem notwendigen Paket oder unklarem Eingang den erforderlichen Umfang frisch ausführen. Fehlende, abgebrochene und unerwartet übersprungene Gates offenhalten. Die Stop-Regel aus AGENTS.md hat Vorrang. T02 führt keinen workflow-übergreifenden Ergebnisersatz ein.
