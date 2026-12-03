import { compareText } from './compare';
import { PH_RE, extractGuarded, type PlaceholderMap } from './protect';

export interface Validation {
	ok: boolean;
	score: number;
	problems: string[];
}

const count = (items: string[]) => {
	const m = new Map<string, number>();
	for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
	return m;
};

const preview = (words: string[], n = 12) =>
	words.slice(0, n).join(' ') + (words.length > n ? ' …' : '');

/**
 * Prüft ein Modellergebnis gegen die (geschützte) Eingabe:
 * 1. alle Platzhalter genau einmal, Blöcke allein in ihrer Zeile
 * 2. Stufe-B-Ausdrücke (Math, Links, Tags …) unverändert vorhanden
 * 3. Inhalt (Wortfolge) ähnlich genug
 */
export function validate(
	input: string,
	output: string[],
	map: PlaceholderMap,
	threshold: number,
): Validation {
	const problems: string[] = [];
	const text = output.join('\n');
	if (text.trim() === '') return { ok: false, score: 0, problems: ['Die Ausgabe ist leer.'] };

	const expected = new Set(input.match(PH_RE) ?? []);
	const found = count(text.match(PH_RE) ?? []);
	for (const id of expected) {
		const c = found.get(id) ?? 0;
		if (c === 0) problems.push(`Platzhalter ${id} fehlt – er muss genau einmal vorkommen.`);
		else if (c > 1) problems.push(`Platzhalter ${id} kommt ${c}-mal vor – er darf nur einmal vorkommen.`);
	}
	for (const id of found.keys()) {
		if (!expected.has(id)) problems.push(`Unbekannter Platzhalter ${id} – nicht erfinden.`);
	}
	for (const id of expected) {
		if (!map.get(id)?.block) continue;
		const alone = new RegExp(`^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+${id}[ \\t]*$`, 'm');
		if ((found.get(id) ?? 0) > 0 && !alone.test(text)) {
			problems.push(`Platzhalter ${id} muss allein in einer eigenen Zeile (als eigener Stichpunkt) stehen.`);
		}
	}

	const orig = count(extractGuarded(input));
	const cand = count(extractGuarded(text));
	for (const [tok, n] of orig) {
		if ((cand.get(tok) ?? 0) < n) problems.push(`Geschützter Ausdruck verändert oder fehlt: ${tok}`);
	}

	const cmp = compareText(input, text);
	if (cmp.score < threshold) {
		const parts = [`Inhalt weicht ab (Ähnlichkeit ${(cmp.score * 100).toFixed(1)} %, gefordert ${(threshold * 100).toFixed(0)} %).`];
		if (cmp.missing.length) parts.push(`Fehlt/geändert: ${preview(cmp.missing)}`);
		if (cmp.extra.length) parts.push(`Hinzugefügt/geändert: ${preview(cmp.extra)}`);
		problems.push(parts.join(' '));
	}
	return { ok: problems.length === 0, score: cmp.score, problems: problems.slice(0, 10) };
}
