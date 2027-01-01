# Verbindlicher Objekt-Dialog-Vertrag – Pin, Gebiet, See und Fluss

**Beschlossen durch Nutzer am 16.11.2026. Status: verbindliche Zielarchitektur.**

## Geltender Sollzustand K14 (Auftrag nach v530)

Dieser Beschluss gilt für **Pin, Fläche, See, Fluss und gespeicherten Track** und ersetzt abweichende ältere Aussagen im nachfolgenden Vertragsverlauf. `ObjectDialogCore` besitzt die gemeinsamen Rollen, Produktionstasten und den Start des erweiterten Notizeditors. Der bestehende Trackentwurf behält seine eigenen Aktionen Speichern und Abbrechen.

- Die Namenszeile beginnt mit der fachlichen Aktion. Pin verschiebt, Fläche, See, Fluss und gespeicherter Track zeigen das Objekt als Ganzes. Danach nutzt das Namensfeld die verfügbare Breite mit 16 px und Gewicht 600. Die schwebende typbezogene Legende hat 11 px und Gewicht 700.
- Das Notizfeld verwendet 16 px und Gewicht 400 bei rund 145 px Inhaltshöhe. Bei engem Viewport kann es kleiner werden. Die 20 × 20 px große Erweiterung sitzt stets in der unteren Ecke und ist auch auf Touchgeräten sichtbar. Auf Touch öffnet Tippen ins Feld den vorhandenen Editor, während Links und Scrollgesten ihre Funktion behalten. Der Editortitel zeigt den vorhandenen Namen oder die typbezogene Notizbezeichnung.
- Die Fußzeile endet rechts mit dem gemeinsamen hellgrünen 42-px-Haken mit 21-px-Symbol. Die bestehende Persistenz und Abschlussaktion gelten weiter. Reihenfolge für Pin: Löschen, Ebene, Routing, Wikipedia, Apple Weather, Haken. Für Fläche, See und Fluss: Löschen, Ebene, Farbe, Wikipedia, Haken. Für gespeicherte Tracks: Löschen, Ebene, Richtung umkehren, GPX-Download, Haken. Das runde Objektlöschen bleibt rot.
- Schlagwort-Chips verwenden in Verwaltung, Suche, Objektzusammenfassung, Auswahl und Merge eine gemeinsame Darstellung mit Radius 5 px, Rahmen 1 px, Mindesthöhe 22 px, Padding 2/5 px und 12 px Schrift in Gewicht 400, auch für Zähler. In Verwendung `#dceafd / #172b49 / #aac3df`, unbenutzt `weiß / #172b49 / #8b9eaf`, ausgewählt `#1764bf / weiß / #1764bf`, für Merge ausgewählt `#fbe0e2 / #a91e2b / #c92339` mit Haken. Zähler und Entfernen-X bleiben kontextbezogen erhalten. Im Objekt bleibt die Übersicht kompakt und horizontal. In der Objekt-Auswahl sind Chips umschaltbar, mit Anlegen links, grünem Fertig rechts und X zum Schließen. Die bestehende Übernahme- und Abbruchlogik bleibt maßgeblich.
- Unterdialoge dürfen den Hauptdialog nicht verschieben. Bestehende Regeln zur Erreichbarkeit, Kartenpositionierung, Datenhaltung und fachlichen Funktionen gelten weiter. Technische Abnahme erfordert reale Browseraufnahmen und Messungen gegen die Sollansichten auf Chromium und WebKit, einschließlich schmaler und niedriger Viewports. Physische Geräteprüfung wird separat ausgewiesen.

Die folgenden Abschnitte halten den Vertragsverlauf und die weiterhin geltenden Detailregeln fest.

## Geltung und Primärreferenz
Dieser Vertrag betrifft ausschließlich die vier Objektbearbeitungsdialoge Pin, Gebiet/Fläche, See und Fluss. Andere Dialoge, Karten-Popups und Ebenenverwaltungsdialoge sind nicht Gegenstand dieses Vertrages. Funktionale und visuelle Referenz ist der aktuell abgenommene Pin-Bearbeitungsdialog. Ein neues Objektmerkmal wird als Konfiguration oder eingesteckte objektspezifische Zeile umgesetzt, niemals als zweite Implementierung einer identischen Dialogfunktion.

## Strukturelle Zeilen und Größen
Ein Dialog ist ein positioniertes Panel mit einer Namenszeile, optionalen objektspezifischen Zusatzzeilen, einer Notizzeile und genau einer Funktionszeile. Die Zeilen legen die feste Layout-Gesamthöhe ihres jeweiligen Objekttyps fest; keine willkürlichen, versteckten Platzhalter oder separaten River-Kurzdialoge. Alle vier besitzen dieselbe Breite, Oberflächenfarben, Radius-/Schatten-/Kontur-, Positionierungs- und mobilen Viewport-Verträge wie der Pin-Dialog. Gerätespezifische Layoutregeln kommen aus einem gemeinsamen Eigentümer.

## Namenszeile und Löschmodus
Links ein runder roter Objekt-Löschbutton mit dem durchgestrichenen **kanonischen Symbol der Suche**, rechts das gleichartig beschriftete Namensfeld. Die Suche ist alleiniger Eigentümer der Objekttyp-Symbole (Pin: Lucide map-pin; Gebiet: assets/region.svg; See: assets/lake.svg; Fluss: assets/river.svg). Symboländerungen an dieser Quelle müssen ohne zweite Asset-Tabelle in die Dialoge wirken.

Der Löschbutton ist ein Ein-/Ausschalter: bei geöffnetem Löschmodus **blauer Hintergrund und weißes Symbol**, erneuter Klick deaktiviert ihn; Escape ebenso. Der Löschmodus überdeckt die übrigen Zeilen **unterhalb der Namenszeile** durch eine deckende Fläche, ohne den Header zu verdecken. Mittig steht die Frage „<Objekttyp> „<aktueller Name>“ wirklich löschen?“; zentriert darunter von links nach rechts **Löschen** (rot) und **Abbrechen**. Die gewählte Objekt-ID ist bis zur Bestätigung geschützt; keine Löschung durch bloßes Öffnen. Beim Schließen werden sämtliche aktiven Zustände zurückgesetzt.

## Notizzeile
Alle vier Typen besitzen denselben mehrzeiligen Notiz-Editor und dieselbe kleine explizit nicht-runde Vergrößern-Taste. Die rechte und untere **Außenkante des Symbols** liegen exakt auf den gleichnamigen Begrenzungslinien des Notizfeldes. Klick öffnet dieselbe PinNoteEditor-Implementierung mit Datum/Zeit/Fertig und unverändertem iOS-/iPad-/Desktop-Visual-Viewport-, Tastatur-, Fokus- und Auswahlverhalten. Nur Titel und Persistenzport variieren.

## Funktionszeile
Immer vorhandene Funktionen, in der Reihenfolge: **Ebenenwahl**, **URL**, **Wikipedia**, **OK**. Das gemeinsame grüne OK ist ein zentral definiertes Control (Text jetzt „OK“); eine künftige Umbenennung oder Ersetzung durch Haken ist eine einzige zentrale Änderung. Die Objekt-Dialoge verwenden dieselben runden Größeninvarianten; objektabhängige Buttons dürfen als zusätzliche spezifizierte Einträge eingefügt werden (Pin: Verschieben vor Ebenenwahl, Meteo vor OK). Ein Bereich „Navi extern / pin2map Routing“ existiert nur im Pin-Dialog.

Die Ebenenwahl ist ein Ein-/Ausschalter: derselbe farbige Indikator im Eck und dasselbe Lucide-Layer-Symbol. Der Popup enthält Filtereingabe, die **funktionierende** case-insensitive Filterung und einen unabhängig davon **wirklich kreisrunden** Filter-Reset mit `funnel-x`; Farbpunkt, Sichtbarkeitssymbol, Ebenenname in dieser Reihenfolge. Ausgeblendete Ebenen bleiben auswählbar, werden aber rot und durchgestrichen. Das schwebende Auswahlmenü bleibt vollständig innerhalb der sichtbaren Hauptdialoggrenzen; nur die Liste scrollt bei vielen Einträgen. Der gemeinsame Popup-Eigentümer gilt allen vier Objekttypen.

Der URL-Button ist ein Ein-/Ausschalter. Der editierbare URL-Popup liegt vollständig innerhalb des Hauptdialogs oberhalb der Funktionszeile, mit **linksbündiger Objekttyp-URL-Legende**, Eingabefeld, OK (übernimmt und schließt) und URL öffnen (nur bei gültiger URL; öffnet neues Fenster). Escape und andere Aktionen schließen ohne ungesicherte Änderungen zu übernehmen. Das gleiche Protokoll-Validierungs- und mobile Keyboard-Handling ist für alle vier identisch.

Wikipedia startet für alle Objekte den vorhandenen Namens-Suchworkflow; das gemeinsame lokale Wikipedia-Asset bleibt für alle gleich. Ein aktives anderes Untermenü schließt beim Aufruf.

## In Dialogflächen auftauchende Zusatzfunktionen
Der sogenannte Meteo-Dialog ist ein wiederverwendbares **Mittelzeilen-Overlay** zwischen Header und Funktionszeile, nicht automatisch ein Wetterdienst für alle Objekte. Zusätzliche Objektaktionen können denselben Overlay-Mechanismus explizit beauftragen.

## Technische Zuständigkeiten und Akzeptanz
Ein gemeinsames UI-Modul besitzt die Struktur-/Steuerelement-Verträge, ein gemeinsames Layerpicker-Modul die vollständige Filter-/Zeilen-/Geometrie-Logik, ein gemeinsames URL-Modul die Eingabe-/Persistenz-/Fokus-/Keyboard-Funktion und eine gemeinsame Löschbestätigung das Sicherheits-/Toggle-Verhalten. Die vier Typen liefern nur Typdescriptor, optionale Zusatzzeilen, Fach-Callbacks und Position/Name/Layer/Notiz/URL. Keine Datenbank-, Leaflet- oder Fetch-Zugriffe in UI-Module. Keine doppelten CSS-Owner und keine neuen pauschalen `!important`-Overrides. Pin-Referenz darf bei der Extraktion weder funktional noch optisch regressieren.

Tests: Node-Dom- und Vertragstests für alle vier Typen und gemeinsame Module, reale Chromium-Bounding-Rects/Focus/Filter-Reset/Escape/Löschen/URL/Note und Touch-/Viewport-Tests für 320/375/390-iPhone, iPad und Desktop. Architektur- und CSS-Gates, Pages-HTTPS-Version sowie gesonderte reale iOS-Abnahme. Bis zur vollständigen bestandenen Live-Prüfung ist die Umstellung *nicht* abgenommen. `main`, `reference/*`, IndexedDB-/Tile-Daten unverändert.

## Präzisierung v256 – ein einziger Ebenenauswahl-Layoutvertrag (17.11.2026)

- `Pin2MapObjectDialogCore.layerMenuLayout` berechnet die Layoutmaße für **alle vier** Objekt-Ebenenwahlen; `Pin2MapObjectLayerPicker` besitzt allein Filter, Optionen, Selektion und das Anwenden der berechneten Fläche. Es gibt keine zweite spezifische Breiten-/Höhenformel im Geometrie-Editor.
- Positionierung hängt ausschließlich von den **echten Rechtecken des Objekteditors und seines Layer-Buttons**, dem sichtbaren `VisualViewport` und der Anzahl sichtbarer Optionen ab. Weder externe Karten-/OSM-Geometrien noch Notiz-Textlänge, GeoJSON oder Kartenzoom gehen in die Menügröße ein.
- Bei einer kurzen Liste und ausreichendem Raum bleibt die Ebenenwahl zwischen Header und Funktionszeile; bei vielen Ebenen überlagert dieselbe Auswahlliste die Notizzeile innerhalb des Objekt-Dialogs. Die Mindestfläche für lange Listen muss auswählbare Zeilen zeigen; Schrift-/Filterstreifen allein ist kein zulässiger Zustand. Das Menü ist unabhängig scrollfähig.
- **Stacking-Kontext ist Teil des zentralen Portalvertrags, keine neue Layoutformel:** Der Pin nutzt weiterhin das bewährte Body-Portal außerhalb seines scrollbaren Panels. Gebiet/See/Fluss verwenden den `#app`-Portalhost, weil ein Body-Portal auf iOS hinter dem App-Stacking-Kontext geraten kann. Beide Hosts verwenden dasselbe Layoutverfahren und dieselbe Bedienkomponente.
- Dialog-/Popup-Verträge umfassen reale CSS-Bounding-Rects, Hit-Testing (`elementFromPoint`), auswählbare Zeilen, WebKit und Chromium, iPhone-/iPad-Breiten und die veröffentlichte PWA mit aktiviertem Service Worker. Eine grüne lokale Einheitstest-Suite allein ist keine Freigabe.
- Der Hauptdialog bleibt durch seine Positionierungslogik am jeweiligen Kartenobjekt verankert. **Die Objektgeometrie darf nur den Ankerpunkt**, nicht die intern verfügbare Höhe oder die Anzahl anzeigbarer Ebenen bestimmen. Änderungen an Karten-Geometrie-Providern müssen diese Entkopplung respektieren.


## Architekturpräzisierung v257 – Objektanker und historischer Layer-Restweg (17.11.2026)

Die vier Objekteditoren dürfen ihre Position nicht anhand der Form, Topologie, GeoJSON-Größe, Kartendienst-Antwort oder Stützpunktzahl einer Geometrie berechnen. Nur der bereits durch den Map-Adapter projizierte **Bildschirmpunkt** ist eine zulässige Eingabe. Gemeinsamer Ankereigentümer ist `ui/pin-panel-positioner.js` mit `anchorGeometry` und der für Geometrieobjekte erforderlichen `clampedObjectAnchor`-Variante. Die Geometrie-Ansicht führt keine lokalen doppelten Positionsformeln.

Auch ältere Aufrufe von `ObjectDialogCore.positionPopup` mit `kind="layer"` müssen die kanonische `layerMenuLayout`-Funktion verwenden. Insbesondere sind der frühere 260px-Breitenzweig und die auf 45px reduzierbare Menüfläche verboten. Filter, Zeilen, Sichtbarkeit, Popup-Layout und Portale müssen weiterhin die bestehenden gemeinsamen Controller-/CSS-Verträge erfüllen. Die echten iPhone-PWA-/Service-Worker-Gerätedaten sind ein separates Abnahme-Gate.


## Nachtrag v259 – unveränderliche Objekt-Dialogmaße beim Layer-Overlay (17.11.2026)

**Verbindlich für alle vier Objektarten:** Öffnen, Filtern, Scrollen, Auswählen und Schließen der Ebenenliste verändern weder `x`, `y`, Breite noch Höhe des Hauptdialogs. Ein Popup darf die Karte optisch nicht über die bestehende Panelaußenkante hinaus vergrößern. Lange Ebenenlisten scrollen innerhalb des bereits definierten Hauptdialog-Footprints; die Fußzeile bleibt funktional erhalten.

**Unterschiedliche Portalhosts sind ausschließlich technische Stacking-Strategie:** Das Pin-Menü bleibt fest im BODY als unabhängig positionierter Overlay ohne Einfluss auf seinen scrollbaren Elternbereich; seine berechnete Fläche ist dennoch strikt auf den unveränderten Pin-Dialog begrenzt. Das gemeinsame Geometrie-Menü wird als `position:absolute`-Kind des jeweiligen `position:fixed`-Geometrieeditors eingebunden, lokale Position = globaler Layout-Rect minus Panel-Rect. Ein Portal als `#app`-Geschwister ist für den Geometrie-Picker nicht mehr zulässig: Es konnte auf iOS trotz scheinbar richtiger Rechtecke nur einen schmalen Streifen sichtbar lassen. Ein Menü bleibt unabhängig scrollbar und darf als absolut positionierter DOM-Knoten niemals eine Flex-Zeile des Dialogs bilden.

**Freigabevertrag:** Für Pin, Fläche, See und Fluss muss der *sichtbare reale Dialog* mit unveränderten Bounding-Rects, sichtbaren anklickbaren Ebenenzeilen, korrekter Stapelreihenfolge, mindestens iPhone 320/390 und iPad WebKit/Chromium und aktivem PWA-Service-Worker getestet werden. Die konkrete Benutzerinstallation in Safari bleibt eine gesonderte reale Geräteabnahme.



## Verbindliche Nutzerpräzisierung vom 18.11.2026 – Unterdialoge oberhalb der Funktionsbuttons und geräteübergreifende Parität

**1. Funktionszeile bleibt vollständig sichtbar und bedienbar.** Alle zusätzlichen Dialoge, Popups, Auswahlmenüs und Mittelzeilen-Overlays, die durch einen Button der **unteren Funktions-/Button-Leiste** eines Objekt-Dialogs geöffnet werden (insbesondere Ebenenwahl, URL und ausdrücklich konfigurierte Zusatzdialoge), müssen **oberhalb dieser unteren Button-Leiste enden**. Ihre sichtbare Unterkante darf die obere Kante des von der Funktionszeile belegten Button-Bereichs nicht überschreiten. Die auslösenden Buttons einschließlich ihres aktiven Ein-/Aus-Zustands bleiben während des geöffneten Unterdialogs **sichtbar und per Touch/Maus/Tastatur erreichbar**, damit erneutes Betätigen das Untermenü jederzeit schließen kann. Ein Overlay darf die Fußleiste weder verdecken noch Klicks auf sie abfangen; auch keine unsichtbaren Hitboxen darüber. Ein Unterdialog kann die Mittel-/Notizzeile überlagern, jedoch nicht die untere Funktionszeile. Für viele Einträge ist die Liste innerhalb des verfügbaren Raums eigenständig scrollbar. Weder die Hauptdialog-Außenmaße noch seine Position werden durch Öffnen, Schließen, Filtern oder Scrollen verändert. **Diese präzisere untere Grenze ergänzt und verschärft v259**: `innerhalb des Hauptdialogs` allein reicht nicht, wenn die Leistenbuttons zugedeckt werden. Auf extrem kleinen Viewports muss die gemeinsame Layoutlogik mindestens die Bedienbarkeit des auslösenden Schalters und der Fußzeile erhalten; kein Abschneiden und kein eigenmächtiges Vergrößern des Hauptdialogs.

**2. Einheitliches Look-and-Feel auf allen Geräten.** Pin-, Flächen-, See- und Fluss-Objekt-Dialoge müssen auf **iPhone, iPad und Desktop** unabhängig von Displaygröße grundsätzlich dasselbe gemeinsame Gestaltungs- und Bedienkonzept verwenden: identische Struktur und Reihenfolge gemeinsamer Zeilen/Controls, typografische Hierarchie, Farben, Rahmen, Radius, Schatten, Symbolsprache, Button-Formen und -Zustände sowie funktionale Abläufe. Anpassungen an verfügbare Breite, Höhe, Safe Areas, Eingabetastatur und Pointer-/Touch-Bedienung dienen **nur der responsiven Einpassung** und dürfen keine unbeschlossene separate mobile/tablet/desktop Dialogvariante schaffen. Abweichungen müssen **ausdrücklich und nachvollziehbar beschlossen** sein; der **separate Vollbild-Notizeditor** ist eine bereits ausdrücklich definierte Ausnahme, nicht Vorbild für einen generellen Umbau des Objekt-Dialogs. Objektspezifische zusätzliche Zeilen/Funktionen bleiben nach dem ursprünglichen Objekt-Dialog-Vertrag erlaubt, dürfen die gemeinsamen Controls aber nicht anders aussehen oder bedienen lassen.

**Verbindliches neues QA-Gate:** Für jeden der vier Dialogtypen und für iPhone (320/375/390), iPad und Desktop im echten Chromium-/WebKit-Browser (zusätzlich zur realen Safari-Abnahme) die Dialogrechtecke vor/nach jedem offenen Untermenü vergleichen, die sichtbare Menüunterkante mit der **tatsächlich gemessenen Oberkante der unteren Funktionsleiste** vergleichen, Hit-Testing der auslösenden Schaltfläche und aller übrigen Footer-Aktionen durchführen, erneuten Klick/Tap zum Schließen testen sowie geräteübergreifende Style-/Bounding-Rect-/Interaktionsparität der gemeinsamen Elemente prüfen. Testdaten mit wenigen und vielen Ebenen und Tastatur-/VisualViewport-Zuständen einschließen. Dies ist ein **neuer Nutzervertrag**, kein bereits durch ältere grüne v259-Gates nachgewiesener Zustand; bis Implementierung und Prüfung offen.


## Verbindlicher Ausnahmekatalog A01–A08 – Objekt-Dialog-QS (18.11.2026)

Die folgenden acht bereits fachlich beschlossenen Unterschiede sind die **explizite Positivliste** für das Objekt-Dialog-QA-Audit. Sie genehmigen **keine** unterschiedlichen Standardlayouts oder parallelen Implementierungen gemeinsamer Funktionen. Die Pin-Bearbeitung ist die gemeinsame visuelle Referenz.

| ID | Ausdrücklich definierter Unterschied | Geltungsgrenze |
| --- | --- | --- |
| A01 | „Navi extern“ und „pin2map Routing“ | Nur Pin; keine Platzhalterzeile oder Höhe bei Fläche/See/Fluss. |
| A02 | „Pin verschieben“ vor der Ebenenwahl | Nur Pin; separater bewusst bestätigter Verschiebemodus. |
| A03 | Meteo-Button und Wetter-Mittelzeilen-Overlay | Bisher Pin-spezifischer Platzhalter; gemeinsamer Overlay-Port ist für explizit beauftragte Erweiterungen wiederverwendbar. |
| A04 | GPX-Zusatzfunktionen/-zeile | Pin-spezifisch und nur bei entsprechend vorhandener Verknüpfung; vorhandene deaktivierte Funktionen bleiben deaktiviert. |
| A05 | Kanonische Objekttyp-Symbole | Pin, Fläche, See und Fluss dürfen unterschiedliche, vom zentralen Suchsymbol-Eigentümer gelieferte Symbole verwenden. |
| A06 | Objektspezifische Texte | Namens-, Notiz-, URL-Legenden sowie Löschfrage benennen den tatsächlichen Objekttyp. Keine Sonderbreiten oder andere CSS-Gestaltung. |
| A07 | Separater vergrößerter Notizeditor | Touch: Tastatur-/Bildschirm-Editor; Desktop mit feinem Pointer: großes zentriertes Fenster nach bestehendem Vertrag. Gemeinsame Implementierung für alle vier. |
| A08 | Interner Overlay-Portalhost | Pin-Picker als unabhängiger BODY-Overlay, Geometrie-Picker als absolut positioniertes Kind des Objekt-Dialogs. **Reines Implementierungsdetail**, kein anderer Look und keine andere Funktion. |

**Verbotene stillschweigende Ausnahmen:** Unterschiedliche gemeinsame Buttongrößen, Farben, Rundungen, Zeilenreihenfolge, Ebenenfilter, URL-Verhalten, unkontrollierte Hauptdialoghöhe, verdeckte Footer-Buttons, eigenständige iPhone-/iPad-/Desktop-Dialogvarianten und objektspezifische Kopien des Popup-Layouts. Responsive Viewport-/Safe-Area-/Tastatur-Anpassungen dürfen ausschließlich die gemeinsame Dialogfamilie innerhalb verfügbarer Fläche bedienen.

**QA-Freigabebedingung:** Für alle vier Typen und iPhone 320/375/390 px, iPad sowie Desktop gilt `popup.bottom <= footer.top`, tatsächlich erreichbare Footer-Buttons (Hit-Testing), erneuter Klick/Tap schließt Unterdialog, unveränderte `x/y/width/height` des Hauptdialogs sowie Parität der gemeinsamen Style- und Bedien-Eigenschaften. Die gerade beschlossene Footer-Grenze ist strenger als v259 `popup innerhalb des Hauptdialogs`. Alte grüne Tests, die nur `panel.bottom` prüften, sind dafür kein Beweis.


## Benutzerabnahme iPad/iPhone/Desktop am 18.11.2026 – übergeordnete Kopf-/Footer-Grenzen, direkte Ebenenliste und feste Geometriespitze

**Diese neueste ausdrückliche Nutzerentscheidung ersetzt entgegenstehende ältere Popup-/Filter-/Ankerregeln für die vier Objekt-Dialoge.** Sie stammt aus echten Geräte-Screenshots (iPad: „Mole“/Fluss/See, iPhone: „Schwarze Elster“/„Sedlitzer See“/„Sedlitz“, Desktop: „Kyritz-Ruppiner Heide“, „Elbe“, „Kyritz“). Der Pin-Dialog ist auf allen drei Geräten die **akzeptierte unverändert zu bewahrende Referenz**.

**O01 – Unterdialog innerhalb der beiden festen Zeilengrenzen:** Alle über Buttons der unteren Funktionszeile geöffneten internen Unterdialoge, einschließlich Ebenenwahl und URL-Editor, dürfen **erst unterhalb der vollständigen Namens-/Titelzeile des Hauptdialogs beginnen** und **müssen oberhalb der unteren Button-Zeile enden**. Beides sind harte Grenzen bei jeder Länge und jedem Display. Weder Titel (Identität des bearbeiteten Objekts) noch Aktionen dürfen zugedeckt oder per Overlay unerreichbar werden. Der Bereich dazwischen überlagert bei Bedarf die Notizzeile; die Unterdialogliste scrollt in sich. Öffnen/Schließen darf die Außenmaße oder Position des Hauptdialogs nicht ändern. Vorheriges Verhalten „lange Ebenenliste darf über den Header wachsen“ ist **ausdrücklich aufgehoben**.

**O02 – Direkte Ebenenauswahl ohne Filter:** Im **Ebenen-Unterdialog aller vier Objektbearbeitungsdialoge** entfällt die komplette Zeile „Ebenen filtern“ samt Filter-Reset-Button. Freigewordener Platz steht den auswählbaren, ggf. intern scrollbaren Ebenenzeilen zur Verfügung. Alte Tests, die Filter-/Reset-Bedienung hier verlangen, werden durch Tests auf fehlendes Filter-DOM, sichtbare Zeilen, Scrollen und präzise Zuordnung ersetzt. **Nicht automatisch betroffen:** separate Ebenenverwaltung, Schnell-Speichern temporärer Objekte oder fremde Auswahlkomponenten – sie sind nicht Teil dieser Objekt-Dialog-Regel.

**O03 – Geometrie-Dialog-Spitze ist Teil des Panels:** Die Hinweisspitze jedes Objekt-Dialogs muss optisch und technisch **fest mit seiner Unterkante verbunden** sein. Speziell bei Fläche, See und Fluss darf sie nicht länger ein separat zum Kartenkoordinatenpunkt positioniertes Geschwisterelement sein, das sich bei Viewport-Clamping vom Panel löst. Die Spitze wird als Kind des jeweiligen Geometriepanels relativ zu seiner Unterkante verankert. Die horizontale Spitze bleibt in der Panelbreite und zeigt, soweit möglich, zum Kartenobjekt-Label.

**O04 – Geometrie-Label statt Pinsymbol als Abstandreferenz:** Fläche, See und Fluss besitzen keinen oben stehenden Pin-Infotext und kein Pinsymbol, das einen 94px-Pinabstand rechtfertigt. Sie verwenden denselben **kurzen optischen Abstand Spitze–Label**, den die Pin-Dialogspitze zum oberen Pinlabel hat, falls dieses eingeblendet ist. Gemäß den tatsächlichen Kartenscreen-Ankern erhält der gemeinsame Positioner für die drei Geometrietypen einen eigenen kleineren Abstand (anfänglich 30px vom projizierten Label-Anker zur Panelunterkante; 15px Spitzendreieck => 15px Abstand Spitze–Label-Anker). Der bestehende Pin-Abstand und Pin-Positioner bleiben unverändert. Wenn der Viewport nicht genug Raum bietet, darf Viewport-Clamping nur das gesamte Panel mit fest verbundener Spitze verschieben, niemals die Spitze vom Panel abtrennen. Kein Geometrie-Provider-/GeoJSON-Input darf die interne Dialoggeometrie beeinflussen.

**QS/Release-Sperre:** In echten Chromium- und WebKit-Tests für Fläche, See, Fluss und Pin müssen `menu.top >= header.bottom + Abstand`, `menu.bottom <= footer.top - Abstand`, kein Filter/Reset-Element in der Objekt-Ebenenauswahl, tatsächlich anklickbare Listeneinträge und Footerbuttons, unveränderte Panel-Rechtecke, am Panel befestigte Spitze und reproduzierbarer geringerer Geometrie-Label-Abstand gemessen werden. iPhone 320/375/390, iPad und Desktop, lange Listen, installiertes PWA-Servicworker-Gate. Die manuelle reale Geräteabnahme bleibt von simuliertem WebKit separat offen.


## Objekt-Dialog-QS-Nachtrag: gegenseitiger Ausschluss und nach oben wachsende Ebenenliste (18.11.2026)

**O05 – Exklusiver Objektdialog:** Beim Öffnen eines Pin-, Flächen-, See- oder Fluss-Bearbeitungsdialogs sind alle anderen bereits geöffneten Objekt-Bearbeitungsdialoge zu schließen. Die zentralen Interaktionen `selectPin` und `openGeometryEditor` müssen die zentrale Schließfunktion verwenden; weder zwei gleichzeitig offene Panels noch ein verdeckter, weiterhin aktiver Dialog sind zulässig.

**O06 – Ebenenauswahl stets an die untere Grenze angeheftet:** Ebenenunterdialoge beginnen optisch immer direkt oberhalb der unteren Button-Leiste und **wachsen von unten nach oben**. Bei wenigen Ebenen bleibt oberhalb des Menüs freier Raum; das Menü darf nicht stattdessen oben unter der Titelzeile hängen. Bei vielen Ebenen wird die maximal mögliche Höhe zwischen Footer und Titelzeile ausgenutzt. Die harte obere und untere Grenze aus O01 bleibt unverändert. Das gilt für alle vier Objekt-Dialoge und alle Geräte.

**QS-Gates:** Unterschiedliche Ebenenanzahlen (1, 2, 5, 18) in der gemeinsamen Layoutfunktion mit exakter Prüfung von `menu.bottom = footer.top - gap`, `menu.top >= header.bottom + gap`; Browsertest auf Objekt-Dialog-Exklusivität, ohne Karten-/Fachdatenänderung.


## Fußzeilen ab v533

Die sichtbaren Fußzeilen aller fünf gespeicherten Objektarten teilen sich 42 × 42 CSS-Pixel große runde Controls mit 21 × 21 CSS-Pixel großen Symbolen und gemeinsamer horizontaler Mittelachse. Rahmen, Schatten und tatsächliche Trefferbereiche werden mit der gemeinsamen Komponente bemessen. Reihenfolge sowie semantische Symbol- und Farbrollen bleiben erhalten.

## v536 · Visuelle Markdown-Notizen

Diese Fassung dokumentiert den Ausgangsstand. Die Gestaltung und Bedienung werden ab v537 durch Paket 1 präzisiert. Pin, Fläche, See, Fluss und Track verwenden dieselbe formatierte Darstellung in der kompakten Notiz und im erweiterten Editor. Der erweiterte Editor setzt beim Öffnen keinen Eingabefokus.

Die Symbolleiste steht in einer Zeile unmittelbar unter dem scrollbaren Bearbeitungsbereich. Ihre Reihenfolge ist Überschrift, Fett, Kursiv, Aufzählung, Nummerierung, Hyperlink, horizontale Linie und Inline-Code. Die Ziele messen 42 × 42 CSS-Pixel bei 8 CSS-Pixeln Abstand. Wenn Breite fehlt, werden gemäß Nutzerentscheidung zuerst Inline-Code, dann Kursiv und zuletzt die horizontale Linie ausgeblendet. Alle übrigen sichtbaren Bedienelemente behalten ihre Größe und Reihenfolge. Aktive Formate tragen das gemeinsame Blau. Die Leiste folgt bei einer Bildschirmtastatur der sichtbaren Viewport-Unterkante. Text scrollt innerhalb des Editors.

Beim Langdruck auf einen Link bleibt der Linkdialog auch nach dem Loslassen geöffnet. Ein eigener Tipp außerhalb des Dialogs schließt ihn.

Notizen bleiben Markdown-Strings im bestehenden Speicherformat. Abschnittsquellen, bestehende Linkfelder und nicht unterstützte Syntax bleiben beim reinen Anzeigen erhalten. HTML und nicht unterstützte Markdown-Ressourcen werden als ungefährlicher Quelltext behandelt. Bei Obsidian-Exporten gibt ein unsichtbarer Markdown-Kommentar die Anzahl der Inhaltszeilen an, damit eine horizontale Linie oder eine pinähnliche Überschrift in einer Notiz den Import nicht unterbricht. Frühere Pin-Blöcke bleiben lesbar.


## v537 · Paket 1

- **K01 und K07.** Dialogtitel folgen der zentralen Rolle 16/700. Kontur und Farben richten sich nach dem Funktionsbuttonvertrag. Der Objekt-Dialog und seine Unterdialoge verwenden runde Aktionen mit zugänglichen Namen und dem gemeinsamen Maß 42/21 CSS-Pixel. Auswahlzeilen, Schlagwort-Chips und Formularwerte behalten ihre Rollen. Die allgemeinen Einstellungen und unabhängige Subdialoge behalten ihre eckigen Aktionen.
- **K02.** Die gemeinsame schreibgeschützte Notiz-Anzeige verwendet 13 CSS-Pixel und Gewicht 400. Ein Klick, Tipp oder Eingabe/Leertaste auf der Anzeige öffnet den Editor. Für den Öffnungsfokus gilt die Präzisierung K13 ab v539. Scrollen, Auswahl und Linkaktivierung bleiben eigenständig. Der frühere Eckbutton entfällt. Reines Öffnen, Anzeigen und Schließen ändert weder Quelle noch Revision.
- **K03.** Der Editor hat einen kompakten Titel 16/700. Die frühere runde Schließen-Aktion wird ab v542 durch K12 präzisiert. Die einzeilige Toolbar behält Reihenfolge, Abstände und Ausblendpriorität von v536. Die Datumsaktion in der Titelzeile entfällt. Ein neu getipptes `date` oder `now` mit zwei nachfolgenden Leerzeichen am Zeilenanfang fügt Datum bzw. Datum und Uhrzeit als lokale Werte über die vorhandene Editortransaktion ein. Laden, Einfügen, Import und laufende Komposition führen zu keiner Ersetzung.
- **K06.** Der gemeinsame Hyperlink-Dialog verwendet die schwebenden Feldlegenden 11/700 und editierbare Felder mit mindestens 16 CSS-Pixeln. Runde Aktionen für Schließen, Bestätigen und gegebenenfalls Verknüpfung entfernen verwenden die bestehenden semantischen Farben. Der Anzeigetext bleibt beim Entfernen erhalten. Der Langdruck bleibt beim Loslassen wirksam. Ein eigener Tipp auf den Hintergrund schließt den Dialog.
- **K07 Schlagwörter.** Schließen, Anlegen, Anlegebestätigung und Fertig sind runde Aktionen im Objektkontext. Auswahlblau, Chipgröße, Suchlogik und Speicherzeitpunkt richten sich weiter nach dem bestehenden Schlagwortvertrag.

Seit v538 öffnet ein kurzer, ortsfester Tipp die Notiz-Anzeige beim Touch-Abschluss. So funktioniert das Öffnen auch in der installierten iPad-PWA, wenn WebKit auf einer leeren Notiz kein nachfolgendes Klickereignis sendet. Links behalten ihre eigene Aktivierung. Wischen, Scrollen, Langdruck und Textauswahl öffnen den Editor nicht.

## v539 · Notizeinstieg und Objekt-Schlagwörter

- **K13.** Der gemeinsame Einstieg öffnet bei semantisch leerer Notiz die vorhandene Markdown-Komponente synchron mit Eingabefokus und kollabierter Textauswahl. Der Inhalt wird im Editormodell bewertet. Gefüllte Notizen öffnen mit Fokus auf dem Titel. Kurzer Touch ohne nachfolgenden Klick bleibt möglich. Scrollen, Auswahl und Links behalten ihre eigene Aktion. Reines Öffnen ändert Quelle und Revision nicht.
- **K14.** `date` und `now` sind nur am Anfang einer neu eingegebenen Zeile und mit dem zweiten Leerzeichen wirksam. Die Schreibweise ist unabhängig von Groß- und Kleinschreibung. Eingabe und kompatible Ersatzereignisse verwenden dieselbe Editortransaktion und die lokale Uhr zum Auslösezeitpunkt. Laden, Einfügen, Import und aktive Komposition bleiben ausgenommen.
- **K15/K16.** Die Objekt-Schlagwortauswahl nutzt für alle fünf Typen den aktuellen Objektnamen beziehungsweise die jeweilige Typbezeichnung. Bei reduzierter sichtbarer Höhe bleibt der Kopf mit Schließen erreichbar. Chip-Liste, Suche und Anlege-/Bestätigungsaktionen behalten ihre getrennten Rollen. Das Dialoglayout erhält sein sichtbares Rechteck vom gemeinsamen Viewport-Eigentümer. Der eigene Vollflächenmodus des Notizeditors bleibt bestehen. [Viewport-Vertrag](CSS_ARCHITEKTURREGELN.md#v539--sichtbarer-dialogviewport)

## v542 · Abschließendes Markdown-Paket

- **K04.** Einfügen bevorzugt den appinternen Quelltext bei einer Kopie aus dem Editor. Bei externen Inhalten übernimmt die Zwischenablage-Verarbeitung zuerst verwendbares HTML aus einem inerten Dokumentfragment und fällt bei Bedarf auf Klartext zurück. Nur unterstützte Blöcke und Markierungen gelangen in den Editor. Externe Überschriften verwenden die einzige vorhandene Überschriftenrolle. Verschachtelte Einfügelisten werden in Lesereihenfolge abgeflacht. Die bestehende Linkprüfung gilt für alle Zieladressen. Die Vorschau und der Editor stellen flache Markdown-Listen auch bei mehrzeiligen Einträgen dar. Alte verschachtelte oder fachlich unbekannte Quellbereiche behalten ihren Schutz. Fehlende Aufzählungszeichen ohne rekonstruierbare Struktur bleiben Text.
- **K05.** Eine neu eingegebene Zeile beginnt mit `# `, `- ` oder `1. ` in der jeweiligen Formatrolle. Vollständig eingegebene Sternchenpaare, Backticks und sichere Markdown-Links setzen die unterstützten Inline-Formate. Eine alleinstehende Zeile mit drei Bindestrichen wird beim Zeilenabschluss zur horizontalen Linie. Die Regel verarbeitet nur die aktive Eingabefolge und nutzt den vorhandenen Parser sowie Editortransaktionen. K14 und die Toolbar sind eigenständig erreichbar.
- **K12.** Neben dem Titel steht links die neutrale runde Aktion „Rückgängig“ (`undo-2`), rechts die grüne Aktion „Speichern und schließen“ (`check`). Beide verwenden 42-px-Kreise, 21-px-Symbole und 8 px Abstand. Undo verwendet pro Öffnen dieselbe ProseMirror-Historie wie die Tastenkürzel. Einfügen ist ein Schritt. Die automatische Formatierung lässt sich zuerst zum vollständig getippten Marker zurücknehmen. Eine aktive Eingabe behält beim Antippen den Fokus. Der Haken nutzt den bisherigen Abschlussweg. Die X-Aktion des Hyperlink-Dialogs bleibt erhalten.

## v544 · NB01 – Verlinkte HTTPS-Bilder

Alle fünf gespeicherten Objektarten zeigen erkannte direkte Bildressourcen in der kompakten und erweiterten Notiz. Die bestehenden Hyperlink-Aktionen bearbeiten den ursprünglichen Verweis. ProseMirror stellt das Bild als Dekoration des vorhandenen Linkbereichs dar. Aktivierung, Klassifikation und Bildbetrachter ändern Quelle, `noteLinks`, Revision und Undo-Historie nicht. Geschützte Markdown-Quellen und Code werden nicht für die Bildprüfung herangezogen. Ein erfolgloser Abruf lässt den ursprünglichen sicheren Anzeigetext und Link sichtbar.

Die sichtbare Bildfläche nutzt im kompakten Mobilprofil höchstens die Notizinnenbreite und 240 CSS-Pixel Höhe. Auf Tablet und Desktop gelten zusätzlich höchstens 480 CSS-Pixel Breite und 300 CSS-Pixel Höhe. Kleine Bilder erscheinen in höchstens ihrer Originalgröße. Tipp und Klick öffnen den schwarzen nativen App-Dialog mit sichtbarer Rahmenposition aus `DialogViewport`, unverzerrtem Bild, Schließen oben rechts und Escape. Mehrfingervergrößerung und Verschieben laufen innerhalb des Dialogs. Langdruck im Editor öffnet weiterhin die vorhandene Hyperlink-Bearbeitung. Die Rückkehr übernimmt den bisherigen Scrollstand und die Auswahl.

## v547 · NB02 · Drei feste Bildplätze

NB02 ersetzt die Bilddekoration des Abschnitts v544. Im reproduzierten Fall wechselte beim Schreiben vor einem Bildlink der DOM-Knoten. Die gemessene Höhe fiel zeitweise auf null. Die Befundgrenze ist diese Eingabefolge. Für Pin, Fläche, See, Fluss und Track bleiben Text und `noteLinks` bei einer Bildaktion unverändert. Alle bisherigen Links sind reguläre Textlinks, auch bei Bildadressen oder bereits vorhandenen Cacheeinträgen. Die Galerie beginnt ohne eigene Daten mit drei leeren Plätzen. Es gibt keine Migration.

In der Legende und in der festen Leiste unter dem Editortitel öffnet jede Schaltfläche den entsprechenden Platz im gemeinsamen Dialog. Pfeile, Pfeiltasten und horizontales Wischen wechseln auch zu leeren Plätzen. Zoom und Pan sperren den Bildwechsel per Wischgeste. Escape schließt zunächst den obersten Dialog. Fokus, Scrollstand und Auswahl kehren zur vorherigen Ansicht zurück. Zum Hinzufügen oder Ersetzen verwendet der Betrachter die vorhandene Linkmaske mit optionalem Anzeigetext. Neue Adressen benötigen HTTPS, erfolgreiche Dekodierung und eine ausdrückliche Bestätigung. Entfernen erfordert eine Bestätigung und lässt alle anderen Plätze an ihren Positionen.

Nur beim Pin zeigt der dritte bestehende Sektor die Belegung mindestens eines Platzes an. Bestehende GPX-Daten und -Aktionen bleiben erhalten. Die übrigen Statussektoren, Markerform und Trefferflächen sind unverändert.

## Obsidian-Einzelnotiz – Nutzerbeschluss 01.01.2027

**Status: fachlich und gestalterisch beschlossen; noch nicht zur Implementierung beauftragt.** Gilt für die fünf gemeinsamen gespeicherten Objektarten Pin, Fläche, See, Fluss und Track. Ergänzt NB02 v547, ersetzt ausschließlich den bisherigen Hyperlink-Indikator im Karten-PIN; die vorhandene Hyperlink-Funktion und drei Bildplätze bleiben erhalten.

### Darstellung und Zustände

- Kompakte Notiz: ein länglicher Obsidian-Indikator rechts vom Notiztitel, unmittelbar links von den drei bestehenden Bildindikatoren; gleiche Höhe und Form wie diese. Kein weiterer permanenter Objekt-Dialog-Button.
- Erweiterter Editor: ein gleich großes Quadrat unmittelbar links von den drei Bildplätzen, in derselben fixierten Leiste unter dem Editortitel. In beiden Zuständen sichtbares, eindeutig erkennbares Obsidian-Symbol. Die Notizfläche darf nicht durch zusätzliche Bild-/Linkblöcke eingeschränkt werden.
- Nicht verknüpft: Hell-Lila `#D8C6F0`. Verknüpft: Obsidian-Lila `#9361DB`. Diese bestätigten Farben gelten für Balken und Quadrat gleichermaßen. Grau bleibt den unbelegten Bildplätzen, Grün den belegten Bildplätzen vorbehalten; deren bisherige Farbtöne bleiben unverändert.
- Im PIN ersetzt ein ausschließlich bei bestehender Obsidian-Verknüpfung sichtbarer Indikator in `#9361DB` den bisherigen Hyperlink-Indikator. Der grüne Bildindikator und die übrigen Statussektoren, Markerform und Trefferflächen bleiben bestehen. Keine Anzeige in Hell-Lila im Karten-PIN.

### Interaktion

| Zustand | Kurzer Tipp/Klick in beiden Notizansichten | Langdruck/Rechtsklick ausschließlich im Editor |
| --- | --- | --- |
| Nicht verknüpft | Neue Obsidian-Notiz erzeugen, verknüpfen und öffnen | Neue Notiz erzeugen; vorhandene Notiz verknüpfen |
| Verknüpft | Bereits verknüpfte Notiz öffnen | Notiz öffnen; Verknüpfung ändern; Verknüpfung entfernen |

Eine vorhandene oder andere Obsidian-Notiz wird durch Eingabe ihres Obsidian-Links zugeordnet. Entfernen hebt nur die Verbindung in pin2map auf, löscht niemals eine Obsidian-Datei und schaltet Balken und Quadrat wieder auf Hell-Lila; der lila Sektor im PIN verschwindet. Die Verwaltung bleibt im Editor; der normale Tipp auf den unbelegten Balken erzeugt ausdrücklich auch in der kompakten Ansicht eine neue Notiz. Ein Langdruck verbraucht die kurze Geste und löst keine unbeabsichtigte Erzeugung oder Öffnung aus. Bedienung und Kontextmenü müssen auch auf Desktop zugänglich sein.

### Neu erzeugte Notiz

- Der bestätigte Dateiname lautet `Objektname - ID.md`, mit der tatsächlichen stabilen Objekt-ID, nicht mit einer laufenden Nummer. Gleichnamige Objekte bleiben unterscheidbar. Bei späterer Objektumbenennung bleibt die bestehende Zuordnung unverändert; keine automatische Umbenennung der Obsidian-Datei.
- Initialer Markdown-Inhalt (am 01.01.2027 erneut bestätigt): Objektname als Überschrift, Objekttyp, Koordinaten, Erstellungsdatum und vorhandener Notiztext aus pin2map. Die genaue Feldschreibweise und Koordinatenrepräsentation für Nicht-Pins sind in der technischen Auftragsvorbereitung am bestehenden Daten-/Exportvertrag festzulegen, ohne zusätzliche fachliche Inhalte zu unterstellen.
- Vorhandene Obsidian-Einstellungen für Vault und optionalen Zielordner verwenden. Keine direkte iCloud-Dateischnittstelle oder zusätzlicher Vault-Zugriff erforderlich. Der bestehende Internet-Hyperlink darf nicht überschrieben werden; eine Obsidian-Verknüpfung wird getrennt am Objekt geführt. Bestehende Obsidian-Notizen nie überschreiben oder automatisch löschen.

### Auftragsvorbereitung und Nachweise (noch offen)

Den bestehenden Obsidian-URI-/Exportpfad und den gemeinsamen Objekt-, Persistenz- und Dateisynchronisationsvertrag prüfen. Das dauerhafte Verknüpfungsziel muss über die vorhandenen Projektwege erhalten bleiben; technische Feld-, Zeit- und Konfliktregeln, Sonderzeichen, fehlender Vault/Handler, bereits existierende Zieldatei, Wiederholung einer Erzeugung und Fehler beim nativen Öffnen sind vor Implementierung zu spezifizieren. Ein Aufruf der nativen Obsidian-App allein beweist weder Dateierzeugung noch Dateiexistenz; kein falscher Erfolgsnachweis. Ein Rücklink aus Obsidian auf das Objekt ist nicht verbindlich beschlossen. Die Vorlage ist ein einmaliger Ausgangsinhalt, keine beschlossene laufende bidirektionale Inhaltssynchronisation.

Vor einer technischen Freigabe müssen alle bestehenden FULL-, UI-/Geometrie-, Chromium-, WebKit-, Persistenz-, Upgrade-/Offline- und HTTPS-Preview-Gates gelten; insbesondere vier nebeneinander liegende Ziele auch bei schmalem Viewport, beide Farbstände, Gestentrennung sowie unveränderte NB02-/Linkfunktionen prüfen. Die echte Erzeugung und Öffnung in der installierten Obsidian-App auf den Zielgeräten bleibt als eigenständige reale Geräteprüfung erforderlich. Keine Implementierung, Versionsanhebung oder Preview-Auslieferung durch diese Festlegung.

## NB02 – Vereinfachte Bildverknüpfung (Nutzerbeschluss 01.01.2027)

**Status: fachlich und gestalterisch beschlossen; noch nicht implementiert oder zur Umsetzung beauftragt.** Gilt für alle fünf gespeicherten Objektarten und ergänzt die geplante Obsidian-Einzelnotiz. Ersetzt die bisherigen NB02-Schritte zur Linkeingabe und zusätzlichen Bestätigung beim Anlegen/Ersetzen einer Bildzuordnung. Drei feste Plätze, Indikatoren, bestehende Galerie/Großansicht einschließlich Bildwechsel, Zoom, Pan, Cache- und Offline-Regeln bleiben erhalten.

- Leerer Bildplatz: kurzer Tipp/Klick löst unmittelbar das Lesen der Zwischenablage aus. Eine verwendbare, eindeutig ermittelte Bildadresse wird geprüft, erfolgreich als Bild dekodiert, als Vorschau angezeigt und ohne PIN2map-Eingabedialog oder zusätzliche Bestätigung gespeichert. Zielablauf: Bildadresse kopieren, freien Platz antippen. Kein Titel-/Anzeigetextfeld für Bildverknüpfungen.
- Wenn die Zwischenablage nicht lesbar ist, keine verwendbare Adresse enthält oder die automatische Ermittlung scheitert, erscheint eine kompakte Eingabemöglichkeit ausschließlich für die URL mit verständlichem Fehlerhinweis. Eine notwendige Browser-/OS-eigene Zwischenablagebestätigung kann nicht durch die PWA abgeschafft werden. Keine Übernahme von Foto-/Dateibinärdaten aus der Zwischenablage.
- **Bestätigte Quellenbegrenzung 01.01.2027:** Direkte HTTPS-Bildressourcen unabhängig vom Anbieter sofort verwenden; Wikipedia-Artikel und Wikimedia-Commons-Seiten über die offizielle MediaWiki-Schnittstelle auswerten. Bei genau einem verlässlich ermittelten gültigen Bild unmittelbar verknüpfen; bei mehreren geeigneten Bildern eine kompakte Vorschauauswahl für den aktuell gewählten Bildplatz anbieten, Antippen verknüpft das ausgewählte Bild. Keine willkürliche Bildauswahl. Ungültige, gesperrte oder nicht abrufbare Quellen verständlich behandeln; bei Bedarf manuelle direkte Adresse. Allgemeine Webseitenanalyse außerhalb von Wikipedia/Wikimedia Commons, Vermittlungsserver, Supabase-Edge-Function und sonstige neue Backend-Infrastruktur sind für diesen Auftrag ausdrücklich zurückgestellt. Bestehende Sicherheits-, Dekodier- und Anbieter-/Cache-Regeln bleiben verbindlich.
- Belegter Platz: kurzer Tipp/Klick öffnet das ausgewählte Bild bildschirmfüllend. Nur im Editor öffnet Langdruck/Rechtsklick ein Kontextmenü mit „Bild anzeigen“, „Link aus Zwischenablage ersetzen“, „Link manuell ändern“, „Verknüpfung entfernen“. Das Ersetzen aus der Zwischenablage folgt derselben Auflösung und Bildprüfung; die bisherige Verknüpfung bleibt bei Fehlschlag erhalten. Der Langdruck darf keinen zusätzlichen kurzen Tipp auslösen. Bestehende Schutzbestätigung beim Entfernen und Platzpositionen bleiben erhalten.
- Keine neue permanente Schaltfläche, keine zusätzliche Bilddateiablage oder Apple-Fotos-/iCloud-Direktanbindung. Eigene private Bilder können in verknüpften Obsidian-Notizen verwaltet werden; eine eigene pin2map-Bilddateiverwaltung ist ausdrücklich nicht Teil dieses Vorhabens. Alte gespeicherte Bildbeschreibungen dürfen durch die entfallende Titel-Eingabe nicht unaufgefordert gelöscht werden.
- Vor Codex-Auftrag technische Machbarkeit der jeweiligen URL-Auflösung, Clipboard-Nutzeraktivierung in Safari/PWA, Fehler- und Fallbackpfade einschließlich Race-/Speicherfällen sowie Interaktion der bestehenden kompakten und erweiterten Ansicht konkretisieren; keine Umgehung von CORS oder Anbieterzugriffsbeschränkungen. FULL- und reale HTTPS-Preview-Gates bleiben verbindlich, einschließlich Bestandsschutz für NB02-Galerie, Cache, Persistenz, Export/Synchronisation, Hyperlinks und Notiztext; echte iPhone-/iPad-Zwischenablageprüfung bleibt separat. Keine Versionsanhebung oder Preview-Auslieferung durch diese Dokumentation.
