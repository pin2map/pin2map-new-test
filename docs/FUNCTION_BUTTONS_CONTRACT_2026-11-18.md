# Verbindlicher Vertrag – Funktions-Buttons (2026-11-18)

**Umfang:** Ebenen, Favoriten, obere Labels / Pin-Informationen, Namenslabels, Kartenarten, sämtliche Zoom-/Ansichtshistorien-/Einpass-Buttons, Refresh, Eigenschaften und der später zu implementierende Import/Export-Button. Der neue Sammelbegriff lautet **Funktions-Buttons**. Die Regeln gelten auf Desktop, iPad und iPhone.

1. **Dialogvorrang:** Kein Funktions-Button darf vor irgendeinem Dialog oder Unterdialog liegen oder dessen Inhalte und Bedienelemente per Klick-/Touch-Hit-Target überdecken. Ein offen stehender Dialog bleibt oberhalb der Funktions-Buttons. Für zusätzlich hinzukommende Dialoge gilt der Vertrag ebenfalls.
2. **Aktive Umschalter:** Wenn ein Funktions-Button einen dauerhaften Ein-/Aus-Zustand besitzt und eingeschaltet ist, ist seine Fläche blau (`#1764bf`) und das Symbol weiß. Bei Menüs entspricht dies dem geöffneten `aria-expanded=true`-Zustand; bei anderen Umschaltern dem eingeschalteten `aria-pressed=true`-Zustand. Einmal-Aktionsbuttons wie Zoom/Refresh haben keinen dauerhaften blauen Zustand. Der Dialog erscheint so, dass sein auslösender Button sichtbar bleibt; dies wird über Position und verfügbare Dialogfläche, **nicht** über höheres Button-`z-index` gelöst.
3. **Keine gegenseitige Button-Verdrängung:** Das Auslösen eines Funktions-Buttons blendet keine anderen Funktions-Buttons aus. Das Öffnen eines Funktions-Menüs schließt die anderen geöffneten Menüs automatisch; eigene Menüs sind mit demselben Schalter wieder zu schließen. Bestehende übergeordnete Sicherheitsregeln für Objekt-Bearbeitungsmodi sind gesondert zu beachten und dürfen nicht versehentlich als Folge eines Funktions-Menüs ausgelöst werden.
4. **Import/Export:** Nur als künftiger Button in den gemeinsamen Vertrag aufgenommen. Weder funktionsfähiger Import/Export noch eine Platzhalterfunktion sind damit beschlossen. Bei späterer Implementierung muss der gleiche Vertrag ohne Sonderbehandlung gelten.

**QS:** Statischer Vertrags-Regressionstest `tests/function-buttons-contract.test.js` bewacht die bekannten Auslöser, visuelle Aktivfarben und zentrale Menü-Exklusivität. Die vorhandenen Chromium-/WebKit-/Preview-Gates prüfen die Integration; gesonderte tatsächliche Browser-Hit-Tests mit geöffneten Menüs und Dialogen auf verschiedenen Viewports sind zusätzlich erforderlich, bevor eine vollständige Funktionsbutton-Geräteabnahme behauptet werden darf. Für Import/Export ist eine Bedienprüfung bis zur Implementierung nicht möglich.

**Bestandsbefund v263:** Alte CSS-Regeln erlaubten mehreren Funktions-Buttons den hohen Wert `z-index:1400!important`; die Favoriten-Sonderregel schob den Auslöser zeitweise zusätzlich nach oben. Die bereits existierenden Hauptdialoge hatten `1600!important`. v264 vereinheitlicht den Funktions-Button-Layer darunter auf `1090!important` und die Aktivfarbtokens, ohne Popup-/Panel-Abmessungen oder fachliche Logik zu ändern. Die 2026-11-18 durch den Nutzer bestätigte Objekt-Dialog-Abnahme bleibt unberührt.

## Geltende Gestaltung K01 und K12 (Auftrag nach v530)

Die nachstehenden freigegebenen Rollen ersetzen entgegenstehende ältere Größen und Farben dieses Vertrags. Die Systemschrift bleibt verbindlich. Die zentrale Rollentabelle in `styles.css` verwendet folgende CSS-Pixel und Gewichte.

| Rolle | Größe / Gewicht |
|---|---|
| Dialogtitel | 16 / 700 |
| Abschnitt und Import-Dateiname | 15 / 700 |
| Hervorgehobene Feldüberschrift und Listenwerte | 15 / 600 |
| Normaltext und Optionen | 15 / 400 |
| Feldbeschriftung | 14 / 600 |
| Menü, Ebenenname und beschriftete Schaltfläche | 14 / 700 |
| Eingabe, Suche und Notizeditor | mindestens 16 / 400 |
| Schreibgeschützte Notiz-Anzeige im Objekt-Dialog | 13 / 400 |
| Objektname | 16 / 600 |
| Beschreibung und Hinweis | 13 / 400 |
| Schlagwort-Chip, Chipzähler und kompakter Ebenenzähler | 12 / 400 |
| Ebenen-Verschiebehinweis | 11 / 400 |
| Schwebende Objektlegende | 11 / 700 |

Außerhalb des Objektkontexts haben beschriftete eckige Aktionen 42 px Mindesthöhe, Radius und Abstand 8 px, einen 1-px-Rahmen und keinen Schatten. Zustimmung und Speichern verwenden `#d9efdf / #235e39 / #79ad88`, neutrale Aktionen `#edf3fa / #172b49 / #75899d`, destruktive Standardaktionen `#fff3f3 / #ae242a / #a76169`. Die Reihenfolge ist Hintergrund, Text, Rahmen. Aktive Modi bleiben blau `#1764bf` mit weißer Schrift. Bei zwei Abschlussaktionen steht die Zustimmung links und der Abbruch ganz rechts. Importformat und Ordnerwahl sind neutral, Hinzufügen ist Zustimmung und Ersetzen ist destruktiv. Die vertikale Reihenfolge der Importalternativen bleibt erhalten.

Runde Standardaktionen messen 42/21 px und kompakte Listenaktionen 36/19 px (Durchmesser/Symbol). Die neutrale Grundlage ist weiß mit Symbol `#253a4b`, 1-px-Rahmen `#c2c9d1` und Schatten `0 2px 7px #162c3e1c`. Navigation im Dialogkopf und integrierte Suche sind eigene Rollen. Farbsignale wie GPS, Routing, Kartenart, Favoriten, Ebenenfarben und ausdrücklich vereinbarte Gefahrensignale behalten ihre fachliche Bedeutung.

Neutraler Maus-Hover ist `#cfe4fd / #174e83 / #1764bf` mit einem inneren 1-px-Rahmen. Neutral gedrückt ist `#253a4b` mit weißem Inhalt. Zustimmung verwendet im Hover `#aedbb7 / #235e39 / #3d8952` und gedrückt `#235e39` mit weißem Inhalt. Ebene `#2196f3` verwendet im Hover `#126cb1 / weiß / #0f5189` und gedrückt `weiß / #126cb1 / #2196f3`. Andere Ebenenfarben erhalten kontrastierende Zustände nach demselben Prinzip. Deaktivierte Standardaktionen verwenden `#e4e7eb / #84909a / #ccd2da`. Ab v537 verwendet Tastaturfokus eine kontrastreiche 2-px-Innenkontur. Schaltflächen verwenden dafür ihre kontrastierende Symbol- oder Textfarbe, andere Controls `#245b91`. Texteingaben zeigen eine 1-px-Innenkontur. Zusammengesetzte Felder zeichnen diese Kontur auf der gemeinsamen sichtbaren Feldfläche. Diese Regel ersetzt den früheren 3-px-Außenring. Zustandswechsel lassen Boxen und Hitbereiche konstant; Hover setzt Mausfähigkeit voraus.

Die navigierbare Einstellungsfamilie behält ihren Kopf von mindestens 58 px mit Einrückung 16 px und Trennlinie. Unabhängige Dialoge behalten freistehende Titel, etwa 24 px Innenabstand und ihre bisherige Breitenrolle. Die Dialoge wachsen mit Inhalt bis an die verfügbaren Viewport-Grenzen. Bei knapper Höhe scrollt der Inhalt, während Kopf und Abschluss erreichbar bleiben. Browserzoom bleibt verfügbar. K14 und die Objekt-Ausnahmen stehen im [Objektdialogvertrag](OBJECT_DIALOG_FOUNDATION_CONTRACT_2026-11-16.md).

## Bestätigungsrollen ab v533

Aktive Zustimmung und Speichern, einschließlich Umbenennen und Zusammenführen von Schlagwörtern und der bestätigten Zielebenenwahl, verwenden die gemeinsame grüne Rolle. Ruhe, Maus-Hover und gedrückter Zustand folgen den bestehenden grünen Farbwerten. Deaktivierte Bestätigungen verwenden die gemeinsame graue Rolle. Generische neutrale Regeln treten für diese Rollen zurück. Die Form einer runden Symbolaktion bleibt rund.


## Datei- und Suchvorschauaktionen ab v535

Die mittige untere Kartenposition wird kontextabhängig von den grünen Dateiaktionen und den roten Kartenaktionen der Suchvorschau genutzt. Beide Gruppen folgen der zentralen Kreisgröße und dem gemeinsamen Karten-Antippbereich. Die enge Ausnahme von Regel 3 gilt nur für den Wechsel in und aus der sichtbaren Suchvorschau. Position, Symbole und Sichtbarkeit sind im [Kartensteuerungsvertrag](UI_CONTROLS_AND_PWA_REFRESH_2026-11-10.md#dateiaktionen-ab-v535) und im [Suchvertrag](SEARCH_MODULARIZATION_2026-11-09.md#kartenaktionen-und-suchfeld-ab-v535) festgelegt.

## v542 · Kopfaktionen des gemeinsamen Notizeditors

Der Notizeditor verwendet im Kopf zwei feste Kreisaktionen. Direkt hinter dem bei Platzmangel gekürzten Objekttitel steht „Rückgängig“ mit neutraler Rolle und `undo-2`. Rechts folgt „Speichern und schließen“ mit grüner Bestätigungsrolle und `check`. Beide haben die gemeinsame Kreisgröße 42/21 und den vorhandenen Abstand von 8 CSS-Pixeln. Ohne verfügbaren Undo-Schritt nutzt die neutrale Aktion die zentralen deaktivierten Farben. Der Fokus folgt dem bestehenden Innenkonturvertrag. Symbolleiste, Ausblendpriorität und die X-Aktion im Link-Dialog behalten ihre Rollen.
