# Modularisierung – Ortsnamenssuche (2026-11-09)

**Branch:** `feature/leaflet-modular-core` · **Kein Merge nach main**, kein Eingriff in die geschützte Leaflet-Referenz.

## Bereits vorhandene Grundlage

Die Ebenenverwaltung war bei Beginn dieser Fortsetzung bereits getrennt:
- `application/layer-operations.js`: Ebenen suchen, Namen vergeben, anlegen, gezielt löschen, Privatsystemebene schützen.
- `ui/layer-view.js`: Darstellung der Ebenen und ihrer Interaktionen.
- `tests/layer-operations.test.js`: isolierte Fachtests.

Daher keine doppelte Ebenenimplementierung.

## Neu getrennt: Ortsnamenssuche

1. `domain/place-search.js`: pure Titel-/Detailformatierung, normierte Cache-Schlüssel und Cache-Bereinigung; keine Browser-/API-Abhängigkeit.
2. `adapters/geocoding/nominatim-geocoder.js`: einzige Stelle für Nominatim-URL, HTTP-Anfrage und Validierung; Anbieterwechsel über `search(query,{signal})`.
3. `application/place-search-service.js`: 24h-Cache, 100-Einträge-Grenze, Abbrechen alter Aufrufe, „letzter Suchlauf gewinnt“ und lokale 1100-ms-Drosselung; UI und Storage werden nur über übergebene Callbacks angesprochen.
4. `app.js`: liest die Suchzeile und rendert Ergebnis/Status; enthält keine Nominatim-URL, kein Cachebereinigungs- oder Abbruch-/Throttle-Verfahren mehr.
5. `index.html`: bindet die getrennten Module vor `app.js` ein.

**Historischer Stand (für den Pin-Suchtreffer-Limit ab v137 ersetzt, siehe unten):** Manuelle Suche; 40 Provider-Treffer max.; identische bevorzugte Ortsnamen, direkte Pin-Anlage bei genau einem Ergebnis, Mehrtreffer-Liste; Geocoding ausschließlich nach bewusster Freigabe in den Einstellungen; bereits zwischengespeicherte Treffer bleiben auch ohne API-Freigabe verwendbar. Netzwerkfehler werden als Hinweis gezeigt. Das Nominatim-Opt-in und Browser-Throttling **garantieren keine providerweite Quoteneinhaltung** über mehrere Tester hinweg; keine allgemeine öffentliche Nutzung freigegeben.

### PWA-Offline-Sicherheit

`sw.js` v20 enthält **alle aktuell von `index.html` eingebundenen lokalen JavaScript-Module** im Installations-Cache (anstatt bisher nur `app.js` und den Kartenadapter). Dies verhindert einen strukturellen Offline-Kaltstartfehler durch fehlende Module. Kein automatischer Kartendownload, keine Änderung an der OSM-Kachelcache-Policy. Aktivierung des neuen Service Workers ist von erfolgreichem Caching sämtlicher Dateien abhängig.

### Tests und offene Prüfpunkte

- `tests/place-search.test.js`: Tests zu Cache, Query, Antwortvalidierung, Trefferformatierung, lokaler Drosselung, Überholen/Abbrechen älterer Suchen, Fehlerfällen.
- `.github/workflows/modular-core.yml`: Syntaxprüfungen aller Module und `node --test tests/*.test.js` auf dem Entwicklungszweig.
- **Noch nicht als erfolgreich nachgewiesen:** GitHub-Actions-Ausführung, vollständiger Browser-/Mobil-/PWA-Offline-Test und reale Nominatim-Interaktion. Keine allgemeine Produktionsfreigabe.
- **Nächster technischer Schritt:** CI-Ergebnisse verifizieren; Suchablauf im Browser und Offline-Start prüfen. Erst danach größere weitere UI-/Fachumbauten.
- **Danach** UI-Orchestrierung in `app.js` weiter entlasten, beispielsweise Marker-/Kartengesten als eigene UI-/Application-Controller. Die späteren Filterfelder sowie Routing-/Gewässer-/Wetteranbieter bleiben unentschieden.

## Ergänzung 2026-11-11 – v135: Pin-Suchergebnis-Vertrag der Vorgänger-App

**Referenzquelle:** `pin2map/pin2map`, `main:index.html`, Funktionen `geocode(q,false)`, `p2mPlaceKind(r)` und `selectPlaceResult(q,results,…)`. Im Vorgänger nutzt die normale Pin-Suche Nominatim `search?format=jsonv2&limit=8&addressdetails=1&q=…` mit deutschem `Accept-Language`. Die zuvor für NEW festgehaltene 40er-Grenze wird **nur für die normale Pin-Suche** durch die ausdrücklich angeforderte Legacy-Parität auf **8 Treffer** angepasst; keine Flächen- oder Gewässersuche verändert.

**Reiner Domain-Vertrag:** `domain/place-search.js` liefert aus Provider-Ergebnissen (a) Name mit `name` vor erstem Segment von `display_name`; (b) vollständiges `display_name`; (c) deutschen Objekttyp anhand `addresstype/type` und `class/category` mit Zeichen `●` für Node, `▧` für Boundary, sonst `▱`, plus `Ortsmittelpunkt` bzw. `Gebiet` für entsprechende Ortstypen; (d) Koordinaten auf fünf Nachkommastellen nur für Treffer mit gleichem Name **und** gleichem `display_name`. In der UI keine duplizierte Fachlogik.

**Port-/Modultrennung:** `adapters/geocoding/nominatim-geocoder.js` besitzt Provider-URL/-Parameter (Limit 8, Sprache de); `application/place-search-service.js` besitzt `cancel()` für bereits laufende, durch Textänderung überholte Anfragen; `ui/search-form.js` behandelt `input`-Änderungen einschließlich Löschen: laufende Suche abbrechen/invalidieren, Liste schließen und späte alte Antworten verwerfen. Ausschließlich Button oder Enter löst eine neue Suche aus. `ui/search-results.js` rendert Treffer mit Typ-Badge, vollständiger Ortsbeschreibung, ggf. Koordinaten; bei Scrollbedarf scrollt nur `.results-items`, die untere `results-footer`-Zeile mit `Abbrechen` bleibt sichtbar. `app.js` verdrahtet diese Ports nur. Anwendungsfall Pin-Anlage bleibt `application/search-pin-transfer.js`, unverändert.

**Abnahme:** v135 GitHub Actions und echte Pages-/HTTPS-/Live-Chromium-Prüfungen erfolgreich (Details im Projektstatus § 4ao). Kein neuer `!important`, keine DB-/Kachel-/Kartenadapteränderung, keine Änderungen an `main` und `reference/*`. Reale iPhone-/iPad-Gesten und Nominatim-Netz-Verfügbarkeit sind getrennt zu behandeln.

## Ergänzung 2026-11-11 – v137: geräteunabhängige Treffergrenze und Cache-Versionsvertrag

**Neue, v135 ersetzende Nutzerentscheidung:** Die **normale Pin-Ortssuche** soll auf jedem Gerät denselben Anfragelimit-Wert verwenden. Der zuvor von der Vorgänger-Pin-Suche übernommene Grenzwert **8** ist für NEW aufgehoben. Der einheitliche Nominatim-Anfragelimit-Wert beträgt **25 Treffer maximal**; eine Antwort mit weniger Treffern bleibt möglich und wird nicht künstlich aufgefüllt. Die Zahl 25 aus der Vorgänger-App gehört teils zu anderen Sucharten und belegt nicht, dass eine Geräteunterscheidung eingebaut war.

**Technische Ursache unterschiedlicher Ergebnisse:** v135/v136 Nominatim-Pin-Suche setzte `limit=8`, frühere NEW-Stände verwendeten `limit=40`; `application/place-search-service.js` cachte Treffer bis zu 24 Stunden pro Browser/Endgerät unter dem bloßen Suchtext, **ohne die angefragte Treffergrenze im Cacheeintrag zu speichern**. Daher konnte ein Desktop einen alten 25+-Treffer-Cache anzeigen, während ein iPhone frisch maximal acht Treffer erhielt. Diese Deutung ist anhand Code und beobachteter Differenz plausibel, nicht durch Lesen der privaten Geräte-Caches bestätigt.

**Modulverantwortung:**
- `adapters/geocoding/nominatim-geocoder.js`: einziger Nominatim-Anfragelimitwert `resultLimit=25` (keine Browserweiche).
- `application/place-search-service.js`: Antworten und angezeigte Alt-Caches auf maximal 25 begrenzen; neue Einträge mit `requestLimit:25` markieren; alte Acht-Treffer-Einträge bei zulässiger Online-Suche mit Limit 25 auffrischen. Bei fehlender Freigabe/Offline bleiben die vorhandenen alten Ergebnisse verfügbar, ohne Datenbank- oder Cache-Löschung. Ein alter Cache mit mindestens 25 Treffern wird nur für die Anzeige auf 25 reduziert, nicht destruktiv umgeschrieben.
- `tests/place-search.test.js`: Provider-Parameter, 8-Altcache-/40-Altcache-Verhalten, Offline-Sicherheit und Limitierung unabhängig vom Gerät.
- `tests/preview-live-smoke.cjs`: echte HTTPS-Preview prüft den 25er-Adaptervertrag und die nicht-destruktive Auffrischung synthetischer Alt-Caches auf Phone, Tablet und Desktop.

**Keine absolute Ergebnisidentität:** Nominatim liefert je nach Abfrage, Aktualität und Providerzustand unterschiedliche Anzahlen (maximal 25). Unterschiedliche Suchtexte, gespeicherte Antworten oder deaktivierte Online-Freigabe können weiterhin Unterschiede ergeben. Die **Anfrageregel** ist jedoch geräteunabhängig; identische Treffer zu jedem Zeitpunkt werden nicht vorgetäuscht. Geschützte Nutzerdaten, IndexedDB, Offline-Kacheln und `main`/`reference/*` bleiben unangetastet.

## Auftrag 02 · Geführte Suche

Der freigegebene Track-Stand v523 ist der Ausgangspunkt. Das gemeinsame Suchfeld öffnet die lokale Suche ohne Tastatur. Die Eingabe wird bei gezieltem erneutem Tipp oder per Hardwaretastatur aktiv. Die frühere Typauswahl und die separaten Suchfilter für Link, Notiz, Datum und ODER entfallen gemäß Auftrag 02. Explizites Enter sowie die Tastaturkürzel für die externen Suchwege bleiben erhalten.

- Der Kandidatenstrom in `domain/object-search.js` vereinheitlicht die Objektidentität vor der Filterung. Der Bereich „Sichtbare Ebenen“ bezieht sich auf die Ebenenzugehörigkeit. Kartenfenster und Objektanzeigefilter bestimmen die Kandidatenmenge nicht. Aktive Schlagwörter schneiden die Menge per UND. Ein Textfund in Schlagwort, Notiz, Adresse oder Erstellungsdatum ist als solcher erkennbar. Ergebnislisten sortieren geografisch ab dem beim Öffnen gespeicherten Kartenmittelpunkt. Flüsse und Tracks teilen weiterhin den Bestand und werden als getrennte Gruppen dargestellt.
- `ui/guided-search.js` führt Ebenenbereich, aktive Schlagwörter, Vor- und Rücknavigation, Scrollstand und explizite externe Aktionen. Die geografische Suche und die Flusssuche behalten ihre eigenen Anwendungsfälle. Texteingabe löst keine Anbieterabfragen aus. Externe Anzeigen und laufende Anfragen werden beim Wechsel abgebrochen beziehungsweise entwertet.
- Die Kartenaktionen setzen die Treffer temporär über `ui/object-search-controller.js` und die bestehende Projektobjektdarstellung. Eine außer Sicht geschaltete Ebene wird dabei nicht umgeschaltet. Kartenfahrten der Suchvorschau erzeugen keine Einträge in der Ansichtshistorie. Der rote Abschluss stellt den Ausgangsausschnitt beziehungsweise die laufende GPS-Nachführung wieder her. Der grüne Abschluss übernimmt die aktuelle Ansicht. Beide entfernen Trefferfilter, Suchtext und Chips. Die Einstellungen für Ebenenbereich und übrige Kartenobjekte sind lokal und nach App-Scope getrennt.
- Die Oberfläche verwendet die tatsächlich sichtbare Browserhöhe und begrenzt Tablet- und Desktopdialoge auf 410 CSS-Pixel. Kopf und Fuß scrollen nicht mit. Tastaturbilder aus dem Designpaket sind keine App-Bedienelemente. Die frühere Höhenregression wird weiterhin mit einer künstlich beschränkten `visualViewport` und einem Wiederherstellungstest geprüft. Geräteabnahmen sind separat.

- Aufgeklappte Objektkategorien zeigen die Trefferzahl im Titel und bieten dort die Kartenaktion für ihre gesamte Treffermenge. Namen und Notizauszüge kennzeichnen passende Textstellen. Die Funktion ist in v526 veröffentlicht. [Projektstatus und Nachweise](PROJEKTSTATUS.md#v526--auftrag-02-geführte-suche)

## Ebenenfarben und geführte Suche

Diese Entscheidung ersetzt den früheren zweiten Tipp. Der erste Tipp aktiviert die Eingabe, auch beim Wiederöffnen einer Kartenvorschau. Die Kategorie behält ihre Karte, die Zahl und ihre Scrollposition. Ihr graues X schließt die Kategorie. Der graue Suchfeld-Abbruch und der rote Karten-Abbruch teilen denselben Sitzungsabschluss einschließlich Fokusverlust, Invalidierung laufender Anfragen und Wiederherstellung von Karte und gegebenenfalls GPS-Nachführung. Der Haken übernimmt die Ansicht.

Die feste externe Zeile steht bei verwertbarem Text zuerst. „Neu suchen“ verwendet Pin, Fläche und Auto auf Hellgelb. Die Flussaktion verwendet das vorhandene Symbol auf Flussblau. Darunter steht stets „Vorhandene Objekte“. Die nachgestellte Checkbox „inkl. unsichtbare“ steuert dieselbe lokale Bereichspräferenz wie zuvor und entfällt bei vollständig sichtbaren Ebenen. Ältere Auswahlwerte bleiben verfügbar, sobald eine Ebene wieder ausgeblendet wird.

Der synthetische Ausgangsvergleich auf v526 ergab bei „Stuttgart“ drei beziehungsweise zwei Tracks für alle beziehungsweise nur sichtbare Ebenen. Die Notizsuche „Start in Stuttgart“ liefert T4 ausschließlich als Notiztreffer und einmal in der Gesamtmenge. Eine fehlende Trackgruppe in der Datenlogik ließ sich mit diesen Daten nicht nachweisen. Der Browsertest prüft getrennte Fluss- und Trackgruppen, GPX, gespeicherte Route und GPS-Track sowie die erreichbare letzte Zeile bei begrenzter sichtbarer Höhe.

## Eingabefokus und Sprung aus der Schlagwortverwaltung

Die geführte Suche öffnet sich beim nativen Fokus des vorhandenen Suchfelds. Bei der Koordinierung konkurrierender Menüs ist dieses Feld von der Fokusbereinigung ausgenommen. Das erneute Öffnen bei bereits fokussiertem Feld erfolgt über dessen Klickereignis. Kategorien verwenden bei Tastaturnavigation einen sichtbaren Fokusindikator. Ein Tipp auf eine Kategorie erzwingt keinen Fokus auf deren Schließen-Schalter.

Die Schlagwortverwaltung zählt eindeutige Objekte pro Sammlung und ID. Seit v533 schließt „Objekte anzeigen“ die Einstellungen und zeigt sämtliche zugehörigen Objekte direkt als eingepasste Such-Kartenansicht. Die Vorschau berücksichtigt ausgeblendete Ebenen temporär und belässt deren gespeicherte Sichtbarkeit. X verwirft die Kartenansicht, der Haken übernimmt sie. Beide Aktionen beenden die Hervorhebung. „Treffer verschieben“ öffnet ausdrücklich die Zielebenenauswahl mit Filter, Einzelauswahl und optionaler neuer Ebene. Erst „Verschieben“ übernimmt die Zuordnungen und schließt die Vorschau bei unverändertem Kartenausschnitt. Ein normaler Ebenenklick führt die übliche Ebenenaktion aus.

Die direkte Löschung eines einzelnen ungenutzten Schlagworts bietet in der Schlagwortverwaltung für 15 Sekunden „Rückgängig“ an. Die Aktion stellt Namen und ID im selben Projekt über die reguläre Schlagwort-Persistenz wieder her. Für verwendete Schlagwörter und Sammellöschungen gelten die jeweiligen Bestätigungsabläufe.


## Kartenaktionen und Suchfeld ab v535

Die Kartenvorschau der geführten Suche hat mittig an der gemeinsamen unteren Kartenkante gleich große runde Aktionen für Verwerfen, Treffer verschieben und Behalten. Verwerfen und Behalten verwenden das Rot des Abbruch-X in der Suchleiste mit weißen Symbolen. Treffer verschieben zeigt ausschließlich `layers-arrow-down` in demselben Rot auf aufgehellter Fläche. Die zugängliche Bezeichnung bleibt erhalten. Die gemeinsamen erweiterten Antippflächen gelten auch für diese Gruppe. Die grünen Dateiaktionen geben den Bereich frei, solange die Kartenaktionen der Suchvorschau angezeigt werden.

Die Suchkapsel behält ihre Geometrie und das eigene Lösch-X. Ihre Texteingabe verwendet einen blauen Cursor und setzt den allgemeinen äußeren Fokusrahmen aus, dessen abgeschnittener Rand bisher als Streifen neben dem Lösch-X erschien.

## v539 · Aktive Kriterien und Darstellung der Suchvorschau

Geführte Suche und „Objekte anzeigen“ in der Schlagwortverwaltung nutzen dieselbe Karten-Suchvorschau. Die vorhandene Einstellung „Andere Objekte bei der Suche sichtbar lassen“ steuert allein die Darstellung. Bei ausgeschalteter Option werden ausschließlich Treffer gerendert. Sichtbare Ebenen, „inkl. unsichtbare“, Text und UND-Schlagwörter bestimmen weiterhin den jeweiligen Suchumfang. Der Verwaltungs-Einstieg umfasst alle zugeordneten Objekte, einschließlich ausgeblendeter Ebenen.

Ab v540 hat die reine Trefferansicht auch bei einem laufenden Kartenbesuch aus der Notizübersicht Vorrang. Die vorübergehende Hervorhebung und Auswahl der Notizübersicht werden für die Vorschau ausgesetzt. Die Rückkehr zur Notizübersicht bleibt möglich.

Die aktive Vorschau hält die echte Textabfrage und die stabilen Schlagwort-IDs zusammen. Die Suchleiste zeigt die aufgelösten Namen in einer separaten Anzeige. Beim erneuten Öffnen stehen der echte Suchtext und die ausgewählten Chips zur Verfügung. Beim Verwerfen, Behalten oder bestätigten Verschieben endet die Vorschau. Die Kriterienanzeige führt keine Providerabfrage aus und wird nicht gespeichert.
