import type { ParsedNote, Section, SectionResult } from './types';
import { flatten } from './parser';
import { applyTerms, type GlossaryEntry } from './glossary';
import { computeHunks, mergeHunks } from './hunks';
import { trimBlank } from './parser';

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

/** Effektives Ergebnis: KI-Version, ggf. mit einzeln abgelehnten Änderungen (Hunks) oder komplett Original-Text. */
export function pickResult(r: SectionResult): { title: string; lines: string[] } {
	if (r.useBaseline) return { title: r.originalTitle, lines: r.baselineLines };
	if (r.rejectedHunks.length > 0) {
		const hunks = computeHunks(r.baselineLines, r.lines);
		return { title: r.title, lines: mergeHunks(r.baselineLines, r.lines, hunks, new Set(r.rejectedHunks)) };
	}
	return { title: r.title, lines: r.lines };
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

export interface BuildOptions {
	addInlineTag?: boolean;
	/** Akzeptierte Fachbegriffe fett markieren. */
	markTerms?: boolean;
	/** Aliase bestehender Glossar-Einträge. */
	aliases?: Map<string, string[]>;
}

export function buildOutput(
	parsed: ParsedNote,
	results: Map<string, SectionResult>,
	options: BuildOptions = {},
): { text: string; applied: GlossaryEntry[] } {
	const out: string[] = [];
	const applied: GlossaryEntry[] = [];
	const header =
		(options.addInlineTag ?? true) && !parsed.hasFrontmatter ? withInlineTag(parsed.header, REWRITTEN_TAG) : parsed.header;
	out.push(...header);

	const emit = (sec: Section) => {
		const r = results.get(sec.id);
		if (r) {
			const picked = pickResult(r);
			let lines = picked.lines;
			if (options.markTerms && r.terms.length > 0) {
				const a = applyTerms(lines, r.terms, options.aliases);
				lines = a.lines;
				a.applied.forEach((t) => applied.push({ term: t.term, definition: t.definition, section: picked.title }));
			}
			const rendered = renderSection(sec.depth, picked.title, lines);
			if (rendered.length > 0) {
				const prev = out[out.length - 1];
				if (out.length > 0 && prev !== '' && sec.depth <= 1) out.push('');
				out.push(...rendered);
			}
		} else {
			// Nicht ausgewählter Abschnitt: Originalzeilen unverändert übernehmen
			const raw = trimBlank(sec.raw);
			if (raw.length > 0) {
				if (out.length > 0 && out[out.length - 1] !== '' && sec.depth <= 1) out.push('');
				out.push(...raw);
			}
		}
		sec.children.forEach(emit);
	};
	emit(parsed.root);

	if (parsed.footer.length > 0) out.push('', ...parsed.footer);
	return { text: out.join('\n').replace(/\s+$/, '') + '\n', applied };
}

/**
 * Modus „nur Fachbegriffe & Glossar“: Der Originaltext bleibt Zeichen für Zeichen erhalten; ersetzt
 * wird ausschließlich in akzeptierten Begriffen Fettdruck gesetzt, innerhalb ihrer Zeile (Zeilenzahl ändert sich nie).
 */
export function buildTermsOnly(
	original: string,
	parsed: ParsedNote,
	results: Map<string, SectionResult>,
	options: { aliases?: Map<string, string[]> },
): { text: string; applied: GlossaryEntry[] } {
	const crlf = original.includes('\r\n');
	const lines = original.replace(/\r\n?/g, '\n').split('\n');
	const applied: GlossaryEntry[] = [];
	for (const sec of flatten(parsed.root)) {
		const r = results.get(sec.id);
		if (!r || r.terms.length === 0) continue;
		const start = sec.line + (sec.depth > 0 ? 1 : 0);
		const body = lines.slice(start, sec.endLine + 1);
		const a = applyTerms(body, r.terms, options.aliases, { preserve: true });
		if (a.lines.length !== body.length) continue;
		lines.splice(start, body.length, ...a.lines);
		a.applied.forEach((t) => applied.push({ term: t.term, definition: t.definition, section: sec.title }));
	}
	const text = lines.join('\n');
	return { text: crlf ? text.replace(/\n/g, '\r\n') : text, applied };
}

export function assemble(
	parsed: ParsedNote,
	results: Map<string, SectionResult>,
	options: BuildOptions = {},
): string {
	return buildOutput(parsed, results, options).text;
}

export { flatten };
