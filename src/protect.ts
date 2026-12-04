/**
 * Schutz-Mechanismus: Alles, was das Modell nicht anfassen darf, wird vor dem Aufruf durch
 * Platzhalter ⟦Pn⟧ ersetzt und danach exakt wiederhergestellt.
 *
 * Stufe A (Platzhalter, garantiert unverändert): Code, Display-Math, Callouts/Zitate, Tabellen,
 *   Einbettungen/Bilder, Kommentare, Inline-Code.
 * Stufe B (sichtbar für das Modell, danach nur geprüft): Inline-Math, Wikilinks, Links, URLs,
 *   Tags, Fußnoten.
 */

export interface PlaceholderEntry {
	raw: string;
	/** Mehrzeiliger Block, der in der Ausgabe allein in seiner Zeile stehen muss. */
	block: boolean;
}
export type PlaceholderMap = Map<string, PlaceholderEntry>;

export const PH_RE = /⟦P\d+⟧/g;
const MARKER = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?/;

const INLINE_PROTECT: RegExp[] = [
	/`[^`\n]+`/g, // Inline-Code
	/%%[^\n]*?%%/g, // Obsidian-Kommentare
	/<!--[^\n]*?-->/g, // HTML-Kommentare
	/!\[\[[^\]\n]*\]\]/g, // Einbettungen
	/!\[[^\]\n]*\]\([^)\n]*\)/g, // Markdown-Bilder
	/\$\$[^\n]*?\$\$/g, // einzeiliges Display-Math
];

export const GUARDED_PATTERNS: RegExp[] = [
	/(?<!\$)\$(?!\$)[^$\n]+?\$(?!\$)/g, // Inline-Math
	/\[\[[^\]\n]+\]\]/g, // Wikilinks
	/\[[^\]\n]*\]\([^)\n]*\)/g, // Markdown-Links
	/https?:\/\/[^\s)>\]]+/g, // URLs
	/(?<![\w#&/])#[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*/gu, // Tags
	/\[\^[^\]\n]+\]/g, // Fußnoten-Referenzen
];

const countDD = (s: string) => (s.match(/\$\$/g) ?? []).length;

/**
 * `blocks: false` schützt nur Inline-Elemente und lässt Block-Strukturen (Zitate, Tabellen …) unangetastet –
 * nötig, wenn fremder Text nicht umformatiert werden darf (Glossar-Scan).
 */
export function protect(lines: string[], { blocks = true } = {}): { lines: string[]; map: PlaceholderMap } {
	const map: PlaceholderMap = new Map();
	let n = 0;
	const add = (raw: string, block: boolean): string => {
		const id = `⟦P${++n}⟧`;
		map.set(id, { raw, block });
		return id;
	};

	const protectInline = (line: string): string => {
		let text = line;
		for (const re of INLINE_PROTECT) text = text.replace(re, (s) => add(s, false));
		return text;
	};

	const out: string[] = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		const m = MARKER.exec(line) as RegExpExecArray;
		const indent = m[1];
		const marker = m[2] ?? '';
		const col = m[0].length;
		const rest = line.slice(col);
		const dedent = (l: string) => l.replace(new RegExp(`^[ \\t]{0,${col}}`), '');

		let block: string[] | null = null;
		let end = i + 1;
		if (!blocks) {
			out.push(protectInline(line));
			i++;
			continue;
		}

		const fence = /^(```|~~~)/.exec(rest);
		if (fence && rest.lastIndexOf(fence[1]) === 0) {
			block = [rest];
			while (end < lines.length) {
				const l = dedent(lines[end]);
				block.push(l);
				end++;
				if (l.trim().startsWith(fence[1])) break;
			}
		} else if (rest.startsWith('$$') && countDD(rest) % 2 === 1) {
			block = [rest];
			while (end < lines.length) {
				const l = dedent(lines[end]);
				block.push(l);
				end++;
				if (l.includes('$$')) break;
			}
		} else if (rest.startsWith('>')) {
			block = [rest];
			while (end < lines.length && /^[ \t]*>/.test(lines[end])) block.push(dedent(lines[end++]));
		} else if (rest.startsWith('|')) {
			block = [rest];
			while (end < lines.length && /^[ \t]*\|/.test(lines[end])) block.push(dedent(lines[end++]));
		}

		if (block) {
			out.push(`${indent}${marker || '- '}${add(block.join('\n'), true)}`);
			i = end;
			continue;
		}

		out.push(protectInline(line));
		i++;
	}
	return { lines: out, map };
}

export function restore(lines: string[], map: PlaceholderMap): string[] {
	const out: string[] = [];
	const alone = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)(⟦P\d+⟧)[ \t]*$/;
	for (const line of lines) {
		const m = alone.exec(line);
		const entry = m ? map.get(m[3]) : undefined;
		if (m && entry?.block) {
			const [first, ...rest] = entry.raw.split('\n');
			out.push(m[1] + m[2] + first);
			const pad = m[1] + ' '.repeat(m[2].length);
			for (const l of rest) out.push(l === '' ? '' : pad + l);
			continue;
		}
		out.push(line.replace(PH_RE, (id) => map.get(id)?.raw.replace(/\n/g, ' ') ?? id));
	}
	return out;
}

/** Alle Stufe-B-Ausdrücke eines Textes (als Multiset-Liste). */
export function extractGuarded(text: string): string[] {
	const found: string[] = [];
	for (const re of GUARDED_PATTERNS) for (const m of text.matchAll(re)) found.push(m[0]);
	return found;
}
