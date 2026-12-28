# Ebenenverwaltung: Modularisierung (feature/leaflet-modular-core)

Die bestehende Bedienung wird unverändert beibehalten. Keine Änderung am gespeicherten Projektformat.

- `application/layer-operations.js`: reine, synchron testbare Ebenenoperationen (Name vorschlagen, anlegen, Löschvorschau, bestätigtes Löschen einschließlich zugeordneter Pins). Die private Ebene wird niemals entfernt.
- `ui/layer-view.js`: reine DOM-Darstellung der Ebenenliste und Ebenenauswahl; Änderungen werden an übergebene Callbacks gemeldet.
- `app.js`: koordiniert Dialogbestätigung, Speicherung, Karten- und Pin-Rendering.
- `application/filter-operations.js`: bislang allein zuständig für Ebenensichtbarkeit. Erweiterte Such-/Filterfelder bleiben ausdrücklich unentschieden.
- `application/routing-service.js`: unabhängige Routing-Schnittstelle ohne Anbieterfestlegung oder aktive Routenberechnung.

Test: `node --test tests/layer-operations.test.js`. Syntax und Browserintegration separat prüfen. Noch kein vollständig verifizierter Browser-/Mobiltest.

## Zusammenführen in zwei Schritten, K05

Die Auswahl der beteiligten Ebenen und die Wahl der Zielebene sind getrennt. Das obere Symbol öffnet den Markierungsmodus, sobald mindestens zwei Ebenen vorhanden sind und wenigstens eine regulär ist. Zwei oder mehr markierte Ebenen mit mindestens einer regulären schalten den unteren Befehl frei. Er öffnet ausschließlich den Zielwahldialog. Dort werden nur die markierten regulären Ebenen mit vollständigem Namen und ihrer Farbe angeboten. Erst eine ausdrückliche Zielwahl schaltet die dortige Bestätigung frei. Abbruch und Schließen der Zielwahl behalten die Markierungen. Abbruch des Markierungsmodus verwirft sie.

Die vorhandene Fachoperation überträgt die Objekte und behält ID, Farbe, Namen und Einstellungen des Ziels. Privat darf Inhalte abgeben. Die leere Systemebene bleibt erhalten und ist als Ziel ausgeschlossen. Reguläre Quellen werden entfernt, unmarkierte Ebenen bleiben erhalten. Die frühere Inline-Zielwahl ist durch K05 ersetzt.

Ein Tipp auf einen Ebenennamen im Normalmodus schließt die Liste und führt das bestehende Autozoom aus. Der bestehende Zuweisungspfad aus der Suche sowie das Halten, Ziehen und die Merge- und Filterbedienung bleiben davon getrennt.


## Ebenenname und Sichtbarkeitszyklus ab v533

Beim Import als zusätzliche Ebene entfällt allein die abschließende Endung `.pin2map` unabhängig von ihrer Schreibweise. Basisdateiname, innere Punkte und vorhandene Konfliktauflösung bleiben maßgeblich. Die Exportoption für eine einzelne Ebene heißt „Ebene wählen ...“.

Der bestehende Sichtbarkeitszyklus kennzeichnet den erzeugten Zustand mit Text und Auge. Ein grünes linkes halbes Auge steht für die Ausgangsauswahl, ein grünes rechtes für ihre Umkehrung, ein vollständiges grünes Auge für alle eingeblendeten Ebenen und ein rotes durchgestrichenes Auge für alle ausgeblendeten Ebenen. Die Textkante richtet sich am linken Symbolrand aus.
