/**
 * Glossar prüfen: findet in beliebigen Notizen Begriffe aus dem Glossar, die noch nicht verlinkt
 * sind. Verlinkt wird nur das erste Vorkommen pro Notiz und Begriff, als einfacher Link
 * `[[Glossar#Begriff|Schreibweise]]` (ohne Fettdruck, um fremde Notizen minimal anzufassen).
 * Nie angefasst: Frontmatter, Überschriften, Code, Math, Links, Tags, Einbettungen, Kommentare.
 */
import { mask, plainRe } from './glossary';
import { HEADING, protectedMask } from './parser';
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

function holdLines(lines: string[]): { lines: string[]; held: string[] } {
	const held: string[] = [];
	const out = [...lines];
	const hold = (k: number) => {
		held.push(out[k]);
		out[k] = `⟦H${held.length - 1}⟧`;
	};
	let start = 0;
	if (out[0]?.trim() === '---') {
		const close = out.findIndex((l, k) => k > 0 && (l.trim() === '---' || l.trim() === '...'));
		if (close > 0) {
			for (let k = 0; k <= close; k++) hold(k);
			start = close + 1;
		}
	}
	// Code-Fences und $$-Blöcke sowie Überschriften bleiben komplett unberührt
	const fenced = protectedMask(out);
	for (let k = start; k < out.length; k++) if (fenced[k] || HEADING.test(out[k])) hold(k);
	return { lines: out, held };
}

export function linkInNote(
	text: string,
	items: GlossaryItem[],
	glossary: string,
	only?: Set<string>,
): { text: string; linked: LinkedOccurrence[] } {
	const norm = text.replace(/\r\n?/g, '\n');
	const lower = norm.toLowerCase();
	const { lines, held } = holdLines(norm.split('\n'));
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

	const joined = restore(work.split('\n'), map).join('\n').replace(/⟦H(\d+)⟧/g, (_, i) => held[Number(i)]);
	const outLines = joined.split('\n');
	const linked = done.map((d) => {
		const needle = `[[${glossary}#${d.term}|${d.surface}]]`;
		const idx = joined.indexOf(needle);
		const line = joined.slice(0, idx).split('\n').length;
		return { ...d, line, context: outLines[line - 1].trim().slice(0, 200) };
	});
	return { text: text.includes('\r\n') ? joined.replace(/\n/g, '\r\n') : joined, linked };
}

export const findUnlinked = (text: string, items: GlossaryItem[], glossary: string): LinkedOccurrence[] =>
	linkInNote(text, items, glossary).linked;
