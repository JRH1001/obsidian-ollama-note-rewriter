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
