/**
 * Glossar prüfen: findet in beliebigen Notizen Begriffe aus dem Glossar, die noch nicht verlinkt
 * sind. Verlinkt wird nur das erste Vorkommen pro Notiz und Begriff, als einfacher Link
 * `[[Glossar#Begriff|Schreibweise]]` (ohne Fettdruck, um fremde Notizen minimal anzufassen).
 * Nie angefasst: Frontmatter, Überschriften, Code, Math, Links, Tags, Einbettungen, Kommentare.
 */
import { mask, plainRe } from './glossary';
import { holdLines, unhold } from './hold';
import { protect, restore } from './protect';

export interface GlossaryItem {
	term: string;
	/** Begriff + Aliase. */
	forms: string[];
}

export interface LinkedOccurrence {
	term: string;
	surface: string;
	/** 1-basiert, im Ergebnistext. */
	line: number;
	context: string;
}

export function linkInNote(
	text: string,
	items: GlossaryItem[],
	glossary: string,
	only?: Set<string>,
): { text: string; linked: LinkedOccurrence[] } {
	const norm = text.replace(/\r\n?/g, '\n');
	const lower = norm.toLowerCase();
	const { lines, held } = holdLines(norm.split('\n'), { frontmatter: true, headings: true });
	const { lines: pl, map } = protect(lines, { blocks: false });
	let work = pl.join('\n');
	const done: { term: string; surface: string }[] = [];

	for (const it of items) {
		const key = it.term.toLowerCase();
		if (only && !only.has(key)) continue;
		if (!it.forms.some((f) => lower.includes(f.toLowerCase()))) continue; // schneller Vorfilter
		if (lower.includes(`[[${glossary.toLowerCase()}#${key}`)) continue; // in dieser Notiz schon verlinkt
		const { masked, unmask } = mask(work);
		const m = plainRe(it.forms).exec(masked);
		if (!m) continue;
		work = unmask(`${masked.slice(0, m.index)}[[${glossary}#${it.term}|${m[1]}]]${masked.slice(m.index + m[0].length)}`);
		done.push({ term: it.term, surface: m[1] });
	}
	if (done.length === 0) return { text, linked: [] };

	const joined = restore(work.split('\n'), map).join('\n');
	const restored = unhold(joined, held);
	const outLines = restored.split('\n');
	const linked = done.map((d) => {
		const needle = `[[${glossary}#${d.term}|${d.surface}]]`;
		const idx = restored.indexOf(needle);
		const line = restored.slice(0, idx).split('\n').length;
		return { ...d, line, context: outLines[line - 1].trim().slice(0, 200) };
	});
	return { text: text.includes('\r\n') ? restored.replace(/\n/g, '\r\n') : restored, linked };
}

export const findUnlinked = (text: string, items: GlossaryItem[], glossary: string): LinkedOccurrence[] =>
	linkInNote(text, items, glossary).linked;
