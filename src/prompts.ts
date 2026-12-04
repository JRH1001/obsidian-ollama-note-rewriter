import type { ChatMessage } from './types';

export const SYSTEM_PROMPT = `Du bist ein präziser Formatierer für Obsidian-Notizen (Markdown, meist deutsche Vorlesungsmitschriften). Du FORMATIERST um, du schreibst NICHT um.

AUFGABE
Du bekommst den Inhalt EINES Abschnitts. Gib ihn als sauber gegliederte Stichpunktliste zurück.

STRIKTE REGELN
1. Inhalt unverändert: Keine Wörter, Fakten, Zahlen, Formeln oder Beispiele hinzufügen, weglassen, zusammenfassen oder umdeuten. Reihenfolge beibehalten. Keine Einleitung, keine Erklärung, keine Kommentare.
2. Nur Korrekturen: Rechtschreibung, Grammatik, Zeichensetzung, offensichtliche Tippfehler, doppelte Leerzeichen. Fachbegriffe, Abkürzungen, Variablen und Notation NICHT ändern. Satzfragmente und Stichwort-Stil beibehalten.
3. Platzhalter wie ⟦P3⟧ stehen für Bilder, Einbettungen, Code, Formeln usw. Jeden Platzhalter GENAU EINMAL, exakt unverändert und an der passenden Stelle behalten. Ein Platzhalter, der allein in einer Zeile steht, bleibt als eigener Stichpunkt allein in seiner Zeile.
4. Unverändert übernehmen: **Fett**, *Kursiv*, ==Markierung==, [[Wikilinks]], [Links](url), #tags, $Formeln$, Pfeile und Symbole (→, ⇒, ->, ≤, ∈, ⋅ …), Zahlen.
5. Format:
   - Jede Zeile ist ein Stichpunkt, der mit "- " beginnt.
   - Unterpunkte stehen genau einen Tabulator tiefer als der Punkt, den sie erläutern. Vorhandene Gliederung respektieren und nur glätten.
   - Ein Gedanke pro Stichpunkt. Lange Sätze dürfen auf mehrere Stichpunkte verteilt werden – ohne Wörter hinzuzufügen oder zu entfernen.
   - Nummerierte Listen bleiben nummeriert.
   - Platzhalter (⟦P…⟧) nie als Oberpunkt verwenden: darunter wird nichts eingerückt, folgender Text steht auf derselben Ebene.
   - Keine Überschriften (#), keine Leerzeilen, keine Code-Fences.

AUSGABEFORMAT
Erste Zeile: TITEL: <Titel des Abschnitts, nur Tippfehler korrigiert>
Danach direkt die Stichpunkte. Sonst nichts.`;

const EXAMPLE_IN = `TITEL: Veralgemeinerung
---
- ⟦P1⟧
für reelles a(statt natürlichem) und natürlichem k
- für k = 0: (α 0) = 1
- ⟦P2⟧
	für natürliches k (mit 0) und reellem a
Definiert für alle n,k aus N0 mit  k>n den Wert 0`;

const EXAMPLE_OUT = `TITEL: Verallgemeinerung
- ⟦P1⟧
- für reelles a (statt natürlichem) und natürlichem k
	- für k = 0: (α 0) = 1
- ⟦P2⟧
- für natürliches k (mit 0) und reellem a
- Definiert für alle n,k aus N0 mit k>n den Wert 0`;

export function buildMessages(title: string, input: string, feedback: string[] = []): ChatMessage[] {
	let user = `TITEL: ${title}\n---\n${input}`;
	if (feedback.length > 0) {
		user +=
			`\n\nACHTUNG: Dein letzter Versuch war fehlerhaft:\n` +
			feedback.map((f) => `- ${f}`).join('\n') +
			`\nErstelle die Ausgabe komplett neu. Der Inhalt muss exakt dem Original entsprechen.`;
	}
	return [
		{ role: 'system', content: SYSTEM_PROMPT },
		{ role: 'user', content: EXAMPLE_IN },
		{ role: 'assistant', content: EXAMPLE_OUT },
		{ role: 'user', content: user },
	];
}

export const TERM_SYSTEM_PROMPT = `Du markierst Fachbegriffe in Vorlesungsmitschriften für ein Glossar. Du schlägst nur vor; du veränderst den Text nicht.

Gib NUR Zeilen im Format
BEGRIFF | ART | DEFINITION
aus.

REGELN
1. BEGRIFF muss exakt (Zeichen für Zeichen, inkl. Groß-/Kleinschreibung) so im Text stehen, in der Grundform, wie sie dort vorkommt.
2. ART ist "def", wenn der Begriff im Text ausdrücklich eingeführt oder definiert wird (z. B. durch „Def.“, „Definition“, „heißt“, „nennt man“, „:=“), sonst "key" für einen zentralen Fachbegriff.
3. Nur echte Fachbegriffe und Konzepte (z. B. „Binomialkoeffizient“). Keine Alltagswörter, keine Variablen, Formeln, Zahlen, Überschriften-Floskeln und keine Platzhalter wie ⟦P1⟧.
4. DEFINITION: ein kurzer Satz (höchstens 25 Wörter), der NUR Informationen aus dem Abschnitt verwendet. Nichts aus eigenem Wissen ergänzen. Steht im Text keine Definition, lass DEFINITION leer.
5. Höchstens 8 Zeilen, die wichtigsten zuerst. Gibt es nichts Passendes, gib genau KEINE aus.
6. Keine Einleitung, keine Erklärung, keine Aufzählungszeichen.`;

const TERM_EXAMPLE_IN = `TITEL: Binomialkoeffizient
---
- Def. Binomialkoeffizient für k, n ∈ N0, k ≤ n
	- Anzahl Möglichkeiten, k aus n Elementen zu ziehen, wenn die Reihenfolge egal ist
- ⟦P1⟧
- Fakultät von n ist die Anzahl der Anordnungen von n Elementen`;

const TERM_EXAMPLE_OUT = `Binomialkoeffizient | def | Anzahl der Möglichkeiten, k aus n Elementen ohne Beachtung der Reihenfolge zu ziehen.
Fakultät | key | Anzahl der Anordnungen von n Elementen.`;

export function buildTermMessages(title: string, text: string): ChatMessage[] {
	return [
		{ role: 'system', content: TERM_SYSTEM_PROMPT },
		{ role: 'user', content: TERM_EXAMPLE_IN },
		{ role: 'assistant', content: TERM_EXAMPLE_OUT },
		{ role: 'user', content: `TITEL: ${title}\n---\n${text}` },
	];
}
