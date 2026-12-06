# Note Rewriter (Ollama)

Obsidian-Plugin, das unordentliche Mitschriften mit einem **lokalen Ollama-Modell** vereinheitlicht – ohne den Inhalt zu verändern. Nichts verlässt deinen Rechner.

- Teilt die Notiz anhand der Überschriften-Hierarchie in Abschnitte
- Formatiert jeden Abschnitt als saubere Stichpunktliste und korrigiert Rechtschreibung/Grammatik
- **Prüft jedes Ergebnis automatisch gegen das Original** und generiert bei Abweichung neu
- Zeigt vor dem Speichern ein Review (Original ↔ neu, inhaltliche Abweichungen markiert)
- Formatiert wahlweise nur **ausgewählte Abschnitte** oder den Abschnitt unter dem Cursor – alles andere bleibt Zeichen für Zeichen unverändert
- Review **pro inhaltlicher Änderung**: einzelne Korrekturen annehmen oder auf den Originalwortlaut zurücksetzen
- Schlägt **Fachbegriffe** vor, die du in einem Dialog auswählst: im Text **fett** markiert, im **globalen Glossar** mit Definition und Quelle
- Speichert mit dem Tag `#rewritten`

Getestet mit `gemma4:26b` (Gemma 4 26B-A4B) und `qwen3.5:35b-a3b`; jedes andere Ollama-Chatmodell funktioniert ebenfalls.

## Zielformat

Entspricht deinen Beispielnotizen (`Vollständige Induktion`, `Integrale`):

```markdown
#tags %%unverändert%% #rewritten

# Überschrift 1                       ← h1: normale Überschrift, Inhalt ohne Einrückung
- Stichpunkt
	- Unterpunkt
- ## Überschrift 2                    ← h2: Stichpunkt, Einrückung 0, Inhalt eine Ebene tiefer
	- Stichpunkt
	- ### Überschrift 3               ← h3: eine Ebene tiefer als h2 usw.
		- Stichpunkt

---
**Quelle:** …                        ← Schlussblock ab der letzten `---` bleibt unverändert
```

Regel: h1 steht ohne Einrückung, jede tiefere Überschrift ist ein Stichpunkt mit `(Tiefe − 2)` Tabs, ihr Inhalt steht `(Tiefe − 1)` Tabs tief. Übersprungene Ebenen (h1 → h3) werden nach der tatsächlichen Baumtiefe normalisiert.

**Bilder:** Ein Bild (`![[…]]`) und der Text dazu stehen auf derselben Einrückungsebene – Text unter einem Bild wird nie darunter eingerückt. Das erzwingt der Code (nicht das Modell).

Eine bereits so formatierte Notiz bleibt beim erneuten Durchlauf unverändert (per Test abgesichert).

## Installation

### Aus dem GitHub-Release
1. Im Release `main.js`, `manifest.json`, `styles.css` herunterladen.
2. In deinem Vault in den Ordner `.obsidian/plugins/ollama-note-rewriter/` legen.
3. Obsidian neu laden → *Einstellungen → Community-Plugins* → aktivieren.

### Selbst bauen
```bash
npm ci
npm run build        # erzeugt main.js
```
Danach `main.js`, `manifest.json`, `styles.css` wie oben in den Plugin-Ordner kopieren. Für Entwicklung: `npm run dev` (Watch-Modus).

### Release über GitHub bauen lassen
Repo nach GitHub pushen (CI läuft automatisch), dann:
```bash
git tag 0.1.0 && git push origin 0.1.0
```
Die Action `Release` testet, baut und hängt `main.js`, `manifest.json`, `styles.css` an ein GitHub-Release. Der Tag muss der `version` in `manifest.json` entsprechen. Vorher in `manifest.json` den Autor eintragen.

## Ollama einrichten

```bash
ollama pull gemma4:26b          # Gemma 4 26B-A4B
ollama pull qwen3.5:35b-a3b     # Qwen3.5 35B-A3B
```
Ollama läuft standardmäßig unter `http://localhost:11434`. Das Plugin streamt die Antworten per `fetch` (sofort abbrechbar, mit Live-Fortschritt). Lässt der Server das nicht zu (z. B. CORS, Mobilgeräte), wechselt es automatisch auf Obsidians `requestUrl`: das funktioniert ohne `OLLAMA_ORIGINS`, ist aber erst nach dem laufenden Abschnitt abbrechbar. Unter *Einstellungen → Note Rewriter* wählst du Modell (Presets für beide Modelle) und kannst die Verbindung testen.

## Benutzung

Notiz öffnen → Befehlspalette:

| Befehl | Wirkung |
|---|---|
| **Aktive Notiz mit Ollama neu formatieren** (auch Ribbon ✨ und Rechtsklick auf die Datei) | ganze Notiz |
| **Aktive Notiz nur formatieren (ohne KI)** | rein deterministisch: Hierarchie, Einrückung, Stichpunkte, Bild-Ebene, Tag – ohne Ollama, ohne Modell, sofort fertig |
| **Aktive Notiz: nur Fachbegriffe & Glossar (ohne Umformatieren)** | das Modell schlägt nur Begriffe vor; der Text bleibt Zeichen für Zeichen erhalten, nur die gewählten Begriffe werden fett markiert |
| **Ausgewählte Abschnitte … neu formatieren …** | Baumansicht mit Häkchen (ein Haken wählt Unterabschnitte mit) und **Modus-Auswahl** (KI / ohne KI / nur Begriffe) |
| **Abschnitt unter dem Cursor … neu formatieren** | der Abschnitt, in dem der Cursor steht, samt Unterabschnitten |
| **Glossar prüfen: unverlinkte Begriffe in Notizen finden** | scannt den Vault, siehe unten |

Nicht gewählte Abschnitte werden nicht verändert (nicht einmal die Einrückung); `#rewritten` wird trotzdem gesetzt.

1. **Optionsfenster** (vor jedem Lauf, abschaltbar): Modus, Modell (mit Vorschlägen aus Ollama), Inhaltstreue, Versuche, Fachbegriffe, Speichern. Gilt nur für diesen Lauf; „Als Standard speichern“ übernimmt die Werte, „Fenster künftig überspringen“ blendet es aus (wieder einschaltbar in den Einstellungen). Bei „Ausgewählte Abschnitte …“ enthält es zusätzlich die Abschnitts-Auswahl.
1. **Aktivitätszentrum** (öffnet sich automatisch, siehe unten): Fortschritt, Restzeit, Log, Abbrechen
2. Review-Fenster: pro Abschnitt Original links, Ergebnis rechts
   - Rot/durchgestrichen = im Original, aber nicht im Ergebnis · Grün = neu im Ergebnis. Reine Formatänderungen sind absichtlich nicht markiert.
   - **Inhaltliche Änderungen** je Abschnitt als einzelne Zeilen-Paare (Original ↔ neu): Häkchen entfernen = dort gilt der Originalwortlaut, die Formatierung bleibt einheitlich. Reine Format-Änderungen (Aufteilen, Einrücken) sind nicht einzeln wählbar, dafür gibt es „Original-Text behalten“ pro Abschnitt.
   - **↻ Neu generieren** pro Abschnitt, **Original-Text behalten** pro Abschnitt
   - Filter „Nur Abschnitte mit inhaltlichen Abweichungen / Fallback“
3. **Übernehmen** speichert, **Verwerfen** ändert nichts, **Alles neu generieren** startet neu.

## Aktivitätszentrum: Status, Restzeit, Abbrechen

Ein Lauf lebt unabhängig von jedem Fenster. Du kannst ihn jederzeit ansehen und steuern:

- **Statusleiste** (Desktop): `✨ 3/12 · ≈2 min 10 s`, bei Bedarf `✨ wartet auf dich`. Klick öffnet das Zentrum. Alternativ: Befehl **„Aktivitätszentrum öffnen“** oder das Ribbon-Icon 📈.
- **Inhalt:** aktueller Abschnitt, Schritt (Formatierung / Fachbegriffe), Versuch x/y, Laufzeit, **Restzeit** (nach Textmenge hochgerechnet, sobald der erste Abschnitt fertig ist), erzeugte Zeichen live, Log mit Wiederholungen und Fallbacks.
- **Abbrechen** (zweistufig gegen Fehlklicks) stoppt die laufende Modellanfrage **sofort**; die Notiz bleibt unverändert.
- **Schließen des Zentrums bricht nichts ab** – auch nicht versehentliches Wegklicken.
- **Versehentlich geschlossene Entscheidungs-Fenster** (Fachbegriff-Auswahl, Review) gehen nicht verloren: Das Zentrum öffnet sich dann von selbst, und „… wieder öffnen“ bringt dasselbe Fenster mit allen bisherigen Häkchen zurück. „Verwerfen“ beendet den Lauf bewusst.
- Es läuft immer nur ein Vorgang; ein zweiter Start verweist auf das Zentrum.

## Modi im Überblick

| Modus | KI nötig | Text umformatiert | `#rewritten` | Glossar |
|---|---|---|---|---|
| KI formatiert (Standard) | ja | ja | ja | optional (Einstellung) |
| Nur formatieren (ohne KI) | **nein** | ja, nur Struktur (keine Wortänderung, keine Tippfehlerkorrektur) | ja | nein |
| Nur Fachbegriffe & Glossar | ja (nur Begriffe) | **nein** | nein | ja, auch bei deaktivierter Einstellung |

Das Review läuft in allen Modi. Im Modus „nur Fachbegriffe“ siehst du links den Originalabschnitt, rechts denselben Abschnitt mit den gewählten Begriffen. Zeilen von Code-Blöcken, `$$`-Blöcken und Tabellen werden dabei nie angefasst (ein Alias-Link würde eine Tabelle zerreißen). Willst du vorhandene Glossar-Begriffe ganz ohne KI verlinken, nutze **Glossar prüfen**.

## Fachbegriffe & Glossar

Zweiter Durchgang pro Abschnitt (abschaltbar in den Einstellungen). **Das Modell schlägt nur vor – den Text ändert ausschließlich der Code:**

1. Das Modell liefert Zeilen `BEGRIFF | def/key | DEFINITION`. `def` = im Text ausdrücklich eingeführt (z. B. „Def.“, „heißt“, „nennt man“), `key` = zentraler Fachbegriff.
2. Der Code verwirft alles, was nicht **wörtlich** im Abschnitt steht, Sonderzeichen enthält oder in der Notiz schon vergeben ist. Jeder Begriff kommt pro Notiz nur einmal vor (erster Abschnitt gewinnt). Ein Begriff, der schon fett markiert ist **und** im Glossar steht, wird nicht erneut vorgeschlagen.
3. Die Kurzdefinition muss **aus deinem Text belegt** sein („x % im Text belegt“). Unbelegte Definitionen sind standardmäßig abgewählt; `key`-Begriffe ohne Definition ebenfalls.
4. **Zuerst** erscheint ein eigener Auswahldialog mit allen gefundenen Begriffen, je mit der Textstelle, in der sie vorkommen. Pro Begriff: Häkchen, Definition editierbar; dazu „Alle“, „Keine“, „Nur eingeführte Definitionen“. Danach folgt das normale Review (dort lässt sich die Auswahl pro Abschnitt weiter anpassen).
5. **Markieren heißt Fettdruck, kein Link:** Das erste Vorkommen wird zu `**Begriff**` – nie in Formeln, Code, Links, Tags, Tabellen oder Einbettungen. Bereits fetter Text bleibt, wie er ist.
6. Das Glossar (Standard `Glossar.md`) wird bei Bedarf angelegt: pro Begriff eine `## Überschrift`, die **Definition als Stichpunkt** und die Quelle als Stichpunkt. **Bestehende Definitionen bleiben unverändert**; fehlt bei einem vorhandenen Eintrag die Definition, wird sie als Stichpunkt ergänzt, dazu die Quelle der Notiz.

```markdown
## Fakultät
- Definition: Anzahl der Anordnungen von n Elementen.
- Aliase: n-Fakultät, Faktorielle
- Quelle: [[Vollständige Induktion]] · Fakultät:
```

Ein zweiter Lauf über dieselbe Notiz ist stabil.

**Beugungen & Aliase:** Der Begriff wird auch in gebeugter Form gefunden („Binomialkoeffizienten“ → Eintrag „Binomialkoeffizient“); markiert wird die Schreibweise aus dem Text. Das gilt nur für Begriffe ab 4 Zeichen. Weitere Schreibweisen trägst du im Glossar-Eintrag in der Zeile `- Aliase:` ein.

**Glossar prüfen** (separater Befehl): findet in allen Notizen Glossar-Begriffe (inkl. Beugungen und Aliase), die noch nicht verlinkt sind, und setzt nach deiner Auswahl pro Notiz und Begriff einen einfachen Link `[[Glossar#Begriff|Schreibweise]]` auf das erste Vorkommen (ohne Fettdruck). Nie angefasst werden Frontmatter, Überschriften, Code, Formeln, Links, Tags, Tabellen und Einbettungen. Im Glossar-Eintrag wird `- Quelle: [[Notiz]]` ergänzt – das ist zugleich die Liste „kommt vor in“.

## Wie die Inhaltstreue gesichert wird

Ein Sprachmodell kann nicht garantieren, dass es nichts verändert. Deshalb mehrere Schichten:

| Schicht | Was passiert |
|---|---|
| **Schutz (Platzhalter)** | Code, Display-Math (`$$…$$`), Callouts/Zitate, Tabellen, Einbettungen/Bilder (`![[…]]`), Kommentare und Inline-Code werden vor dem Modellaufruf durch `⟦P1⟧ …` ersetzt und danach **exakt** wiederhergestellt. Das Modell sieht sie nie. |
| **Geprüfte Ausdrücke** | Inline-Math, Wikilinks, Links, URLs, `#tags`, Fußnoten bleiben sichtbar, werden aber nach der Generierung auf unveränderten Fortbestand geprüft. |
| **Inhaltsvergleich** | Original und Ergebnis werden formatunabhängig in Wörter zerlegt (Markdown, Satzzeichen, Klammern, Groß-/Kleinschreibung ignoriert) und per LCS ausgerichtet. Einzelne Tippfehler-Korrekturen (Levenshtein ≤ 1–2 bei Wörtern ≥ 4 Zeichen) zählen als Treffer; Zahlen und Symbole müssen exakt stimmen. Fehlende **und** hinzugefügte Wörter senken den Wert. Standard: ≥ 97 %. |
| **Retry mit Feedback** | Fällt ein Abschnitt durch, wird er neu generiert – mit konkreter Fehlerliste im Prompt („fehlt: …“, „hinzugefügt: …“, „Platzhalter ⟦P3⟧ fehlt“). Max. Versuche einstellbar (Standard 3). |
| **Deterministischer Fallback** | Schlagen alle Versuche fehl, wird der **Originaltext** nur deterministisch in das Zielformat gebracht und im Review rot markiert. Nie wird ungeprüfter Modelltext übernommen. |
| **Struktur deterministisch** | Einrückung, Stichpunkt-Zeichen und die Hierarchie werden vom Code erzwungen, nicht vom Modell. |
| **Review durch dich** | Nichts wird ohne „Übernehmen“ gespeichert. Wurde die Notiz währenddessen woanders geändert, wird nicht überschrieben. |

Lange Abschnitte (> ca. 6000 Zeichen) werden an Top-Level-Stichpunkten in Teile zerlegt und teilweise geprüft/regeneriert.

## Einstellungen

| Einstellung | Standard |
|---|---|
| Ollama-URL | `http://localhost:11434` |
| Fachbegriffe & Glossar | an |
| Glossar-Notiz | `Glossar.md` |
| Modell | `gemma4:26b` |
| Inhaltstreue (Mindest-Ähnlichkeit) | 97 % |
| Max. Versuche pro Abschnitt | 3 |
| Speichern | Originalnotiz ersetzen (Alternative: neue Notiz „… (rewritten)“) |
| Vor jedem Lauf Optionen anzeigen | an |

## Hinweise & Grenzen

- Frontmatter, die Tag-Zeilen am Dateianfang (inkl. `%%…%%`) und ein Schlussblock ab der letzten `---`-Zeile (≤ 8 Zeilen) werden nicht angefasst. Mit Frontmatter wird `rewritten` in `tags:` eingetragen, sonst als `#rewritten` an die letzte Tag-Zeile angehängt.
- Callouts, Zitate und Tabellen bleiben unverändert und werden als eigener Stichpunkt eingebettet.
- Bei „Originalnotiz ersetzen“ hilft Obsidians Kernplugin **Dateiwiederherstellung** als zusätzliches Sicherheitsnetz.
- Der Vergleich ist wortbasiert: Er erkennt Weglassen, Hinzufügen, Umstellen und geänderte Zahlen/Symbole, aber keine rein semantischen Umformulierungen mit gleichen Wörtern.
- Die Abschnitte laufen nacheinander; Dauer hängt von Hardware und Notizlänge ab. Die Restzeit im Aktivitätszentrum ist eine Schätzung nach Textmenge und wird mit jedem fertigen Abschnitt genauer; Abschnitte mit Wiederholungen dauern länger als der Schnitt.
- `num_ctx` ist bewusst konstant (16k), weil Ollama das Modell sonst bei jeder Änderung neu lädt.

## Entwicklung

```bash
npm ci
npm test            # Vitest: Parser, Schutz, Vergleich, Pipeline (Mock-LLM), Roundtrip, Ollama-Client
npm run typecheck
npm run build
```

Die Logik (`src/parser.ts`, `protect.ts`, `outline.ts`, `compare.ts`, `validate.ts`, `pipeline.ts`, `assemble.ts`) ist unabhängig von Obsidian und wird mit einem Mock-LLM getestet. UI und Obsidian-API liegen in `main.ts`, `ollama.ts`, `settingsTab.ts`, `ui/`.

## Lizenz

MIT
