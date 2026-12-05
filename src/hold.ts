/**
 * Hält Zeilen zurück, die bei „fremdem“ Text nie angefasst werden dürfen: Code-Fences, `$$`-Blöcke
 * und Tabellenzeilen (ein Wikilink mit Alias würde dort wegen `|` die Spalten zerreißen), optional
 * Frontmatter und Überschriften. Sie werden durch ⟦Hn⟧ ersetzt und mit `unhold` exakt wiederhergestellt.
 */
import { HEADING, protectedMask } from './parser';

export function holdLines(
	lines: string[],
	opts: { frontmatter: boolean; headings: boolean },
): { lines: string[]; held: string[] } {
	const held: string[] = [];
	const out = [...lines];
	const hold = (k: number) => {
		held.push(out[k]);
		out[k] = `⟦H${held.length - 1}⟧`;
	};
	let start = 0;
	if (opts.frontmatter && out[0]?.trim() === '---') {
		const close = out.findIndex((l, k) => k > 0 && (l.trim() === '---' || l.trim() === '...'));
		if (close > 0) {
			for (let k = 0; k <= close; k++) hold(k);
			start = close + 1;
		}
	}
	const fenced = protectedMask(out);
	for (let k = start; k < out.length; k++) {
		if (fenced[k] || /^\s*\|/.test(out[k]) || (opts.headings && HEADING.test(out[k]))) hold(k);
	}
	return { lines: out, held };
}

export const unhold = (text: string, held: string[]): string =>
	text.replace(/⟦H(\d+)⟧/g, (_, i) => held[Number(i)]);
