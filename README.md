# Note Rewriter (Ollama)

Obsidian-Plugin, das unordentliche Mitschriften mit einem **lokalen Ollama-Modell** vereinheitlicht – ohne den Inhalt zu verändern. Nichts verlässt deinen Rechner.

- Teilt die Notiz anhand der Überschriften-Hierarchie in Abschnitte
- Formatiert jeden Abschnitt als saubere Stichpunktliste und korrigiert Rechtschreibung/Grammatik
- **Prüft jedes Ergebnis automatisch gegen das Original** und generiert bei Abweichung neu
- Zeigt vor dem Speichern ein Review (Original ↔ neu, inhaltliche Abweichungen markiert)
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
Ollama läuft standardmäßig unter `http://localhost:11434`. Das Plugin nutzt Obsidians `requestUrl`, daher ist **keine** CORS-Konfiguration (`OLLAMA_ORIGINS`) nötig. Unter *Einstellungen → Note Rewriter* wählst du Modell (Presets für beide Modelle) und kannst die Verbindung testen.

## Benutzung

Notiz öffnen → Befehlspalette **„Aktive Notiz mit Ollama neu formatieren“** (oder Ribbon-Icon ✨, oder Rechtsklick auf die Datei).

1. Fortschrittsfenster (Abbrechen jederzeit; greift nach dem laufenden Abschnitt)
2. Review-Fenster: pro Abschnitt Original links, Ergebnis rechts
   - Rot/durchgestrichen = im Original, aber nicht im Ergebnis · Grün = neu im Ergebnis. Reine Formatänderungen sind absichtlich nicht markiert.
   - **↻ Neu generieren** pro Abschnitt, **Original-Text behalten** pro Abschnitt
   - Filter „Nur Abschnitte mit inhaltlichen Abweichungen / Fallback“
3. **Übernehmen** speichert, **Verwerfen** ändert nichts, **Alles neu generieren** startet neu.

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
| Modell | `gemma4:26b` |
| Inhaltstreue (Mindest-Ähnlichkeit) | 97 % |
| Max. Versuche pro Abschnitt | 3 |
| Speichern | Originalnotiz ersetzen (Alternative: neue Notiz „… (rewritten)“) |

## Hinweise & Grenzen

- Frontmatter, die Tag-Zeilen am Dateianfang (inkl. `%%…%%`) und ein Schlussblock ab der letzten `---`-Zeile (≤ 8 Zeilen) werden nicht angefasst. Mit Frontmatter wird `rewritten` in `tags:` eingetragen, sonst als `#rewritten` an die letzte Tag-Zeile angehängt.
- Callouts, Zitate und Tabellen bleiben unverändert und werden als eigener Stichpunkt eingebettet.
- Bei „Originalnotiz ersetzen“ hilft Obsidians Kernplugin **Dateiwiederherstellung** als zusätzliches Sicherheitsnetz.
- Der Vergleich ist wortbasiert: Er erkennt Weglassen, Hinzufügen, Umstellen und geänderte Zahlen/Symbole, aber keine rein semantischen Umformulierungen mit gleichen Wörtern.
- Die Abschnitte laufen nacheinander; Dauer hängt von Hardware und Notizlänge ab.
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
