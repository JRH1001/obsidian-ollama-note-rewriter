import type { ParsedNote, Section, SectionResult } from './types';
import { flatten } from './parser';

export const REWRITTEN_TAG = 'rewritten';

/**
 * Zielformat (entspricht den Beispielnotizen):
 *   h1  → `# Titel`, Inhalt ohne Einrückung
 *   h2+ → Stichpunkt `- ## Titel` mit (depth − 2) Tabs, Inhalt (depth − 1) Tabs
 */
export function renderSection(depth: number, title: string, bodyLines: string[]): string[] {
	const out: string[] = [];
	let bodyIndent = 0;
	if (depth === 1) {
		out.push(`# ${title}`);
	} else if (depth >= 2) {
		out.push(`${'\t'.repeat(depth - 2)}- ${'#'.repeat(Math.min(depth, 6))} ${title}`);
		bodyIndent = depth - 1;
	}
	const pad = '\t'.repeat(bodyIndent);
	for (const l of bodyLines) out.push(l === '' ? '' : pad + l);
	return out;
}

export function pickResult(r: SectionResult): { title: string; lines: string[] } {
	return r.useBaseline
		? { title: r.originalTitle, lines: r.baselineLines }
		: { title: r.title, lines: r.lines };
}

const TAG_LINE_RE = (tag: string) => new RegExp(`(^|\\s)#${tag}(\\s|$)`);

function withInlineTag(header: string[], tag: string): string[] {
	if (header.some((l) => TAG_LINE_RE(tag).test(l))) return header;
	const out = [...header];
	for (let i = out.length - 1; i >= 0; i--) {
		const stripped = out[i].replace(/%%.*?%%/g, '').trim();
		if (stripped !== '' && stripped.split(/\s+/).every((t) => /^#[\p{L}\p{N}_/-]+$/u.test(t))) {
			const comment = /\s*%%.*?%%\s*$/.exec(out[i]);
			// Tag vor einem abschließenden Kommentar einfügen (z. B. %%folder-auto-tagger%%)
			out[i] = comment
				? `${out[i].slice(0, comment.index).trimEnd()} #${tag} ${comment[0].trim()}`
				: `${out[i].trimEnd()} #${tag}`;
			return out;
		}
	}
	return [...out, `#${tag}`];
}

export function assemble(
	parsed: ParsedNote,
	results: Map<string, SectionResult>,
	options: { addInlineTag: boolean } = { addInlineTag: true },
): string {
	const out: string[] = [];
	const header =
		options.addInlineTag && !parsed.hasFrontmatter ? withInlineTag(parsed.header, REWRITTEN_TAG) : parsed.header;
	out.push(...header);

	const emit = (sec: Section) => {
		const r = results.get(sec.id);
		if (r) {
			const { title, lines } = pickResult(r);
			const rendered = renderSection(sec.depth, title, lines);
			if (rendered.length > 0) {
				const prev = out[out.length - 1];
				if (out.length > 0 && prev !== '' && sec.depth <= 1) out.push('');
				out.push(...rendered);
			}
		} else if (sec.depth > 0) {
			// Abschnitt ohne Ergebnis (sollte nicht vorkommen): Titel erhalten
			out.push(...renderSection(sec.depth, sec.title, []));
		}
		sec.children.forEach(emit);
	};
	emit(parsed.root);

	if (parsed.footer.length > 0) out.push('', ...parsed.footer);
	return out.join('\n').replace(/\s+$/, '') + '\n';
}

export { flatten };
